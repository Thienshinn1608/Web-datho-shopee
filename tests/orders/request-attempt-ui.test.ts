import assert from 'node:assert/strict';
import test from 'node:test';
import { canResetRequestAttempt, createRequestAttempt, restoreRequestAttempt } from '../../app/_components/orders/request-attempt-state.ts';

const key = '5d88104a-948d-4219-a455-2b432ca70af5';
const payload = { type: 'order', quantity: 1, productUrl: 'https://shopee.vn/example', productDetails: 'original variant', address: 'original address', privacyConsentVersion: 'privacy-v1' };

test('legacy retries freeze exact submitted content and key across reload and later form edits', () => {
  const mutable = { ...payload };
  const attempt = createRequestAttempt(key, 'order', 'customer-a', mutable);
  mutable.address = 'different address'; mutable.quantity = 2;
  const restored = restoreRequestAttempt(JSON.stringify(attempt), 'order', 'customer-a');
  assert.deepEqual(restored, { status: 'valid', attempt });
  assert.deepEqual(JSON.parse(attempt.body), payload);
  assert.equal(attempt.key, key);
  assert.equal(canResetRequestAttempt(attempt, { key, status: null, message: 'Failed to fetch' }), false);
  assert.equal(canResetRequestAttempt(attempt, { key, status: 500, message: 'Unknown commit result' }), false);
});

test('legacy idempotency conflicts and unknown rejections never unlock a fresh request', () => {
  const attempt = createRequestAttempt(key, 'order', 'customer-a', payload);
  for (const failure of [
    { status: 409, message: 'Khóa gửi đã dùng cho nội dung khác.' },
    { status: 409, message: 'Khóa gửi không hợp lệ.' },
    { status: 400, message: 'Vui lòng đọc và đồng ý chính sách.' },
    { status: 503, message: 'Voucher hiện đã hết mã.' },
    { status: 409, message: 'Unknown new inventory conflict' },
  ]) assert.equal(canResetRequestAttempt(attempt, { key, ...failure }), false);
  assert.deepEqual(restoreRequestAttempt(JSON.stringify(attempt), 'order', 'customer-a'), { status: 'valid', attempt });
});

test('only known rolled-back stock rejections enable explicit editing for the same pending key', () => {
  const attempt = createRequestAttempt(key, 'order', 'customer-a', payload);
  for (const message of ['Voucher hiện đã hết mã.', 'Voucher chưa được cấu hình.', 'Gói tài khoản không đủ tồn kho khả dụng.']) {
    assert.equal(canResetRequestAttempt(attempt, { key, status: 409, message }), true);
    assert.equal(canResetRequestAttempt(attempt, { key: 'other-key', status: 409, message }), false);
  }
  const newAttempt = createRequestAttempt('90ca83bb-7cb7-4862-b191-602138f2e2d0', 'order', 'customer-a', { ...payload, address: 'reviewed new address' });
  assert.notEqual(newAttempt.key, attempt.key);
  assert.equal(JSON.parse(attempt.body).address, 'original address');
  assert.equal(JSON.parse(newAttempt.body).address, 'reviewed new address');
});

test('incomplete old keys, corrupted content, other request types and other customers fail closed', () => {
  const attempt = createRequestAttempt(key, 'order', 'customer-a', payload);
  assert.deepEqual(restoreRequestAttempt(null, 'order', 'customer-a'), { status: 'empty' });
  for (const raw of [key, '{', 'null', JSON.stringify({ ...attempt, body: '{}' }), JSON.stringify({ ...attempt, version: 2 }), JSON.stringify({ ...attempt, key: 'invalid' })]) assert.deepEqual(restoreRequestAttempt(raw, 'order', 'customer-a'), { status: 'invalid' });
  assert.deepEqual(restoreRequestAttempt(JSON.stringify(attempt), 'order', 'customer-b'), { status: 'invalid' });
  assert.deepEqual(restoreRequestAttempt(JSON.stringify(attempt), 'account', 'customer-a'), { status: 'invalid' });
  assert.throws(() => createRequestAttempt(key, 'order', 'customer-a', { ...payload, quantity: 21 }));
  assert.throws(() => createRequestAttempt(key, 'order', 'customer-a', { ...payload, address: 'x'.repeat(5001) }));
});
