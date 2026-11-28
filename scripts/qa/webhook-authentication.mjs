import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { startSandbox, project, testPassword, adminPassword, fakeReceiver, fakeBank } from './sandbox.mjs';

const results = [];
const privacySource = await readFile(join(project, 'lib/privacy/privacy.ts'), 'utf8');
const termsSource = await readFile(join(project, 'lib/commerce/policies.ts'), 'utf8');
const privacyConsentVersion = privacySource.match(/privacyNoticeVersion = '([^']+)'/)?.[1];
const termsVersion = termsSource.match(/commerceTermsVersion = '([^']+)'/)?.[1];
assert.ok(privacyConsentVersion && termsVersion);
for (const mode of ['hmac-short', 'hmac-malformed', 'api-key-short', 'api-key-malformed', 'invalid-hmac-valid-api-key', 'api-key-valid']) {
  const sandbox = await startSandbox({ port: 3103, webhookAuthFixture: mode });
  const customer = new Map(); const admin = new Map();
  async function call(path, method, data, cookies, expected) {
    const headers = { 'content-type': 'application/json', origin: sandbox.baseUrl, 'x-forwarded-for': '127.31.0.1', 'Idempotency-Key': randomUUID() };
    if (cookies.size) headers.cookie = [...cookies].map(([key, value]) => key + '=' + value).join('; ');
    const response = await fetch(sandbox.baseUrl + path, { method, headers, body: data === undefined ? undefined : JSON.stringify(data), signal: AbortSignal.timeout(15000) });
    for (const item of response.headers.getSetCookie()) { const pair = item.split(';')[0]; const split = pair.indexOf('='); cookies.set(pair.slice(0, split), pair.slice(split + 1)); }
    const text = await response.text(); let body; try { body = JSON.parse(text); } catch { body = text; }
    assert.equal(response.status, expected, `${mode} ${path}: HTTP ${response.status}`); return body;
  }
  const read = callback => { const db = new DatabaseSync(join(sandbox.directory, 'requests.sqlite'), { readOnly: true }); try { return callback(db); } finally { db.close(); } };
  try {
    const email = 'webhook-auth@example.test';
    const details = { email, name: 'Synthetic Webhook Customer', password: testPassword, passwordConfirmation: testPassword, privacyConsentVersion };
    await call('/api/user/register', 'POST', details, customer, 200);
    const code = sandbox.smtp.latestCode(email); assert.match(code || '', /^\d{6}$/);
    await call('/api/user/verify', 'POST', { ...details, code }, customer, 201);
    await call('/api/admin/login', 'POST', { username: 'sandbox-admin', password: adminPassword }, admin, 200);
    const product = (await call('/api/admin/products', 'POST', { slug: 'webhook-auth-fixture', name: 'Synthetic Webhook', description: '', kind: 'digital', fulfillment: 'instant', price: 25000, durationDays: 0, warrantyDays: 7, active: true }, admin, 200)).product;
    await call('/api/admin/products/' + product.id + '/inventory', 'POST', { payloads: ['SYNTHETIC-WEBHOOK-AUTH-SECRET'] }, admin, 200);
    await call('/api/cart', 'PUT', { productId: product.id, quantity: 1 }, customer, 200);
    // A non-payable sandbox order models an existing order during misconfiguration.
    const { order, payment } = await call('/api/checkout', 'POST', { privacyConsentVersion, termsVersion }, customer, 200);
    assert.equal(payment.sandbox, true);
    const raw = JSON.stringify({ id: 910000001, transferType: 'in', transferAmount: order.totalAmount, accountNumber: fakeReceiver, gateway: fakeBank, content: order.transferCode });
    const send = async headers => { const response = await fetch(sandbox.baseUrl + '/api/webhooks/sepay', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: raw, signal: AbortSignal.timeout(15000) }); await response.text(); return response.status; };
    const valid = mode === 'api-key-valid';
    if (valid) assert.equal(await send({ authorization: 'Apikey invalid-synthetic-key' }), 401);
    assert.equal(await send(sandbox.authorized(raw)), valid ? 200 : 401);
    if (mode === 'invalid-hmac-valid-api-key') assert.equal(await send(sandbox.authorized(raw, undefined, true)), 401);
    if (valid) assert.equal(await send(sandbox.authorized(raw)), 200);
    const detail = (await call('/api/orders/' + order.id, 'GET', undefined, customer, 200)).order;
    assert.equal(detail.paymentStatus, valid ? 'confirmed' : 'pending');
    assert.equal(detail.status, valid ? 'fulfilled' : 'pending_payment');
    assert.equal(detail.items[0].deliveries.length, valid ? 1 : 0);
    read(db => {
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM payment_transaction_registry').get().n, valid ? 1 : 0);
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM commerce_payments').get().n, valid ? 1 : 0);
      assert.equal(db.prepare('SELECT status FROM commerce_inventory').get().status, valid ? 'sold' : 'reserved');
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM commerce_deliveries').get().n, valid ? 1 : 0);
    });
    results.push({ name: mode + (valid ? ' accepts once and rejects wrong credentials' : ' rejects callback for an existing order without ledger or delivery writes'), status: 'PASS' });
    console.log('PASS ' + mode);
  } catch (error) {
    results.push({ name: mode, status: 'FAIL', error: String(error?.message || error).slice(0, 1000) });
    console.error('FAIL ' + mode + ': ' + String(error?.message || error).slice(0, 300));
  } finally { await sandbox.stop(); }
}
const directory = join(project, 'docs', 'qa', 'webhook-authentication-' + new Date().toISOString().replace(/[:.]/g, '-'));
await mkdir(directory, { recursive: true });
await writeFile(join(directory, 'results.json'), JSON.stringify({ paymentMode: 'NON_PAYABLE_SYNTHETIC_SANDBOX_ONLY', results, counts: { pass: results.filter(result => result.status === 'PASS').length, fail: results.filter(result => result.status === 'FAIL').length } }, null, 2) + '\n');
console.log(JSON.stringify({ evidenceDirectory: directory, results }));
if (results.some(result => result.status === 'FAIL')) process.exitCode = 1;
