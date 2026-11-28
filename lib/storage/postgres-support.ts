import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { LegacySupportError, type LegacyRefundInput, type LegacySupportClaim, type LegacySupportDecision, type LegacySupportKind, type LegacySupportStatus } from '../orders/support.ts';
import { withPostgresTransaction } from './postgres.ts';
import { postgresIso as iso, postgresLock, postgresNumber as numeric, postgresUuid as uuid } from './postgres-values.ts';

type Row = Record<string, unknown>;
type Queryable = Pick<PoolClient,'query'>;
const maxFee = 1_000_000_000;
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new LegacySupportError('Dữ liệu hỗ trợ không hợp lệ.');
  return value as Record<string,unknown>;
}
function text(value: unknown, label: string, minimum: number, maximum: number): string {
  if (typeof value !== 'string') throw new LegacySupportError(label + ' không hợp lệ.');
  const result = value.trim();
  if (result.length < minimum || result.length > maximum || result.includes('\u0000')) throw new LegacySupportError(label + ' không hợp lệ.');
  return result;
}
function integer(value: unknown, label: string, maximum = maxFee): number {
  if (!Number.isSafeInteger(value) || Number(value) < 1 || Number(value) > maximum) throw new LegacySupportError(label + ' không hợp lệ.');
  return Number(value);
}
function claim(row: Row): LegacySupportClaim {
  return { id: String(row.id),requestId: String(row.request_id),userId: row.user_id === null ? null : String(row.user_id),
    kind: row.kind as LegacySupportKind,status: row.status as LegacySupportStatus,reason: String(row.reason),note: String(row.note),
    approvedAmount: numeric(row.approved_amount),refundedAmount: numeric(row.refunded_amount),version: numeric(row.version),createdAt: iso(row.created_at),updatedAt: iso(row.updated_at) };
}
async function request(client: Queryable, id: string, locked = false) {
  if (!uuid.test(id)) throw new LegacySupportError('Không tìm thấy yêu cầu.',404);
  const row = (await client.query('SELECT id,user_id,type,warranty,status,fee_amount,payment_status FROM requests WHERE id=$1' + (locked ? ' FOR UPDATE' : ''),[id])).rows[0];
  if (!row) throw new LegacySupportError('Không tìm thấy yêu cầu.',404);
  return { id: String(row.id),userId: row.user_id === null ? null : String(row.user_id),type: String(row.type),warranty: Boolean(row.warranty),status: String(row.status),feeAmount: numeric(row.fee_amount),paymentStatus: String(row.payment_status) };
}
function paid(row: Awaited<ReturnType<typeof request>>) {
  if (row.paymentStatus !== 'confirmed' || row.feeAmount <= 0 || row.feeAmount > maxFee) throw new LegacySupportError('Chỉ xử lý phí của yêu cầu đã xác nhận thanh toán.',409);
}
async function getClaim(client: Queryable, id: string, locked = false): Promise<LegacySupportClaim> {
  if (!uuid.test(id)) throw new LegacySupportError('Không tìm thấy yêu cầu hỗ trợ.',404);
  const row = (await client.query('SELECT * FROM legacy_support_claims WHERE id=$1' + (locked ? ' FOR UPDATE' : ''),[id])).rows[0];
  if (!row) throw new LegacySupportError('Không tìm thấy yêu cầu hỗ trợ.',404);
  return claim(row);
}
function version(row: LegacySupportClaim, expected: number) {
  if (row.version !== expected) throw new LegacySupportError('Yêu cầu đã thay đổi. Vui lòng tải lại trước khi xử lý.',409);
}
async function refunded(client: Queryable, id: string): Promise<number> {
  return numeric((await client.query('SELECT coalesce(sum(amount),0) AS amount FROM legacy_support_refunds WHERE request_id=$1',[id])).rows[0].amount);
}
async function audit(client: PoolClient, selected: LegacySupportClaim, action: string, details: Record<string,string | number>, at: Date) {
  await client.query('INSERT INTO legacy_support_audit(id,claim_id,request_id,action,details,created_at) VALUES($1,$2,$3,$4,$5,$6)',[randomUUID(),selected.id,selected.requestId,action,JSON.stringify(details),at]);
}
function filters(requestId?: string, userId?: string) {
  const clauses: string[] = []; const values: string[] = [];
  for (const [column,value] of [['request_id',requestId],['user_id',userId]]) if (value !== undefined) {
    if (!uuid.test(value)) { clauses.push('false'); continue; }
    values.push(value); clauses.push(column + '=$' + values.length);
  }
  return { where: clauses.length ? ' WHERE ' + clauses.join(' AND ') : '',values };
}

/** Records reviewed service claims and externally performed refunds; no payout API. */
export function createPostgresLegacySupportStore(pool: Pool, options: { clock?: () => number } = {}) {
  const now = () => new Date((options.clock ?? Date.now)());
  async function hasActiveClaims(requestId?: string, userId?: string, client: Queryable = pool): Promise<boolean> {
    const bounds = filters(requestId,userId);
    return Boolean((await client.query('SELECT 1 FROM legacy_support_claims' + bounds.where + (bounds.where ? ' AND ' : ' WHERE ') + "status IN ('open','refund_approved') LIMIT 1",bounds.values)).rowCount);
  }
  return {
    async listClaims(requestId?: string, userId?: string): Promise<LegacySupportClaim[]> {
      const bounds = filters(requestId,userId);
      return (await pool.query('SELECT * FROM legacy_support_claims' + bounds.where + ' ORDER BY created_at DESC,id DESC',bounds.values)).rows.map(claim);
    },
    hasActiveClaims,
    async hasFulfillmentHold(requestId: string): Promise<boolean> {
      return uuid.test(requestId) && Boolean((await pool.query("SELECT 1 FROM legacy_support_claims WHERE request_id=$1 AND (status='refund_approved' OR refunded_amount>0) LIMIT 1",[requestId])).rowCount);
    },
    async hasRecordedRefund(requestId: string): Promise<boolean> {
      return uuid.test(requestId) && Boolean((await pool.query('SELECT 1 FROM legacy_support_refunds WHERE request_id=$1 LIMIT 1',[requestId])).rowCount);
    },
    async createClaim(userId: string, requestId: string, input: { kind: LegacySupportKind; reason: string }): Promise<LegacySupportClaim> {
      const data = object(input); const reason = text(data.reason,'Lý do',8,2000);
      if (data.kind !== 'warranty' && data.kind !== 'refund') throw new LegacySupportError('Loại hỗ trợ không hợp lệ.');
      return withPostgresTransaction(pool,async client => {
        // Match account erasure ordering before locking its owned order.
        if (!uuid.test(userId) || !(await client.query('SELECT id FROM users WHERE id=$1 FOR KEY SHARE',[userId])).rowCount) throw new LegacySupportError('Không tìm thấy yêu cầu.',404);
        const selected = await request(client,requestId,true);
        if (!uuid.test(userId) || !selected.userId || selected.userId !== userId) throw new LegacySupportError('Không tìm thấy yêu cầu.',404);
        paid(selected);
        if (await refunded(client,requestId) >= selected.feeAmount) throw new LegacySupportError('Phí yêu cầu đã được hoàn đủ; không tạo thêm nghĩa vụ hỗ trợ.',409);
        if (data.kind === 'warranty' && (selected.type !== 'order' || !selected.warranty || selected.status !== 'completed')) throw new LegacySupportError('Chỉ tiếp nhận bảo hành đã mua của đơn đặt hộ hoàn tất để kiểm tra thủ công.',409);
        if (await hasActiveClaims(requestId,undefined,client)) throw new LegacySupportError('Yêu cầu đang có một hồ sơ hỗ trợ chưa kết thúc.',409);
        const at = now(); const id = randomUUID();
        const result = claim((await client.query("INSERT INTO legacy_support_claims(id,request_id,user_id,kind,status,reason,note,approved_amount,refunded_amount,version,created_at,updated_at) VALUES($1,$2,$3,$4,'open',$5,'',0,0,1,$6,$6) RETURNING *",[id,requestId,userId,data.kind,reason,at])).rows[0]);
        await audit(client,result,'claim.created',{ version: 1 },at); return result;
      });
    },
    async resolveClaim(id: string, input: LegacySupportDecision): Promise<LegacySupportClaim> {
      const data = object(input); const note = text(data.note,'Ghi chú',0,2000);
      const expected = integer(data.expectedVersion,'Phiên bản',Number.MAX_SAFE_INTEGER);
      if (!['resolve','reject','approve_refund'].includes(String(data.action))) throw new LegacySupportError('Thao tác hỗ trợ không hợp lệ.');
      const amount = data.action === 'approve_refund' ? integer(data.amount,'Số tiền duyệt') : 0;
      return withPostgresTransaction(pool,async client => {
        const initial = await getClaim(client,id); const owner = await request(client,initial.requestId,true);
        const selected = await getClaim(client,id,true); version(selected,expected);
        if (selected.status !== 'open') throw new LegacySupportError('Hồ sơ không còn ở trạng thái chờ xem xét.',409);
        let next: LegacySupportStatus = data.action === 'reject' ? 'rejected' : 'resolved';
        if (data.action === 'resolve' && selected.kind !== 'warranty') throw new LegacySupportError('Hồ sơ hoàn tiền cần được từ chối hoặc duyệt hoàn rõ ràng.',409);
        if (data.action === 'approve_refund') {
          if (selected.kind !== 'refund') throw new LegacySupportError('Chỉ duyệt tiền cho hồ sơ hoàn tiền.',409);
          paid(owner);
          const outstanding = numeric((await client.query("SELECT coalesce(sum(approved_amount-refunded_amount),0) AS amount FROM legacy_support_claims WHERE request_id=$1 AND status='refund_approved' AND id<>$2",[owner.id,id])).rows[0].amount);
          if (await refunded(client,owner.id) + outstanding + amount > owner.feeAmount) throw new LegacySupportError('Tổng tiền hoàn và phần đã duyệt vượt phí yêu cầu.',409);
          if (owner.status !== 'completed' && amount !== owner.feeAmount) throw new LegacySupportError('Yêu cầu chưa giao chỉ được duyệt hoàn toàn bộ phí.',409);
          next = 'refund_approved';
        }
        const at = now();
        const result = claim((await client.query('UPDATE legacy_support_claims SET status=$1,note=$2,approved_amount=$3,version=version+1,updated_at=$4 WHERE id=$5 RETURNING *',[next,note,amount,at,id])).rows[0]);
        await audit(client,result,'claim.' + next,{ version: result.version,approvedAmount: amount },at); return result;
      });
    },
    async recordRefund(id: string, input: LegacyRefundInput): Promise<LegacySupportClaim> {
      const data = object(input); const reference = text(data.reference,'Mã đối soát hoàn tiền',1,128);
      const amount = integer(data.amount,'Số tiền hoàn'); const expected = integer(data.expectedVersion,'Phiên bản',Number.MAX_SAFE_INTEGER);
      return withPostgresTransaction(pool,async client => {
        await postgresLock(client,1_414_021_718,reference);
        const initial = await getClaim(client,id); const owner = await request(client,initial.requestId,true);
        const selected = await getClaim(client,id,true);
        const prior = (await client.query('SELECT domain,legacy_claim_id FROM refund_reference_registry WHERE reference=$1',[reference])).rows[0];
        if (prior) {
          const ledger = (await client.query('SELECT amount FROM legacy_support_refunds WHERE reference=$1 AND claim_id=$2',[reference,id])).rows[0];
          if (prior.domain !== 'legacy' || prior.legacy_claim_id !== id || !ledger || numeric(ledger.amount) !== amount) throw new LegacySupportError('Mã đối soát đã dùng cho lần hoàn tiền khác.',409);
          return selected;
        }
        version(selected,expected);
        if (selected.kind !== 'refund' || selected.status !== 'refund_approved') throw new LegacySupportError('Hồ sơ chưa được duyệt hoàn tiền.',409);
        paid(owner);
        const nextAmount = selected.refundedAmount + amount; const actualTotal = await refunded(client,owner.id) + amount;
        if (nextAmount > selected.approvedAmount || actualTotal > owner.feeAmount) throw new LegacySupportError('Số tiền hoàn vượt phần được duyệt hoặc phí yêu cầu.',409);
        const at = now();
        await client.query("INSERT INTO refund_reference_registry(reference,domain,legacy_claim_id,created_at) VALUES($1,'legacy',$2,$3)",[reference,id,at]);
        await client.query('INSERT INTO legacy_support_refunds(id,claim_id,request_id,reference,amount,created_at) VALUES($1,$2,$3,$4,$5,$6)',[randomUUID(),id,owner.id,reference,amount,at]);
        const result = claim((await client.query('UPDATE legacy_support_claims SET refunded_amount=$1,status=$2,version=version+1,updated_at=$3 WHERE id=$4 RETURNING *',[nextAmount,nextAmount === selected.approvedAmount ? 'refunded' : 'refund_approved',at,id])).rows[0]);
        await audit(client,result,'refund.recorded',{ version: result.version,amount,reference },at);
        const shipment = (await client.query('SELECT status FROM request_shipments WHERE request_id=$1',[owner.id])).rows[0];
        if (actualTotal === owner.feeAmount && !['completed','cancelled'].includes(owner.status) && !['shipped','delivered','returned'].includes(shipment?.status ?? '')) {
          if (owner.type === 'account' && (await client.query('SELECT 1 FROM delivered_accounts WHERE request_id=$1',[owner.id])).rowCount) await client.query("UPDATE account_inventory SET status='retired',updated_at=$1 WHERE request_id=$2 AND status='reserved'",[at,owner.id]);
          const held = (await client.query("SELECT kind,resource,quantity FROM request_reservations WHERE request_id=$1 AND state='reserved' FOR UPDATE",[owner.id])).rows[0];
          if (held) {
            if (held.kind === 'voucher') {
              const changed = await client.query('UPDATE voucher_inventory SET reserved_count=reserved_count-$1,updated_at=$2 WHERE voucher=$3 AND tracked AND reserved_count>=$1',[held.quantity,at,held.resource]);
              if (changed.rowCount !== 1) throw new LegacySupportError('Tồn voucher không khớp; cần đối soát.',409);
            } else await client.query("UPDATE account_inventory SET status='available',request_id=NULL,updated_at=$1 WHERE request_id=$2 AND status='reserved'",[at,owner.id]);
            await client.query("UPDATE request_reservations SET state='released' WHERE request_id=$1 AND state='reserved'",[owner.id]);
          }
          await client.query("UPDATE requests SET status='cancelled',updated_at=$1 WHERE id=$2",[at,owner.id]);
        }
        return result;
      });
    },
  };
}

export type PostgresLegacySupportStore = ReturnType<typeof createPostgresLegacySupportStore>;
