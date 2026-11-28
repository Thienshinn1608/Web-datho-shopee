import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { startSandbox, project, adminPassword, testPassword } from './sandbox.mjs';

const development = process.argv.includes('--dev');
const directory = join(project, 'docs/qa/thienstore-ui/settings-http-' + new Date().toISOString().replace(/[:.]/g, '-'));
await mkdir(directory, { recursive: true });
const sandbox = await startSandbox({ development, port: 3122, rateLimitEnabled: true });
const actor = () => ({ cookies: new Map() });
const root = actor(), reader = actor(), editor = actor(), anonymous = actor();
const results = [];
async function request(path, { user = anonymous, method = 'GET', data, origin = method !== 'GET' } = {}) {
  assert.ok(path.startsWith('/') && !path.startsWith('//'));
  const headers = new Headers();
  if (origin) headers.set('Origin', origin === true ? sandbox.baseUrl : origin);
  if (data !== undefined) headers.set('Content-Type', 'application/json');
  if (user.cookies.size) headers.set('Cookie', [...user.cookies].map(([key, value]) => key + '=' + value).join('; '));
  const response = await fetch(sandbox.baseUrl + path, { method, headers, body: data === undefined ? undefined : JSON.stringify(data), redirect: 'manual', signal: AbortSignal.timeout(development ? 60000 : 20000) });
  for (const cookie of response.headers.getSetCookie()) { const [name, ...rest] = cookie.split(';')[0].split('='); const value = rest.join('='); if (value) user.cookies.set(name, value); else user.cookies.delete(name); }
  const raw = await response.text(); let body; try { body = JSON.parse(raw); } catch { body = raw; }
  return { status: response.status, body };
}
function status(response, expected) { assert.equal(response.status, expected, typeof response.body === 'object' ? response.body.error : String(response.body).slice(0, 200)); return response.body; }
async function check(name, callback) { try { await callback(); results.push({ name, status: 'PASS' }); console.log('PASS ' + name); } catch (error) { results.push({ name, status: 'FAIL', error: String(error.message).slice(0, 1000) }); console.error('FAIL ' + name + ': ' + error.message); throw error; } }
const fields = { controllerName: 'Synthetic QA controller', supportEmail: 'settings-public@example.test', discordUrl: 'https://discord.example.test/settings-qa', telegramUrl: 'https://telegram.example.test/settings-qa', supportHours: 'Synthetic QA hours only' };
let settings, editorRole;
const save = async (values, expectedVersion = settings.version, user = root) => status(await request('/api/admin/settings', { user, method: 'POST', data: { action: 'save', ...values, expectedVersion } }), 200);
try {
  await check('public projection is accessible and admin settings require a session', async () => {
    status(await request('/api/admin/settings'), 401); status(await request('/admin/settings'), 307);
    const value = status(await request('/api/site-settings'), 200);
    assert.deepEqual(Object.keys(value).sort(), Object.keys(fields).sort());
    assert.equal(JSON.stringify(value).includes('DATABASE_URL'), false);
    status(await request('/api/admin/login', { user: root, method: 'POST', data: { username: 'sandbox-admin', password: adminPassword } }), 200);
    settings = status(await request('/api/admin/settings', { user: root }), 200).settings;
  });
  await check('CSRF, version and unsafe public links are rejected without a write', async () => {
    const data = { action: 'save', ...fields, expectedVersion: settings.version };
    for (const origin of [false, 'https://untrusted.example']) status(await request('/api/admin/settings', { user: root, method: 'POST', origin, data }), 403);
    for (const extra of [{ discordUrl: 'javascript:alert(1)' }, { telegramUrl: 'https://user:pass@example.test' }, { supportEmail: 'bad' }, { expectedVersion: '1' }]) status(await request('/api/admin/settings', { user: root, method: 'POST', data: { ...data, ...extra } }), 400);
    const current = status(await request('/api/admin/settings', { user: root }), 200); assert.equal(current.settings.version, settings.version); assert.equal(current.audit.length, 0);
  });
  await check('save drives public API, footer and privacy page from one server-owned value', async () => {
    const saved = await save(fields); settings = saved.settings;
    assert.equal(saved.audit.length, 1); assert.equal(saved.audit[0].actor, 'bootstrap');
    assert.deepEqual(status(await request('/api/site-settings'), 200), fields);
    const home = status(await request('/'), 200); for (const value of [fields.supportEmail, fields.discordUrl, fields.telegramUrl, fields.supportHours]) assert.ok(home.includes(value));
    const privacy = status(await request('/quyen-rieng-tu'), 200); assert.ok(privacy.includes(fields.controllerName)); assert.ok(privacy.includes(fields.supportEmail));
    for (const path of ['/dang-nhap', '/dang-ky', '/quen-mat-khau']) assert.equal(status(await request(path), 200).includes('<footer'), false);
  });
  await check('concurrent same-version saves produce one committed revision and one conflict', async () => {
    const responses = await Promise.all(['Synthetic first controller', 'Synthetic second controller'].map(controllerName => request('/api/admin/settings', { user: root, method: 'POST', data: { ...fields, controllerName, action: 'save', expectedVersion: settings.version } })));
    assert.deepEqual(responses.map(value => value.status).sort(), [200, 409]);
    const current = status(await request('/api/admin/settings', { user: root }), 200); assert.equal(current.settings.version, settings.version + 1); assert.equal(current.audit.length, 2); settings = current.settings;
  });
  await check('settings reader can view the page and API but cannot mutate', async () => {
    const role = status(await request('/api/admin/staff', { user: root, method: 'POST', data: { action: 'saveRole', name: 'Synthetic settings reader', description: '', permissions: ['settings.read'] } }), 200).role;
    status(await request('/api/admin/staff', { user: root, method: 'POST', data: { action: 'saveStaff', username: 'qa.settings.reader', name: 'Synthetic settings reader', email: 'settings-reader@example.test', roleId: role.id, status: 'active', password: testPassword } }), 200);
    status(await request('/api/admin/login', { user: reader, method: 'POST', data: { username: 'qa.settings.reader', password: testPassword } }), 200);
    status(await request('/admin/settings', { user: reader }), 200); status(await request('/api/admin/settings', { user: reader }), 200);
    status(await request('/api/admin/settings', { user: reader, method: 'POST', data: { ...fields, action: 'save', expectedVersion: settings.version } }), 403);
    status(await request('/api/admin/staff', { user: reader }), 403);
  });
  await check('editor attribution is server-owned and revoked permission takes effect immediately', async () => {
    editorRole = status(await request('/api/admin/staff', { user: root, method: 'POST', data: { action: 'saveRole', name: 'Synthetic settings editor', description: '', permissions: ['settings.read', 'settings.write'] } }), 200).role;
    const staff = status(await request('/api/admin/staff', { user: root, method: 'POST', data: { action: 'saveStaff', username: 'qa.settings.editor', name: 'Synthetic settings editor', email: 'settings-editor@example.test', roleId: editorRole.id, status: 'active', password: testPassword } }), 200).staff;
    status(await request('/api/admin/login', { user: editor, method: 'POST', data: { username: 'qa.settings.editor', password: testPassword } }), 200);
    const saved = await save({ ...fields, actor: 'client-spoofed' }, settings.version, editor); settings = saved.settings; assert.equal(saved.audit[0].actor, staff.id);
    status(await request('/api/admin/staff', { user: root, method: 'POST', data: { action: 'saveRole', id: editorRole.id, expectedVersion: editorRole.version, name: editorRole.name, description: '', permissions: ['settings.read'] } }), 200);
    status(await request('/api/admin/settings', { user: editor, method: 'POST', data: { ...fields, action: 'save', expectedVersion: settings.version } }), 403);
    const events = status(await request('/api/admin/activity?domain=settings', { user: root }), 200); assert.equal(events.total, 3); assert.ok(events.items.some(value => value.actor === staff.id));
    for (const value of [fields.supportEmail, fields.discordUrl, 'snapshot']) assert.equal(JSON.stringify(events).includes(value), false);
  });
  await check('clearing fields hides old contact links and does not restore the environment fallback', async () => {
    const cleared = Object.fromEntries(Object.keys(fields).map(key => [key, '']));
    settings = (await save(cleared)).settings;
    assert.deepEqual(status(await request('/api/site-settings'), 200), cleared);
    const home = status(await request('/'), 200); for (const value of [fields.supportEmail, fields.discordUrl, fields.telegramUrl, fields.supportHours]) assert.equal(home.includes(value), false);
    const rows = (await sandbox.database.query('SELECT version,snapshot FROM site_settings_audit ORDER BY version')).rows; assert.equal(rows.length, 4); assert.deepEqual(rows.at(-1).snapshot, cleared);
    await assert.rejects(sandbox.database.query('DELETE FROM site_settings_audit'), /immutable/);
  });
} finally {
  const cleanup = await sandbox.stop();
  await writeFile(join(directory, 'results.json'), JSON.stringify({ fixture: development ? 'ISOLATED_DEVELOPMENT_POSTGRES_TLS' : 'PRODUCTION_BUILD_POSTGRES_TLS', results, counts: { pass: results.filter(value => value.status === 'PASS').length, fail: results.filter(value => value.status === 'FAIL').length }, cleanup }, null, 2) + String.fromCharCode(10));
  if (results.some(value => value.status === 'FAIL')) process.exitCode = 1;
}
