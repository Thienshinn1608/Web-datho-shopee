import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { startSandbox, project, adminPassword, testPassword, fakeReceiver, fakeBank } from './sandbox.mjs';

// Own loopback Next process, fresh PostgreSQL schema, local SMTP and signed
// synthetic callbacks only. No remote URL option or external payment calls.
const development = process.argv.includes('--dev');
if (development) process.env.QA_BUILD_DIR = '.next/promotion-qa';
const startedAt = new Date().toISOString();
const directory = join(project, 'docs/qa/thienstore-ui/promotions-http-' + startedAt.replace(/[:.]/g, '-'));
await mkdir(directory, { recursive: true });
const privacySource = await readFile(join(project, 'lib/privacy/privacy.ts'), 'utf8');
const termsSource = await readFile(join(project, 'lib/commerce/policies.ts'), 'utf8');
const privacyConsentVersion = privacySource.match(/privacyNoticeVersion = '([^']+)'/)?.[1];
const termsVersion = termsSource.match(/commerceTermsVersion = '([^']+)'/)?.[1];
assert.ok(privacyConsentVersion && termsVersion, 'Current consent versions must be readable');
const consent = { privacyConsentVersion, termsVersion };
const results = [];
let sandbox, cleanup;
let actorSequence = 30;
const actor = () => ({ cookies: new Map(), ip: '127.30.0.' + actorSequence++ });
const root = actor(), owner = actor(), other = actor(), reader = actor(), anonymous = actor();
const metadata = { startedAt, fixture: development ? 'ISOLATED_DEVELOPMENT_POSTGRES_TLS' : 'PRODUCTION_BUILD_POSTGRES_TLS', paymentMode: 'SANDBOX_NO_REAL_PAYMENT', smtpMode: 'LOOPBACK_SYNTHETIC_ONLY', expiryMode: 'OWNED_SQL_SEEDED_PAST_RESERVATION_NO_CLOCK_OR_GUARD_BYPASS' };
async function persist() {
  await writeFile(join(directory, 'results.json'), JSON.stringify({ metadata, results, counts: { pass: results.filter(row => row.status === 'PASS').length, fail: results.filter(row => row.status === 'FAIL').length }, cleanup }, null, 2) + String.fromCharCode(10));
}
async function check(name, callback) {
  const began = Date.now();
  try { const value = await callback(); results.push({ name, status: 'PASS', durationMs: Date.now() - began }); console.log('PASS ' + name); await persist(); return value; }
  catch (error) { results.push({ name, status: 'FAIL', durationMs: Date.now() - began, error: String(error?.message || error).slice(0, 1000) }); console.error('FAIL ' + name + ': ' + String(error?.message || error).slice(0, 500)); await persist(); throw error; }
}
async function request(path, { user = anonymous, method = 'GET', data, raw, headers: extra = {}, origin = method !== 'GET' } = {}) {
  assert.ok(path.startsWith('/') && !path.startsWith('//'), 'Local path required');
  const headers = new Headers({ 'x-forwarded-for': user.ip, ...extra });
  if (origin) headers.set('Origin', origin === true ? sandbox.baseUrl : origin);
  if (data !== undefined || raw !== undefined) headers.set('Content-Type', 'application/json');
  if (user.cookies.size) headers.set('Cookie', [...user.cookies].map(([name, value]) => name + '=' + value).join('; '));
  const response = await fetch(sandbox.baseUrl + path, { method, headers, body: raw ?? (data === undefined ? undefined : JSON.stringify(data)), redirect: 'manual', signal: AbortSignal.timeout(development ? 60_000 : 20_000) });
  for (const cookie of response.headers.getSetCookie()) { const part = cookie.split(';')[0], boundary = part.indexOf('='); const name = part.slice(0, boundary), value = part.slice(boundary + 1); if (value) user.cookies.set(name, value); else user.cookies.delete(name); }
  const text = await response.text(); let body; try { body = JSON.parse(text); } catch { body = text; }
  return { status: response.status, body, headers: response.headers };
}
function status(response, expected) {
  assert.equal(response.status, expected, 'Expected HTTP ' + expected + ', got ' + response.status + ': ' + (typeof response.body === 'object' ? response.body?.error || '' : String(response.body).slice(0, 120)));
  return response.body;
}
async function register(user, email) {
  const data = { name: 'Synthetic Promotion Customer', email, password: testPassword, passwordConfirmation: testPassword, privacyConsentVersion };
  status(await request('/api/user/register', { user, method: 'POST', data }), 200);
  const code = sandbox.smtp.latestCode(email); assert.match(code || '', /^\d{6}$/);
  status(await request('/api/user/verify', { user, method: 'POST', data: { ...data, code } }), 201);
}
const base = { code: 'SYNTHETIC5K', name: 'Synthetic literal %_ promotion', discountType: 'fixed', discountValue: 5000, maxDiscount: null, minSubtotal: 0, totalLimit: 20, perUserLimit: 10, startsAt: new Date(Date.now() - 86_400_000).toISOString(), endsAt: new Date(Date.now() + 86_400_000).toISOString(), productKind: 'all', productIds: [], status: 'active' };
const create = async data => status(await request('/api/admin/promotions', { user: root, method: 'POST', data: { ...base, ...data } }), 200).promotion;
const detail = async id => status(await request('/api/admin/promotions/' + id, { user: root }), 200).promotion;
const update = async (promotion, changes) => status(await request('/api/admin/promotions/' + promotion.id, { user: root, method: 'POST', data: { ...promotion, status: 'active', ...changes, action: 'update', expectedVersion: promotion.version } }), 200).promotion;
const quote = async (user, productIds, couponCode, extra = {}) => request('/api/cart/quote', { user, method: 'POST', data: { productIds, couponCode, ...extra } });
const clear = async user => status(await request('/api/cart', { user, method: 'DELETE' }), 200).cart;
const add = async (user, product) => status(await request('/api/cart', { user, method: 'PUT', data: { productId: product.id, quantity: 1, unitPrice: 1, totalAmount: 1 } }), 200).cart;
const checkout = async (user, key, couponCode, productIds, extra = {}) => request('/api/checkout', { user, method: 'POST', headers: { 'Idempotency-Key': key }, data: { ...consent, couponCode, productIds, ...extra } });
const orderDetail = async (user, order) => status(await request('/api/orders/' + order.id, { user }), 200).order;
const cancel = async (user, order) => status(await request('/api/orders/' + order.id + '/cancel', { user, method: 'POST', data: {} }), 200).order;
const adminAction = async (data, expected = 200) => status(await request('/api/admin/commerce', { user: root, method: 'POST', data }), expected);
let nextTransaction = 930000000;
async function webhook(order, overrides = {}, extraHeaders = {}) {
  const payload = { id: nextTransaction++, transferType: 'in', transferAmount: order.totalAmount, accountNumber: fakeReceiver, gateway: fakeBank, content: 'SYNTHETIC PROMOTION QA ' + order.transferCode, ...overrides };
  const raw = JSON.stringify(payload);
  return { ...await request('/api/webhooks/sepay', { method: 'POST', raw, headers: { ...sandbox.signed(raw), ...extraHeaders }, origin: false }), transactionId: payload.id };
}
async function product(slug, price) {
  const input = { slug, name: 'Synthetic ' + slug, description: 'Isolated promotion fixture only', kind: 'digital', fulfillment: 'instant', price, durationDays: 0, warrantyDays: 7, active: true, actor: 'forged-client-actor' };
  const saved = status(await request('/api/admin/products', { user: root, method: 'POST', data: input }), 200).product;
  status(await request('/api/admin/products/' + saved.id + '/inventory', { user: root, method: 'POST', data: { payloads: Array.from({ length: 12 }, (_, index) => 'SYNTHETIC-PROMO-SECRET-' + slug + '-' + index) } }), 200);
  return saved;
}
async function approveAndRefund(user, order, prefix) {
  const claim = status(await request('/api/orders/' + order.id + '/claims', { user, method: 'POST', data: { itemId: order.items[0].id, kind: 'refund', reason: 'Synthetic promotion refund accounting only' } }), 200).claim;
  const approved = (await adminAction({ action: 'resolve_claim', claimId: claim.id, resolution: { action: 'approve_refund', note: 'Synthetic review; no transfer is initiated' } })).claim;
  assert.equal(approved.approvedAmount, order.items[0].totalAmount);
  await adminAction({ action: 'record_refund', claimId: claim.id, reference: prefix + '-over-cap', amount: approved.approvedAmount + 1 }, 409);
  await adminAction({ action: 'record_refund', claimId: claim.id, reference: prefix + '-partial', amount: 1 });
  const rest = { action: 'record_refund', claimId: claim.id, reference: prefix + '-rest', amount: approved.approvedAmount - 1 };
  await adminAction(rest); await adminAction(rest);
  assert.equal((await orderDetail(user, order)).paymentStatus, 'refunded');
  return claim;
}

// Construct one already-expired synthetic reservation in the owned schema.
// This avoids waiting 30 minutes and does not alter an HTTP-created order,
// disable triggers, change clocks, or weaken application configuration.
async function seedExpiredReservation(promotion, selected) {
  assert.match(sandbox.database.schema, /^thienstore_qa_[a-f0-9]{32}$/);
  const userId = (await sandbox.database.query('SELECT id FROM users WHERE email=$1', ['promotion-owner@example.test'])).rows[0].id;
  const id = randomUUID(), itemId = randomUUID(), code = 'DATHO' + id.replaceAll('-', '').slice(0, 12).toUpperCase();
  const createdAt = new Date(Date.now() - 31 * 60_000), expiresAt = new Date(Date.now() - 60_000);
  const totalAmount = selected.price - promotion.discountValue;
  await sandbox.database.withClient(async client => {
    await client.query('BEGIN');
    await client.query("INSERT INTO commerce_orders(id,user_id,total_amount,transfer_code,status,payment_status,idempotency_key,fingerprint,consent_version,expires_at,created_at,updated_at,checkout_selection,subtotal_amount,discount_amount,coupon_code,promotion_id) VALUES($1,$2,$3,$4,'pending_payment','pending',$5,'synthetic-past-fixture',$6,$7,$8,$8,'all',$9,$10,$11,$12)", [id, userId, totalAmount, code, 'seeded-expiry-' + id, JSON.stringify({ privacy: privacyConsentVersion, terms: termsVersion }), expiresAt, createdAt, selected.price, promotion.discountValue, promotion.code, promotion.id]);
    await client.query("INSERT INTO commerce_order_items(id,order_id,product_id,product_name,kind,fulfillment,quantity,unit_price,total_amount,duration_days,warranty_days,sales_review_fingerprint,subtotal_amount,discount_amount) VALUES($1,$2,$3,$4,'digital','instant',1,$5,$6,0,7,$7,$5,$8)", [itemId, id, selected.id, selected.name, selected.price, totalAmount, selected.salesReviewFingerprint, promotion.discountValue]);
    const held = await client.query("UPDATE commerce_inventory SET status='reserved',item_id=$1,updated_at=$2 WHERE id=(SELECT id FROM commerce_inventory WHERE product_id=$3 AND status='available' ORDER BY created_at,id LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING id", [itemId, createdAt, selected.id]);
    assert.equal(held.rowCount, 1);
    await client.query("INSERT INTO promotion_redemptions(order_id,promotion_id,user_id,status,discount_amount,expires_at,created_at) VALUES($1,$2,$3,'reserved',$4,$5,$6)", [id, promotion.id, userId, promotion.discountValue, expiresAt, createdAt]);
    await client.query("INSERT INTO promotion_audit(id,promotion_id,actor,action,version,details,created_at) VALUES($1,$2,'synthetic-fixture','reserved',$3,$4,$5)", [randomUUID(), promotion.id, promotion.version, JSON.stringify({ orderId: id, discountAmount: promotion.discountValue, setup: 'already-expired synthetic reservation' }), createdAt]);
    await client.query('COMMIT');
  });
  return { id, totalAmount, transferCode: code, items: [{ id: itemId }] };
}

try {
  sandbox = await startSandbox({ development, port: Number(process.env.PROMOTION_QA_PORT || 3122), rateLimitEnabled: true });
  Object.assign(metadata, { baseUrl: sandbox.baseUrl, schema: sandbox.database.schema, nextPid: sandbox.pid });
  await check('fresh schema and anonymous API/SSR boundaries are protected', async () => {
    const version = Number((await sandbox.database.query('SELECT max(version) AS version FROM schema_migrations')).rows[0].version); assert.ok(version >= 13); metadata.migrationVersion = version;
    for (const path of ['/api/admin/promotions', '/api/cart']) status(await request(path), 401);
    status(await request('/api/cart/quote', { method: 'POST', data: { couponCode: base.code } }), 401);
    status(await request('/admin/promotions'), 307);
  });
  await check('real OTP customers and separate root session authenticate locally', async () => {
    await register(owner, 'promotion-owner@example.test'); await register(other, 'promotion-other@example.test');
    status(await request('/api/admin/login', { user: root, method: 'POST', data: { username: 'sandbox-admin', password: adminPassword } }), 200);
    status(await request('/api/admin/promotions', { user: owner }), 401); status(await request('/api/cart', { user: root }), 401);
  });
  let main;
  await check('CSRF, body limits and strict promotion validation fail closed', async () => {
    for (const origin of [false, 'https://untrusted.example']) status(await request('/api/admin/promotions', { user: root, method: 'POST', origin, data: base }), 403);
    for (const change of [{ discountValue: '5000' }, { discountType: 'percentage', discountValue: 100 }, { startsAt: '2026-02-30T00:00:00Z' }, { productIds: ['invalid'] }]) status(await request('/api/admin/promotions', { user: root, method: 'POST', data: { ...base, ...change } }), 400);
    status(await request('/api/admin/promotions', { user: root, method: 'POST', raw: '{' }), 400);
    status(await request('/api/cart/quote', { user: owner, method: 'POST', raw: JSON.stringify({ padding: 'x'.repeat(16_001) }) }), 413);
    main = await create({}); status(await request('/api/admin/promotions', { user: root, method: 'POST', data: base }), 409);
  });
  await check('read-only promotion staff can inspect but cannot mutate or cross permissions', async () => {
    const role = status(await request('/api/admin/staff', { user: root, method: 'POST', data: { action: 'saveRole', name: 'Synthetic promotion reader', description: 'QA only', permissions: ['promotions.read'] } }), 200).role;
    status(await request('/api/admin/staff', { user: root, method: 'POST', data: { action: 'saveStaff', username: 'qa.promotion', name: 'Synthetic reader', email: 'promotion-reader@example.test', roleId: role.id, status: 'active', password: testPassword } }), 200);
    status(await request('/api/admin/login', { user: reader, method: 'POST', data: { username: 'qa.promotion', password: testPassword } }), 200);
    status(await request('/api/admin/promotions', { user: reader }), 200); status(await request('/api/admin/promotions/' + main.id, { user: reader }), 200); status(await request('/admin/promotions', { user: reader }), 200);
    status(await request('/api/admin/promotions', { user: reader, method: 'POST', data: base }), 403);
    status(await request('/api/admin/promotions/' + main.id, { user: reader, method: 'POST', data: { action: 'archive', expectedVersion: main.version } }), 403);
    status(await request('/api/admin/products', { user: reader }), 403); status(await request('/api/admin/activity', { user: reader }), 403);
  });
  await check('optimistic revisions have one concurrent winner and search stays literal', async () => {
    const responses = await Promise.all(['first %_', 'second %_'].map(name => request('/api/admin/promotions/' + main.id, { user: root, method: 'POST', data: { ...base, action: 'update', name, expectedVersion: main.version } })));
    assert.deepEqual(responses.map(value => value.status).sort(), [200, 409]); main = await detail(main.id); assert.equal(main.version, 2); assert.equal(main.audit.length, 2);
    assert.equal(status(await request('/api/admin/promotions?search=' + encodeURIComponent('%_'), { user: root }), 200).total, 1);
    assert.equal(status(await request('/api/admin/promotions?search=' + encodeURIComponent("' OR 1=1 --"), { user: root }), 200).total, 0);
    for (const search of ['page=-1', 'status=invalid', 'pageSize=NaN']) status(await request('/api/admin/promotions?' + search, { user: root }), 400);
    status(await request('/api/admin/promotions/' + randomUUID(), { user: root }), 404);
    status(await request('/api/admin/promotions/' + main.id, { user: root, method: 'DELETE' }), 405);
  });
  let a, b;
  await check('catalogue and stock use real HTTP APIs and trusted audit attribution', async () => {
    a = await product('promotion-a', 20_000); b = await product('promotion-b', 30_001);
    const audits = (await sandbox.database.query("SELECT details->>'actor' AS actor FROM commerce_audit WHERE target_id=ANY($1::text[])", [[a.id, b.id]])).rows;
    assert.equal(audits.length, 4); assert.ok(audits.every(row => row.actor === 'bootstrap'));
    assert.equal(JSON.stringify(status(await request('/api/products'), 200)).includes('SYNTHETIC-PROMO-SECRET-'), false);
  });
  await check('quotes use current scoped integer prices without holding quota', async () => {
    await add(owner, a); await add(owner, b); const percent = await create({ code: 'SYNTHETIC33', discountType: 'percentage', discountValue: 33, maxDiscount: 15_000 });
    const response = status(await quote(owner, undefined, percent.code, { totalAmount: 1, discountAmount: 999999 }), 200); assert.match(response.quote.coupon.id, /^[a-f0-9-]{36}$/); assert.equal(response.quote.subtotalAmount, 50_001); assert.equal(response.quote.discountAmount, 15_000); assert.equal(response.quote.totalAmount, 35_001); assert.deepEqual(response.quote.items.map(row => row.discountAmount).sort((x, y) => x - y), [6000, 9000]);
    assert.equal(Number((await sandbox.database.query('SELECT count(*) AS count FROM promotion_redemptions')).rows[0].count), 0);
    const scoped = await create({ code: 'SCOPEDPROMO', productIds: [b.id], minSubtotal: 30_001 });
    status(await quote(owner, [a.id], scoped.code), 400); assert.equal(status(await quote(owner, [b.id], scoped.code), 200).quote.discountAmount, 5000);
    status(await quote(other, [a.id], main.code), 409);
    for (const couponCode of [null, [main.code], "' OR 1=1 --"]) status(await quote(owner, undefined, couponCode), 400);
    for (const origin of [false, 'https://untrusted.example']) status(await request('/api/cart/quote', { user: owner, method: 'POST', origin, data: { couponCode: main.code } }), 403);
  });
  let selected, selectedKey;
  await check('selected checkout revalidates changed prices and ignores client money', async () => {
    status(await quote(owner, [a.id], main.code), 200);
    for (const origin of [false, 'https://untrusted.example']) status(await request('/api/checkout', { user: owner, method: 'POST', origin, headers: { 'Idempotency-Key': randomUUID() }, data: { ...consent, productIds: [a.id], couponCode: main.code } }), 403);
    a = status(await request('/api/admin/products', { user: root, method: 'POST', data: { ...a, price: 30_000 } }), 200).product;
    selectedKey = randomUUID(); const created = status(await checkout(owner, selectedKey, main.code, [a.id], { totalAmount: 1, discountAmount: 99_999, subtotalAmount: 1, userId: randomUUID() }), 200); selected = created.order;
    assert.equal(selected.subtotalAmount, 30_000); assert.equal(selected.discountAmount, 5000); assert.equal(selected.totalAmount, 25_000); assert.equal(selected.items[0].unitPrice, 30_000); assert.equal(selected.items[0].totalAmount, 25_000); assert.equal(created.payment.amount, 25_000); assert.equal(created.payment.sandbox, true);
    assert.deepEqual(status(await request('/api/cart', { user: owner }), 200).cart.items.map(row => row.productId), [b.id]);
    assert.equal(status(await checkout(owner, selectedKey, main.code.toLowerCase(), [a.id]), 200).order.id, selected.id);
    status(await checkout(owner, selectedKey, undefined, [a.id]), 409); status(await checkout(owner, selectedKey, main.code, [b.id]), 409);
    status(await request('/api/orders/' + selected.id, { user: other }), 404); status(await request('/api/orders/' + selected.id), 401);
    status(await request('/api/orders/' + selected.id + '/cancel', { user: other, method: 'POST', data: {} }), 404);
  });
  await check('signed synthetic payment accepts only net amount and replays exactly once', async () => {
    status(await webhook(selected, {}, { 'x-sepay-signature': 'sha256=invalid' }), 401);
    status(await webhook(selected, { transferAmount: selected.subtotalAmount }), 200); assert.equal((await orderDetail(owner, selected)).paymentStatus, 'pending');
    const paid = await webhook(selected); status(paid, 200); status(await webhook(selected, { id: paid.transactionId }), 200);
    const order = await orderDetail(owner, selected); assert.equal(order.paymentStatus, 'confirmed'); assert.equal(order.status, 'fulfilled'); assert.equal(order.items[0].deliveries.length, 1);
    const ledger = (await sandbox.database.query('SELECT count(*) AS count,sum(amount) AS amount FROM commerce_payments WHERE order_id=$1', [selected.id])).rows[0]; assert.equal(Number(ledger.count), 1); assert.equal(Number(ledger.amount), selected.totalAmount); assert.equal((await detail(main.id)).consumedCount, 1);
  });
  await check('refund approval caps at paid line net and partial reference replays do not duplicate', async () => {
    const claim = await approveAndRefund(owner, selected, 'SYNTHETIC-PROMO-NET');
    const ledger = (await sandbox.database.query('SELECT count(*) AS count,sum(amount) AS amount FROM commerce_refunds WHERE claim_id=$1', [claim.id])).rows[0]; assert.equal(Number(ledger.count), 2); assert.equal(Number(ledger.amount), selected.totalAmount); assert.equal((await detail(main.id)).consumedCount, 1);
    assert.deepEqual((await orderDetail(owner, selected)).items[0].deliveries, []);
  });
  await check('two HTTP checkouts compete for one quota slot and cancellation releases once', async () => {
    const limited = await create({ code: 'QUOTAONE', totalLimit: 1, perUserLimit: 1 });
    for (const user of [owner, other]) { await clear(user); await add(user, b); }
    const customers = [owner, other], attempts = await Promise.all(customers.map(user => checkout(user, randomUUID(), limited.code)));
    assert.deepEqual(attempts.map(value => value.status).sort(), [200, 409]); const winnerIndex = attempts.findIndex(value => value.status === 200), winner = customers[winnerIndex], loser = customers[1 - winnerIndex], held = attempts[winnerIndex].body.order;
    assert.equal((await detail(limited.id)).reservedCount, 1);
    await Promise.all([cancel(winner, held), cancel(winner, held)]); assert.equal((await detail(limited.id)).reservedCount, 0);
    const released = (await sandbox.database.query("SELECT count(*) AS count FROM promotion_audit WHERE promotion_id=$1 AND action='released'", [limited.id])).rows[0]; assert.equal(Number(released.count), 1);
    const next = status(await checkout(loser, randomUUID(), limited.code), 200).order; status(await webhook(next), 200); await approveAndRefund(loser, next, 'SYNTHETIC-PROMO-QUOTA');
    const final = await detail(limited.id); assert.equal(final.consumedCount, 1); assert.equal(final.availableCount, 0);
    await add(winner, b); status(await checkout(winner, randomUUID(), limited.code), 409);
  });
  await check('inactive and past or future promotion windows reject new quotes', async () => {
    await clear(owner); await add(owner, b);
    const rows = [await create({ code: 'INACTIVEPROMO', status: 'inactive' }), await create({ code: 'PASTPROMO', startsAt: new Date(Date.now() - 172_800_000).toISOString(), endsAt: new Date(Date.now() - 86_400_000).toISOString() }), await create({ code: 'FUTUREPROMO', startsAt: new Date(Date.now() + 86_400_000).toISOString(), endsAt: new Date(Date.now() + 172_800_000).toISOString() })];
    for (const promotion of rows) status(await quote(owner, undefined, promotion.code), 400);
  });
  await check('past synthetic reservation expires through HTTP cleanup and cannot be paid late', async () => {
    const promotion = await create({ code: 'SEEDEXPIRY', totalLimit: 1, perUserLimit: 1 }); const expired = await seedExpiredReservation(promotion, b);
    assert.equal((await orderDetail(owner, expired)).status, 'expired'); status(await webhook(expired), 200);
    const usage = (await sandbox.database.query('SELECT status FROM promotion_redemptions WHERE order_id=$1', [expired.id])).rows[0]; assert.equal(usage.status, 'released');
    assert.equal(Number((await sandbox.database.query('SELECT count(*) AS count FROM commerce_payments WHERE order_id=$1', [expired.id])).rows[0].count), 0);
    await clear(other); await add(other, b); const next = status(await checkout(other, randomUUID(), promotion.code), 200).order; assert.equal(next.discountAmount, 5000); await cancel(other, next);
    assert.equal((await detail(promotion.id)).reservedCount, 0);
  });
  await check('held promotion snapshots survive edits and archive while new uses stop', async () => {
    await clear(owner); await add(owner, a); const held = status(await checkout(owner, randomUUID(), main.code), 200).order;
    main = await detail(main.id); status(await request('/api/admin/promotions/' + main.id, { user: root, method: 'POST', data: { ...main, action: 'update', code: 'RENAMED', expectedVersion: main.version } }), 409);
    main = await update(main, { discountValue: 1000 });
    main = status(await request('/api/admin/promotions/' + main.id, { user: root, method: 'POST', data: { action: 'archive', expectedVersion: main.version } }), 200).promotion;
    await add(owner, a); status(await quote(owner, undefined, main.code), 400); status(await request('/api/admin/promotions/' + main.id, { user: root, method: 'POST', data: { ...base, action: 'update', expectedVersion: main.version } }), 409);
    status(await webhook(held), 200); assert.equal((await orderDetail(owner, held)).discountAmount, 5000);
  });
  await check('old no-code retries remain compatible and bind the original empty coupon', async () => {
    await clear(owner); await add(owner, a); const key = randomUUID(); const created = status(await checkout(owner, key), 200).order;
    assert.equal(created.discountAmount, 0); assert.equal(created.couponCode, ''); assert.equal(status(await checkout(owner, key, ''), 200).order.id, created.id);
    status(await checkout(owner, key, base.code), 409); await cancel(owner, created);
  });
  await check('final private API responses expose safe audits and financial snapshots remain consistent', async () => {
    const page = status(await request('/api/admin/promotions?status=archived&pageSize=1', { user: root }), 200); assert.equal(page.items.length, 1); assert.equal(page.items[0].id, main.id); assert.equal(page.items[0].status, 'archived');
    const audit = status(await request('/api/admin/activity?domain=promotions&pageSize=50', { user: root }), 200); assert.ok(audit.items.some(row => row.actor === 'bootstrap'));
    const encoded = JSON.stringify([page, audit]); assert.equal(encoded.includes('SYNTHETIC-PROMO-SECRET-'), false); assert.equal(encoded.includes('Sandbox-password-'), false);
    const inconsistent = (await sandbox.database.query('SELECT count(*) AS count FROM commerce_orders o WHERE o.promotion_id IS NOT NULL AND (o.discount_amount<>(SELECT coalesce(sum(i.discount_amount),0) FROM commerce_order_items i WHERE i.order_id=o.id) OR o.total_amount<>(SELECT coalesce(sum(i.total_amount),0) FROM commerce_order_items i WHERE i.order_id=o.id))')).rows[0]; assert.equal(Number(inconsistent.count), 0);
  });
} catch (error) {
  if (!results.some(row => row.status === 'FAIL')) results.push({ name: 'fixture lifecycle', status: 'FAIL', error: String(error?.message || error).slice(0, 1000) });
  process.exitCode = 1;
} finally {
  if (sandbox) {
    try { cleanup = await sandbox.stop(); }
    catch (error) { cleanup = { status: 'FAIL', error: String(error?.message || error).slice(0, 600) }; results.push({ name: 'owned fixture cleanup', status: 'FAIL' }); process.exitCode = 1; }
  }
  metadata.finishedAt = new Date().toISOString(); await persist();
  console.log('Promotion HTTP evidence: ' + directory);
}
