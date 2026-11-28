import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { withQaPostgres } from './postgres-assertions.mjs';
import { startSandbox, project, adminPassword, testPassword, fakeReceiver, fakeBank } from './sandbox.mjs';
import { privacyNoticeVersion } from '../../lib/privacy/privacy.ts';

// LIVE catalogue policy with an intentionally invalid synthetic bank BIN.
// Even a regression in the review gate cannot produce a payable live QR.
const sandbox = await startSandbox({ port: 3104, salesReviewFixture: 'unverified' });
assert.equal(new URL(sandbox.baseUrl).hostname, '127.0.0.1');
const results = [];
const actors = { admin: new Map(), customer: new Map(), anonymous: new Map() };
const fixtures = sandbox.salesReviewFixtures;
assert.ok(fixtures?.order?.id && fixtures.customerEmail.endsWith('@example.test'));
assert.ok(fixtures.legacyOrder?.id);
const metadata = { baseUrl: sandbox.baseUrl, controlUrl: sandbox.controlUrl, nextPid: sandbox.pid, dataDirectory: sandbox.directory, customerEmail: fixtures.customerEmail, productId: fixtures.productId, orderId: fixtures.order.id, legacyOrderId: fixtures.legacyOrder.id };
const read = callback => withQaPostgres(sandbox, callback);
async function request(path, { method = 'GET', actor = actors.anonymous, data, headers: extra = {} } = {}) {
  assert.ok(path.startsWith('/') && !path.startsWith('//'));
  const headers = { ...extra };
  if (method !== 'GET') headers.origin = sandbox.baseUrl;
  if (data !== undefined) headers['content-type'] = 'application/json';
  if (actor.size) headers.cookie = [...actor].map(([key, value]) => key + '=' + value).join('; ');
  const response = await fetch(sandbox.baseUrl + path, { method, headers, body: data === undefined ? undefined : JSON.stringify(data), redirect: 'manual', signal: AbortSignal.timeout(15000) });
  for (const item of response.headers.getSetCookie()) { const pair = item.split(';')[0]; const at = pair.indexOf('='); actor.set(pair.slice(0, at), pair.slice(at + 1)); }
  const raw = await response.text(); let body; try { body = JSON.parse(raw); } catch { body = raw; }
  return { status: response.status, body };
}
function status(response, expected) { assert.equal(response.status, expected, `Expected ${expected}, got ${response.status}: ${response.body?.error || ''}`); return response.body; }
async function check(name, run) { try { await run(); results.push({ name, status: 'PASS' }); console.log('PASS ' + name); } catch (error) { results.push({ name, status: 'FAIL', error: String(error.message).slice(0, 800) }); console.error('FAIL ' + name + ': ' + String(error.message).slice(0, 300)); } }
try {
  status(await request('/api/admin/login', { method: 'POST', actor: actors.admin, data: { username: 'sandbox-admin', password: adminPassword } }), 200);
  status(await request('/api/user/login', { method: 'POST', actor: actors.customer, data: { identifier: fixtures.customerEmail, password: testPassword } }), 200);
  await check('LIVE commerce policy is marked draft and keeps unverified Shopee service closed', async () => {
    const html = status(await request('/chinh-sach'), 200);
    assert.ok(html.includes('Bản dự thảo chờ đơn vị vận hành phê duyệt'));
    assert.ok(html.includes('Dịch vụ đặt hộ Shopee hiện chưa mở nhận đơn mới; trang đặt hộ chỉ hỗ trợ theo dõi các yêu cầu đã tồn tại.'));
    assert.ok(!html.includes('Dịch vụ đặt hộ Shopee vẫn thực hiện'));
    assert.ok(!html.includes('Áp dụng cho sản phẩm số và thuê bao'));
  });
  await check('unverified modern and legacy LIVE offers reject forged approvals without new orders or holds', async () => {
    const names = ['YouTube Premium', 'ChatGPT Plus', 'Valorant', 'Spotify', 'Netflix', 'Unverified generic offer'];
    for (let index = 0; index < names.length; index++) {
      const product = status(await request('/api/admin/products', { method: 'POST', actor: actors.admin, data: { slug: 'synthetic-unverified-' + index, name: names[index], description: 'Synthetic review-gate fixture only; no verified distribution rights', kind: 'digital', fulfillment: 'instant', price: 10000, durationDays: 0, warrantyDays: 0, active: true, salesReviewStatus: 'approved', salesReviewFingerprint: 'a'.repeat(64), approved: true } }), 200).product;
      assert.equal(product.active, false); assert.equal(product.salesReviewStatus, 'unverified'); assert.match(product.salesReviewFingerprint, /^[a-f0-9]{64}$/);
      assert.equal((await read(async db => (await db.prepare("SELECT active FROM commerce_products WHERE id=$1").get(product.id)).active)), false);
      status(await request('/api/products/' + product.id), 404);
      status(await request('/api/cart', { method: 'PUT', actor: actors.customer, data: { productId: product.id, quantity: 1 } }), 404);
    }
    assert.deepEqual(status(await request('/api/products'), 200).products, []);
    const snapshot = async () => (await read(async db => ({ requests: (await db.prepare("SELECT count(*) AS n FROM requests").get()).n, reservations: (await db.prepare("SELECT count(*) AS n FROM request_reservations").get()).n, payments: (await db.prepare("SELECT count(*) AS n FROM payment_transaction_registry").get()).n })));
    const before = (await snapshot());
    for (const legacy of [{ type: 'account', accountPlan: 'phone_only' }, { type: 'account', accountPlan: 'email_phone_voucher' }, { type: 'order', productUrl: 'https://shopee.vn/synthetic-live-review', productDetails: 'Synthetic only', voucher: '40', address: 'Synthetic local address', warranty: false }]) {
      status(await request('/api/requests', { method: 'POST', actor: actors.customer, headers: { 'Idempotency-Key': randomUUID() }, data: { ...legacy, quantity: 1, name: 'Synthetic blocked legacy', phone: '0900000000', email: '', note: '', privacyConsentVersion: privacyNoticeVersion, salesReviewStatus: 'approved', approvedSalesFingerprint: 'f'.repeat(64) } }), 409);
    }
    assert.deepEqual((await snapshot()), before);
  });
  await check('historical unapproved modern and legacy orders hide LIVE payment details from owner and Admin receipts', async () => {
    const detail = status(await request('/api/orders/' + fixtures.order.id, { actor: actors.customer }), 200);
    assert.equal(detail.order.status, 'pending_payment'); assert.equal(detail.payment, null);
    status(await request('/api/orders/' + fixtures.order.id), 401);
    status(await request('/api/cart', { method: 'PUT', actor: actors.customer, data: { productId: fixtures.productId, quantity: 1 } }), 404);
    const html = status(await request('/san-pham'), 200);
    assert.ok(!html.includes('data:image/'));
    const legacy = status(await request('/api/requests/' + fixtures.legacyOrder.id, { actor: actors.customer }), 200);
    assert.equal(legacy.paymentStatus, 'pending'); assert.equal(legacy.payment, undefined); assert.equal(legacy.qrUrl, undefined); assert.equal(legacy.accountNumber, undefined);
    status(await request('/api/requests/' + fixtures.legacyOrder.id), 404);
    const receipt = status(await request('/admin/requests/' + fixtures.legacyOrder.id, { actor: actors.admin }), 200);
    assert.ok(receipt.includes(fixtures.legacyOrder.id)); assert.ok(receipt.includes('Synthetic Sales Review')); assert.ok(!receipt.includes('img.vietqr.io')); assert.ok(!receipt.includes('SYNTHETIC TEST ONLY'));
  });
  await check('unapproved modern and legacy callbacks cannot write money ledgers or deliver inventory', async () => {
    const payload = { id: 940000001, transferType: 'in', transferAmount: fixtures.order.totalAmount, accountNumber: fakeReceiver, gateway: fakeBank, content: fixtures.order.transferCode };
    const raw = JSON.stringify(payload);
    const response = await fetch(sandbox.baseUrl + '/api/webhooks/sepay', { method: 'POST', headers: { 'content-type': 'application/json', ...sandbox.signed(raw) }, body: raw, signal: AbortSignal.timeout(15000) });
    await response.text(); assert.equal(response.status, 409);
    const legacyRaw = JSON.stringify({ id: 940000002, transferType: 'in', transferAmount: fixtures.legacyOrder.totalAmount, accountNumber: fakeReceiver, gateway: fakeBank, content: fixtures.legacyOrder.transferCode });
    const legacyCallback = await fetch(sandbox.baseUrl + '/api/webhooks/sepay', { method: 'POST', headers: { 'content-type': 'application/json', ...sandbox.signed(legacyRaw) }, body: legacyRaw, signal: AbortSignal.timeout(15000) });
    await legacyCallback.text(); assert.equal(legacyCallback.status, 409);
    (await read(async db => {
      assert.equal((await db.prepare("SELECT count(*) AS n FROM payment_transaction_registry").get()).n, 0);
      assert.equal((await db.prepare("SELECT count(*) AS n FROM commerce_payments").get()).n, 0);
      assert.equal((await db.prepare("SELECT count(*) AS n FROM commerce_deliveries").get()).n, 0);
      assert.equal((await db.prepare("SELECT status FROM commerce_inventory").get()).status, 'reserved');
      assert.equal((await db.prepare("SELECT count(*) AS n FROM sepay_transactions").get()).n, 0);
      assert.equal((await db.prepare("SELECT count(*) AS n FROM delivered_accounts").get()).n, 0);
      assert.equal((await db.prepare("SELECT payment_status FROM requests WHERE id=$1").get(fixtures.legacyOrder.id)).paymentStatus, 'pending');
    }));
    const cancelled = status(await request('/api/orders/' + fixtures.order.id + '/cancel', { method: 'POST', actor: actors.customer, data: {} }), 200);
    assert.equal(cancelled.order.status, 'cancelled');
    assert.equal((await read(async db => (await db.prepare("SELECT status FROM commerce_inventory").get()).status)), 'available');
  });
} finally {
  const directory = join(project, 'docs', 'qa', 'live-sales-' + new Date().toISOString().replace(/[:.]/g, '-'));
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, 'results.json'), JSON.stringify({ metadata, mode: 'LIVE_POLICY_WITH_INTENTIONALLY_INVALID_SYNTHETIC_BANK_BIN', noRealProviderCalls: true, results, counts: { pass: results.filter(item => item.status === 'PASS').length, fail: results.filter(item => item.status === 'FAIL').length } }, null, 2) + String.fromCharCode(10));
  console.log(JSON.stringify({ evidenceDirectory: directory, ...metadata, passed: results.filter(item => item.status === 'PASS').length, failed: results.filter(item => item.status === 'FAIL').length }));
  if (process.env.QA_KEEP_LIVE_SALES_SERVER === 'true') {
    console.log('Unverified LIVE-policy fixture retained for browser QA; intentionally invalid synthetic bank BIN prevents payable QR.');
    process.stdin.resume();
    await new Promise(resolveStop => { process.once('SIGINT', resolveStop); process.once('SIGTERM', resolveStop); process.stdin.once('data', resolveStop); });
    process.stdin.pause();
  }
  const cleanup = await sandbox.stop();
  await writeFile(join(directory, 'server.log'), sandbox.log());
  await writeFile(join(directory, 'cleanup.json'), JSON.stringify(cleanup, null, 2) + String.fromCharCode(10));
}
if (results.some(item => item.status === 'FAIL')) process.exitCode = 1;
