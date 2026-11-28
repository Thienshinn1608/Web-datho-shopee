import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { RequestRecord } from './requests.ts';

export type LegacySupportKind = 'warranty' | 'refund';
export type LegacySupportStatus = 'open' | 'resolved' | 'rejected' | 'refund_approved' | 'refunded';
export type LegacySupportClaim = {
  id: string; requestId: string; userId: string | null; kind: LegacySupportKind;
  status: LegacySupportStatus; reason: string; note: string;
  approvedAmount: number; refundedAmount: number; version: number;
  createdAt: string; updatedAt: string;
};
export type LegacySupportDecision = {
  action: 'resolve' | 'reject' | 'approve_refund'; note: string;
  amount?: number; expectedVersion: number;
};
export type LegacyRefundInput = { reference: string; amount: number; expectedVersion: number };
export class LegacySupportError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message); this.name = 'LegacySupportError'; this.status = status;
  }
}

type Row = Record<string, string | number | null>;
const maxFee = 1_000_000_000;
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new LegacySupportError('Dữ liệu hỗ trợ không hợp lệ.');
  return value as Record<string, unknown>;
}
function text(value: unknown, label: string, minimum: number, maximum: number) {
  if (typeof value !== 'string') throw new LegacySupportError(label + ' không hợp lệ.');
  const result = value.trim();
  if (result.length < minimum || result.length > maximum || /\u0000/.test(result)) throw new LegacySupportError(label + ' không hợp lệ.');
  return result;
}
function integer(value: unknown, label: string, maximum = maxFee) {
  if (!Number.isSafeInteger(value) || Number(value) < 1 || Number(value) > maximum) throw new LegacySupportError(label + ' không hợp lệ.');
  return Number(value);
}

/** Manual review and a ledger of refunds already performed outside this website. */
export function createLegacySupportStore(db: DatabaseSync, options: { onFullUndeliveredRefund(request: RequestRecord): void }) {
  db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000');
  function one(sql: string, ...parameters: (string | number | null)[]) { return db.prepare(sql).get(...parameters) as Row | undefined; }
  function all(sql: string, ...parameters: (string | number | null)[]) { return db.prepare(sql).all(...parameters) as Row[]; }
  function run(sql: string, ...parameters: (string | number | null)[]) { return db.prepare(sql).run(...parameters); }
  function transaction<T>(action: () => T): T {
    db.exec('BEGIN IMMEDIATE');
    try { const result = action(); db.exec('COMMIT'); return result; }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  transaction(() => {
    db.exec("CREATE TABLE IF NOT EXISTS legacy_support_claims (id TEXT PRIMARY KEY,requestId TEXT NOT NULL REFERENCES requests(id),userId TEXT REFERENCES users(id) ON DELETE SET NULL,kind TEXT NOT NULL CHECK(kind IN ('warranty','refund')),status TEXT NOT NULL CHECK(status IN ('open','resolved','rejected','refund_approved','refunded')),reason TEXT NOT NULL,note TEXT NOT NULL,approvedAmount INTEGER NOT NULL DEFAULT 0 CHECK(approvedAmount>=0),refundedAmount INTEGER NOT NULL DEFAULT 0 CHECK(refundedAmount>=0 AND refundedAmount<=approvedAmount),version INTEGER NOT NULL CHECK(version>0),createdAt TEXT NOT NULL,updatedAt TEXT NOT NULL) STRICT");
    db.exec("CREATE UNIQUE INDEX IF NOT EXISTS legacy_support_one_active_request ON legacy_support_claims(requestId) WHERE status IN ('open','refund_approved')");
    db.exec('CREATE INDEX IF NOT EXISTS legacy_support_owner_created ON legacy_support_claims(userId,createdAt DESC,id DESC)');
    db.exec('CREATE INDEX IF NOT EXISTS legacy_support_request_created ON legacy_support_claims(requestId,createdAt DESC,id DESC)');
    db.exec('CREATE TABLE IF NOT EXISTS legacy_support_refunds (id TEXT PRIMARY KEY,claimId TEXT NOT NULL REFERENCES legacy_support_claims(id),requestId TEXT NOT NULL REFERENCES requests(id),reference TEXT NOT NULL UNIQUE,amount INTEGER NOT NULL CHECK(amount>0),createdAt TEXT NOT NULL) STRICT');
    db.exec('CREATE INDEX IF NOT EXISTS legacy_support_refunds_request ON legacy_support_refunds(requestId,createdAt,id)');
    db.exec('CREATE TABLE IF NOT EXISTS legacy_support_audit (id TEXT PRIMARY KEY,claimId TEXT NOT NULL REFERENCES legacy_support_claims(id),requestId TEXT NOT NULL REFERENCES requests(id),action TEXT NOT NULL,details TEXT NOT NULL,createdAt TEXT NOT NULL) STRICT');
    db.exec("CREATE TRIGGER IF NOT EXISTS legacy_support_audit_no_update BEFORE UPDATE ON legacy_support_audit BEGIN SELECT RAISE(ABORT,'Legacy support audit is immutable'); END");
    db.exec("CREATE TRIGGER IF NOT EXISTS legacy_support_audit_no_delete BEFORE DELETE ON legacy_support_audit BEGIN SELECT RAISE(ABORT,'Legacy support audit is immutable'); END");
  });
  function claim(row: Row): LegacySupportClaim {
    return {
      id: String(row.id), requestId: String(row.requestId), userId: row.userId === null ? null : String(row.userId),
      kind: row.kind as LegacySupportKind, status: row.status as LegacySupportStatus,
      reason: String(row.reason), note: String(row.note), approvedAmount: Number(row.approvedAmount),
      refundedAmount: Number(row.refundedAmount), version: Number(row.version),
      createdAt: String(row.createdAt), updatedAt: String(row.updatedAt),
    };
  }
  function getClaim(id: string) {
    const selected = one('SELECT * FROM legacy_support_claims WHERE id=?', id);
    if (!selected) throw new LegacySupportError('Không tìm thấy yêu cầu hỗ trợ.', 404);
    return selected;
  }
  function getRequest(id: string): RequestRecord {
    const selected = one('SELECT * FROM requests WHERE id=?', id);
    if (!selected) throw new LegacySupportError('Không tìm thấy yêu cầu.', 404);
    return { ...selected, warranty: Boolean(selected.warranty) } as RequestRecord;
  }
  function audit(selected: Row, action: string, details: Record<string, string | number>) {
    // Customer text and credentials never enter the immutable audit stream.
    run('INSERT INTO legacy_support_audit (id,claimId,requestId,action,details,createdAt) VALUES (?,?,?,?,?,?)',
      randomUUID(), String(selected.id), String(selected.requestId), action, JSON.stringify(details), new Date().toISOString());
  }
  function refunded(requestId: string) {
    return Number(one('SELECT COALESCE(sum(amount),0) AS amount FROM legacy_support_refunds WHERE requestId=?', requestId)!.amount);
  }
  function outstanding(requestId: string, excludingId: string) {
    return Number(one("SELECT COALESCE(sum(approvedAmount-refundedAmount),0) AS amount FROM legacy_support_claims WHERE requestId=? AND status='refund_approved' AND id<>?", requestId, excludingId)!.amount);
  }
  function requirePaid(request: RequestRecord) {
    if (request.paymentStatus !== 'confirmed' || !Number.isSafeInteger(request.feeAmount) || request.feeAmount <= 0 || request.feeAmount > maxFee) {
      throw new LegacySupportError('Chỉ xử lý phí của yêu cầu đã xác nhận thanh toán.', 409);
    }
  }
  function version(selected: Row, expected: number) {
    if (Number(selected.version) !== expected) throw new LegacySupportError('Yêu cầu đã thay đổi. Vui lòng tải lại trước khi xử lý.', 409);
  }
  function filters(requestId?: string, userId?: string) {
    const clauses: string[] = []; const parameters: string[] = [];
    if (requestId !== undefined) { clauses.push('requestId=?'); parameters.push(text(requestId, 'Mã yêu cầu', 1, 128)); }
    if (userId !== undefined) { clauses.push('userId=?'); parameters.push(text(userId, 'Chủ yêu cầu', 1, 128)); }
    return { where: clauses.length ? ' WHERE ' + clauses.join(' AND ') : '', parameters };
  }
  function listClaims(requestId?: string, userId?: string): LegacySupportClaim[] {
    const bounds = filters(requestId, userId);
    return all('SELECT * FROM legacy_support_claims' + bounds.where + ' ORDER BY createdAt DESC,id DESC', ...bounds.parameters).map(claim);
  }
  function hasActiveClaims(requestId?: string, userId?: string): boolean {
    const bounds = filters(requestId, userId);
    return Boolean(one('SELECT id FROM legacy_support_claims' + bounds.where + (bounds.where ? ' AND ' : ' WHERE ') + "status IN ('open','refund_approved') LIMIT 1", ...bounds.parameters));
  }
  function hasFulfillmentHold(requestId: string): boolean {
    return Boolean(one("SELECT id FROM legacy_support_claims WHERE requestId=? AND (status='refund_approved' OR refundedAmount>0) LIMIT 1", text(requestId, 'Mã yêu cầu', 1, 128)));
  }
  function hasRecordedRefund(requestId: string): boolean {
    return Boolean(one('SELECT id FROM legacy_support_refunds WHERE requestId=? LIMIT 1', text(requestId, 'Mã yêu cầu', 1, 128)));
  }
  function createClaim(userId: string, requestId: string, input: { kind: LegacySupportKind; reason: string }): LegacySupportClaim {
    userId = text(userId, 'Chủ yêu cầu', 1, 128); requestId = text(requestId, 'Mã yêu cầu', 1, 128);
    const data = object(input); const reason = text(data.reason, 'Lý do', 8, 2000);
    if (data.kind !== 'warranty' && data.kind !== 'refund') throw new LegacySupportError('Loại hỗ trợ không hợp lệ.');
    const kind = data.kind;
    return transaction(() => {
      const request = getRequest(requestId);
      if (!request.userId || request.userId !== userId) throw new LegacySupportError('Không tìm thấy yêu cầu.', 404);
      requirePaid(request);
      if (refunded(requestId) >= request.feeAmount) throw new LegacySupportError('Phí yêu cầu đã được hoàn đủ; không tạo thêm nghĩa vụ hỗ trợ.', 409);
      if (kind === 'warranty' && (request.type !== 'order' || !request.warranty || request.status !== 'completed')) {
        throw new LegacySupportError('Chỉ tiếp nhận bảo hành đã mua của đơn đặt hộ hoàn tất để kiểm tra thủ công.', 409);
      }
      if (hasActiveClaims(requestId)) throw new LegacySupportError('Yêu cầu đang có một hồ sơ hỗ trợ chưa kết thúc.', 409);
      const id = randomUUID(); const now = new Date().toISOString();
      run("INSERT INTO legacy_support_claims (id,requestId,userId,kind,status,reason,note,approvedAmount,refundedAmount,version,createdAt,updatedAt) VALUES (?,?,?,?,'open',?,'',0,0,1,?,?)", id, requestId, userId, kind, reason, now, now);
      const selected = getClaim(id); audit(selected, 'claim.created', { version: 1 }); return claim(selected);
    });
  }
  function resolveClaim(id: string, input: LegacySupportDecision): LegacySupportClaim {
    id = text(id, 'Mã hồ sơ', 1, 128); const data = object(input);
    const note = text(data.note, 'Ghi chú', 0, 2000); const expected = integer(data.expectedVersion, 'Phiên bản', Number.MAX_SAFE_INTEGER);
    if (!['resolve', 'reject', 'approve_refund'].includes(String(data.action))) throw new LegacySupportError('Thao tác hỗ trợ không hợp lệ.');
    const amount = data.action === 'approve_refund' ? integer(data.amount, 'Số tiền duyệt') : 0;
    return transaction(() => {
      const selected = getClaim(id); version(selected, expected);
      if (selected.status !== 'open') throw new LegacySupportError('Hồ sơ không còn ở trạng thái chờ xem xét.', 409);
      let next: LegacySupportStatus = data.action === 'reject' ? 'rejected' : 'resolved';
      if (data.action === 'resolve' && selected.kind !== 'warranty') throw new LegacySupportError('Hồ sơ hoàn tiền cần được từ chối hoặc duyệt hoàn rõ ràng.', 409);
      if (data.action === 'approve_refund') {
        if (selected.kind !== 'refund') throw new LegacySupportError('Chỉ duyệt tiền cho hồ sơ hoàn tiền.', 409);
        const request = getRequest(String(selected.requestId)); requirePaid(request);
        const committed = refunded(request.id) + outstanding(request.id, id);
        if (committed + amount > request.feeAmount) throw new LegacySupportError('Tổng tiền hoàn và phần đã duyệt vượt phí yêu cầu.', 409);
        if (request.status !== 'completed' && amount !== request.feeAmount) throw new LegacySupportError('Yêu cầu chưa giao chỉ được duyệt hoàn toàn bộ phí.', 409);
        next = 'refund_approved';
      }
      run('UPDATE legacy_support_claims SET status=?,note=?,approvedAmount=?,version=version+1,updatedAt=? WHERE id=?', next, note, amount, new Date().toISOString(), id);
      const result = getClaim(id); audit(result, 'claim.' + next, { version: Number(result.version), approvedAmount: amount }); return claim(result);
    });
  }
  function recordRefund(id: string, input: LegacyRefundInput): LegacySupportClaim {
    id = text(id, 'Mã hồ sơ', 1, 128); const data = object(input);
    const reference = text(data.reference, 'Mã đối soát hoàn tiền', 1, 128); const amount = integer(data.amount, 'Số tiền hoàn');
    const expected = integer(data.expectedVersion, 'Phiên bản', Number.MAX_SAFE_INTEGER);
    return transaction(() => {
      const selected = getClaim(id);
      const prior = one('SELECT claimId,amount FROM legacy_support_refunds WHERE reference=?', reference);
      if (prior) {
        if (prior.claimId !== id || Number(prior.amount) !== amount) throw new LegacySupportError('Mã đối soát đã dùng cho lần hoàn tiền khác.', 409);
        return claim(selected);
      }
      version(selected, expected);
      if (selected.kind !== 'refund' || selected.status !== 'refund_approved') throw new LegacySupportError('Hồ sơ chưa được duyệt hoàn tiền.', 409);
      if (one("SELECT name FROM sqlite_master WHERE type='table' AND name='commerce_refunds'") && one('SELECT id FROM commerce_refunds WHERE reference=?', reference)) {
        throw new LegacySupportError('Mã đối soát đã dùng cho lần hoàn tiền khác.', 409);
      }
      const request = getRequest(String(selected.requestId)); requirePaid(request);
      const nextAmount = Number(selected.refundedAmount) + amount; const actualTotal = refunded(request.id) + amount;
      if (nextAmount > Number(selected.approvedAmount) || actualTotal > request.feeAmount) throw new LegacySupportError('Số tiền hoàn vượt phần được duyệt hoặc phí yêu cầu.', 409);
      const now = new Date().toISOString();
      run('INSERT INTO legacy_support_refunds (id,claimId,requestId,reference,amount,createdAt) VALUES (?,?,?,?,?,?)', randomUUID(), id, request.id, reference, amount, now);
      run('UPDATE legacy_support_claims SET refundedAmount=?,status=?,version=version+1,updatedAt=? WHERE id=?', nextAmount, nextAmount === Number(selected.approvedAmount) ? 'refunded' : 'refund_approved', now, id);
      const result = getClaim(id); audit(result, 'refund.recorded', { version: Number(result.version), amount, reference });
      const shipment = one("SELECT name FROM sqlite_master WHERE type='table' AND name='request_shipments'")
        ? one('SELECT status FROM request_shipments WHERE requestId=?', request.id) : undefined;
      if (actualTotal === request.feeAmount && request.status !== 'completed' && !['shipped', 'delivered', 'returned'].includes(String(shipment?.status || ''))) {
        options.onFullUndeliveredRefund(request);
      }
      return claim(result);
    });
  }
  return { listClaims, createClaim, resolveClaim, recordRefund, hasFulfillmentHold, hasRecordedRefund, hasActiveClaims };
}
