import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { startSandbox, project, testPassword, adminPassword, paymentPreflightProduct } from './sandbox.mjs';

const results = [];
const privacySource = await readFile(join(project, 'lib/privacy/privacy.ts'), 'utf8');
const privacyConsentVersion = privacySource.match(/privacyNoticeVersion = '([^']+)'/)?.[1];
assert.ok(privacyConsentVersion);
for (const mode of ['missing-auth', 'invalid-hmac', 'missing-receiver', 'invalid-receiver', 'invalid-bank-bin', 'vietqr-missing-auth']) {
  const sandbox = await startSandbox({ port: 3102, invalidPaymentConfiguration: mode });
  const customer = new Map(); const admin = new Map();
  async function call(path, method, data, cookies, expected) {
    const headers = { 'content-type': 'application/json', origin: sandbox.baseUrl, 'x-forwarded-for': '127.30.0.1', 'Idempotency-Key': randomUUID() };
    if (cookies.size) headers.cookie = [...cookies].map(([key, value]) => key + '=' + value).join('; ');
    const response = await fetch(sandbox.baseUrl + path, { method, headers, body: data === undefined ? undefined : JSON.stringify(data), signal: AbortSignal.timeout(15000) });
    for (const item of response.headers.getSetCookie()) { const pair = item.split(';')[0]; const split = pair.indexOf('='); cookies.set(pair.slice(0, split), pair.slice(split + 1)); }
    const text = await response.text(); let body; try { body = JSON.parse(text); } catch { body = text; }
    assert.equal(response.status, expected, `${mode} ${path}: HTTP ${response.status}: ${String(body?.error || '').slice(0, 150)}`);
    return body;
  }
  try {
    const email = 'preflight@example.test';
    const details = { email, name: 'Synthetic Preflight Customer', password: testPassword, passwordConfirmation: testPassword, privacyConsentVersion };
    await call('/api/user/register', 'POST', details, customer, 200);
    const code = sandbox.smtp.latestCode(email); assert.match(code || '', /^\d{6}$/);
    await call('/api/user/verify', 'POST', { ...details, code }, customer, 201);
    await call('/api/admin/login', 'POST', { username: 'sandbox-admin', password: adminPassword }, admin, 200);
    const product = (await call('/api/admin/products', 'POST', paymentPreflightProduct, admin, 200)).product;
    await call('/api/admin/products/' + product.id + '/inventory', 'POST', { payloads: ['SYNTHETIC-PREFLIGHT-ONLY'] }, admin, 200);
    await call('/api/cart', 'PUT', { productId: product.id, quantity: 1 }, customer, 200);
    await call('/api/checkout', 'POST', {}, customer, 503);
    await call('/api/subscriptions/' + randomUUID() + '/renew', 'POST', {}, customer, 503);
    await call('/api/requests', 'POST', { type: 'account', accountPlan: 'phone_only', quantity: 1, privacyConsentVersion }, customer, 503);
    const cart = (await call('/api/cart', 'GET', undefined, customer, 200)).cart; assert.equal(cart.items.length, 1);
    const db = new DatabaseSync(join(sandbox.directory, 'requests.sqlite'), { readOnly: true });
    try {
      assert.equal(db.prepare('SELECT COUNT(*) AS count FROM commerce_orders').get().count, 0);
      assert.equal(db.prepare('SELECT COUNT(*) AS count FROM requests').get().count, 0);
      assert.deepEqual({ ...db.prepare('SELECT status, itemId FROM commerce_inventory').get() }, { status: 'available', itemId: null });
    } finally { db.close(); }
    results.push({ name: mode + ' rejects checkout, renewal and legacy before writes', status: 'PASS' });
    console.log('PASS ' + mode);
  } catch (error) {
    results.push({ name: mode + ' rejects checkout, renewal and legacy before writes', status: 'FAIL', error: String(error?.message || error).slice(0, 1500) });
    console.error('FAIL ' + mode + ': ' + String(error?.message || error).slice(0, 300));
  } finally { await sandbox.stop(); }
}
const directory = join(project, 'docs', 'qa', 'payment-preflight-' + new Date().toISOString().replace(/[:.]/g, '-'));
await mkdir(directory, { recursive: true });
await writeFile(join(directory, 'results.json'), JSON.stringify({ paymentMode: 'INTENTIONALLY_INVALID_SYNTHETIC_CONFIG_ONLY', results, counts: { pass: results.filter((result) => result.status === 'PASS').length, fail: results.filter((result) => result.status === 'FAIL').length } }, null, 2) + '\n');
console.log(JSON.stringify({ evidenceDirectory: directory, results }));
if (results.some((result) => result.status === 'FAIL')) process.exitCode = 1;
