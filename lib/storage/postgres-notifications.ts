import { createHash,randomUUID } from 'node:crypto';
import type { Pool,PoolClient,QueryResultRow } from 'pg';
import { NotificationError,notificationId,notificationKinds,notificationText,notificationVersion,validateAnnouncement,type Announcement,type AnnouncementFilters,type AnnouncementPage,type CustomerNotification,type DispatchResult,type NotificationFilters,type NotificationPage } from '../notifications/types.ts';
import { withPostgresTransaction } from './postgres.ts';
import { postgresBounds,postgresIso,postgresNumber,postgresUuid } from './postgres-values.ts';

const conflict = () => new NotificationError('Thông báo đã thay đổi. Vui lòng tải lại trước khi thực hiện.',409);
const columns = `a.*,(SELECT count(*) FROM notification_outbox o WHERE o.announcement_id=a.id AND o.state='delivered') AS delivered,
 (SELECT count(*) FROM notification_outbox o WHERE o.announcement_id=a.id AND o.state IN ('pending','leased')) AS pending,
 (SELECT count(*) FROM notification_outbox o WHERE o.announcement_id=a.id AND o.state='failed') AS failed,
 (SELECT count(*) FROM notification_outbox o WHERE o.announcement_id=a.id AND o.state='cancelled') AS cancelled`;
function announcement(row: QueryResultRow): Announcement {
  return {id:String(row.id),requestKey:String(row.request_key),title:String(row.title),body:String(row.body),target:row.target,audience:row.audience,targetUserId:row.target_user_id?String(row.target_user_id):null,status:row.status,version:postgresNumber(row.version),createdBy:String(row.created_by),createdAt:postgresIso(row.created_at),updatedAt:postgresIso(row.updated_at),publishedAt:row.published_at?postgresIso(row.published_at):null,recipientCount:postgresNumber(row.recipient_count),delivered:postgresNumber(row.delivered??0),pending:postgresNumber(row.pending??0),failed:postgresNumber(row.failed??0),cancelled:postgresNumber(row.cancelled??0)};
}
function notification(row: QueryResultRow): CustomerNotification { return {id:String(row.id),kind:row.kind,title:String(row.title),body:String(row.body),target:row.target,createdAt:postgresIso(row.created_at),readAt:row.read_at?postgresIso(row.read_at):null}; }
function owner(value: string) { if(!postgresUuid.test(value))throw new NotificationError('Cần đăng nhập.',401);return value; }
function batchSize(value: number) { if(!Number.isSafeInteger(value)||value<1||value>100)throw new NotificationError('Số thông báo xử lý phải từ 1 đến 100.');return value; }
export function createPostgresNotificationStore(pool: Pool) {
  async function authorize(client: PoolClient,actor: string) {
    await client.query('SELECT pg_catalog.pg_advisory_xact_lock_shared($1,pg_catalog.hashtext(pg_catalog.current_schema()::text || $2::text))',[1_414_021_717,':staff-configuration']);
    if(actor==='bootstrap')return;
    if(!postgresUuid.test(actor)||!(await client.query("SELECT s.id FROM staff_users s JOIN staff_roles r ON r.id=s.role_id WHERE s.id=$1 AND s.status='active' AND r.status='active' AND r.permissions @> $2::jsonb",[actor,JSON.stringify(['notifications.write'])])).rowCount)throw new NotificationError('Không có quyền quản lý thông báo.',403);
  }
  async function read(client: Pool|PoolClient,id: string,lock=false) {
    const row=(await client.query('SELECT '+columns+' FROM notification_announcements a WHERE a.id=$1'+(lock?' FOR UPDATE OF a':''),[notificationId(id)])).rows[0];
    if(!row)throw new NotificationError('Không tìm thấy thông báo.',404);return announcement(row);
  }
  async function audit(client: PoolClient,item: Announcement,actor: string,action: string) { await client.query('INSERT INTO notification_audit(id,announcement_id,actor,action,version) VALUES($1,$2,$3,$4,$5)',[randomUUID(),item.id,actor,action,item.version]); }
  async function claim(limit: number,actor?: string) {
    return withPostgresTransaction(pool,async client=>{
      if(actor!==undefined)await authorize(client,actor);
      // A worker that crashes on its final lease must not strand a row forever.
      await client.query("UPDATE notification_outbox SET state='failed',lease_token=NULL,leased_until=NULL,error_code='delivery_failed' WHERE state='leased' AND leased_until<=clock_timestamp() AND attempts>=5");
      const token=randomUUID();
      const rows=(await client.query(`WITH ready AS (
        SELECT id FROM notification_outbox WHERE attempts<5 AND ((state IN ('pending','failed') AND next_attempt_at<=clock_timestamp()) OR (state='leased' AND leased_until<=clock_timestamp()))
        ORDER BY created_at,id FOR UPDATE SKIP LOCKED LIMIT $1
      ) UPDATE notification_outbox o SET state='leased',attempts=o.attempts+1,lease_token=$2,leased_until=clock_timestamp()+interval '60 seconds',error_code=NULL
        FROM ready WHERE o.id=ready.id RETURNING o.id,o.user_id,o.lease_token`,[batchSize(limit),token])).rows;
      return rows.map(row=>({id:String(row.id),userId:String(row.user_id),token:String(row.lease_token)}));
    });
  }
  async function process(limit: number,actor?: string): Promise<DispatchResult> {
    const leases=await claim(limit,actor);const result: DispatchResult={claimed:leases.length,delivered:0,failed:0,cancelled:0};
    for(const lease of leases) {
      try {
        const delivered=await withPostgresTransaction(pool,async client=>{
          // Match erasure's user-first lock order before touching the queue.
          if(!(await client.query('SELECT id FROM users WHERE id=$1 FOR KEY SHARE',[lease.userId])).rowCount)return false;
          const row=(await client.query("SELECT id FROM notification_outbox WHERE id=$1 AND user_id=$2 AND state='leased' AND lease_token=$3 AND leased_until>clock_timestamp() FOR UPDATE",[lease.id,lease.userId,lease.token])).rows[0];
          if(!row)return false;
          await client.query('INSERT INTO customer_notifications(event_id,user_id) VALUES($1,$2) ON CONFLICT(event_id) DO NOTHING',[lease.id,lease.userId]);
          await client.query("UPDATE notification_outbox SET state='delivered',delivered_at=clock_timestamp(),lease_token=NULL,leased_until=NULL,error_code=NULL WHERE id=$1 AND lease_token=$2",[lease.id,lease.token]);
          return true;
        });
        if(delivered)result.delivered++;else result.cancelled++;
      } catch {
        // Store a fixed code only: exceptions can contain SQL parameters/secrets.
        const failed=await pool.query("UPDATE notification_outbox SET state='failed',lease_token=NULL,leased_until=NULL,error_code='delivery_failed',next_attempt_at=clock_timestamp()+make_interval(secs=>LEAST(3600,5*power(2,attempts)::integer)) WHERE id=$1 AND state='leased' AND lease_token=$2",[lease.id,lease.token]);
        if(failed.rowCount)result.failed++;else result.cancelled++;
      }
    }
    return result;
  }
  return {
    async listCustomerNotifications(userId: string,input: NotificationFilters={},page=1,pageSize=15): Promise<NotificationPage> {
      owner(userId);if(input.kind&&input.kind!=='all'&&!notificationKinds.includes(input.kind))throw new NotificationError('Loại thông báo không hợp lệ.');
      if(input.read&&!['all','read','unread'].includes(input.read))throw new NotificationError('Trạng thái đọc không hợp lệ.');
      const search=notificationText(input.search??'',0,120,'Tìm kiếm');const params:unknown[]=[userId];const conditions=['n.user_id=$1'];
      if(input.kind&&input.kind!=='all'){params.push(input.kind);conditions.push('o.kind=$'+params.length);}
      if(input.read==='read')conditions.push('n.read_at IS NOT NULL');if(input.read==='unread')conditions.push('n.read_at IS NULL');
      if(search){params.push(search);conditions.push('(strpos(lower(o.title),lower($'+params.length+'))>0 OR strpos(lower(o.body),lower($'+params.length+'))>0)');}
      const from=' FROM customer_notifications n JOIN notification_outbox o ON o.id=n.event_id AND o.user_id=n.user_id WHERE '+conditions.join(' AND ');
      return withPostgresTransaction(pool,async client=>{
        const total=postgresNumber((await client.query('SELECT count(*) AS count'+from,params)).rows[0].count);const bounds=postgresBounds(total,page,pageSize,50);
        const unread=postgresNumber((await client.query('SELECT count(*) AS count FROM customer_notifications WHERE user_id=$1 AND read_at IS NULL',[userId])).rows[0].count);
        const rows=(await client.query('SELECT n.id,n.created_at,n.read_at,o.kind,o.title,o.body,o.target'+from+' ORDER BY n.created_at DESC,n.id LIMIT $'+(params.length+1)+' OFFSET $'+(params.length+2),[...params,bounds.pageSize,bounds.offset])).rows;
        const snapshotAt=String((await client.query(`SELECT to_char(transaction_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS now`)).rows[0].now);
        return {items:rows.map(notification),total,unread,page:bounds.page,pageSize:bounds.pageSize,pageCount:Math.ceil(total/bounds.pageSize),snapshotAt};
      },{isolation:'repeatable read',readOnly:true});
    },
    async markRead(userId: string,ids: unknown) {
      owner(userId);if(!Array.isArray(ids)||ids.length<1||ids.length>50)throw new NotificationError('Chọn từ 1 đến 50 thông báo.');
      const selected=ids.map(notificationId).sort();if(new Set(selected).size!==selected.length)throw new NotificationError('Không chọn trùng thông báo.');
      return withPostgresTransaction(pool,async client=>{
        const rows=await client.query('SELECT id FROM customer_notifications WHERE user_id=$1 AND id=ANY($2::uuid[]) ORDER BY id FOR UPDATE',[userId,selected]);
        if(rows.rowCount!==selected.length)throw new NotificationError('Không tìm thấy thông báo.',404);
        const result=await client.query('UPDATE customer_notifications SET read_at=clock_timestamp() WHERE user_id=$1 AND id=ANY($2::uuid[]) AND read_at IS NULL',[userId,selected]);
        return {updated:result.rowCount??0};
      });
    },
    async markAllRead(userId: string,before: unknown) {
      owner(userId);if(typeof before!=='string'||before.length>40||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3,6}Z$/.test(before)||!Number.isFinite(Date.parse(before))||Date.parse(before)>Date.now()+5000)throw new NotificationError('Mốc đọc thông báo không hợp lệ. Hãy tải lại danh sách.');
      const result=await pool.query('UPDATE customer_notifications SET read_at=clock_timestamp() WHERE user_id=$1 AND read_at IS NULL AND created_at<=$2::timestamptz',[userId,before]);return {updated:result.rowCount??0};
    },
    async listAnnouncements(input: AnnouncementFilters={},page=1,pageSize=15): Promise<AnnouncementPage> {
      if(input.status&&!['all','draft','queued','archived'].includes(input.status))throw new NotificationError('Trạng thái không hợp lệ.');
      const search=notificationText(input.search??'',0,120,'Tìm kiếm');const params:unknown[]=[];const conditions:string[]=[];
      if(input.status&&input.status!=='all'){params.push(input.status);conditions.push('a.status=$'+params.length);}
      if(search){params.push(search);conditions.push('strpos(lower(a.title),lower($'+params.length+'))>0');}
      const from=' FROM notification_announcements a'+(conditions.length?' WHERE '+conditions.join(' AND '):'');
      return withPostgresTransaction(pool,async client=>{
        const total=postgresNumber((await client.query('SELECT count(*) AS count'+from,params)).rows[0].count);const bounds=postgresBounds(total,page,pageSize,50);
        const items=(await client.query('SELECT '+columns+from+' ORDER BY a.updated_at DESC,a.id LIMIT $'+(params.length+1)+' OFFSET $'+(params.length+2),[...params,bounds.pageSize,bounds.offset])).rows.map(announcement);
        const auditRows=(await client.query('SELECT id,announcement_id,actor,action,version,created_at FROM notification_audit ORDER BY sequence DESC LIMIT 40')).rows;
        return {items,total,page:bounds.page,pageSize:bounds.pageSize,pageCount:Math.ceil(total/bounds.pageSize),audit:auditRows.map(row=>({id:String(row.id),announcementId:String(row.announcement_id),actor:String(row.actor),action:String(row.action),version:postgresNumber(row.version),createdAt:postgresIso(row.created_at)})),channel:'in_app',emailEnabled:false};
      },{isolation:'repeatable read',readOnly:true});
    },
    getAnnouncement(id: string) {return read(pool,id);},
    async saveAnnouncement(input: unknown,actor: string,id?: string,expectedVersion?: unknown): Promise<Announcement> {
      const data=validateAnnouncement(input);if(id!==undefined){notificationId(id);notificationVersion(expectedVersion);}
      const fingerprint=createHash('sha256').update(JSON.stringify(data)).digest('hex');
      return withPostgresTransaction(pool,async client=>{
        await authorize(client,actor);
        if(data.targetUserId&&!(await client.query('SELECT id FROM users WHERE id=$1 FOR KEY SHARE',[data.targetUserId])).rowCount)throw new NotificationError('Không tìm thấy khách hàng nhận thông báo.',404);
        if(id!==undefined){
          const previous=await read(client,id,true);if(previous.version!==expectedVersion)throw conflict();
          if(previous.status!=='draft')throw new NotificationError('Chỉ được sửa bản nháp. Tạo thông báo mới nếu cần đính chính.',409);
          if(previous.requestKey!==data.requestKey)throw new NotificationError('Khóa tạo thông báo phải được giữ nguyên.');
          await client.query('UPDATE notification_announcements SET title=$1,body=$2,target=$3,audience=$4,target_user_id=$5,version=version+1,updated_at=clock_timestamp() WHERE id=$6',[data.title,data.body,data.target,data.audience,data.targetUserId,id]);
        }else{
          id=randomUUID();
          const inserted=await client.query("INSERT INTO notification_announcements(id,request_key,fingerprint,title,body,target,audience,target_user_id,status,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'draft',$9) ON CONFLICT(request_key) DO NOTHING RETURNING id",[id,data.requestKey,fingerprint,data.title,data.body,data.target,data.audience,data.targetUserId,actor]);
          if(!inserted.rowCount){const existing=(await client.query('SELECT id,fingerprint FROM notification_announcements WHERE request_key=$1',[data.requestKey])).rows[0];if(existing.fingerprint!==fingerprint)throw new NotificationError('Khóa tạo thông báo đã được sử dụng cho nội dung khác.',409);return read(client,String(existing.id));}
        }
        const result=await read(client,id);await audit(client,result,actor,result.version===1?'created':'updated');return result;
      });
    },
    async publishAnnouncement(id: string,expectedVersion: unknown,confirmation: unknown,actor: string): Promise<Announcement> {
      notificationId(id);notificationVersion(expectedVersion);if(confirmation!=='PUBLISH')throw new NotificationError('Cần xác nhận gửi thông báo.');
      return withPostgresTransaction(pool,async client=>{
        await authorize(client,actor);const initial=await read(client,id);
        const recipients=(await client.query('SELECT id FROM users'+(initial.audience==='single'?' WHERE id=$1':'')+' ORDER BY id LIMIT 10001 FOR KEY SHARE',initial.audience==='single'?[initial.targetUserId]:[])).rows;
        const previous=await read(client,id,true);if(previous.version!==expectedVersion)throw conflict();
        if(previous.status!=='draft')throw new NotificationError('Thông báo này đã được gửi hoặc lưu trữ.',409);
        if(recipients.length<1)throw new NotificationError('Không có khách hàng hợp lệ để nhận thông báo.');if(recipients.length>10000)throw new NotificationError('Tối đa 10.000 người nhận mỗi thông báo. Hãy chia nhóm có kiểm soát.');
        await client.query("INSERT INTO notification_outbox(user_id,source_kind,source_id,event_key,kind,title,body,target,announcement_id) SELECT u.id,'announcement',$1,'published','announcement',$2,$3,$4,$1 FROM unnest($5::uuid[]) AS u(id) ON CONFLICT(source_kind,source_id,event_key,user_id) DO NOTHING",[id,previous.title,previous.body,previous.target,recipients.map(row=>row.id)]);
        await client.query("UPDATE notification_announcements SET status='queued',version=version+1,recipient_count=$1,published_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=$2",[recipients.length,id]);
        const result=await read(client,id);await audit(client,result,actor,'published');return result;
      });
    },
    async archiveAnnouncement(id: string,expectedVersion: unknown,actor: string): Promise<Announcement> {
      notificationId(id);notificationVersion(expectedVersion);
      return withPostgresTransaction(pool,async client=>{
        await authorize(client,actor);
        // Owner-first ordering also keeps archiving compatible with erasure.
        await client.query('SELECT u.id FROM users u WHERE u.id IN (SELECT user_id FROM notification_outbox WHERE announcement_id=$1) OR u.id=(SELECT target_user_id FROM notification_announcements WHERE id=$1) ORDER BY u.id FOR KEY SHARE',[id]);
        const previous=await read(client,id,true);if(previous.version!==expectedVersion)throw conflict();if(previous.status==='archived')return previous;
        await client.query("UPDATE notification_outbox SET state='cancelled',lease_token=NULL,leased_until=NULL,error_code=NULL WHERE announcement_id=$1 AND state IN ('pending','leased','failed')",[id]);
        await client.query("UPDATE notification_announcements SET status='archived',version=version+1,updated_at=clock_timestamp() WHERE id=$1",[id]);
        const result=await read(client,id);await audit(client,result,actor,'archived');return result;
      });
    },
    processOutbox(limit=25) { return process(batchSize(limit)); },
    dispatchOutbox(actor: string,confirmation: unknown,limit=25) { if(confirmation!=='DISPATCH')throw new NotificationError('Cần xác nhận xử lý hàng đợi.');return process(batchSize(limit),actor); },
  };
}
export type PostgresNotificationStore=ReturnType<typeof createPostgresNotificationStore>;
