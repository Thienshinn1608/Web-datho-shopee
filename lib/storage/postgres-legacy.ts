import { createHmac, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { decryptAccounts, encryptAccounts, type DeliveredAccount } from '../orders/account-delivery.ts';
import { accountFee, accountPlans, isIdempotencyKey, isVoucherCode, orderFee, parseRequest, voucherWarrantyFee, type VoucherStock, type PaymentStatus, type RequestInput, type RequestRecord, type Status } from '../orders/requests.ts';
import { isLegacySalesFingerprintApproved, LegacySalesPolicyError, reviewLegacySales, type LegacySalesConfiguration } from '../orders/sales-policy.ts';
import { ShippingError, validateShipmentUpdate, type RequestShipment, type ShipmentUpdateInput } from '../orders/shipping.ts';
import { IdempotencyConflictError, InventoryUnavailableError } from './errors.ts';
import { withPostgresTransaction } from './postgres.ts';
import {CommerceError} from '../commerce/types.ts';
import {currentAuditActor} from '../admin/audit-context.ts';

type Row = Record<string, unknown>;
type Queryable = Pick<PoolClient,'query'>;
type Unit = { id: string; encrypted: string; payload_digest: string; status: string; request_id: string | null };
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const iso = (value: unknown) => value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString();
const numeric = (value: unknown) => {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 0) throw new Error('Giá trị dữ liệu vượt giới hạn hỗ trợ.');
  return number;
};
function record(row: Row): RequestRecord {
  return {
    id: String(row.id),type: row.type as RequestInput['type'],accountPlan: String(row.account_plan),
    productUrl: String(row.product_url),productDetails: String(row.product_details),voucher: String(row.voucher),warranty: Boolean(row.warranty),
    quantity: numeric(row.quantity),name: String(row.name),phone: String(row.phone),email: String(row.email),address: String(row.address),note: String(row.note),
    status: row.status as Status,internalNote: String(row.internal_note),feeAmount: numeric(row.fee_amount),paymentStatus: row.payment_status as PaymentStatus,
    privacyConsentVersion: String(row.privacy_consent_version),privacyConsentedAt: row.privacy_consented_at ? iso(row.privacy_consented_at) : '',
    salesReviewFingerprint: String(row.sales_review_fingerprint),userId: row.user_id === null ? null : String(row.user_id),createdAt: iso(row.created_at),updatedAt: iso(row.updated_at),
  };
}
function secret(): string {
  const key = process.env.SESSION_SECRET ?? '';
  if (key.length < 32) throw new Error('SESSION_SECRET must contain at least 32 characters');
  return key;
}
function digest(account: DeliveredAccount): string {
  return createHmac('sha256',secret()).update('legacy-inventory:').update(JSON.stringify([account.email.trim().toLowerCase(),account.password])).digest('hex');
}
function checkedAccounts(accounts: DeliveredAccount[], maximum = 100): DeliveredAccount[] {
  if (!Array.isArray(accounts) || accounts.length < 1 || accounts.length > maximum) throw new InventoryUnavailableError('Số lượng tài khoản không hợp lệ.');
  return accounts.map(account => {
    if (!account || typeof account.email !== 'string' || !/^[^\s@|]+@[^\s@|]+\.[^\s@|]+$/.test(account.email.trim()) || account.email.length > 254 || typeof account.password !== 'string' || !account.password || account.password.length > 200) {
      throw new InventoryUnavailableError('Thông tin tài khoản không hợp lệ.');
    }
    return { email: account.email.trim(),password: account.password };
  });
}
async function lock(client: PoolClient, namespace: number, key: string): Promise<void> {
  await client.query("SELECT pg_catalog.pg_advisory_xact_lock($1,pg_catalog.hashtext(pg_catalog.current_schema()::text || ':' || $2::text))",[namespace,key]);
}
async function readRequest(client: Queryable, id: string, forUpdate = false): Promise<RequestRecord | null> {
  if (!uuid.test(id)) return null;
  const result = await client.query('SELECT * FROM requests WHERE id=$1' + (forUpdate ? ' FOR UPDATE' : ''),[id]);
  return result.rows[0] ? record(result.rows[0]) : null;
}

/** PostgreSQL request/inventory domain; composition and runtime choice are explicit. */
export function createPostgresLegacyStore(pool: Pool, options: { clock?: () => number; salesConfiguration?: () => LegacySalesConfiguration } = {}) {
  const clock = options.clock ?? Date.now;
  const now = () => new Date(clock());
  async function uniqueRequestId(client: PoolClient): Promise<string> {
    for (let attempt = 0; attempt < 20; attempt++) {
      const id = randomUUID(); const code = 'DATHO' + id.replaceAll('-','').slice(0,12).toUpperCase();
      await lock(client,1_414_021_721,code);
      if (!(await client.query('SELECT 1 FROM payment_code_registry WHERE code=$1',[code])).rowCount) return id;
    }
    throw new InventoryUnavailableError('Chưa tạo được mã thanh toán duy nhất. Vui lòng thử lại.');
  }
  const sales = options.salesConfiguration ?? (() => ({ paymentSandbox: process.env.PAYMENT_SANDBOX,approvedSalesFingerprint: process.env.LEGACY_APPROVED_SALES_FINGERPRINT }));
  const approved = (request: RequestRecord) => request.paymentStatus === 'confirmed' || isLegacySalesFingerprintApproved(request.salesReviewFingerprint,sales());
  async function assertRecoverable(client: Queryable): Promise<void> {
    if ((await client.query("SELECT 1 FROM legacy_credential_quarantines WHERE digest='' LIMIT 1")).rowCount) throw new InventoryUnavailableError('Có tài khoản cũ không thể xác minh định danh; cần đối soát trước khi giao hoặc nhập kho.');
  }
  async function quarantined(client: Queryable, requestId: string): Promise<boolean> {
    return Boolean((await client.query('SELECT 1 FROM legacy_voucher_candidates c JOIN legacy_voucher_quarantines q ON q.voucher=c.voucher WHERE c.request_id=$1 AND q.resolved_at IS NULL',[requestId])).rowCount);
  }
  async function fulfillmentHold(client: Queryable, requestId: string): Promise<boolean> {
    return Boolean((await client.query("SELECT 1 FROM legacy_support_claims WHERE request_id=$1 AND (status='refund_approved' OR refunded_amount>0) LIMIT 1",[requestId])).rowCount);
  }
  async function heldUnits(client: PoolClient, requestId: string): Promise<Unit[]> {
    return (await client.query<Unit>("SELECT id,encrypted,payload_digest,status,request_id FROM account_inventory WHERE request_id=$1 AND status='reserved' ORDER BY created_at,id FOR UPDATE",[requestId])).rows;
  }
  async function unitUsable(client: Queryable, unit: Unit): Promise<boolean> {
    const result = await client.query('SELECT 1 FROM legacy_credential_registry c WHERE c.digest=$1 AND c.inventory_id=$2 AND NOT c.quarantined AND (c.request_id IS NULL OR c.request_id=$3) AND NOT EXISTS (' +
      "SELECT 1 FROM legacy_credential_quarantines q WHERE q.digest=$1 OR (q.source_kind='inventory' AND q.source_id=$2::text))",[unit.payload_digest,unit.id,unit.request_id]);
    return Boolean(result.rowCount);
  }
  async function reservedAccounts(client: PoolClient, requestId: string): Promise<DeliveredAccount[]> {
    await assertRecoverable(client);
    const units = await heldUnits(client,requestId); const accounts: DeliveredAccount[] = [];
    for (const unit of units) {
      if (!await unitUsable(client,unit)) throw new InventoryUnavailableError('Tài khoản giữ chỗ chưa xác minh định danh; cần đối soát.');
      try {
        const values = checkedAccounts(decryptAccounts(unit.encrypted),1);
        if (values.length !== 1 || digest(values[0]) !== unit.payload_digest) throw new Error('Identity mismatch');
        accounts.push(values[0]);
      } catch { throw new InventoryUnavailableError('Thông tin tài khoản giữ chỗ không khớp định danh.'); }
    }
    return accounts;
  }
  async function registerDelivery(client: PoolClient, requestId: string, rawAccounts: DeliveredAccount[]): Promise<void> {
    await assertRecoverable(client);
    const accounts = checkedAccounts(rawAccounts,20); const identities = accounts.map(digest);
    if (new Set(identities).size !== identities.length) throw new InventoryUnavailableError('Tài khoản bị trùng trong lần giao.');
    const units = await heldUnits(client,requestId);
    for (const unit of units) {
      if (!await unitUsable(client,unit) || !identities.includes(unit.payload_digest)) throw new InventoryUnavailableError('Phải giao đúng và đủ tài khoản đang giữ chỗ của đơn.');
    }
    for (const identity of [...identities].sort()) await lock(client,1_414_021_715,identity);
    for (const identity of identities) {
      const previous = (await client.query<{ inventory_id: string | null; request_id: string | null; quarantined: boolean }>('SELECT inventory_id,request_id,quarantined FROM legacy_credential_registry WHERE digest=$1 FOR UPDATE',[identity])).rows[0];
      if (previous) {
        if (previous.quarantined || (previous.request_id !== null && previous.request_id !== requestId)) throw new InventoryUnavailableError('Tài khoản đã được giao hoặc bị khóa bởi đơn khác.');
        if (previous.inventory_id) {
          const unit = (await client.query<Unit>('SELECT id,encrypted,payload_digest,status,request_id FROM account_inventory WHERE id=$1',[previous.inventory_id])).rows[0];
          if (!unit || unit.request_id !== requestId || !['reserved','sold'].includes(unit.status) || !await unitUsable(client,unit)) throw new InventoryUnavailableError('Tài khoản đang được giữ hoặc đã dùng cho đơn khác.');
          try {
            const payload = checkedAccounts(decryptAccounts(unit.encrypted),1);
            if (payload.length !== 1 || digest(payload[0]) !== identity) throw new Error('Identity mismatch');
          } catch { throw new InventoryUnavailableError('Thông tin tài khoản không khớp định danh.'); }
        } else if (previous.request_id !== requestId) throw new InventoryUnavailableError('Tài khoản đã được dùng trong một lần giao khác.');
        await client.query('UPDATE legacy_credential_registry SET request_id=$1 WHERE digest=$2',[requestId,identity]);
      } else await client.query('INSERT INTO legacy_credential_registry(digest,request_id) VALUES($1,$2)',[identity,requestId]);
    }
  }
  async function reserve(client: PoolClient, request: RequestRecord): Promise<void> {
    if (request.type === 'order') {
      const stock = (await client.query<{ tracked: boolean; stock_count: number; reserved_count: number }>('SELECT tracked,stock_count,reserved_count FROM voucher_inventory WHERE voucher=$1 FOR UPDATE',[request.voucher])).rows[0];
      if (!stock) throw new InventoryUnavailableError('Voucher chưa được cấu hình.');
      if (!stock.tracked) return;
      if (stock.stock_count <= stock.reserved_count) throw new InventoryUnavailableError('Voucher hiện đã hết mã.');
      await client.query('UPDATE voucher_inventory SET reserved_count=reserved_count+1,updated_at=$1 WHERE voucher=$2',[now(),request.voucher]);
      await client.query("INSERT INTO request_reservations(request_id,kind,resource,quantity,state,expires_at) VALUES($1,'voucher',$2,1,'reserved',$3)",[request.id,request.voucher,new Date(clock() + 30 * 60_000)]);
      return;
    }
    await assertRecoverable(client);
    const total = numeric((await client.query('SELECT count(*) AS count FROM account_inventory WHERE plan=$1',[request.accountPlan])).rows[0].count);
    if (!total) return; // Existing manual-fulfillment service when no managed stock exists.
    const units = await client.query<Unit>("SELECT a.id,a.encrypted,a.payload_digest,a.status,a.request_id FROM account_inventory a JOIN legacy_credential_registry c ON c.digest=a.payload_digest AND c.inventory_id=a.id AND NOT c.quarantined AND c.request_id IS NULL " +
      "WHERE a.plan=$1 AND a.status='available' AND a.request_id IS NULL AND NOT EXISTS(SELECT 1 FROM legacy_credential_quarantines q WHERE q.digest=a.payload_digest OR q.digest='' OR (q.source_kind='inventory' AND q.source_id=a.id::text)) ORDER BY a.created_at,a.id LIMIT $2 FOR UPDATE OF a,c SKIP LOCKED",[request.accountPlan,request.quantity]);
    if (units.rows.length !== request.quantity) throw new InventoryUnavailableError('Gói tài khoản không đủ tồn kho khả dụng.');
    for (const unit of units.rows) await client.query("UPDATE account_inventory SET status='reserved',request_id=$1,updated_at=$2 WHERE id=$3",[request.id,now(),unit.id]);
    await client.query("INSERT INTO request_reservations(request_id,kind,resource,quantity,state,expires_at) VALUES($1,'account',$2,$3,'reserved',$4)",[request.id,request.accountPlan,request.quantity,new Date(clock() + 30 * 60_000)]);
  }
  async function release(client: PoolClient, request: RequestRecord): Promise<void> {
    const held = (await client.query<{ kind: string; resource: string; quantity: number }>("SELECT kind,resource,quantity FROM request_reservations WHERE request_id=$1 AND state='reserved' FOR UPDATE",[request.id])).rows[0];
    if (!held) return;
    if (held.kind === 'voucher') {
      const changed = await client.query('UPDATE voucher_inventory SET reserved_count=reserved_count-$1,updated_at=$2 WHERE voucher=$3 AND tracked AND reserved_count>=$1',[held.quantity,now(),held.resource]);
      if (changed.rowCount !== 1) throw new InventoryUnavailableError('Tồn voucher không khớp giữ chỗ; cần đối soát.');
    } else await client.query("UPDATE account_inventory SET status='available',request_id=NULL,updated_at=$1 WHERE request_id=$2 AND status='reserved'",[now(),request.id]);
    await client.query("UPDATE request_reservations SET state='released' WHERE request_id=$1 AND state='reserved'",[request.id]);
  }
  async function consumeVoucher(client: PoolClient, request: RequestRecord): Promise<void> {
    if (request.type !== 'order') return;
    const held = (await client.query<{ resource: string; quantity: number }>("SELECT resource,quantity FROM request_reservations WHERE request_id=$1 AND kind='voucher' AND state='reserved' FOR UPDATE",[request.id])).rows[0];
    if (!held) return;
    if (held.resource !== request.voucher) throw new InventoryUnavailableError('Giữ chỗ không khớp voucher của đơn.');
    const changed = await client.query('UPDATE voucher_inventory SET stock_count=stock_count-$1,reserved_count=reserved_count-$1,updated_at=$2 WHERE voucher=$3 AND stock_count>=$1 AND reserved_count>=$1',[held.quantity,now(),held.resource]);
    if (changed.rowCount !== 1) throw new InventoryUnavailableError('Tồn voucher không khớp giữ chỗ; cần đối soát.');
    await client.query("UPDATE request_reservations SET state='consumed' WHERE request_id=$1",[request.id]);
  }
  async function expireInside(client: PoolClient, at = clock()): Promise<number> {
    const expired = await client.query("SELECT r.* FROM requests r JOIN request_reservations h ON h.request_id=r.id WHERE h.state='reserved' AND h.expires_at<=$1 AND r.payment_status='pending' AND r.status IN ('new','processing') ORDER BY r.voucher,r.id LIMIT 500 FOR UPDATE OF r SKIP LOCKED",[new Date(at)]);
    for (const row of expired.rows) {
      const request = record(row); await release(client,request);
      await client.query("UPDATE requests SET status='cancelled',internal_note=internal_note || $1,updated_at=$2 WHERE id=$3",['\nHết thời gian giữ chỗ thanh toán.',new Date(at),request.id]);
    }
    return expired.rows.length;
  }
  async function voucherInventory(client: Queryable = pool): Promise<VoucherStock[]> {
    const rows = (await client.query('SELECT voucher,tracked,stock_count,reserved_count,service_fee,configuration_version,deleted_at FROM voucher_inventory')).rows;
    return rows.map(row => ({voucher:String(row.voucher),tracked:Boolean(row.tracked),stockCount:numeric(row.stock_count),reservedCount:numeric(row.reserved_count),availableCount:row.tracked?numeric(row.stock_count)-numeric(row.reserved_count):null,serviceFee:numeric(row.service_fee),version:numeric(row.configuration_version),deleted:Boolean(row.deleted_at)}))
      .sort((a,b) => a.voucher.localeCompare(b.voucher,'en',{numeric:true}));
  }
  async function accountInventory(client: Queryable = pool) {
    const rows = (await client.query("SELECT a.plan,count(*) AS total_count,count(*) FILTER(WHERE a.status='reserved') AS reserved_count,count(*) FILTER(WHERE a.status='sold') AS sold_count," +
      "count(*) FILTER(WHERE a.status='available' AND a.request_id IS NULL AND EXISTS(SELECT 1 FROM legacy_credential_registry c WHERE c.digest=a.payload_digest AND c.inventory_id=a.id AND c.request_id IS NULL AND NOT c.quarantined) AND NOT EXISTS(SELECT 1 FROM legacy_credential_quarantines q WHERE q.digest='' OR q.digest=a.payload_digest OR (q.source_kind='inventory' AND q.source_id=a.id::text))) AS available_count FROM account_inventory a GROUP BY a.plan")).rows;
    return accountPlans.map(plan => {
      const row = rows.find(item => item.plan === plan.value);
      return { ...plan,totalCount: numeric(row?.total_count ?? 0),availableCount: numeric(row?.available_count ?? 0),reservedCount: numeric(row?.reserved_count ?? 0),soldCount: numeric(row?.sold_count ?? 0),managed: numeric(row?.total_count ?? 0) > 0 };
    });
  }
  async function saveDelivery(client: PoolClient, request: RequestRecord, accounts: DeliveredAccount[]): Promise<void> {
    if (request.type !== 'account' || accounts.length !== request.quantity || ['cancelled','completed'].includes(request.status) || (request.feeAmount > 0 && request.paymentStatus !== 'confirmed')) throw new Error('Chỉ giao đủ tài khoản cho đơn hợp lệ đã thanh toán.');
    if (await fulfillmentHold(client,request.id)) throw new Error('Đơn đã được duyệt hoặc ghi nhận hoàn phí; không thể bàn giao thêm.');
    await registerDelivery(client,request.id,accounts);
    await client.query('INSERT INTO delivered_accounts(request_id,encrypted) VALUES($1,$2) ON CONFLICT(request_id) DO UPDATE SET encrypted=excluded.encrypted',[request.id,encryptAccounts(accounts)]);
  }
  async function delivered(client: Queryable, id: string): Promise<DeliveredAccount[] | null> {
    const request = await readRequest(client,id);
    if (!request || request.status === 'cancelled' || (request.feeAmount > 0 && request.paymentStatus !== 'confirmed')) return null;
    if ((await client.query('SELECT 1 FROM legacy_support_refunds WHERE request_id=$1 LIMIT 1',[id])).rowCount) return null;
    const result = await client.query<{ encrypted: string }>('SELECT encrypted FROM delivered_accounts WHERE request_id=$1',[id]);
    return result.rows[0] ? checkedAccounts(decryptAccounts(result.rows[0].encrypted),20) : null;
  }
  async function shipment(client: Queryable, id: string): Promise<RequestShipment | null> {
    if (!uuid.test(id)) return null;
    const row = (await client.query('SELECT * FROM request_shipments WHERE request_id=$1',[id])).rows[0];
    if (!row) return null;
    const events = (await client.query('SELECT status,created_at FROM request_shipment_events WHERE request_id=$1 ORDER BY version',[id])).rows;
    return { requestId: id,status: row.status,carrier: row.carrier,trackingNumber: row.tracking_number,version: numeric(row.version),updatedAt: iso(row.updated_at),events: events.map(event => ({ status: event.status,createdAt: iso(event.created_at) })) };
  }
  async function listPage(clauses: string[], parameters: unknown[], page: number, pageSize: number) {
    return withPostgresTransaction(pool,async client => {
      const where = clauses.length ? ' WHERE ' + clauses.join(' AND ') : '';
      const total = numeric((await client.query('SELECT count(*) AS total FROM requests' + where,parameters)).rows[0].total);
      const size = Number.isSafeInteger(pageSize) ? Math.max(1,Math.min(100,pageSize)) : 25;
      const pageCount = Math.max(1,Math.ceil(total / size)); const current = Number.isSafeInteger(page) ? Math.max(1,Math.min(pageCount,page)) : 1;
      const rows = await client.query('SELECT * FROM requests' + where + ' ORDER BY created_at DESC,id DESC LIMIT $' + (parameters.length + 1) + ' OFFSET $' + (parameters.length + 2),[...parameters,size,(current - 1) * size]);
      return { items: rows.rows.map(record),total,page: current,pageSize: size,pageCount };
    },{ isolation: 'repeatable read',readOnly: true });
  }

  return {
    async createRequest(input: RequestInput, userId?: string, consent = '', idempotencyKey?: string): Promise<RequestRecord> {
      if (idempotencyKey !== undefined && !isIdempotencyKey(idempotencyKey)) throw new IdempotencyConflictError('Khóa gửi không hợp lệ.');
      if (consent.length > 200 || (userId && !uuid.test(userId))) throw new Error('Thông tin người gửi không hợp lệ.');
      return withPostgresTransaction(pool,async client => {
        // Serialize offer edits with pricing snapshots, without changing existing orders.
        await lock(client,1_414_021_718,'voucher-catalog');
        const catalog = await voucherInventory(client);
        let owner: { name: string; phone: string | null; email: string } | undefined;
        if (userId) {
          owner = (await client.query<{ name: string; phone: string | null; email: string }>('SELECT name,phone,email FROM users WHERE id=$1 FOR KEY SHARE',[userId])).rows[0];
          if (!owner) throw new Error('Vui lòng đăng nhập lại.');
          if (owner.phone && input.phone && owner.phone !== input.phone) throw new Error('Số điện thoại không khớp tài khoản đăng nhập.');
        }
        const parsed = parseRequest(owner ? { ...input,name: owner.name || input.name,phone: owner.phone || input.phone,email: owner.email || input.email } : input,catalog);
        let actorHash = ''; let fingerprint = '';
        if (idempotencyKey) {
          const keyed = (value: string) => createHmac('sha256',secret()).update(value).digest('hex');
          actorHash = keyed(userId ? 'user:' + userId : 'phone:' + parsed.phone);
          fingerprint = keyed(JSON.stringify({ input: parsed,userId: userId ?? null,privacyConsentVersion: consent }));
          await lock(client,1_414_021_717,idempotencyKey + ':' + actorHash);
          const previous = (await client.query<{ fingerprint: string; request_id: string }>('SELECT fingerprint,request_id FROM submission_keys WHERE key=$1 AND actor_hash=$2',[idempotencyKey,actorHash])).rows[0];
          if (previous) {
            if (previous.fingerprint !== fingerprint) throw new IdempotencyConflictError('Khóa gửi đã dùng cho nội dung khác.');
            const saved = await readRequest(client,previous.request_id);
            if (!saved) throw new Error('Lịch sử gửi không khớp yêu cầu.');
            if (!approved(saved)) throw new LegacySalesPolicyError();
            return saved;
          }
        }
        const activeCatalog = catalog.filter(item=>!item.deleted);
        if (parsed.type==='order' && !activeCatalog.some(item=>item.voucher===parsed.voucher)) throw new InventoryUnavailableError('Mã voucher đã ngừng sử dụng. Vui lòng chọn mã khác.');
        const review = reviewLegacySales({...sales(),voucherCatalog:activeCatalog}); if (!review.allowed) throw new LegacySalesPolicyError();
        await expireInside(client);
        const fee = parsed.type === 'order' ? orderFee(parsed.voucher,parsed.warranty,activeCatalog) : accountFee(parsed.accountPlan,parsed.quantity);
        if (fee === null || !Number.isSafeInteger(fee) || fee <= 0) throw new Error('Phí dịch vụ chưa được cấu hình.');
        const timestamp = now(); const id = await uniqueRequestId(client);
        const result = await client.query('INSERT INTO requests(id,type,account_plan,product_url,product_details,voucher,warranty,quantity,name,phone,email,address,note,status,internal_note,fee_amount,payment_status,privacy_consent_version,privacy_consented_at,user_id,created_at,updated_at,sales_review_fingerprint) ' +
          "VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'new','',$14,'pending',$15,$16,$17,$18,$18,$19) RETURNING *",
        [id,parsed.type,parsed.accountPlan ?? '',parsed.productUrl,parsed.productDetails,parsed.voucher,parsed.warranty,parsed.quantity,parsed.name,parsed.phone,parsed.email,parsed.address,parsed.note,fee,consent,consent ? timestamp : null,userId ?? null,timestamp,review.salesReviewFingerprint]);
        const request = record(result.rows[0]); await reserve(client,request);
        if (idempotencyKey) await client.query('INSERT INTO submission_keys(key,actor_hash,fingerprint,request_id,created_at) VALUES($1,$2,$3,$4,$5)',[idempotencyKey,actorHash,fingerprint,request.id,timestamp]);
        return request;
      });
    },
    getRequest(id: string) { return readRequest(pool,id); },
    listCustomerRequestsPage(userId: string, page = 1, pageSize = 20) {
      return uuid.test(userId) ? listPage(['user_id=$1'],[userId],page,pageSize) : listPage(['false'],[],page,pageSize);
    },
    listRequestsPage(filters: { type?: string; status?: string; paymentStatus?: string } = {}, page = 1, pageSize = 25) {
      const clauses: string[] = []; const parameters: unknown[] = [];
      for (const [column,value] of [['type',filters.type],['status',filters.status],['payment_status',filters.paymentStatus]]) {
        if (value) { parameters.push(value); clauses.push(column + '=$' + parameters.length); }
      }
      return listPage(clauses,parameters,page,pageSize);
    },
    async claimRequest(id: string, userId: string): Promise<boolean> {
      if (!uuid.test(id) || !uuid.test(userId)) return false;
      return (await pool.query('UPDATE requests r SET user_id=u.id FROM users u WHERE u.id=$1 AND r.id=$2 AND r.user_id IS NULL AND u.phone IS NOT NULL AND btrim(u.phone)<>\'\' AND r.phone=u.phone',[userId,id])).rowCount === 1;
    },
    async getRequestStats() {
      const row = (await pool.query("SELECT count(*) AS total,count(*) FILTER(WHERE status='new') AS new,count(*) FILTER(WHERE status='processing') AS processing,count(*) FILTER(WHERE status='completed') AS completed,count(*) FILTER(WHERE payment_status='pending') AS pending_payment,count(*) FILTER(WHERE payment_status='confirmed') AS confirmed_payment FROM requests")).rows[0];
      return { total: numeric(row.total),new: numeric(row.new),processing: numeric(row.processing),completed: numeric(row.completed),pendingPayment: numeric(row.pending_payment),confirmedPayment: numeric(row.confirmed_payment) };
    },
    async checkHealth(): Promise<boolean> { return Boolean((await pool.query("SELECT to_regclass('requests') IS NOT NULL AS healthy")).rows[0].healthy); },
    async isRequestSaleApproved(id: string): Promise<boolean> { const request = await readRequest(pool,id); return Boolean(request && approved(request)); },
    async findRequestByTransferCode(code: string): Promise<RequestRecord | null> {
      const normalized = typeof code === 'string' ? code.trim().toUpperCase() : '';
      if (!/^DATHO[A-F0-9]{12}$/.test(normalized)) return null;
      const result = await pool.query("SELECT * FROM requests WHERE upper(substr(replace(id::text,'-',''),1,12))=$1 LIMIT 2",[normalized.slice(5)]);
      return result.rows.length === 1 ? record(result.rows[0]) : null;
    },
    async confirmSePayPayment(transactionId: string, requestId: string, amount: number, payload: string): Promise<'confirmed' | 'duplicate' | 'ignored'> {
      if (!transactionId || transactionId.length > 128 || !uuid.test(requestId) || !Number.isSafeInteger(amount) || amount <= 0 || typeof payload !== 'string' || payload.length > 262144) return 'ignored';
      let parsed: unknown; try { parsed = JSON.parse(payload); } catch { return 'ignored'; }
      return withPostgresTransaction(pool,async client => {
        await lock(client,1_414_021_716,transactionId);
        await expireInside(client);
        if ((await client.query('SELECT 1 FROM payment_transaction_registry WHERE transaction_id=$1',[transactionId])).rowCount) return 'duplicate';
        const request = await readRequest(client,requestId,true);
        if (!request || ['cancelled','completed'].includes(request.status) || request.paymentStatus !== 'pending' || request.feeAmount <= 0 || request.feeAmount !== amount) return 'ignored';
        if (await quarantined(client,requestId)) throw new InventoryUnavailableError('Đơn có giữ chỗ cũ cần đối soát trước khi xác nhận.');
        if (!approved(request)) throw new LegacySalesPolicyError();
        const accounts = request.type === 'account' ? await reservedAccounts(client,requestId) : [];
        const autoDelivered = request.type === 'account' && accounts.length === request.quantity;
        if (autoDelivered) await registerDelivery(client,requestId,accounts);
        await client.query("INSERT INTO payment_transaction_registry(transaction_id,domain,legacy_request_id,created_at) VALUES($1,'legacy',$2,$3)",[transactionId,requestId,now()]);
        await client.query('INSERT INTO sepay_transactions(transaction_id,request_id,amount,payload,created_at) VALUES($1,$2,$3,$4,$5)',[transactionId,requestId,amount,JSON.stringify(parsed),now()]);
        if (autoDelivered) {
          await client.query('INSERT INTO delivered_accounts(request_id,encrypted) VALUES($1,$2) ON CONFLICT(request_id) DO UPDATE SET encrypted=excluded.encrypted',[requestId,encryptAccounts(accounts)]);
          await client.query("UPDATE account_inventory SET status='sold',updated_at=$1 WHERE request_id=$2 AND status='reserved'",[now(),requestId]);
          await client.query("UPDATE request_reservations SET state='consumed' WHERE request_id=$1 AND state='reserved'",[requestId]);
        }
        const note = (request.internalNote ? request.internalNote + '\n' : '') + 'SePay đã xác nhận thanh toán ' + amount.toLocaleString('vi-VN') + 'đ.' + (autoDelivered ? ' Tài khoản đã được giao tự động vào lịch sử tài khoản.' : '');
        await client.query("UPDATE requests SET payment_status='confirmed',status=$1,internal_note=$2,updated_at=$3 WHERE id=$4",[autoDelivered ? 'completed' : request.status,note,now(),requestId]);
        return 'confirmed';
      });
    },
    async expireReservations(at = clock()): Promise<number> { return withPostgresTransaction(pool,client => expireInside(client,at)); },
    async updateRequest(id: string, status: Status, internalNote: string, paymentStatus?: PaymentStatus, rawAccounts?: DeliveredAccount[]): Promise<RequestRecord | null> {
      if (!['new','processing','completed','cancelled'].includes(status) || typeof internalNote !== 'string' || internalNote.length > 10000 || (paymentStatus && !['not_required','pending','confirmed'].includes(paymentStatus))) throw new Error('Cập nhật yêu cầu không hợp lệ.');
      const accounts = rawAccounts ? checkedAccounts(rawAccounts,20) : undefined;
      return withPostgresTransaction(pool,async client => {
        await expireInside(client);
        const request = await readRequest(client,id,true); if (!request) return null;
        const nextPayment = paymentStatus ?? request.paymentStatus;
        if ((accounts || (status === 'completed' && request.status !== 'completed')) && await fulfillmentHold(client,id)) throw new Error('Đơn đã được duyệt hoặc ghi nhận hoàn phí; không thể bàn giao thêm.');
        if (request.paymentStatus !== 'confirmed' && nextPayment === 'confirmed' && !approved(request)) throw new LegacySalesPolicyError();
        if (status !== request.status && (await client.query('SELECT 1 FROM request_shipments WHERE request_id=$1',[id])).rowCount) throw new ShippingError('Vui lòng cập nhật trạng thái đơn qua luồng vận chuyển.');
        if (await quarantined(client,id) && (status === 'completed' || (nextPayment === 'confirmed' && request.paymentStatus !== 'confirmed'))) throw new InventoryUnavailableError('Đơn có giữ chỗ cũ cần Admin đối soát.');
        if (['completed','cancelled'].includes(request.status) && status !== request.status) throw new Error('Không thể mở lại hoặc đổi trạng thái đơn đã kết thúc.');
        if (request.paymentStatus === 'confirmed' && nextPayment !== 'confirmed') throw new Error('Không thể đảo ngược thanh toán đã xác nhận.');
        if (request.feeAmount > 0 && nextPayment === 'not_required') throw new Error('Đơn có phí phải được thanh toán.');
        if (status === 'cancelled' && request.status !== 'cancelled' && nextPayment === 'confirmed') throw new Error('Đơn đã thanh toán phải qua luồng đối soát hoàn tiền.');
        if (status === 'completed' && request.feeAmount > 0 && nextPayment !== 'confirmed') throw new Error('Chỉ hoàn tất sau khi xác nhận thanh toán.');
        if (accounts) await saveDelivery(client,{ ...request,paymentStatus: nextPayment },accounts);
        else if (request.type === 'account' && request.paymentStatus !== 'confirmed' && nextPayment === 'confirmed') await reservedAccounts(client,id);
        if (status === 'completed' && request.status !== 'completed' && request.type === 'account') {
          const saved = (await client.query<{ encrypted: string }>('SELECT encrypted FROM delivered_accounts WHERE request_id=$1',[id])).rows[0];
          if (saved || request.feeAmount > 0) {
            const delivery = saved ? checkedAccounts(decryptAccounts(saved.encrypted),20) : await reservedAccounts(client,id);
            if (delivery.length !== request.quantity) throw new Error('Hãy nhập đủ tài khoản trước khi hoàn tất.');
            await registerDelivery(client,id,delivery);
            if (!saved) await client.query('INSERT INTO delivered_accounts(request_id,encrypted) VALUES($1,$2)',[id,encryptAccounts(delivery)]);
          }
        }
        if (status === 'cancelled' && request.status !== 'cancelled') await release(client,request);
        if (status === 'completed' && request.status !== 'completed') {
          await consumeVoucher(client,request);
          if (request.type === 'account') {
            await client.query("UPDATE account_inventory SET status='sold',updated_at=$1 WHERE request_id=$2 AND status='reserved'",[now(),id]);
            await client.query("UPDATE request_reservations SET state='consumed' WHERE request_id=$1 AND state='reserved'",[id]);
          }
        }
        const result = await client.query('UPDATE requests SET status=$1,internal_note=$2,payment_status=$3,updated_at=$4 WHERE id=$5 RETURNING *',[status,internalNote,nextPayment,now(),id]);
        return record(result.rows[0]);
      });
    },
    getShipment(id: string) { return withPostgresTransaction(pool,client => shipment(client,id),{ isolation: 'repeatable read',readOnly: true }); },
    async updateShipment(id: string, input: ShipmentUpdateInput): Promise<RequestShipment | null> {
      const update = validateShipmentUpdate(input);
      try {
        return await withPostgresTransaction(pool,async client => {
          const request = await readRequest(client,id,true); if (!request) return null;
          if (request.type !== 'order' || request.feeAmount <= 0 || request.paymentStatus !== 'confirmed') throw new ShippingError('Chỉ vận chuyển đơn đặt hộ đã thanh toán.');
          if (request.status === 'cancelled' || !request.name.trim()) throw new ShippingError('Không thể vận chuyển đơn đã hủy hoặc ẩn danh.');
          if (await quarantined(client,id)) throw new ShippingError('Đơn có giữ chỗ cũ cần Admin đối soát.');
          const current = await shipment(client,id);
          if (await fulfillmentHold(client,id) && !(current && ['shipped','delivered','returned'].includes(current.status) && ['delivered','returned'].includes(update.status))) throw new ShippingError('Đơn đã được duyệt hoặc ghi nhận hoàn phí; không thể gửi hàng mới.');
          if (!current && request.status === 'completed') throw new ShippingError('Không thể mở vận chuyển cho đơn đã kết thúc.');
          if (current && current.status === update.status && current.carrier === update.carrier && current.trackingNumber === update.trackingNumber && [current.version,current.version - 1].includes(update.expectedVersion)) return current;
          if (update.expectedVersion !== (current?.version ?? 0)) throw new ShippingError('Vận chuyển đã được cập nhật. Vui lòng tải lại đơn.');
          if (!current && update.status !== 'preparing') throw new ShippingError('Vận chuyển phải bắt đầu từ bước chuẩn bị.');
          if (current && update.status !== current.status && !(
            (current.status === 'preparing' && update.status === 'shipped') ||
            (current.status === 'shipped' && ['delivered','returned'].includes(update.status)) ||
            (current.status === 'delivered' && update.status === 'returned')
          )) throw new ShippingError('Không thể chuyển trạng thái vận chuyển này.');
          const version = (current?.version ?? 0) + 1; const terminal = ['delivered','returned'].includes(update.status);
          if (terminal) await consumeVoucher(client,request);
          await client.query('INSERT INTO request_shipments(request_id,status,carrier,tracking_number,version,updated_at) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(request_id) DO UPDATE SET status=excluded.status,carrier=excluded.carrier,tracking_number=excluded.tracking_number,version=excluded.version,updated_at=excluded.updated_at',[id,update.status,update.carrier,update.trackingNumber,version,now()]);
          await client.query('INSERT INTO request_shipment_events(request_id,version,status,carrier,tracking_number,created_at) VALUES($1,$2,$3,$4,$5,$6)',[id,version,update.status,update.carrier,update.trackingNumber,now()]);
          await client.query('UPDATE requests SET status=$1,updated_at=$2 WHERE id=$3',[terminal ? 'completed' : 'processing',now(),id]);
          return shipment(client,id);
        });
      } catch (error) {
        if (error instanceof InventoryUnavailableError) throw new ShippingError(error.message);
        throw error;
      }
    },
    async getVoucherCatalog() { return voucherInventory(); },
    async getVoucherInventory() { await withPostgresTransaction(pool,client => expireInside(client)); return voucherInventory(); },
    async getAccountInventory() { await withPostgresTransaction(pool,client => expireInside(client)); return accountInventory(); },
    async setVoucherInventory(voucher: string, stockCount: number, options: {serviceFee?:number; expectedVersion?:unknown; create?:boolean} = {}) {
      if (!isVoucherCode(voucher) || !Number.isSafeInteger(stockCount) || stockCount < 0 || stockCount > 100_000) throw new CommerceError('Mã hoặc số lượng voucher không hợp lệ.');
      if (options.serviceFee!==undefined && (!Number.isSafeInteger(options.serviceFee)||options.serviceFee<1||options.serviceFee>1_000_000_000-voucherWarrantyFee)) throw new CommerceError('Phí dịch vụ phải là số nguyên từ 1 đến 999.995.000đ.');
      return withPostgresTransaction(pool,async client => {
        await lock(client,1_414_021_718,'voucher-catalog');
        const row=(await client.query('SELECT stock_count,reserved_count,service_fee,configuration_version,deleted_at FROM voucher_inventory WHERE voucher=$1 FOR UPDATE',[voucher])).rows[0];
        if(options.create&&row&&!row.deleted_at)throw new CommerceError('Mã voucher đã có. Chọn Chỉnh sửa để cập nhật.',409);
        if(options.expectedVersion!==undefined&&(!Number.isSafeInteger(options.expectedVersion)||options.expectedVersion!==(row?Number(row.configuration_version):0)))throw new CommerceError('Mã voucher đã được cập nhật. Vui lòng mở lại để xem dữ liệu mới.',409);
        if(row&&Number(row.reserved_count)>stockCount)throw new InventoryUnavailableError('Số lượng mới thấp hơn số mã đang giữ chỗ.');
        const fee=options.serviceFee??(row?Number(row.service_fee):undefined);
        if(fee===undefined)throw new CommerceError('Vui lòng nhập phí dịch vụ cho mã voucher mới.');
        if(row)await client.query('UPDATE voucher_inventory SET tracked=true,stock_count=$1,service_fee=$2,configuration_version=configuration_version+1,updated_at=$3,deleted_at=NULL WHERE voucher=$4',[stockCount,fee,now(),voucher]);
        else await client.query('INSERT INTO voucher_inventory(voucher,tracked,stock_count,service_fee,updated_at) VALUES($1,true,$2,$3,$4)',[voucher,stockCount,fee,now()]);
        await client.query('INSERT INTO commerce_audit(id,action,target_id,details) VALUES($1,$2,$3,$4)',[randomUUID(),row?'voucher.updated':'voucher.created',voucher,JSON.stringify({actor:currentAuditActor()??'system',stockCount,serviceFee:fee})]);
        return voucherInventory(client);
      });
    },
    async deleteVoucherInventory(voucher:string,expectedStockCount:unknown,expectedVersion?:unknown){
      if(!isVoucherCode(voucher)||!Number.isSafeInteger(expectedStockCount)||Number(expectedStockCount)<0)throw new CommerceError('Mã hoặc số lượng voucher không hợp lệ.');
      return withPostgresTransaction(pool,async client=>{
        await lock(client,1_414_021_718,'voucher-catalog');
        const row=(await client.query('SELECT stock_count,reserved_count,configuration_version,deleted_at FROM voucher_inventory WHERE voucher=$1 FOR UPDATE',[voucher])).rows[0];
        if(!row||row.deleted_at)throw new CommerceError('Mã voucher đã được xóa.',404);
        if(expectedVersion!==undefined&&(!Number.isSafeInteger(expectedVersion)||Number(row.configuration_version)!==expectedVersion))throw new CommerceError('Mã voucher đã thay đổi. Vui lòng mở lại trước khi xóa.',409);
        if(Number(row.reserved_count)>0)throw new CommerceError('Mã voucher đang được giữ chỗ cho đơn hàng, chưa thể xóa.',409);
        if(Number(row.stock_count)!==expectedStockCount)throw new CommerceError('Số lượng mã đã thay đổi. Vui lòng tải lại trước khi xóa.',409);
        await client.query('UPDATE voucher_inventory SET tracked=true,stock_count=0,configuration_version=configuration_version+1,deleted_at=clock_timestamp(),updated_at=clock_timestamp() WHERE voucher=$1',[voucher]);
        await client.query('INSERT INTO commerce_audit(id,action,target_id,details) VALUES($1,$2,$3,$4)',[randomUUID(),'voucher.deleted',voucher,JSON.stringify({actor:currentAuditActor()??'system'})]);
        return voucherInventory(client);
      });
    },
    async addAccountInventory(plan: string, rawAccounts: DeliveredAccount[]) {
      if (!accountPlans.some(item => item.value === plan)) throw new Error('Gói tài khoản không hợp lệ.');
      const accounts = checkedAccounts(rawAccounts); const identities = accounts.map(digest);
      if (new Set(identities).size !== identities.length) throw new InventoryUnavailableError('Tài khoản bị trùng trong lô nhập.');
      await withPostgresTransaction(pool,async client => {
        await assertRecoverable(client);
        for (const identity of [...identities].sort()) await lock(client,1_414_021_715,identity);
        for (const [index,account] of accounts.entries()) {
          const identity = identities[index];
          if ((await client.query('SELECT 1 FROM legacy_credential_registry WHERE digest=$1',[identity])).rowCount) throw new InventoryUnavailableError('Tài khoản đã tồn tại hoặc từng được giao.');
          const id = randomUUID();
          await client.query("INSERT INTO account_inventory(id,plan,encrypted,status,payload_digest,created_at,updated_at) VALUES($1,$2,$3,'available',$4,$5,$5)",[id,plan,encryptAccounts([account]),identity,now()]);
          await client.query('INSERT INTO legacy_credential_registry(digest,inventory_id,created_at) VALUES($1,$2,$3)',[identity,id,now()]);
        }
      });
      return accountInventory();
    },
    async saveDeliveredAccounts(id: string, rawAccounts: DeliveredAccount[]): Promise<void> {
      const accounts = checkedAccounts(rawAccounts,20);
      await withPostgresTransaction(pool,async client => {
        const request = await readRequest(client,id,true); if (!request) throw new Error('Không tìm thấy yêu cầu.');
        await saveDelivery(client,request,accounts);
      });
    },
    getDeliveredAccounts(id: string) { return delivered(pool,id); },
    async lookupDeliveredAccounts(id: string, _phone: string, userId?: string): Promise<DeliveredAccount[] | null> {
      if (!userId || !uuid.test(userId)) return null;
      return withPostgresTransaction(pool,async client => {
        const request = await readRequest(client,id);
        if (!request || request.type !== 'account' || request.status !== 'completed') return null;
        if (!request.userId || request.userId !== userId) return null;
        return delivered(client,id);
      },{ isolation: 'repeatable read',readOnly: true });
    },
  };
}

export type PostgresLegacyStore = ReturnType<typeof createPostgresLegacyStore>;
