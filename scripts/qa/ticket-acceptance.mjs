import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { startSandbox, project, adminPassword, testPassword } from './sandbox.mjs';

// A fresh owned PostgreSQL schema, loopback SMTP and signed synthetic payments.
// No remote URL option, no production data and no external email delivery.
const development = process.argv.includes('--dev');
if (development) process.env.QA_BUILD_DIR = '.next/ticket-qa';
const directory = join(project, 'docs/qa/thienstore-ui/tickets-' + new Date().toISOString().replace(/[:.]/g, '-'));
await mkdir(directory, { recursive: true });
const sandbox = await startSandbox({ development, port: 3116, rateLimitEnabled: true });
const results = [], actor = () => ({ cookies: new Map() });
const root = actor(), owner = actor(), stranger = actor(), reader = actor(), anonymous = actor();
const privacyConsentVersion = (await readFile(join(project, 'lib/privacy/privacy.ts'), 'utf8')).match(/privacyNoticeVersion = '([^']+)'/)?.[1];
assert.ok(privacyConsentVersion);
async function request(path, { user = owner, method = 'GET', data, origin = method !== 'GET' } = {}) {
  assert.ok(path.startsWith('/') && !path.startsWith('//'));
  const headers = new Headers();
  if (origin) headers.set('Origin', origin === true ? sandbox.baseUrl : origin);
  if (data !== undefined) headers.set('Content-Type', 'application/json');
  if (user.cookies.size) headers.set('Cookie', [...user.cookies].map(([key, value]) => key + '=' + value).join('; '));
  const response = await fetch(sandbox.baseUrl + path, { method, headers, body: data === undefined ? undefined : JSON.stringify(data), redirect: 'manual', signal: AbortSignal.timeout(development ? 60_000 : 20_000) });
  for (const cookie of response.headers.getSetCookie()) {
    const [name, ...rest] = cookie.split(';')[0].split('=');
    const value = rest.join('=');
    if (value) user.cookies.set(name, value); else user.cookies.delete(name);
  }
  const raw = await response.text(); let body;
  try { body = JSON.parse(raw); } catch { body = raw; }
  return { status: response.status, body, headers: response.headers };
}
function status(response, expected) {
  assert.equal(response.status, expected, typeof response.body === 'object' ? response.body.error : String(response.body).slice(0, 120));
  return response.body;
}
async function check(name, callback) {
  try { await callback(); results.push({ name, status: 'PASS' }); console.log('PASS ' + name); }
  catch (error) { results.push({ name, status: 'FAIL', error: String(error.message).slice(0, 1000) }); console.error('FAIL ' + name + ': ' + error.message); throw error; }
}
async function register(user, email) {
  const details = { name: 'Synthetic Support Customer', email, password: testPassword, passwordConfirmation: testPassword, privacyConsentVersion };
  status(await request('/api/user/register', { user, method: 'POST', data: details }), 200);
  const code = sandbox.smtp.latestCode(email); assert.match(code || '', /^\d{6}$/);
  status(await request('/api/user/verify', { user, method: 'POST', data: { ...details, code } }), 201);
}
let ticket;
const adminMutate = async data => status(await request('/api/admin/tickets/' + ticket.id, { user: root, method: 'POST', data }), 200).ticket;
try {
  await check('anonymous ticket APIs and account/admin SSR stay protected', async () => {
    for (const path of ['/api/tickets', '/api/admin/tickets']) status(await request(path, { user: anonymous }), 401);
    for (const path of ['/ho-tro', '/admin/support']) assert.equal((await request(path, { user: anonymous })).status, 307);
  });
  await check('real email OTP authenticates two isolated customers and root admin', async () => {
    await register(owner, 'support-owner@example.test'); await register(stranger, 'support-other@example.test');
    status(await request('/api/admin/login', { user: root, method: 'POST', data: { username: 'sandbox-admin', password: adminPassword } }), 200);
    status(await request('/api/admin/tickets', { user: owner }), 401);
    status(await request('/api/tickets', { user: root }), 401);
  });
  await check('ticket creation validates inputs and preserves CSRF checks', async () => {
    const data = { subject: 'Synthetic support request', body: 'Please help with a synthetic QA request.' };
    status(await request('/api/tickets', { method: 'POST', data, origin: false }), 403);
    status(await request('/api/tickets', { method: 'POST', data, origin: 'https://untrusted.example' }), 403);
    status(await request('/api/tickets', { method: 'POST', data: { ...data, subject: 'bad' } }), 400);
    status(await request('/api/tickets', { method: 'POST', data: { ...data, body: 'x'.repeat(6001) } }), 400);
    ticket = status(await request('/api/tickets', { method: 'POST', data }), 200).ticket;
    assert.equal(ticket.status, 'open'); assert.equal(ticket.version, 1); assert.equal(ticket.messages.total, 1);
  });
  await check('customer reads and mutations enforce ownership without existence leaks', async () => {
    assert.equal(status(await request('/api/tickets', { user: stranger }), 200).total, 0);
    status(await request('/api/tickets/' + ticket.id, { user: stranger }), 404);
    status(await request('/api/tickets/' + ticket.id, { user: stranger, method: 'POST', data: { action: 'reply', body: 'Unauthorized reply', expectedVersion: ticket.version } }), 404);
    assert.equal(status(await request('/api/tickets'), 200).total, 1);
    status(await request('/ho-tro'), 200); status(await request('/admin/support', { user: root }), 200);
  });
  await check('search treats SQL payload as text and rejects invalid pagination/filter', async () => {
    assert.equal(status(await request('/api/tickets?search=' + encodeURIComponent("' OR 1=1 --")), 200).total, 0);
    status(await request('/api/tickets?page=-1'), 400); status(await request('/api/tickets?status=invalid'), 400);
    const listed = status(await request('/api/tickets?pageSize=1&search=Synthetic'), 200);
    assert.equal(listed.items.length, 1); assert.equal(listed.pageSize, 1);
  });
  await check('private staff notes never enter customer threads, counts or SSR', async () => {
    ticket = await adminMutate({ action: 'reply', body: 'PRIVATE_SYNTHETIC_NOTE_NEVER_DISCLOSE', internal: true, expectedVersion: ticket.version });
    assert.equal(ticket.messages.total, 2); assert.ok(ticket.audit.some(event => event.action === 'staff.noted'));
    const customer = status(await request('/api/tickets/' + ticket.id), 200).ticket;
    assert.equal(customer.messages.total, 1); assert.equal(customer.messageCount, 1);
    assert.equal(JSON.stringify(customer).includes('PRIVATE_SYNTHETIC_NOTE'), false);
    assert.equal(JSON.stringify(customer).includes('audit'), false);
    const html = status(await request('/ho-tro'), 200); assert.equal(html.includes('PRIVATE_SYNTHETIC_NOTE'), false);
  });
  await check('public replies, version conflicts and atomic concurrent replies work', async () => {
    const stale = ticket.version;
    ticket = await adminMutate({ action: 'reply', body: 'Public synthetic support answer.', internal: false, expectedVersion: stale });
    assert.equal(ticket.status, 'waiting_customer');
    status(await request('/api/tickets/' + ticket.id, { method: 'POST', data: { action: 'reply', body: 'Stale reply must not be saved.', expectedVersion: stale } }), 409);
    const responses = await Promise.all(['First concurrent customer reply', 'Second concurrent customer reply'].map(body => request('/api/tickets/' + ticket.id, { method: 'POST', data: { action: 'reply', body, expectedVersion: ticket.version } })));
    assert.deepEqual(responses.map(item => item.status).sort(), [200, 409]);
    ticket = status(await request('/api/admin/tickets/' + ticket.id, { user: root }), 200).ticket;
    assert.equal(ticket.status, 'open'); assert.equal(ticket.messages.total, 4);
  });
  await check('stored XSS remains inert text when returned by APIs and rendered SSR', async () => {
    const payload = '<img src=x onerror="window.__ticket_xss=1">';
    ticket = status(await request('/api/tickets/' + ticket.id, { method: 'POST', data: { action: 'reply', body: payload, expectedVersion: ticket.version } }), 200).ticket;
    assert.equal(ticket.messages.items.at(-1).body, payload);
    const html = status(await request('/admin/support', { user: root }), 200);
    assert.equal(html.includes('<img src=x onerror='), false);
    // Browser execution/XSS is additionally checked by the browser suite.
  });
  await check('resolved requests require explicit reopen; closed requests stay read-only', async () => {
    ticket = await adminMutate({ action: 'update', status: 'resolved', priority: 'high', expectedVersion: ticket.version });
    status(await request('/api/tickets/' + ticket.id, { method: 'POST', data: { action: 'reply', body: 'Should require reopen.', expectedVersion: ticket.version } }), 409);
    ticket = status(await request('/api/tickets/' + ticket.id, { method: 'POST', data: { action: 'reopen', body: 'Please reopen this synthetic request.', expectedVersion: ticket.version } }), 200).ticket;
    assert.equal(ticket.status, 'open');
    ticket = await adminMutate({ action: 'update', status: 'closed', expectedVersion: ticket.version });
    status(await request('/api/tickets/' + ticket.id, { method: 'POST', data: { action: 'reopen', body: 'Must stay closed.', expectedVersion: ticket.version } }), 409);
  });
  await check('support reader has safe read access and cannot change threads or roles', async () => {
    const role = status(await request('/api/admin/staff', { user: root, method: 'POST', data: { action: 'saveRole', name: 'Synthetic Support Reader', description: 'QA only', permissions: ['support.read'] } }), 200).role;
    status(await request('/api/admin/staff', { user: root, method: 'POST', data: { action: 'saveStaff', username: 'qa.support', name: 'Synthetic Support Reader', email: 'support-staff@example.test', roleId: role.id, status: 'active', password: testPassword } }), 200);
    status(await request('/api/admin/login', { user: reader, method: 'POST', data: { username: 'qa.support', password: testPassword } }), 200);
    status(await request('/api/admin/tickets', { user: reader }), 200); status(await request('/admin/support', { user: reader }), 200);
    status(await request('/api/admin/tickets/' + ticket.id, { user: reader, method: 'POST', data: { action: 'update', status: 'open', expectedVersion: ticket.version } }), 403);
    status(await request('/api/admin/staff', { user: reader }), 403);
  });
  await check('message pagination, audit history and PostgreSQL persisted totals agree', async () => {
    const detail = status(await request('/api/admin/tickets/' + ticket.id + '?messagePageSize=2', { user: root }), 200).ticket;
    assert.equal(detail.messages.items.length, 2); assert.equal(detail.messages.total, 6); assert.ok(detail.audit.length >= 8);
    const customer = status(await request('/api/tickets/' + ticket.id + '?messagePageSize=2'), 200).ticket;
    assert.equal(customer.messages.items.length, 2); assert.equal(customer.messages.total, 5);
    const counts = (await sandbox.database.query('SELECT (SELECT count(*) FROM support_tickets) AS tickets,(SELECT count(*) FROM support_ticket_messages) AS messages')).rows[0];
    assert.equal(Number(counts.tickets), 1); assert.equal(Number(counts.messages), 6);
  });
} finally {
  const cleanup = await sandbox.stop();
  await writeFile(join(directory, 'results.json'), JSON.stringify({ fixture: development ? 'ISOLATED_DEVELOPMENT_POSTGRES_TLS' : 'PRODUCTION_BUILD_POSTGRES_TLS', results, counts: { pass: results.filter(item => item.status === 'PASS').length, fail: results.filter(item => item.status === 'FAIL').length }, cleanup }, null, 2) + '\n');
  if (results.some(item => item.status === 'FAIL')) process.exitCode = 1;
}
