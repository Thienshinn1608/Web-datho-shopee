import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { withPostgresTransaction } from './postgres.ts';
import { postgresBounds, postgresIso as iso, postgresLock, postgresNumber as numeric, postgresUuid as uuid } from './postgres-values.ts';
import { TicketError, ticketObject, ticketPriorities, ticketStatuses, ticketText, ticketVersion, type TicketAdminDetail, type TicketAdminMessage, type TicketAdminPage, type TicketAdminReplyInput, type TicketAdminSummary, type TicketAudit, type TicketCreateInput, type TicketDetail, type TicketFilters, type TicketMessage, type TicketPage, type TicketReplyInput, type TicketSummary, type TicketUpdateInput } from '../support/types.ts';

type Row = Record<string,unknown>;
type Queryable = Pick<PoolClient,'query'>;
const activeStatuses = ['open','in_progress','waiting_customer'];
function version(row: Row,expected: unknown) { if (numeric(row.version) !== ticketVersion(expected)) throw new TicketError('Yêu cầu đã thay đổi. Vui lòng tải lại hội thoại trước khi tiếp tục.',409); }
function identity(id: string) { if (!uuid.test(id)) throw new TicketError('Không tìm thấy yêu cầu hỗ trợ.',404); }
function summary(row: Row): TicketSummary {
  return { id: String(row.id),subject: String(row.subject),status: row.status as TicketSummary['status'],priority: row.priority as TicketSummary['priority'],version: numeric(row.version),createdAt: iso(row.created_at),updatedAt: iso(row.updated_at),lastMessageAt: iso(row.last_message_at),messageCount: numeric(row.message_count),assigneeName: row.assignee_name === null ? null : String(row.assignee_name) };
}
function adminSummary(row: Row): TicketAdminSummary { return { ...summary(row),userId: row.user_id === null ? null : String(row.user_id),customerName: String(row.customer_name || 'Tài khoản đã ẩn danh'),assigneeId: row.assignee_id === null ? null : String(row.assignee_id) }; }
function projection(admin: boolean) {
  return "SELECT t.*,u.name AS customer_name,a.name AS assignee_name,(SELECT count(*) FROM support_ticket_messages m WHERE m.ticket_id=t.id" + (admin ? '' : ' AND NOT m.is_internal') + ') AS message_count FROM support_tickets t LEFT JOIN users u ON u.id=t.user_id LEFT JOIN staff_users a ON a.id=t.assignee_id';
}
function filters(input: TicketFilters = {},admin = false) {
  const data = ticketObject(input); const result: TicketFilters = {};
  if (data.status !== undefined && data.status !== '' && data.status !== 'all') { if (!ticketStatuses.includes(data.status as never)) throw new TicketError('Bộ lọc trạng thái không hợp lệ.'); result.status = data.status as TicketFilters['status']; }
  if (data.priority !== undefined && data.priority !== '' && data.priority !== 'all') { if (!ticketPriorities.includes(data.priority as never)) throw new TicketError('Bộ lọc ưu tiên không hợp lệ.'); result.priority = data.priority as TicketFilters['priority']; }
  if (data.search !== undefined) result.search = ticketText(data.search,0,120,'Từ khóa tìm kiếm');
  if(admin&&data.userId!==undefined){if(typeof data.userId!=='string'||!uuid.test(data.userId))throw new TicketError('Bộ lọc khách hàng không hợp lệ.');result.userId=data.userId;}
  if (admin && data.assigneeId !== undefined) {
    if (data.assigneeId === null || data.assigneeId === 'unassigned') result.assigneeId = null;
    else { if (typeof data.assigneeId !== 'string' || !uuid.test(data.assigneeId)) throw new TicketError('Bộ lọc người xử lý không hợp lệ.'); result.assigneeId = data.assigneeId; }
  }
  return result;
}

/** General customer support threads, separate from paid warranty/refund claims. */
export function createPostgresTicketStore(pool: Pool,options: { clock?: () => number } = {}) {
  const now = () => new Date((options.clock ?? Date.now)());
  async function user(client: Queryable,id: string,mutation = false) {
    if (!uuid.test(id)) throw new TicketError('Vui lòng đăng nhập.',401);
    if (mutation) await postgresLock(client as PoolClient,1_414_021_722,id);
    if (!(await client.query('SELECT id FROM users WHERE id=$1' + (mutation ? ' FOR KEY SHARE' : ''),[id])).rowCount) throw new TicketError('Vui lòng đăng nhập lại.',401);
  }
  async function actor(client: Queryable,id: string): Promise<string | null> {
    if (id === 'bootstrap') return null;
    if (!uuid.test(id)) throw new TicketError('Không có quyền xử lý hỗ trợ.',403);
    const staff = (await client.query("SELECT s.id FROM staff_users s JOIN staff_roles r ON r.id=s.role_id WHERE s.id=$1 AND s.status='active' AND r.status='active' AND r.permissions @> '[\"support.write\"]'::jsonb",[id])).rows[0];
    if (!staff) throw new TicketError('Không có quyền xử lý hỗ trợ.',403); return id;
  }
  async function audit(client: Queryable,id: string,actorId: string,action: string,currentVersion: number,details: Record<string,unknown> = {}) {
    await client.query('INSERT INTO support_ticket_audit(id,ticket_id,actor,action,version,details,created_at) VALUES($1,$2,$3,$4,$5,$6,$7)',[randomUUID(),id,actorId,action,currentVersion,JSON.stringify(details),now()]);
  }
  async function staffConfiguration(client: Queryable) {
    // Staff configuration takes the matching exclusive lock. Concurrent ticket
    // replies share it, keeping permission/assignment checks stable until commit.
    await client.query("SELECT pg_catalog.pg_advisory_xact_lock_shared($1,pg_catalog.hashtext(pg_catalog.current_schema()::text || ':' || $2::text))",[1_414_021_717,'staff-configuration']);
  }
  async function read(client: Queryable,id: string,userId?: string,lock = false): Promise<Row> {
    identity(id); const values = [id,...(userId === undefined ? [] : [userId])];
    const result = (await client.query(projection(userId === undefined) + ' WHERE t.id=$1' + (userId === undefined ? '' : ' AND t.user_id=$2') + (lock ? ' FOR UPDATE OF t' : ''),values)).rows[0];
    if (!result) throw new TicketError('Không tìm thấy yêu cầu hỗ trợ.',404); return result;
  }
  async function detail(client: Queryable,row: Row,admin: false,page?: number,pageSize?: number): Promise<TicketDetail>;
  async function detail(client: Queryable,row: Row,admin: true,page?: number,pageSize?: number): Promise<TicketAdminDetail>;
  async function detail(client: Queryable,row: Row,admin: boolean,page = 1,pageSize = 25): Promise<TicketDetail | TicketAdminDetail> {
    const bounds = postgresBounds(numeric(row.message_count),page,pageSize,100);
    const rows = (await client.query("SELECT m.*,coalesce(u.name,s.name,CASE WHEN m.author_type='staff' THEN 'ThienStore' ELSE 'Khách hàng' END) AS author_name FROM support_ticket_messages m LEFT JOIN users u ON u.id=m.customer_id LEFT JOIN staff_users s ON s.id=m.staff_id WHERE m.ticket_id=$1" + (admin ? '' : ' AND NOT m.is_internal') + ' ORDER BY m.sequence DESC LIMIT $2 OFFSET $3',[row.id,bounds.pageSize,bounds.offset])).rows.reverse();
    const messages: TicketMessage[] = rows.map(item => ({ id: String(item.id),body: String(item.body),authorType: item.author_type as TicketMessage['authorType'],authorName: String(item.author_name),createdAt: iso(item.created_at) }));
    const pagination = { total: numeric(row.message_count),page: bounds.page,pageSize: bounds.pageSize,pageCount: bounds.pageCount };
    if (!admin) return { ...summary(row),messages: { ...pagination,items: messages } };
    const auditRows = (await client.query('SELECT id,actor,action,version,details,created_at FROM support_ticket_audit WHERE ticket_id=$1 ORDER BY sequence DESC LIMIT 100',[row.id])).rows;
    const history: TicketAudit[] = auditRows.map(item => ({ id: String(item.id),actor: String(item.actor),action: String(item.action),version: numeric(item.version),details: item.details as Record<string,unknown>,createdAt: iso(item.created_at) }));
    return { ...adminSummary(row),messages: { ...pagination,items: rows.map((item,index) => ({ ...messages[index],internal: Boolean(item.is_internal) })) as TicketAdminMessage[] },audit: history };
  }
  async function addMessage(client: Queryable,ticketId: string,body: string,userId: string | null,staffId: string | null,internal = false) {
    const id = randomUUID(); await client.query('INSERT INTO support_ticket_messages(id,ticket_id,author_type,customer_id,staff_id,body,is_internal,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[id,ticketId,userId ? 'customer' : 'staff',userId,staffId,body,internal,now()]); return id;
  }
  async function list(client: Queryable,input: TicketFilters,page: number,pageSize: number,userId?: string): Promise<TicketPage<TicketSummary | TicketAdminSummary>> {
    const selected = filters(input,userId === undefined); const clauses: string[] = []; const values: unknown[] = [];
    const equal = (column: string,value: unknown) => { values.push(value); clauses.push(column + '=$' + values.length); };
    if (userId !== undefined) equal('t.user_id',userId);
    else if(selected.userId)equal('t.user_id',selected.userId);
    if (selected.status) equal('t.status',selected.status); if (selected.priority) equal('t.priority',selected.priority);
    if (selected.assigneeId === null) clauses.push('t.assignee_id IS NULL'); else if (selected.assigneeId) equal('t.assignee_id',selected.assigneeId);
    if (selected.search) { values.push(selected.search); clauses.push("position(lower($" + values.length + "::text) in lower(t.subject || ' ' || t.id::text))>0"); }
    const where = clauses.length ? ' WHERE ' + clauses.join(' AND ') : '';
    const total = numeric((await client.query('SELECT count(*) AS total FROM support_tickets t' + where,values)).rows[0].total); const bounds = postgresBounds(total,page,pageSize,100);
    const result = (await client.query(projection(userId === undefined) + where + ' ORDER BY t.updated_at DESC,t.id DESC LIMIT $' + (values.length + 1) + ' OFFSET $' + (values.length + 2),[...values,bounds.pageSize,bounds.offset])).rows;
    return { items: result.map(row => userId === undefined ? adminSummary(row) : summary(row)),total,page: bounds.page,pageSize: bounds.pageSize,pageCount: bounds.pageCount };
  }
  async function customerMutation(id: string,userId: string,input: TicketReplyInput,reopen: boolean): Promise<TicketDetail> {
    const data = ticketObject(input); const body = ticketText(data.body,1,6000,'Nội dung phản hồi'); const expected = ticketVersion(data.expectedVersion);
    return withPostgresTransaction(pool,async client => {
      await user(client,userId,true); const selected = await read(client,id,userId,true); version(selected,expected);
      if (reopen ? selected.status !== 'resolved' : !activeStatuses.includes(String(selected.status))) throw new TicketError(reopen ? 'Chỉ có thể mở lại yêu cầu đã giải quyết; yêu cầu đóng cần tạo hồ sơ mới.' : 'Yêu cầu đã kết thúc. Hãy mở lại khi được phép hoặc tạo yêu cầu mới.',409);
      const messageId = await addMessage(client,id,body,userId,null); const at = now();
      await client.query("UPDATE support_tickets SET status='open',version=version+1,updated_at=$1,last_message_at=$1 WHERE id=$2",[at,id]);
      await audit(client,id,userId,reopen ? 'customer.reopened' : 'customer.replied',expected + 1,{ messageId }); return detail(client,await read(client,id,userId),false);
    });
  }
  return {
    async createTicket(userId: string,input: TicketCreateInput): Promise<TicketDetail> {
      const data = ticketObject(input); const subject = ticketText(data.subject,5,160,'Tiêu đề'); const body = ticketText(data.body,5,6000,'Nội dung');
      return withPostgresTransaction(pool,async client => {
        await user(client,userId,true);
        const active = numeric((await client.query("SELECT count(*) AS count FROM support_tickets WHERE user_id=$1 AND status IN ('open','in_progress','waiting_customer')",[userId])).rows[0].count);
        if (active >= 20) throw new TicketError('Bạn đang có nhiều yêu cầu chờ xử lý. Vui lòng tiếp tục trong hội thoại hiện có.',409);
        const id = randomUUID(); const at = now(); await client.query("INSERT INTO support_tickets(id,user_id,subject,status,priority,version,created_at,updated_at,last_message_at) VALUES($1,$2,$3,'open','normal',1,$4,$4,$4)",[id,userId,subject,at]);
        const messageId = await addMessage(client,id,body,userId,null); await audit(client,id,userId,'created',1,{ messageId }); return detail(client,await read(client,id,userId),false);
      });
    },
    async listCustomerTickets(userId: string,input: TicketFilters = {},page = 1,pageSize = 20): Promise<TicketPage<TicketSummary>> {
      return withPostgresTransaction(pool,async client => { await user(client,userId); return list(client,input,page,pageSize,userId) as Promise<TicketPage<TicketSummary>>; },{ isolation: 'repeatable read',readOnly: true });
    },
    async getCustomerTicket(id: string,userId: string,messagePage = 1,messagePageSize = 25): Promise<TicketDetail> {
      return withPostgresTransaction(pool,async client => { await user(client,userId); return detail(client,await read(client,id,userId),false,messagePage,messagePageSize); },{ isolation: 'repeatable read',readOnly: true });
    },
    replyAsCustomer(id: string,userId: string,input: TicketReplyInput) { return customerMutation(id,userId,input,false); },
    reopenTicket(id: string,userId: string,input: TicketReplyInput) { return customerMutation(id,userId,input,true); },
    async listAdminTickets(input: TicketFilters = {},page = 1,pageSize = 20): Promise<TicketAdminPage> {
      return withPostgresTransaction(pool,async client => {
        const result = await list(client,input,page,pageSize) as TicketPage<TicketAdminSummary>;
        const assignees = (await client.query("SELECT s.id,s.name FROM staff_users s JOIN staff_roles r ON r.id=s.role_id WHERE s.status='active' AND r.status='active' AND r.permissions @> '[\"support.write\"]'::jsonb ORDER BY s.name,s.id LIMIT 100")).rows.map(row => ({ id: String(row.id),name: String(row.name) }));
        const scoped=filters(input,true).userId;
        const counts = (await client.query("SELECT count(*) AS total,count(*) FILTER(WHERE status='open') AS open,count(*) FILTER(WHERE status='in_progress') AS in_progress,count(*) FILTER(WHERE status='resolved') AS resolved,count(*) FILTER(WHERE assignee_id IS NULL) AS unassigned FROM support_tickets"+(scoped?' WHERE user_id=$1':''),scoped?[scoped]:[])).rows[0];
        return { ...result,assignees,summary: { total: numeric(counts.total),open: numeric(counts.open),inProgress: numeric(counts.in_progress),resolved: numeric(counts.resolved),unassigned: numeric(counts.unassigned) } };
      },{ isolation: 'repeatable read',readOnly: true });
    },
    async getAdminTicket(id: string,messagePage = 1,messagePageSize = 25): Promise<TicketAdminDetail> { return withPostgresTransaction(pool,async client => detail(client,await read(client,id),true,messagePage,messagePageSize),{ isolation: 'repeatable read',readOnly: true }); },
    async updateTicket(id: string,input: TicketUpdateInput,actorId: string): Promise<TicketAdminDetail> {
      const data = ticketObject(input); const expected = ticketVersion(data.expectedVersion);
      if (!['status','priority','assigneeId'].some(key => Object.hasOwn(data,key))) throw new TicketError('Chưa có thay đổi cần lưu.');
      if (data.status !== undefined && !ticketStatuses.includes(data.status as never)) throw new TicketError('Trạng thái hỗ trợ không hợp lệ.');
      if (data.priority !== undefined && !ticketPriorities.includes(data.priority as never)) throw new TicketError('Mức ưu tiên không hợp lệ.');
      if (data.assigneeId !== undefined && data.assigneeId !== null && (typeof data.assigneeId !== 'string' || !uuid.test(data.assigneeId))) throw new TicketError('Người xử lý không hợp lệ.');
      return withPostgresTransaction(pool,async client => {
        await staffConfiguration(client); await actor(client,actorId); const selected = await read(client,id,undefined,true); version(selected,expected);
        if (!selected.user_id) throw new TicketError('Yêu cầu đã ẩn danh chỉ được lưu trữ để đối chiếu.',409);
        if (data.assigneeId) await actor(client,String(data.assigneeId));
        const next = { status: data.status ?? selected.status,priority: data.priority ?? selected.priority,assigneeId: Object.hasOwn(data,'assigneeId') ? data.assigneeId : selected.assignee_id };
        if (selected.status === 'closed' && !['closed','open'].includes(String(next.status))) throw new TicketError('Hãy mở lại yêu cầu trước khi chuyển trạng thái xử lý.',409);
        await client.query('UPDATE support_tickets SET status=$1,priority=$2,assignee_id=$3,version=version+1,updated_at=$4 WHERE id=$5',[next.status,next.priority,next.assigneeId,now(),id]);
        await audit(client,id,actorId,'ticket.updated',expected + 1,next); return detail(client,await read(client,id),true);
      });
    },
    async replyAsAdmin(id: string,input: TicketAdminReplyInput,actorId: string): Promise<TicketAdminDetail> {
      const data = ticketObject(input); const body = ticketText(data.body,1,6000,'Nội dung phản hồi'); const expected = ticketVersion(data.expectedVersion);
      if (data.internal !== undefined && typeof data.internal !== 'boolean') throw new TicketError('Loại ghi chú không hợp lệ.'); const internal = data.internal === true;
      return withPostgresTransaction(pool,async client => {
        await staffConfiguration(client); const staffId = await actor(client,actorId); const selected = await read(client,id,undefined,true); version(selected,expected);
        if (!selected.user_id || (!internal && !activeStatuses.includes(String(selected.status)))) throw new TicketError('Hãy mở lại yêu cầu trước khi gửi phản hồi.',409);
        const messageId = await addMessage(client,id,body,null,staffId,internal); const at = now();
        await client.query('UPDATE support_tickets SET status=$1,version=version+1,updated_at=$2,last_message_at=CASE WHEN $3 THEN last_message_at ELSE $2 END WHERE id=$4',[internal ? selected.status : 'waiting_customer',at,internal,id]);
        await audit(client,id,actorId,internal ? 'staff.noted' : 'staff.replied',expected + 1,{ messageId }); return detail(client,await read(client,id),true);
      });
    },
  };
}
export type PostgresTicketStore = ReturnType<typeof createPostgresTicketStore>;
