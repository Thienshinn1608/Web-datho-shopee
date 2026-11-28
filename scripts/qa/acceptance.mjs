import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { withQaPostgres } from './postgres-assertions.mjs';
import { startSandbox, project, testPassword, resetPassword, adminPassword, fakeReceiver, fakeBank } from './sandbox.mjs';
import { checkLegacyReconciliation } from './legacy-acceptance.mjs';
import { checkAccountLookup } from './account-lookup-acceptance.mjs';
import { checkCartRevalidation } from './cart-revalidation-acceptance.mjs';
import { checkShipping } from './shipping-acceptance.mjs';
import { checkLegacySupport } from './legacy-support-acceptance.mjs';

// This runner starts its own loopback server and temporary DB. It has no remote
// base-URL option, never calls a banking API, and SMTP accepts example.test only.
const startedAt = new Date().toISOString();
const results = [];
const evidenceDirectory = join(project, 'docs', 'qa', 'acceptance-' + startedAt.replace(/[:.]/g, '-'));
await mkdir(evidenceDirectory, { recursive: true });
const privacySource = await readFile(join(project, 'lib/privacy/privacy.ts'), 'utf8');
const termsSource = await readFile(join(project, 'lib/commerce/policies.ts'), 'utf8');
const privacyConsentVersion = privacySource.match(/privacyNoticeVersion = '([^']+)'/)?.[1];
const termsVersion = termsSource.match(/commerceTermsVersion = '([^']+)'/)?.[1];
assert.ok(privacyConsentVersion && termsVersion, 'Current consent versions must be readable');
const development = process.argv.includes('--dev');
if (development) process.env.QA_BUILD_DIR = '.next/postgres-acceptance';
const sandbox = await startSandbox({ legacyMigrationFixture: true, development, rateLimitEnabled: true });
const metadata = { startedAt, baseUrl: sandbox.baseUrl, controlUrl: sandbox.controlUrl, nextPid: sandbox.pid, dataDirectory: sandbox.directory, legacyFixtures: sandbox.legacyFixtures, paymentMode: 'SANDBOX_NO_REAL_PAYMENT', smtpMode: 'LOOPBACK_SYNTHETIC_ONLY' };
const persist = async () => writeFile(join(evidenceDirectory, 'results.json'), JSON.stringify({ metadata, results, counts: { pass: results.filter((r) => r.status === 'PASS').length, fail: results.filter((r) => r.status === 'FAIL').length } }, null, 2) + '\n');
async function check(name, callback) {
  const start = Date.now();
  try { const result = await callback(); results.push({ name, status: 'PASS', durationMs: Date.now() - start }); console.log('PASS ' + name); await persist(); return result; }
  catch (error) { results.push({ name, status: 'FAIL', durationMs: Date.now() - start, error: String(error?.message || error).slice(0, 1600) }); console.error('FAIL ' + name + ': ' + String(error?.message || error).slice(0, 400)); await persist(); return null; }
}
let nextIp = 10;
const client = () => ({ cookies: new Map(), ip: '127.20.0.' + nextIp++ });
const customer = client(); const other = client(); const admin = client(); const anonymous = client();
// Keep the enlarged isolated suite below the real application's shared Admin
// limiter. Production limits remain unchanged; invalid requests count too.
const adminRequestTimes = [];
const adminPacing = { maxRequests: 75, windowMs: 61_000, waits: 0, waitedMs: 0 };
metadata.adminPacing = adminPacing;
async function paceAdminRequest() {
  while (true) {
    const now = performance.now();
    while (adminRequestTimes.length && adminRequestTimes[0] <= now - adminPacing.windowMs) adminRequestTimes.shift();
    if (adminRequestTimes.length < adminPacing.maxRequests) { adminRequestTimes.push(now); return; }
    const waitMs = Math.min(60_000, Math.max(1, Math.ceil(adminRequestTimes[0] + adminPacing.windowMs - now) + 25));
    console.log('QA Admin request pacing: waiting ' + Math.ceil(waitMs / 1000) + 's');
    adminPacing.waits++; adminPacing.waitedMs += waitMs;
    await new Promise(resolve => setTimeout(resolve, waitMs));
  }
}
async function request(path, { method = 'GET', actor = anonymous, data, raw, headers: extra = {}, origin = method !== 'GET' } = {}) {
  assert.ok(path.startsWith('/') && !path.startsWith('//'), 'Local path required');
  if (actor === admin && path.startsWith('/api/admin/')) await paceAdminRequest();
  const headers = new Headers({ 'x-forwarded-for': actor.ip, ...extra });
  if (origin) headers.set('origin', typeof origin === 'string' ? origin : sandbox.baseUrl);
  if (actor.cookies.size) headers.set('cookie', [...actor.cookies].map(([key, value]) => key + '=' + value).join('; '));
  if (data !== undefined || raw !== undefined) headers.set('content-type', 'application/json');
  const response = await fetch(sandbox.baseUrl + path, { method, headers, body: raw ?? (data === undefined ? undefined : JSON.stringify(data)), redirect: 'manual', signal: AbortSignal.timeout(development ? 60000 : 15000) });
  for (const cookie of response.headers.getSetCookie()) { const part = cookie.split(';')[0]; const boundary = part.indexOf('='); const key = part.slice(0, boundary); const value = part.slice(boundary + 1); if (value) actor.cookies.set(key, value); else actor.cookies.delete(key); }
  const text = await response.text();
  let body; try { body = JSON.parse(text); } catch { body = text; }
  return { status: response.status, body, headers: response.headers };
}
function status(response, expected) { assert.equal(response.status, expected, `Expected HTTP ${expected}, got ${response.status}: ${typeof response.body === 'object' ? response.body?.error || '' : String(response.body).slice(0, 120)}`); return response.body; }
const consent = { privacyConsentVersion, termsVersion };
async function register(email, actor, separateOtp = false) {
  const details = { name: 'Synthetic Customer', email, password: testPassword, passwordConfirmation: testPassword, privacyConsentVersion };
  status(await request(separateOtp ? '/api/user/send-otp' : '/api/user/register', { method: 'POST', actor, data: separateOtp ? { email } : details }), 200);
  const code = sandbox.smtp.latestCode(email); assert.match(code || '', /^\d{6}$/, 'The local SMTP sink must receive the OTP');
  const wrongCode = code === '000000' ? '000001' : '000000';
  status(await request('/api/user/verify', { method: 'POST', actor, data: { ...details, name: 'Unverified Details', password: 'Unverified-password-999!', passwordConfirmation: 'Unverified-password-999!', code: wrongCode } }), 400);
  const verified = await request('/api/user/verify', { method: 'POST', actor, data: { ...details, code } });
  status(verified, 201);
  assert.match(verified.headers.get('set-cookie') || '', /HttpOnly/i);
  assert.match(verified.headers.get('set-cookie') || '', /SameSite=Strict/i);
  assert.ok(actor.cookies.has('shopee_customer'));
  status(await request('/api/user/verify', { method: 'POST', actor, data: { ...details, code } }), 400);
  status(await request('/api/user/login', { method: 'POST', actor, data: { identifier: email, password: testPassword } }), 200);
  status(await request('/api/user/login', { method: 'POST', actor, data: { identifier: email, password: 'Unverified-password-999!' } }), 401);
}
async function adminAction(data, expected = 200) { return status(await request('/api/admin/commerce', { method: 'POST', actor: admin, data }), expected); }
async function addToCart(product, quantity = 1, actor = customer) { return status(await request('/api/cart', { method: 'PUT', actor, data: { productId: product.id, quantity, price: 1, totalAmount: 1 } }), 200).cart; }
async function checkout(actor = customer, key = randomUUID()) { return status(await request('/api/checkout', { method: 'POST', actor, headers: { 'Idempotency-Key': key }, data: consent }), 200); }
async function orderDetail(order, actor = customer) { return status(await request('/api/orders/' + order.id, { actor }), 200).order; }
let transaction = 10000;
async function webhook(order, overrides = {}, options = {}) {
  const payload = { id: transaction++, transferType: 'in', transferAmount: order.totalAmount, accountNumber: fakeReceiver, gateway: fakeBank, content: 'SANDBOX ' + order.transferCode, ...overrides };
  const raw = JSON.stringify(payload);
  const response = await request('/api/webhooks/sepay', { method: 'POST', raw, headers: { ...sandbox.signed(raw, options.timestamp), ...options.headers }, origin: false });
  return { ...response, transactionId: payload.id };
}

let instant; let subscriptionProduct; let manual; let firstOrder; let manualOrder; let subscription; let legacy; let capturedPayment;
try {
  await check('server security headers and health', async () => { const r = await request('/api/health'); status(r, 200); assert.equal(r.headers.get('x-content-type-options'), 'nosniff'); assert.equal(r.headers.get('x-frame-options'), 'DENY'); });
  await check('anonymous and customer cannot access Admin or another role', async () => { status(await request('/api/admin/commerce'), 401); status(await request('/api/cart'), 401); });
  await check('register OTP through local SMTP, reject wrong/replayed codes', () => register('customer@example.test', customer));
  await check('email-first OTP registration uses the same safe path', () => register('other@example.test', other, true));
  await check('SMTP delivery failure cancels the pending OTP instead of accepting it', async () => {
    const email = 'smtp-rejection@example.test'; sandbox.smtp.rejectRecipients.add(email);
    try { status(await request('/api/user/send-otp', { method: 'POST', actor: client(), data: { email } }), 503); }
    finally { sandbox.smtp.rejectRecipients.delete(email); }
    await withQaPostgres(sandbox, async db => { assert.equal((await db.prepare("SELECT COUNT(*) AS count FROM pending_registrations WHERE email=$1").get(email)).count, 0); });
    status(await request('/api/user/send-otp', { method: 'POST', actor: client(), data: { email } }), 200);
    assert.match(sandbox.smtp.latestCode(email) || '', /^\d{6}$/);
  });
  await check('admin login is a separate credential and cookie flow', async () => {
    status(await request('/api/admin/commerce', { actor: customer }), 401);
    status(await request('/api/admin/login', { method: 'POST', actor: admin, data: { username: 'sandbox-admin', password: 'wrong' } }), 401);
    const login = await request('/api/admin/login', { method: 'POST', actor: admin, data: { username: 'sandbox-admin', password: adminPassword } }); status(login, 200); assert.ok(admin.cookies.has('shopee_admin')); status(await request('/api/admin/commerce', { actor: admin }), 200);
  });
  await checkLegacyReconciliation({ check, request, status, admin, customer, anonymous, sandbox, privacyConsentVersion, webhook });
  await checkAccountLookup({ check, request, status, admin, customer, other, anonymous, sandbox, privacyConsentVersion, webhook });
  await checkCartRevalidation({ check, request, status, admin, other, sandbox, privacyConsentVersion, termsVersion });
  await checkShipping({ check, request, status, customer, other, admin, anonymous, webhook, privacyConsentVersion, sandbox });
  await checkLegacySupport({ check, request, status, customer, other, admin, anonymous, webhook, privacyConsentVersion, sandbox, client, register });
  await check('mutations reject cross-origin, malformed and oversized JSON', async () => {
    status(await request('/api/cart', { method: 'PUT', actor: customer, origin: 'https://evil.example', data: { productId: randomUUID(), quantity: 1 } }), 403);
    status(await request('/api/user/login', { method: 'POST', raw: '{' }), 400);
    status(await request('/api/user/login', { method: 'POST', raw: JSON.stringify({ payload: 'x'.repeat(1100) }) }), 413);
    status(await request('/api/admin/products', { method: 'POST', actor: admin, origin: 'https://evil.example', data: {} }), 403);
  });
  await check('Admin creates products, encrypted stock and hidden products', async () => {
    async function product(slug, kind = 'digital', fulfillment = 'instant') {
      const input = { slug, name: 'Synthetic ' + slug, description: 'Local test fixture only', kind, fulfillment, price: kind === 'subscription' ? 10000 : 25000, durationDays: kind === 'subscription' ? 30 : 0, warrantyDays: 7, active: true };
      const saved = status(await request('/api/admin/products', { method: 'POST', actor: admin, data: input }), 200).product;
      const payloads = Array.from({ length: 6 }, (_, index) => 'SYNTHETIC-' + slug + '-SECRET-' + index);
      status(await request('/api/admin/products/' + saved.id + '/inventory', { method: 'POST', actor: admin, data: { payloads } }), 200); return saved;
    }
    instant = await product('instant-fixture'); subscriptionProduct = await product('subscription-fixture', 'subscription'); manual = await product('manual-fixture', 'digital', 'manual');
    const hidden = status(await request('/api/admin/products', { method: 'POST', actor: admin, data: { slug: 'hidden-fixture', name: 'Hidden fixture', description: '', kind: 'digital', fulfillment: 'instant', price: 1000, durationDays: 0, warrantyDays: 0, active: false } }), 200).product;
    const catalog = status(await request('/api/products'), 200); assert.ok(catalog.products.some((p) => p.id === instant.id)); assert.ok(!catalog.products.some((p) => p.id === hidden.id)); assert.ok(!JSON.stringify(catalog).includes('SECRET-'));
    status(await request('/api/products/' + hidden.id), 404);
  });
  await check('cart CRUD is owner-scoped, uses server prices and validates stock', async () => {
    const cart = await addToCart(instant, 2); assert.equal(cart.totalAmount, instant.price * 2); assert.equal(cart.items[0].quantity, 2);
    const otherCart = status(await request('/api/cart', { actor: other }), 200).cart; assert.equal(otherCart.items.length, 0);
    status(await request('/api/cart', { method: 'PUT', actor: customer, data: { productId: instant.id, quantity: -1 } }), 400);
    status(await request('/api/cart', { method: 'PUT', actor: customer, data: { productId: instant.id, quantity: 20 } }), 409);
    await addToCart(instant, 0); assert.equal(status(await request('/api/cart', { actor: customer }), 200).cart.items.length, 0); await addToCart(instant);
  });
  await check('checkout enforces consent and idempotency without delivering unpaid secrets', async () => {
    status(await request('/api/checkout', { method: 'POST', actor: customer, headers: { 'Idempotency-Key': randomUUID() }, data: {} }), 400);
    status(await request('/api/checkout', { method: 'POST', actor: customer, data: consent }), 400);
    const key = randomUUID(); const created = await checkout(customer, key); firstOrder = created.order;
    assert.equal(firstOrder.status, 'pending_payment'); assert.equal(firstOrder.totalAmount, instant.price); assert.equal(firstOrder.items[0].deliveries.length, 0);
    assert.equal(created.payment.sandbox, true); assert.match(created.payment.qrUrl, /^data:image\/svg\+xml,/); assert.equal(created.payment.accountNumber, 'TEST-ONLY');
    assert.equal((await checkout(customer, key)).order.id, firstOrder.id);
    status(await request('/api/orders/' + firstOrder.id, { actor: other }), 404);
    status(await request('/api/orders/' + firstOrder.id + '/cancel', { method: 'POST', actor: other, data: {} }), 404);
  });
  await check('SePay rejects auth tampering, stale/future timestamps and byte overflow', async () => {
    status(await webhook(firstOrder, {}, { headers: { 'x-sepay-signature': 'sha256=invalid' } }), 401);
    status(await webhook(firstOrder, {}, { timestamp: Math.floor(Date.now() / 1000) - 301 }), 401);
    status(await webhook(firstOrder, {}, { timestamp: Math.floor(Date.now() / 1000) + 301 }), 401);
    const raw = 'x'.repeat(20001); status(await request('/api/webhooks/sepay', { method: 'POST', raw, origin: false, headers: sandbox.signed(raw) }), 413);
    assert.equal((await orderDetail(firstOrder)).paymentStatus, 'pending');
  });
  await check('SePay ignores wrong receiver, bank, amount, direction and ambiguous references', async () => {
    for (const replacement of [{ accountNumber: '1111111111' }, { gateway: 'OTHER' }, { transferAmount: firstOrder.totalAmount - 1 }, { transferType: 'out' }, { content: 'X' + firstOrder.transferCode + 'Z' }, { content: firstOrder.transferCode + ' DATHOABCDEF012345' }]) { status(await webhook(firstOrder, replacement), 200); assert.equal((await orderDetail(firstOrder)).paymentStatus, 'pending'); }
  });
  await check('valid signed SePay confirms and fulfills exactly once', async () => {
    capturedPayment = await webhook(firstOrder); status(capturedPayment, 200); const fulfilled = await orderDetail(firstOrder); assert.equal(fulfilled.status, 'fulfilled'); assert.equal(fulfilled.paymentStatus, 'confirmed'); assert.equal(fulfilled.items[0].deliveries.length, 1); assert.match(fulfilled.items[0].deliveries[0], /^SYNTHETIC-/);
    status(await webhook(firstOrder, { id: capturedPayment.transactionId }), 200); assert.deepEqual((await orderDetail(firstOrder)).items[0].deliveries, fulfilled.items[0].deliveries);
    status(await request('/api/orders/' + firstOrder.id + '/cancel', { method: 'POST', actor: customer, data: {} }), 409);
  });
  await check('legacy request status GET works without Origin and prevents cross-domain payment reuse', async () => {
    const body = { type: 'order', quantity: 1, name: 'Synthetic Customer', phone: '0900000001', email: 'customer@example.test', productUrl: 'https://shopee.vn/synthetic-fixture', productDetails: 'Synthetic only', voucher: '40', address: 'Synthetic local test address', warranty: false, note: '', privacyConsentVersion };
    legacy = status(await request('/api/requests', { method: 'POST', actor: customer, headers: { 'Idempotency-Key': randomUUID() }, data: body }), 201);
    assert.equal(legacy.payment.sandbox, true);
    status(await webhook({ totalAmount: legacy.payment.amount, transferCode: legacy.payment.transferCode }, { id: capturedPayment.transactionId }), 200);
    assert.equal(status(await request('/api/requests/' + legacy.id, { actor: customer, origin: false }), 200).paymentStatus, 'pending');
    status(await request('/api/requests/' + legacy.id, { actor: anonymous, origin: false }), 404);
    status(await request('/api/requests/' + legacy.id, { actor: other }), 404);
    status(await webhook({ totalAmount: legacy.payment.amount, transferCode: legacy.payment.transferCode }), 200);
    assert.equal(status(await request('/api/requests/' + legacy.id, { actor: customer }), 200).paymentStatus, 'confirmed');
  });
  await check('manual delivery requires Admin and confirmed payment', async () => {
    await addToCart(manual); manualOrder = (await checkout()).order;
    const deliveries = [{ itemId: manualOrder.items[0].id, payloads: ['SYNTHETIC-MANUAL-DELIVERY'] }];
    await adminAction({ action: 'fulfill', orderId: manualOrder.id, deliveries }, 409);
    status(await request('/api/admin/commerce', { method: 'POST', actor: customer, data: { action: 'fulfill', orderId: manualOrder.id, deliveries } }), 401);
    status(await webhook(manualOrder), 200); assert.equal((await orderDetail(manualOrder)).status, 'paid');
    await adminAction({ action: 'fulfill', orderId: manualOrder.id, deliveries }); assert.equal((await orderDetail(manualOrder)).items[0].deliveries[0], 'SYNTHETIC-MANUAL-DELIVERY');
    await adminAction({ action: 'fulfill', orderId: manualOrder.id, deliveries }, 409);
  });
  await check('approved refund blocks undelivered paid manual content until a synthetic refund is recorded', async () => {
    await addToCart(manual); const order = (await checkout()).order;
    status(await webhook(order), 200); assert.equal((await orderDetail(order)).status, 'paid');
    const itemId = order.items[0].id; const payload = 'SYNTHETIC-MANUAL-BLOCKED-BY-REFUND';
    const claim = status(await request('/api/orders/' + order.id + '/claims', { method: 'POST', actor: customer, data: { itemId, kind: 'refund', reason: 'Synthetic pre-delivery refund fixture' } }), 200).claim;
    assert.equal((await adminAction({ action: 'resolve_claim', claimId: claim.id, resolution: { action: 'approve_refund', note: 'Synthetic only; no transfer' } })).claim.status, 'refund_approved');
    const snapshot = () => withQaPostgres(sandbox, async db => ({ inventory: await db.prepare("SELECT * FROM commerce_inventory WHERE item_id=$1 ORDER BY id").all(itemId), deliveries: await db.prepare("SELECT * FROM commerce_deliveries WHERE item_id=$1 ORDER BY id").all(itemId), subscriptions: await db.prepare("SELECT * FROM commerce_subscriptions WHERE order_id=$1 ORDER BY id").all(order.id), auditCount: (await db.prepare("SELECT COUNT(*) AS count FROM commerce_audit").get()).count }));
    const before = (await snapshot());
    assert.equal(before.inventory.length, 1); assert.equal(before.inventory[0].status, 'reserved');
    assert.equal(before.deliveries.length, 0); assert.equal(before.subscriptions.length, 0);
    const fulfill = { action: 'fulfill', orderId: order.id, deliveries: [{ itemId, payloads: [payload] }] };
    await adminAction(fulfill, 409); assert.deepEqual((await snapshot()), before);
    const blocked = await orderDetail(order); assert.equal(blocked.status, 'paid'); assert.equal(blocked.items[0].deliveries.length, 0);
    const ownerPage = status(await request('/khach-hang', { actor: customer }), 200); assert.ok(!ownerPage.includes(payload));
    const record = { action: 'record_refund', claimId: claim.id, reference: 'SYNTHETIC-REFUND-BLOCKED-MANUAL', amount: order.totalAmount };
    assert.equal((await adminAction(record)).claim.status, 'refunded');
    assert.equal((await adminAction(record)).claim.refundedAmount, order.totalAmount);
    const refunded = await orderDetail(order); assert.equal(refunded.status, 'refunded'); assert.equal(refunded.paymentStatus, 'refunded'); assert.equal(refunded.items[0].deliveries.length, 0);
    await adminAction(fulfill, 409);
    const after = (await snapshot()); assert.equal(after.deliveries.length, 0); assert.equal(after.subscriptions.length, 0); assert.ok(after.inventory.every(unit => unit.status === 'retired'));
  });
  await check('warranty ownership, replacement inventory and refund approval are enforced', async () => {
    const input = { itemId: firstOrder.items[0].id, kind: 'warranty', reason: 'Synthetic warranty fixture' };
    status(await request('/api/orders/' + firstOrder.id + '/claims', { method: 'POST', actor: other, data: input }), 404);
    const claim = status(await request('/api/orders/' + firstOrder.id + '/claims', { method: 'POST', actor: customer, data: input }), 200).claim;
    status(await request('/api/orders/' + firstOrder.id + '/claims', { method: 'POST', actor: customer, data: input }), 409);
    const previousDelivery = (await orderDetail(firstOrder)).items[0].deliveries[0];
    assert.equal((await adminAction({ action: 'resolve_claim', claimId: claim.id, resolution: { action: 'replace', note: 'Synthetic replacement' } })).claim.status, 'replaced');
    const replacement = (await orderDetail(firstOrder)).items[0].deliveries;
    assert.equal(replacement.length, 1); assert.notEqual(replacement[0], previousDelivery);
    const refund = status(await request('/api/orders/' + firstOrder.id + '/claims', { method: 'POST', actor: customer, data: { ...input, kind: 'refund', reason: 'Synthetic refund fixture' } }), 200).claim;
    await adminAction({ action: 'record_refund', claimId: refund.id, reference: 'SYNTHETIC-REFUND-UNAPPROVED', amount: firstOrder.totalAmount }, 409);
    await adminAction({ action: 'resolve_claim', claimId: refund.id, resolution: { action: 'approve_refund', note: 'Synthetic only; no transfer' } });
    await adminAction({ action: 'record_refund', claimId: refund.id, reference: 'SYNTHETIC-OVER', amount: firstOrder.totalAmount + 1 }, 409);
    const record = { action: 'record_refund', claimId: refund.id, reference: 'SYNTHETIC-REFUND-001', amount: firstOrder.totalAmount };
    assert.equal((await adminAction(record)).claim.status, 'refunded'); assert.equal((await adminAction(record)).claim.refundedAmount, firstOrder.totalAmount);
    const final = await orderDetail(firstOrder); assert.equal(final.paymentStatus, 'refunded'); assert.equal(final.items[0].deliveries.length, 0);
  });
  await check('subscription starts on payment, renews through checkout and cancels without charging', async () => {
    await addToCart(subscriptionProduct); const order = (await checkout()).order;
    assert.equal(status(await request('/api/subscriptions', { actor: customer }), 200).subscriptions.length, 0);
    status(await webhook(order), 200); subscription = status(await request('/api/subscriptions', { actor: customer }), 200).subscriptions[0]; assert.equal(subscription.status, 'active');
    status(await request('/api/subscriptions/' + subscription.id + '/cancel', { method: 'POST', actor: other, data: {} }), 404);
    const renewal = status(await request('/api/subscriptions/' + subscription.id + '/renew', { method: 'POST', actor: customer, headers: { 'Idempotency-Key': randomUUID() }, data: consent }), 200).order;
    assert.equal(status(await request('/api/subscriptions', { actor: customer }), 200).subscriptions[0].endsAt, subscription.endsAt);
    status(await webhook(renewal), 200); const renewed = status(await request('/api/subscriptions', { actor: customer }), 200).subscriptions[0]; assert.ok(Date.parse(renewed.endsAt) > Date.parse(subscription.endsAt));
    assert.equal(status(await request('/api/subscriptions/' + subscription.id + '/cancel', { method: 'POST', actor: customer, data: {} }), 200).subscription.status, 'cancelled');
  });
  await check('cancel pending order releases stock exactly once', async () => {
    const before = status(await request('/api/products/' + instant.id), 200).product.availableCount; await addToCart(instant); const order = (await checkout()).order;
    assert.equal(status(await request('/api/products/' + instant.id), 200).product.availableCount, before - 1);
    for (let i = 0; i < 2; i++) assert.equal(status(await request('/api/orders/' + order.id + '/cancel', { method: 'POST', actor: customer, data: {} }), 200).order.status, 'cancelled');
    assert.equal(status(await request('/api/products/' + instant.id), 200).product.availableCount, before);
    status(await webhook(order), 200); assert.equal((await orderDetail(order)).status, 'cancelled');
  });
  await check('password reset revokes existing cookies and consumes the OTP once', async () => {
    const stale = client(); stale.cookies = new Map(customer.cookies);
    status(await request('/api/user/password-reset/send-otp', { method: 'POST', actor: customer, data: { email: 'customer@example.test' } }), 200);
    const code = sandbox.smtp.latestCode('customer@example.test'); assert.match(code || '', /^\d{6}$/);
    const data = { email: 'customer@example.test', code, password: resetPassword, passwordConfirmation: resetPassword };
    status(await request('/api/user/password-reset', { method: 'POST', actor: customer, data }), 200);
    status(await request('/api/cart', { actor: stale }), 401); status(await request('/api/orders/' + firstOrder.id, { actor: stale }), 401);
    // A separate IP keeps this security check independent from registration throttles.
    const login = client(); status(await request('/api/user/password-reset', { method: 'POST', actor: login, data }), 400);
    status(await request('/api/user/login', { method: 'POST', actor: login, data: { identifier: 'customer@example.test', password: testPassword } }), 401);
    status(await request('/api/user/login', { method: 'POST', actor: login, data: { identifier: 'customer@example.test', password: resetPassword } }), 200);
    customer.cookies = new Map(login.cookies); status(await request('/api/cart', { actor: customer }), 200);
  });
  await check('login attempts are throttled', async () => { const actor = client(); for (let i = 0; i < 10; i++) status(await request('/api/user/login', { method: 'POST', actor, data: { identifier: 'nobody@example.test', password: 'Wrong-password-123!' } }), 401); status(await request('/api/user/login', { method: 'POST', actor, data: { identifier: 'nobody@example.test', password: 'Wrong-password-123!' } }), 429); });
  await check('rotating trusted proxy IPs does not bypass per-identifier login limits', async () => {
    for (let index = 0; index < 10; index++) status(await request('/api/user/login', { method: 'POST', actor: client(), data: { identifier: 'distributed@example.test', password: 'Wrong-password-123!' } }), 401);
    status(await request('/api/user/login', { method: 'POST', actor: client(), data: { identifier: 'DISTRIBUTED@example.test', password: 'Wrong-password-123!' } }), 429);
    for (let index = 0; index < 5; index++) status(await request('/api/admin/login', { method: 'POST', actor: client(), data: { username: 'missing-admin', password: 'wrong' } }), 401);
    status(await request('/api/admin/login', { method: 'POST', actor: client(), data: { username: 'missing-admin', password: 'wrong' } }), 429);
  });
  await check('Admin dashboard and encrypted PostgreSQL maintain integrity after lifecycle', async () => {
    const body = status(await request('/api/admin/commerce', { actor: admin }), 200); assert.ok(body.dashboard.orders >= 5); assert.ok(body.dashboard.refundedAmount > 0); assert.equal(body.dashboard.netRevenue, body.dashboard.grossRevenue - body.dashboard.refundedAmount);
    await withQaPostgres(sandbox, async db => {
      assert.deepEqual(await db.prepare("SELECT conname FROM pg_constraint WHERE connamespace=current_schema()::regnamespace AND NOT convalidated").all(), []);
      const units = await db.prepare("SELECT encrypted FROM commerce_inventory").all();
      assert.ok(units.length > 0); assert.ok(units.every((unit) => !unit.encrypted.includes('SYNTHETIC-')));
      const receipts = await db.prepare("SELECT t.payload,CASE WHEN r.user_id IS NULL AND r.name='' AND r.phone='' AND r.email='' THEN 1 ELSE 0 END AS erased FROM sepay_transactions t LEFT JOIN requests r ON r.id=t.request_id UNION ALL SELECT p.payload,CASE WHEN o.user_id IS NULL THEN 1 ELSE 0 END AS erased FROM commerce_payments p LEFT JOIN commerce_orders o ON o.id=p.order_id").all();
      assert.ok(receipts.length > 0);
      for (const receipt of receipts) {
        const stored = typeof receipt.payload === 'string' ? JSON.parse(receipt.payload) : receipt.payload;
        if (receipt.erased) assert.deepEqual(stored, {}, 'Anonymized payments retain amounts/references but no webhook payload');
        else assert.match(stored.rawBodySha256, /^[a-f0-9]{64}$/);
        assert.equal(stored.accountNumber, undefined); assert.equal(stored.content, undefined);
      }
    });
  });
  await check('customer and Admin logout clear their own cookies', async () => {
    const c = client(); c.cookies = new Map(other.cookies); status(await request('/api/user/logout', { method: 'POST', actor: c, data: {} }), 200); assert.equal(c.cookies.has('shopee_customer'), false); status(await request('/api/cart', { actor: c }), 401);
    const a = client(); a.cookies = new Map(admin.cookies); status(await request('/api/admin/logout', { method: 'POST', actor: a, data: {} }), 200); assert.equal(a.cookies.has('shopee_admin'), false); status(await request('/api/admin/commerce', { actor: a }), 401);
  });
} finally {
  await persist();
  await writeFile(join(evidenceDirectory, 'server.log'), sandbox.log());
  console.log(JSON.stringify({ evidenceDirectory, ...metadata, passed: results.filter((r) => r.status === 'PASS').length, failed: results.filter((r) => r.status === 'FAIL').length }));
  if (process.env.QA_KEEP_SERVER === 'true') {
    console.log('Sandbox retained for browser QA. Synthetic customer login: customer@example.test with the password declared in scripts/qa/sandbox.mjs.');
    process.stdin.resume();
    await new Promise((resolveStop) => { process.once('SIGINT', resolveStop); process.once('SIGTERM', resolveStop); process.stdin.once('data', resolveStop); });
    process.stdin.pause();
  }
  const cleanup = await sandbox.stop();
  await writeFile(join(evidenceDirectory, 'server.log'), sandbox.log());
  await writeFile(join(evidenceDirectory, 'cleanup.json'), JSON.stringify(cleanup, null, 2) + '\n');
}
process.exitCode = results.some((r) => r.status === 'FAIL') ? 1 : 0;
