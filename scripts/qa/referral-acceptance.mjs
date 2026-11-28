import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { startSandbox, project, adminPassword, testPassword, fakeReceiver, fakeBank } from './sandbox.mjs';

// Operator-run only: isolated loopback Next/PostgreSQL/TLS and local SMTP.
// No remote target, real email, payment, scheduler or owner-database mutation.
const development = process.argv.includes('--dev');
const directory = join(project, 'docs/qa/thienstore-ui/referrals-http-' + new Date().toISOString().replace(/[:.]/g, '-'));
await mkdir(directory, { recursive: true });
const privacyConsentVersion = (await readFile(join(project, 'lib/privacy/privacy.ts'), 'utf8')).match(/privacyNoticeVersion = '([^']+)'/)?.[1];
const termsVersion = (await readFile(join(project, 'lib/commerce/policies.ts'), 'utf8')).match(/commerceTermsVersion = '([^']+)'/)?.[1];
assert.ok(privacyConsentVersion && termsVersion);
const consent = { privacyConsentVersion, termsVersion };
const results = [];
let sandbox, cleanup;
let sequence = 60;
const actor = () => ({ cookies: new Map(), ip: '127.31.0.' + sequence++ });
const root = actor(), alice = actor(), bob = actor(), charlie = actor(), reader = actor(), anonymous = actor();
const policy = { rateBps: 1000, holdDays: 7, maxReward: 1000000, productKind: 'all', includeRenewals: false, maxSpendBps: 9999, terms: 'Synthetic local referral policy only. Refunds reverse reward; spent reward creates debt offset by future earnings. No cash withdrawal.', acknowledgeReversalDebt: true };
let program, member, secondMember, order, product;
async function persist() {
  await writeFile(join(directory, 'results.json'), JSON.stringify({ metadata: { fixture: 'ISOLATED_POSTGRES_TLS', mode: development ? 'DEVELOPMENT' : 'PRODUCTION_BUILD', payment: 'SIGNED_SYNTHETIC_CALLBACK_ONLY', smtp: 'LOOPBACK_SYNTHETIC_ONLY', positiveCreditTender: 'REAL_POSTGRES_DOMAIN_SUITE_NOT_THIS_HTTP_RUNNER' }, results, counts: { pass: results.filter(r => r.status === 'PASS').length, fail: results.filter(r => r.status === 'FAIL').length }, cleanup }, null, 2) + '\n');
}
async function check(name, callback) {
  const began = Date.now();
  try { await callback(); results.push({ name, status: 'PASS', durationMs: Date.now() - began }); console.log('PASS ' + name); await persist(); }
  catch (error) { results.push({ name, status: 'FAIL', error: String(error?.message || error).slice(0, 1000) }); await persist(); throw error; }
}
async function request(path, { user = anonymous, method = 'GET', data, raw, headers: extra = {}, origin = method !== 'GET' } = {}) {
  assert.ok(path.startsWith('/') && !path.startsWith('//'));
  const headers = new Headers({ 'x-forwarded-for': user.ip, ...extra });
  if (origin) headers.set('Origin', origin === true ? sandbox.baseUrl : origin);
  if (data !== undefined || raw !== undefined) headers.set('Content-Type', 'application/json');
  if (user.cookies.size) headers.set('Cookie', [...user.cookies].map(([key, value]) => key + '=' + value).join('; '));
  const response = await fetch(sandbox.baseUrl + path, { method, headers, body: raw ?? (data === undefined ? undefined : JSON.stringify(data)), redirect: 'manual', signal: AbortSignal.timeout(development ? 60000 : 20000) });
  for (const cookie of response.headers.getSetCookie()) {
    const part = cookie.split(';')[0], split = part.indexOf('='), key = part.slice(0, split), value = part.slice(split + 1);
    if (value) user.cookies.set(key, value); else user.cookies.delete(key);
  }
  const text = await response.text(); let body; try { body = JSON.parse(text); } catch { body = text; }
  return { status: response.status, body, headers: response.headers };
}
function status(response, expected = 200) { assert.equal(response.status, expected, 'Expected ' + expected + ', got ' + response.status + ': ' + String(response.body?.error || response.body).slice(0, 200)); return response.body; }
async function register(user, email, code = '', verifyHint = '') {
  status(await request('/api/user/send-otp', { user, method: 'POST', data: { email, referralCode: code } }));
  const otp = sandbox.smtp.latestCode(email); assert.match(otp || '', /^\d{6}$/);
  status(await request('/api/user/verify', { user, method: 'POST', data: { name: 'Synthetic Referral Customer', email, password: testPassword, passwordConfirmation: testPassword, privacyConsentVersion, code: otp, referralCode: verifyHint } }), 201);
}
const admin = (data, expected = 200) => request('/api/admin/commerce', { user: root, method: 'POST', data }).then(value => status(value, expected));
const customerState = user => request('/api/referrals', { user }).then(value => status(value));
const enroll = (user, policyVersion = program.version) => request('/api/referrals/enroll', { user, method: 'POST', data: { policyVersion, acceptTerms: true, userId: randomUUID() } }).then(value => status(value));
const publish = (change = {}) => request('/api/admin/referrals/policy', { user: root, method: 'POST', data: { action: 'publish', ...policy, expectedVersion: program.version, ...change } });
const ownedOrder = () => request('/api/orders/' + order.id, { user: bob }).then(value => status(value).order);
let transaction = 960000000;
async function webhook(amount, id = transaction++, signature) {
  const raw = JSON.stringify({ id, transferType: 'in', transferAmount: amount, accountNumber: fakeReceiver, gateway: fakeBank, content: 'SYNTHETIC REFERRAL QA ' + order.transferCode });
  return { ...await request('/api/webhooks/sepay', { method: 'POST', raw, headers: signature ?? sandbox.signed(raw), origin: false }), transactionId: id };
}
try {
  sandbox = await startSandbox({ development, port: 3123, rateLimitEnabled: true });
  await check('session boundaries and disabled initial program contain no fabricated balance', async () => {
    status(await request('/api/referrals'), 401); status(await request('/api/admin/referrals'), 401);
    await register(alice, 'referral-alice@example.test');
    const state = await customerState(alice); assert.equal(state.program.enabled, false); assert.equal(state.member, null); assert.equal(state.summary, null);
    status(await request('/api/referrals/enroll', { user: alice, method: 'POST', data: { policyVersion: 1, acceptTerms: true } }), 409);
    status(await request('/api/admin/login', { user: root, method: 'POST', data: { username: 'sandbox-admin', password: adminPassword } }));
    status(await request('/api/referrals', { user: root }), 401); status(await request('/api/admin/referrals', { user: alice }), 401);
    program = status(await request('/api/admin/referrals/policy', { user: root })).program;
  });
  await check('policy CSRF validation and explicit consent fail closed before valid publication', async () => {
    for (const origin of [false, 'https://untrusted.example']) status(await request('/api/admin/referrals/policy', { user: root, method: 'POST', origin, data: { action: 'publish', ...policy, expectedVersion: 0 } }), 403);
    for (const change of [{ rateBps: 10000 }, { rateBps: '1000' }, { holdDays: 6 }, { acknowledgeReversalDebt: false }, { terms: '' }]) status(await publish(change), 400);
    status(await request('/api/admin/referrals/policy', { user: root, method: 'POST', raw: '{' }), 400);
    program = status(await publish()).program; assert.equal(program.enabled, true); assert.equal(program.version, 1);
    status(await request('/api/referrals/enroll', { user: alice, method: 'POST', data: { policyVersion: 1, acceptTerms: false } }), 400);
    status(await request('/api/referrals/enroll', { user: alice, method: 'POST', raw: JSON.stringify({ padding: 'x'.repeat(16001) }) }), 413);
    member = (await enroll(alice)).member; assert.match(member.code, /^[A-F0-9]{12}$/); assert.equal((await enroll(alice)).member.code, member.code);
  });
  await check('reader permission can inspect referral data but cannot mutate or cross module rights', async () => {
    const role = status(await request('/api/admin/staff', { user: root, method: 'POST', data: { action: 'saveRole', name: 'Synthetic referral reader', description: 'Local QA only', permissions: ['referrals.read'] } })).role;
    status(await request('/api/admin/staff', { user: root, method: 'POST', data: { action: 'saveStaff', username: 'qa.referral', name: 'Synthetic reader', email: 'referral-reader@example.test', roleId: role.id, status: 'active', password: testPassword } }));
    status(await request('/api/admin/login', { user: reader, method: 'POST', data: { username: 'qa.referral', password: testPassword } }));
    status(await request('/api/admin/referrals', { user: reader })); status(await request('/api/admin/referrals/' + member.id, { user: reader })); status(await request('/admin/referrals', { user: reader }));
    status(await request('/api/admin/referrals', { user: reader, method: 'POST', data: { action: 'settle' } }), 403);
    status(await request('/api/admin/referrals/policy', { user: reader, method: 'POST', data: { action: 'disable', expectedVersion: 1 } }), 403);
    status(await request('/api/admin/products', { user: reader }), 403);
  });
  await check('OTP verified attribution ignores client referrer changes and customer lists stay owner scoped', async () => {
    await register(bob, 'referral-bob@example.test', member.code); secondMember = (await enroll(bob)).member;
    await register(charlie, 'referral-charlie@example.test', member.code, secondMember.code);
    const own = status(await request('/api/referrals/referred', { user: alice })); assert.equal(own.total, 2);
    assert.equal(status(await request('/api/referrals/referred?userId=' + member.id, { user: bob })).total, 0);
    assert.equal((await customerState(bob)).member.id, secondMember.id);
    assert.ok(!JSON.stringify(own).includes('referral-bob')); assert.ok(!JSON.stringify(own).includes('referral-charlie'));
    const response = await request('/api/referrals', { user: alice, origin: false }); status(response); assert.match(response.headers.get('cache-control'), /no-store/);
  });
  await check('literal SQL payloads pagination and unavailable capabilities cannot create financial actions', async () => {
    for (const search of ["' OR 1=1 --", '%_']) assert.equal(status(await request('/api/admin/referrals?search=' + encodeURIComponent(search), { user: root })).total, 0);
    for (const query of ['page=-1', 'pageSize=999', 'status=invalid']) status(await request('/api/admin/referrals?' + query, { user: root }), 400);
    status(await request('/api/admin/referrals/' + randomUUID(), { user: root }), 404);
    status(await request('/api/admin/referrals/' + member.id, { user: alice }), 401);
    status(await request('/api/admin/referrals', { user: root, method: 'POST', data: { action: 'adjust', amount: 100000 } }), 400);
    const capabilities = (await customerState(alice)).program.capabilities; assert.equal(capabilities.withdraw, false); assert.equal(capabilities.adjust, false); assert.equal(capabilities.campaigns, false);
  });
  await check('real catalogue checkout and signed payment create one pending source only after actual fulfillment', async () => {
    product = status(await request('/api/admin/products', { user: root, method: 'POST', data: { slug: 'referral-http-product', name: 'Synthetic referral product', description: 'Local fixture only', kind: 'digital', fulfillment: 'instant', price: 25000, durationDays: 0, warrantyDays: 7, active: true } })).product;
    status(await request('/api/admin/products/' + product.id + '/inventory', { user: root, method: 'POST', data: { payloads: ['SYNTHETIC-REFERRAL-SECRET-A', 'SYNTHETIC-REFERRAL-SECRET-B'] } }));
    status(await request('/api/cart', { user: bob, method: 'PUT', data: { productId: product.id, quantity: 1 } }));
    status(await request('/api/cart/quote', { user: bob, method: 'POST', data: { walletAmount: 1 } }), 409);
    const key = randomUUID(); order = status(await request('/api/checkout', { user: bob, method: 'POST', headers: { 'Idempotency-Key': key }, data: { ...consent, walletAmount: 0, totalAmount: 1, userId: member.id } })).order;
    assert.equal(order.totalAmount, 25000); assert.equal(order.externalAmount, 25000); assert.equal((await customerState(alice)).summary.pendingEarned, 0);
    status(await request('/api/orders/' + order.id, { user: alice }), 404);
    status(await webhook(1)); assert.equal((await ownedOrder()).paymentStatus, 'pending');
    status(await webhook(25000, undefined, { 'x-sepay-signature': 'sha256=invalid' }), 401);
    const paid = await webhook(25000); status(paid); status(await webhook(25000, paid.transactionId));
    assert.equal((await ownedOrder()).status, 'fulfilled'); assert.equal((await customerState(alice)).summary.pendingEarned, 2500);
    const ledger = status(await request('/api/referrals/ledger', { user: alice })); assert.equal(ledger.total, 1); assert.equal(ledger.items[0].kind, 'pending');
    assert.equal(status(await request('/api/referrals/ledger', { user: bob })).total, 0); assert.ok(!JSON.stringify(ledger).includes('SYNTHETIC-REFERRAL-SECRET'));
    assert.equal(status(await request('/api/admin/referrals', { user: root, method: 'POST', data: { action: 'settle', limit: 1 } })).released, 0);
  });
  await check('refund quote and replay-safe cumulative refunds reverse the exact pending reward', async () => {
    const claim = status(await request('/api/orders/' + order.id + '/claims', { user: bob, method: 'POST', data: { itemId: order.items[0].id, kind: 'refund', reason: 'Synthetic referral source refund' } })).claim;
    await admin({ action: 'resolve_claim', claimId: claim.id, resolution: { action: 'approve_refund', note: 'Synthetic review only' } });
    for (const [index, amount] of [1, 24999].entries()) {
      const quote = (await admin({ action: 'quote_refund', claimId: claim.id, amount })).quote; assert.deepEqual(quote, { amount, walletAmount: 0, externalAmount: amount });
      const data = { action: 'record_refund', claimId: claim.id, reference: 'referral-http-refund-' + index, ...quote };
      await admin(data); await admin(data);
    }
    const summary = (await customerState(alice)).summary; assert.equal(summary.pendingEarned, 0); assert.equal(summary.netEarned, 0); assert.equal(summary.availableBalance, 0);
    assert.equal((await ownedOrder()).paymentStatus, 'refunded');
    const ledger = (await sandbox.database.query('SELECT count(*) AS n,sum(amount) AS amount FROM commerce_refunds')).rows[0]; assert.equal(Number(ledger.n), 2); assert.equal(Number(ledger.amount), 25000);
  });
  await check('policy CAS reacceptance suspension and disable preserve immutable financial history', async () => {
    const responses = await Promise.all([publish({ rateBps: 900 }), publish({ rateBps: 800 })]); assert.deepEqual(responses.map(r => r.status).sort(), [200, 409]);
    program = status(await request('/api/admin/referrals/policy', { user: root })).program;
    assert.notEqual((await customerState(alice)).member.acceptedPolicyId, program.policy.id); assert.equal((await enroll(alice)).member.code, member.code);
    const detail = status(await request('/api/admin/referrals/' + member.id, { user: root }));
    const change = { action: 'status', status: 'suspended', expectedVersion: detail.version, reason: 'Synthetic reviewed suspension', actor: 'forged-client-actor' };
    const suspended = status(await request('/api/admin/referrals/' + member.id, { user: root, method: 'POST', data: change })).member;
    status(await request('/api/admin/referrals/' + member.id, { user: root, method: 'POST', data: change }), 409);
    status(await request('/api/referrals/enroll', { user: alice, method: 'POST', data: { policyVersion: program.version, acceptTerms: true } }), 409);
    status(await request('/api/admin/referrals/' + member.id, { user: root, method: 'POST', data: { ...change, status: 'active', expectedVersion: suspended.version } }));
    program = status(await request('/api/admin/referrals/policy', { user: root, method: 'POST', data: { action: 'disable', expectedVersion: program.version } })).program;
    assert.equal(program.enabled, false); assert.equal((await customerState(alice)).summary.netEarned, 0);
    const snapshot = (await sandbox.database.query('SELECT p.version FROM referral_order_terms t JOIN referral_policies p ON p.id=t.policy_id WHERE order_id=$1', [order.id])).rows[0]; assert.equal(snapshot.version, 1);
    const audits = (await sandbox.database.query("SELECT actor FROM referral_audit WHERE action IN('policy.published','member.suspended','policy.disabled')")).rows; assert.ok(audits.length >= 4); assert.ok(audits.every(row => row.actor === 'bootstrap'));
  });
} catch (error) {
  if (!results.some(r => r.status === 'FAIL')) results.push({ name: 'fixture lifecycle', status: 'FAIL', error: String(error?.message || error).slice(0, 1000) });
  console.error('Referral HTTP acceptance failed: ' + String(error?.message || error).slice(0, 600)); process.exitCode = 1;
} finally {
  if (sandbox) { try { cleanup = await sandbox.stop(); } catch { cleanup = { status: 'FAIL' }; process.exitCode = 1; } }
  await persist();
  console.log(JSON.stringify({ evidence: directory, pass: results.filter(r => r.status === 'PASS').length, fail: results.filter(r => r.status === 'FAIL').length, cleanup }));
}
