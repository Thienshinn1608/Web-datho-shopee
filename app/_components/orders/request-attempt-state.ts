export type RequestAttempt = { version: 1; key: string; type: 'order' | 'account'; customerId: string; body: string };
export type RequestAttemptFailure = { key: string; status: number | null; message: string };
type StoredRequestAttempt = { status: 'empty' } | { status: 'invalid' } | { status: 'valid'; attempt: RequestAttempt };
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

export function createRequestAttempt(key: string, type: RequestAttempt['type'], customerId: string, payload: Record<string, unknown>): RequestAttempt {
  const body = JSON.stringify(payload);
  if (!uuid.test(key) || !customerId || payload.type !== type || !Number.isSafeInteger(payload.quantity) || Number(payload.quantity) < 1 || Number(payload.quantity) > 20 || new TextEncoder().encode(body).length > 5000) throw new Error('Vui lòng kiểm tra nội dung và số lượng trước khi gửi yêu cầu.');
  return { version: 1, key, type, customerId, body };
}

export function restoreRequestAttempt(raw: string | null, type: RequestAttempt['type'], customerId: string): StoredRequestAttempt {
  if (raw === null) return { status: 'empty' };
  try {
    const saved = JSON.parse(raw) as Partial<RequestAttempt> | null;
    if (!saved || saved.version !== 1 || typeof saved.key !== 'string' || saved.type !== type || saved.customerId !== customerId || typeof saved.body !== 'string') return { status: 'invalid' };
    const payload = JSON.parse(saved.body) as Record<string, unknown>;
    const attempt = createRequestAttempt(saved.key, type, customerId, payload);
    // Keep the exact submitted bytes, including field order, for every retry.
    return { status: 'valid', attempt: { ...attempt, body: saved.body } };
  } catch { return { status: 'invalid' }; }
}

// These inventory failures are thrown only after the submission-key lock and
// existing-request lookup, inside the transaction that rolls back the request.
// An IdempotencyConflict may refer to a committed request and must never reset.
const rejectedStockMessages = new Set(['Voucher chưa được cấu hình.', 'Voucher hiện đã hết mã.', 'Mã voucher đã ngừng sử dụng. Vui lòng chọn mã khác.', 'Gói tài khoản không đủ tồn kho khả dụng.']);
export function canResetRequestAttempt(attempt: RequestAttempt, failure: RequestAttemptFailure | null) {
  return failure?.key === attempt.key && failure.status === 409 && rejectedStockMessages.has(failure.message);
}
