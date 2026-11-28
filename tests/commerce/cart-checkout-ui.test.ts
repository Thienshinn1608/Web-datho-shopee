import assert from 'node:assert/strict';
import test from 'node:test';
import { canResetCheckoutAttempt, checkoutAttemptBody, createCheckoutAttempt, readCheckoutWalletAmount, restoreCheckoutAttempt } from '../../app/_components/commerce/cart-checkout-state.ts';
import { CommerceApiError, commerceApi } from '../../app/_components/commerce/client.ts';

const key = '5d88104a-948d-4219-a455-2b432ca70af5';

test('cart checkout freezes only selected product IDs and their displayed subtotal', () => {
  const lines = [{ productId: 'selected-b', lineTotal: 40_000 }, { productId: 'selected-a', lineTotal: 25_000 }];
  const attempt = createCheckoutAttempt(key, lines);
  assert.deepEqual(attempt.productIds, ['selected-a', 'selected-b']);
  assert.equal(attempt.totalAmount, 65_000);
  lines[0].productId = 'new-selection';
  lines[0].lineTotal = 1;
  assert.deepEqual(attempt.productIds, ['selected-a', 'selected-b']);
  assert.equal(attempt.totalAmount, 65_000);
});

test('retry restores the same idempotency key and selected product snapshot after reload', () => {
  const original = createCheckoutAttempt(key, [{ productId: 'selected-a', lineTotal: 20_000 }]);
  const restored = restoreCheckoutAttempt(JSON.stringify(original));
  assert.equal(restored.status, 'valid');
  if (restored.status !== 'valid') throw new Error('Expected a saved checkout attempt.');
  assert.deepEqual(restored.attempt, original);
  const request = checkoutAttemptBody(restored.attempt, 'privacy-version', 'terms-version');
  assert.deepEqual(request, { privacyConsentVersion: 'privacy-version', termsVersion: 'terms-version', productIds: ['selected-a'] });
  request.productIds?.push('unrelated-new-cart-product');
  assert.deepEqual(restored.attempt.productIds, ['selected-a']);
  assert.equal(restored.attempt.key, key);
});

test('earlier whole-cart pending UUIDs retain their original checkout semantics', () => {
  const restored = restoreCheckoutAttempt(key);
  assert.equal(restored.status, 'valid');
  if (restored.status !== 'valid') throw new Error('Expected the earlier pending UUID.');
  assert.equal(restored.attempt.key, key);
  assert.equal(restored.attempt.productIds, null);
  assert.equal(restored.attempt.totalAmount, null);
  assert.deepEqual(checkoutAttemptBody(restored.attempt, 'privacy', 'terms'), { privacyConsentVersion: 'privacy', termsVersion: 'terms' });
});

test('missing storage is empty while corrupted or ambiguous saved attempts fail closed', () => {
  assert.deepEqual(restoreCheckoutAttempt(null), { status: 'empty' });
  const valid = createCheckoutAttempt(key, [{ productId: 'selected', lineTotal: 1 }]);
  for (const raw of ['', '{', 'null', '[]', JSON.stringify({ ...valid, productIds: [] }), JSON.stringify({ ...valid, productIds: ['x', 'x'] }), JSON.stringify({ ...valid, productIds: [' '] }), JSON.stringify({ ...valid, productIds: null }), JSON.stringify({ ...valid, productIds: ['x'.repeat(201)] }), JSON.stringify({ ...valid, totalAmount: -1 }), JSON.stringify({ ...valid, totalAmount: 1.5 }), JSON.stringify({ ...valid, key: '' }), JSON.stringify({ ...valid, version: 2 })]) {
    assert.deepEqual(restoreCheckoutAttempt(raw), { status: 'invalid' });
  }
});

test('new checkout snapshots reject empty, duplicate, excessive or invalid-money selections', () => {
  for (const lines of [[], [{ productId: 'x', lineTotal: 1 }, { productId: 'x', lineTotal: 1 }], [{ productId: 'x', lineTotal: 0 }], [{ productId: 'x', lineTotal: Number.MAX_SAFE_INTEGER }, { productId: 'y', lineTotal: 1 }], Array.from({ length: 51 }, (_, index) => ({ productId: String(index), lineTotal: 1 }))]) {
    assert.throws(() => createCheckoutAttempt(key, lines), /chọn sản phẩm hợp lệ/);
  }
  const maximum = createCheckoutAttempt(key, Array.from({ length: 50 }, (_, index) => ({ productId: String(index), lineTotal: 1 })));
  assert.equal(maximum.productIds?.length, 50);
  assert.equal(maximum.totalAmount, 50);
});

test('coupon identity and server-quoted net total remain immutable across a lost-response retry', () => {
  const coupon = { code: 'WELCOME', discountAmount: 5000, totalAmount: 15000 };
  const attempt = createCheckoutAttempt(key, [{ productId: 'selected-a', lineTotal: 20000 }], coupon);
  coupon.code = 'OTHER'; coupon.totalAmount = 1;
  const restored = restoreCheckoutAttempt(JSON.stringify(attempt));
  assert.equal(restored.status, 'valid');
  if (restored.status !== 'valid') throw new Error('Expected saved coupon checkout.');
  assert.equal(restored.attempt.totalAmount, 15000);
  assert.equal(restored.attempt.discountAmount, 5000);
  assert.deepEqual(checkoutAttemptBody(restored.attempt, 'privacy', 'terms'), { privacyConsentVersion: 'privacy', termsVersion: 'terms', productIds: ['selected-a'], couponCode: 'WELCOME' });
  assert.equal('totalAmount' in checkoutAttemptBody(restored.attempt, 'privacy', 'terms'), false);
});

test('corrupted coupon snapshots fail closed and invalid discounts never create a pending attempt', () => {
  const lines = [{ productId: 'selected', lineTotal: 20000 }];
  const valid = createCheckoutAttempt(key, lines);
  for (const extra of [{ couponCode: 'invalid code', discountAmount: 1000 }, { couponCode: 'VALID', discountAmount: -1 }, { couponCode: 'VALID' }, { discountAmount: 1000 }]) assert.deepEqual(restoreCheckoutAttempt(JSON.stringify({ ...valid, ...extra })), { status: 'invalid' });
  for (const coupon of [{ code: 'VALID', discountAmount: 1000, totalAmount: 100 }, { code: 'VALID', discountAmount: 20000, totalAmount: 0 }, { code: 'bad code', discountAmount: 1000, totalAmount: 19000 }]) assert.throws(() => createCheckoutAttempt(key, lines, coupon), /áp dụng lại mã/);
});

test('wallet and coupon split survives reload without trusting the client total in checkout requests', () => {
  const wallet = { walletAmount: 4000, externalAmount: 11000 };
  const original = createCheckoutAttempt(key, [{ productId: 'selected', lineTotal: 20000 }], { code: 'WELCOME', discountAmount: 5000, totalAmount: 15000 }, wallet);
  wallet.walletAmount = 1; wallet.externalAmount = 1;
  const restored = restoreCheckoutAttempt(JSON.stringify(original));
  assert.equal(restored.status, 'valid');
  if (restored.status !== 'valid') throw new Error('Expected frozen wallet checkout.');
  assert.deepEqual(restored.attempt, { version: 1, key, productIds: ['selected'], totalAmount: 15000, couponCode: 'WELCOME', discountAmount: 5000, walletAmount: 4000, externalAmount: 11000 });
  assert.deepEqual(checkoutAttemptBody(restored.attempt, 'privacy', 'terms'), { privacyConsentVersion: 'privacy', termsVersion: 'terms', productIds: ['selected'], couponCode: 'WELCOME', walletAmount: 4000 });
});

test('wallet-only pending attempts preserve the server quoted external payment', () => {
  const attempt = createCheckoutAttempt(key, [{ productId: 'selected', lineTotal: 20000 }], undefined, { walletAmount: 5000, externalAmount: 15000 });
  assert.deepEqual(restoreCheckoutAttempt(JSON.stringify(attempt)), { status: 'valid', attempt });
  assert.deepEqual(checkoutAttemptBody(attempt, 'p', 't'), { privacyConsentVersion: 'p', termsVersion: 't', productIds: ['selected'], walletAmount: 5000 });
});

test('partial, excessive, fractional or inconsistent wallet snapshots fail closed', () => {
  const attempt = createCheckoutAttempt(key, [{ productId: 'selected', lineTotal: 20000 }]);
  for (const wallet of [{ walletAmount: 1000 }, { externalAmount: 19000 }, { walletAmount: 0, externalAmount: 20000 }, { walletAmount: -1, externalAmount: 20001 }, { walletAmount: 20000, externalAmount: 0 }, { walletAmount: 0.5, externalAmount: 19999.5 }, { walletAmount: 1000, externalAmount: 19001 }, { walletAmount: '1000', externalAmount: 19000 }]) {
    assert.deepEqual(restoreCheckoutAttempt(JSON.stringify({ ...attempt, ...wallet })), { status: 'invalid' });
    assert.throws(() => createCheckoutAttempt(key, [{ productId: 'selected', lineTotal: 20000 }], undefined, wallet as { walletAmount: number; externalAmount: number }), /kiểm tra lại số dư/);
  }
});

test('wallet draft accepts integer VND only and bounds resource use', () => {
  assert.equal(readCheckoutWalletAmount('0'), 0);
  assert.equal(readCheckoutWalletAmount(' 25000 '), 25000);
  assert.equal(readCheckoutWalletAmount('1000000000000'), 1_000_000_000_000);
  for (const invalid of ['', '00', '01', '-1', '+1', '1e3', '1.5', '1,000', 'Infinity', '1000000000001', '9'.repeat(1000)]) assert.throws(() => readCheckoutWalletAmount(invalid));
});

test('checkout keeps its frozen retry after network, server, unknown or existing-order failures', () => {
  const attempt = createCheckoutAttempt(key, [{ productId: 'selected', lineTotal: 20000 }]);
  assert.equal(canResetCheckoutAttempt(attempt, null), false);
  for (const failure of [
    { status: null, message: 'Failed to fetch' },
    { status: 500, message: 'Sản phẩm không đủ tồn kho.' },
    { status: 503, message: 'Không thể xử lý yêu cầu. Vui lòng thử lại.' },
    { status: 400, message: 'Vui lòng đồng ý chính sách và điều khoản hiện hành.' },
    { status: 409, message: 'Khóa này đã dùng cho giỏ hàng, mã giảm giá hoặc số dư khác.' },
    { status: 409, message: 'Đơn hàng chưa được xác minh để nhận thanh toán.' },
    { status: 409, message: 'Thông báo mới chưa được phân loại.' },
  ]) {
    assert.equal(canResetCheckoutAttempt(attempt, { key, ...failure }), false);
    assert.deepEqual(restoreCheckoutAttempt(JSON.stringify(attempt)), { status: 'valid', attempt });
    assert.deepEqual(checkoutAttemptBody(attempt, 'p', 't'), { privacyConsentVersion: 'p', termsVersion: 't', productIds: ['selected'] });
  }
});

test('only the matching saved attempt can explicitly return to editing after known rolled-back rejections', () => {
  const attempt = createCheckoutAttempt(key, [{ productId: 'selected', lineTotal: 20000 }]);
  for (const failure of [
    { status: 400, message: 'Giỏ hàng không hợp lệ.' },
    { status: 400, message: 'Mã giảm giá không khả dụng hoặc đã hết hạn.' },
    { status: 409, message: 'Sản phẩm không đủ tồn kho.' },
    { status: 409, message: 'Sản phẩm hiện không còn bán hoặc chưa được xác minh mở bán.' },
    { status: 409, message: 'Sản phẩm được chọn không còn trong giỏ hàng của bạn.' },
    { status: 409, message: 'Số dư khả dụng hoặc hạn mức sử dụng không đủ. Vui lòng tải lại tổng tiền.' },
  ]) {
    assert.equal(canResetCheckoutAttempt(attempt, { key, ...failure }), true);
    assert.equal(canResetCheckoutAttempt(attempt, { key: 'different-attempt', ...failure }), false);
  }
  // Merely classifying a rejection never mutates or clears the saved snapshot.
  assert.deepEqual(restoreCheckoutAttempt(JSON.stringify(attempt)), { status: 'valid', attempt });
});

test('commerceApi preserves HTTP rejection status for checkout recovery', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ error: 'Sản phẩm không đủ tồn kho.' }, { status: 409 }));
  await assert.rejects(() => commerceApi('/api/checkout', { method: 'POST' }), cause => cause instanceof CommerceApiError && cause.status === 409 && cause.message === 'Sản phẩm không đủ tồn kho.');
});
