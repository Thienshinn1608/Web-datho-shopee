import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { parsePrivacyRequest, type PrivacyRequestRecord, type PrivacyRequestStatus, type PrivacyRequestType } from '../privacy/privacy.ts';
import { withPostgresTransaction } from './postgres.ts';
import { eraseReferralOwner } from './postgres-referrals.ts';
import { postgresBounds, postgresIso as iso, postgresLock, postgresNumber as numeric, postgresUuid as uuid } from './postgres-values.ts';

type Queryable = Pick<PoolClient,'query'>;
function record(row: Record<string,unknown>): PrivacyRequestRecord {
  return { id: String(row.id),userId: row.user_id === null ? null : String(row.user_id),requestId: row.request_id === null ? null : String(row.request_id),
    phone: String(row.phone),type: row.type as PrivacyRequestType,message: String(row.message),status: row.status as PrivacyRequestStatus,
    internalNote: String(row.internal_note),createdAt: iso(row.created_at),updatedAt: iso(row.updated_at) };
}
async function get(client: Queryable, id: string, locked = false): Promise<PrivacyRequestRecord | null> {
  if (!uuid.test(id)) return null;
  const row = (await client.query('SELECT * FROM privacy_requests WHERE id=$1' + (locked ? ' FOR UPDATE' : ''),[id])).rows[0];
  return row ? record(row) : null;
}

/** Erases customer text and secrets while retaining financial/identity history. */
export function createPostgresPrivacyStore(pool: Pool, options: { clock?: () => number } = {}) {
  const now = () => new Date((options.clock ?? Date.now)());
  return {
    async createPrivacyRequest(input: { type: PrivacyRequestType; userId?: string; requestId?: string; phone: string; message: string }): Promise<PrivacyRequestRecord> {
      const parsed = parsePrivacyRequest(input);
      if ((!input.userId && !input.requestId) || (input.userId && !uuid.test(input.userId)) || (input.requestId && !uuid.test(input.requestId))) throw new Error('Phạm vi yêu cầu quyền dữ liệu không hợp lệ.');
      return withPostgresTransaction(pool,async client => {
        if (input.userId && !(await client.query('SELECT 1 FROM users WHERE id=$1 FOR KEY SHARE',[input.userId])).rowCount) throw new Error('Không tìm thấy tài khoản.');
        if (input.requestId) {
          const target = (await client.query('SELECT user_id,phone FROM requests WHERE id=$1 FOR KEY SHARE',[input.requestId])).rows[0];
          if (!target || (input.userId ? target.user_id !== input.userId : !parsed.phone || target.phone !== parsed.phone)) throw new Error('Không tìm thấy yêu cầu khớp với thông tin đã nhập.');
        }
        const at = now();
        return record((await client.query("INSERT INTO privacy_requests(id,user_id,request_id,phone,type,message,status,internal_note,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,'new','',$7,$7) RETURNING *",[randomUUID(),input.userId ?? null,input.requestId ?? null,parsed.phone,parsed.type,parsed.message,at])).rows[0]);
      });
    },
    getPrivacyRequest(id: string) { return get(pool,id); },
    async listPrivacyRequestsPage(page = 1, pageSize = 20) {
      return withPostgresTransaction(pool,async client => {
        const total = numeric((await client.query('SELECT count(*) AS total FROM privacy_requests')).rows[0].total);
        const bounds = postgresBounds(total,page,pageSize);
        const items = (await client.query('SELECT * FROM privacy_requests ORDER BY created_at DESC,id DESC LIMIT $1 OFFSET $2',[bounds.pageSize,bounds.offset])).rows.map(record);
        return { items,total,page: bounds.page,pageSize: bounds.pageSize,pageCount: bounds.pageCount };
      },{ isolation: 'repeatable read',readOnly: true });
    },
    async updatePrivacyRequest(id: string, status: PrivacyRequestStatus, internalNote: string, erase = false): Promise<PrivacyRequestRecord | null> {
      if (!['new','processing','completed','rejected'].includes(status) || typeof internalNote !== 'string' || internalNote.length > 10_000 || internalNote.includes('\u0000') || typeof erase !== 'boolean') throw new Error('Cập nhật quyền dữ liệu không hợp lệ.');
      return withPostgresTransaction(pool,async client => {
        // Privacy requests can overlap account and order scopes. Serialize the
        // infrequent administrative mutations before taking their row locks.
        await postgresLock(client,1_414_021_719,'privacy-erasure');
        const selected = await get(client,id,true); if (!selected) return null;
        if (selected.type === 'deletion' && status === 'completed' && !erase) throw new Error('Phải xóa hoặc ẩn danh dữ liệu trước khi hoàn tất yêu cầu xóa.');
        if (erase && (selected.type !== 'deletion' || status !== 'completed')) throw new Error('Chỉ có thể xóa dữ liệu khi hoàn tất yêu cầu xóa.');
        const at = now();
        if (erase) {
          let requestIds: string[] = [];
          if (selected.userId) {
            const initial = (await client.query('SELECT email FROM users WHERE id=$1',[selected.userId])).rows[0];
            // Match OTP lock ordering: email advisory lock, then identity row.
            if (initial?.email) await postgresLock(client,1_414_021_714,initial.email);
            await client.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[selected.userId]);
            const obligations = await client.query("SELECT 1 FROM commerce_orders WHERE user_id=$1 AND status IN ('pending_payment','paid') UNION ALL SELECT 1 FROM commerce_claims WHERE user_id=$1 AND status IN ('open','refund_approved') UNION ALL SELECT 1 FROM commerce_subscriptions WHERE user_id=$1 AND ends_at>$2 UNION ALL SELECT 1 FROM legacy_support_claims WHERE user_id=$1 AND status IN ('open','refund_approved') UNION ALL SELECT 1 FROM support_tickets WHERE user_id=$1 AND status IN ('open','in_progress','waiting_customer') LIMIT 1",[selected.userId,at]);
            if (obligations.rowCount) throw new Error('Chưa thể xóa khi còn đơn hàng, hỗ trợ hoặc thuê bao đang xử lý.');
            const requests = (await client.query('SELECT id,status FROM requests WHERE user_id=$1 ORDER BY id FOR UPDATE',[selected.userId])).rows;
            if (requests.some(row => ['new','processing'].includes(row.status))) throw new Error('Chưa thể xóa khi còn yêu cầu đang xử lý.');
            requestIds = requests.map(row => String(row.id));
          } else if (selected.requestId) {
            const target = (await client.query('SELECT id,status FROM requests WHERE id=$1 FOR UPDATE',[selected.requestId])).rows[0];
            if (target && ['new','processing'].includes(target.status)) throw new Error('Chưa thể xóa khi yêu cầu đang xử lý.');
            if (target) requestIds = [String(target.id)];
          }
          if (requestIds.length) {
            if ((await client.query("SELECT 1 FROM legacy_support_claims WHERE request_id=ANY($1::uuid[]) AND status IN ('open','refund_approved') LIMIT 1",[requestIds])).rowCount) throw new Error('Chưa thể xóa khi còn hỗ trợ đang xử lý.');
            // Credential digests and ownership tombstones survive erasure.
            await client.query("UPDATE account_inventory SET encrypted='',status='retired',updated_at=$1 WHERE request_id=ANY($2::uuid[])",[at,requestIds]);
            await client.query('DELETE FROM submission_keys WHERE request_id=ANY($1::uuid[])',[requestIds]);
            await client.query('DELETE FROM delivered_accounts WHERE request_id=ANY($1::uuid[])',[requestIds]);
            await client.query("UPDATE legacy_support_claims SET user_id=NULL,reason='',note='' WHERE request_id=ANY($1::uuid[])",[requestIds]);
            await client.query("UPDATE privacy_requests SET user_id=NULL,request_id=NULL,phone='',message='' WHERE request_id=ANY($1::uuid[])",[requestIds]);
            await client.query("UPDATE request_shipments SET carrier='',tracking_number='' WHERE request_id=ANY($1::uuid[])",[requestIds]);
            await client.query('DELETE FROM request_shipment_events WHERE request_id=ANY($1::uuid[])',[requestIds]);
            await client.query("UPDATE sepay_transactions SET payload='{}'::jsonb WHERE request_id=ANY($1::uuid[])",[requestIds]);
            await client.query("UPDATE requests SET user_id=NULL,name='',phone='',email='',address='',note='',product_url='',product_details='',internal_note='',privacy_consent_version='',privacy_consented_at=NULL WHERE id=ANY($1::uuid[])",[requestIds]);
          }
          if (selected.userId) {
            await client.query("UPDATE privacy_requests SET user_id=NULL,request_id=NULL,phone='',message='' WHERE user_id=$1",[selected.userId]);
            const user = (await client.query('SELECT email FROM users WHERE id=$1',[selected.userId])).rows[0];
            if (user?.email) {
              await client.query('DELETE FROM password_resets WHERE email=$1',[user.email]);
              await client.query('DELETE FROM pending_registrations WHERE email=$1',[user.email]);
            }
            await client.query("UPDATE commerce_inventory SET encrypted='',status='retired' WHERE item_id IN (SELECT i.id FROM commerce_order_items i JOIN commerce_orders o ON o.id=i.order_id WHERE o.user_id=$1)",[selected.userId]);
            await client.query('DELETE FROM commerce_deliveries WHERE item_id IN (SELECT i.id FROM commerce_order_items i JOIN commerce_orders o ON o.id=i.order_id WHERE o.user_id=$1)',[selected.userId]);
            await client.query("UPDATE commerce_claims SET reason='',note='' WHERE user_id=$1",[selected.userId]);
            await client.query("UPDATE commerce_payments SET payload='{}'::jsonb WHERE order_id IN (SELECT id FROM commerce_orders WHERE user_id=$1)",[selected.userId]);
            await eraseReferralOwner(client,selected.userId,at);
            await client.query('DELETE FROM users WHERE id=$1',[selected.userId]);
          } else if (selected.requestId) await client.query("UPDATE privacy_requests SET user_id=NULL,request_id=NULL,phone='',message='' WHERE request_id=$1",[selected.requestId]);
          await client.query("UPDATE privacy_requests SET user_id=NULL,request_id=NULL,phone='',message='',status=$1,internal_note=$2,updated_at=$3 WHERE id=$4",[status,internalNote,at,id]);
        } else {
          const resolved = ['completed','rejected'].includes(status);
          await client.query('UPDATE privacy_requests SET user_id=$1,request_id=$2,phone=$3,message=$4,status=$5,internal_note=$6,updated_at=$7 WHERE id=$8',[resolved ? null : selected.userId,resolved ? null : selected.requestId,resolved ? '' : selected.phone,resolved ? '' : selected.message,status,internalNote,at,id]);
        }
        return get(client,id);
      });
    },
  };
}

export type PostgresPrivacyStore = ReturnType<typeof createPostgresPrivacyStore>;
