import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, open, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { delimiter, isAbsolute, join, resolve } from 'node:path';
import { adminPermissions } from '../../lib/admin/rbac.ts';
import { startSandbox, project, adminPassword, testPassword } from './sandbox.mjs';

// Production HTTP/SSR acceptance in two sequential, owned PostgreSQL schemas.
// This runner never restores a database, downloads backups, or contacts providers.
const directory = join(project, 'docs/qa/thienstore-ui/backup-http-' + new Date().toISOString().replace(/[:.]/g, '-'));
await mkdir(directory, { recursive: true });
const results = [];
const cleanups = [];
const privateValues = new Set();
const port = Number(process.env.QA_BACKUP_PORT || 3126);
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const jobKeys = ['id', 'fileName', 'status', 'migrationVersion', 'sizeBytes', 'sha256', 'createdBy', 'createdAt', 'verifiedAt', 'errorCode'];
const auditKeys = ['id', 'jobId', 'actor', 'action', 'createdAt'];
const listKeys = ['items', 'total', 'page', 'pageSize', 'pageCount', 'audit', 'capabilities'];
const capabilityKeys = ['available', 'dumpMajor', 'restoreMajor', 'reason', 'restoreMode'];
const creation = { action: 'create', confirmation: 'CREATE_POSTGRES_BACKUP' };

function safeMessage(error) {
  let message = String(error?.message || error).replace(/postgres(?:ql)?:[/][/][^\s"']+/gi, '[private database URL]');
  for (const value of privateValues) if (value) message = message.replaceAll(value, '[private fixture]');
  return message.slice(0, 1000);
}
function keys(value, expected) {
  assert.ok(value && typeof value === 'object' && !Array.isArray(value), 'Expected an object DTO');
  assert.deepEqual(Object.keys(value).sort(), [...expected].sort());
}
function privateDto(value, sandbox) {
  const text = JSON.stringify(value);
  assert.equal(text.includes(sandbox.directory), false, 'DTO exposed private backup storage');
  assert.equal(text.includes(sandbox.database.schema), false, 'DTO exposed isolated schema');
  assert.doesNotMatch(text, /postgres(?:ql)?:[/][/]|PGPASSWORD|PG_DUMP_PATH|PG_RESTORE_PATH|sourceFingerprint|source_fingerprint|schema_name|BEGIN PRIVATE KEY/i);
}
function jobDto(value, sandbox) {
  keys(value, jobKeys);
  assert.match(value.id, uuid);
  assert.equal(value.fileName, value.id + '.dump');
  assert.ok(['creating', 'verified', 'failed'].includes(value.status));
  assert.ok(Number.isSafeInteger(value.migrationVersion) && value.migrationVersion > 0);
  assert.ok(Number.isSafeInteger(value.sizeBytes) && value.sizeBytes >= 0);
  assert.ok(Number.isFinite(Date.parse(value.createdAt)));
  assert.equal(value.createdBy, 'sandbox-admin', 'Actor must come from authenticated principal');
  if (value.status === 'verified') {
    assert.ok(value.sizeBytes > 5);
    assert.match(value.sha256, /^[a-f0-9]{64}$/);
    assert.ok(Number.isFinite(Date.parse(value.verifiedAt)));
    assert.equal(value.errorCode, null);
  }
  privateDto(value, sandbox);
  return value;
}
function listDto(value, sandbox) {
  keys(value, listKeys);
  keys(value.capabilities, capabilityKeys);
  assert.equal(value.capabilities.restoreMode, 'offline_fresh_database');
  assert.ok(Array.isArray(value.items) && Array.isArray(value.audit));
  for (const item of value.items) jobDto(item, sandbox);
  for (const item of value.audit) { keys(item, auditKeys); assert.equal(item.actor, 'sandbox-admin'); }
  privateDto(value, sandbox);
  return value;
}
function status(response, expected) {
  assert.equal(response.status, expected, typeof response.body?.error === 'string' ? response.body.error : 'Unexpected HTTP status');
  return response.body;
}
function noStore(response) {
  assert.match(response.headers.get('cache-control') || '', /no-store/i);
  assert.match(response.headers.get('cache-control') || '', /private/i);
  assert.equal(response.headers.get('pragma'), 'no-cache');
}
async function check(fixture, name, callback) {
  try {
    await callback();
    results.push({ fixture, name, status: 'PASS' });
    console.log('PASS ' + fixture + ': ' + name);
  } catch (error) {
    const message = safeMessage(error);
    results.push({ fixture, name, status: 'FAIL', error: message });
    console.error('FAIL ' + fixture + ': ' + name + ': ' + message);
    throw error;
  }
}
function client(sandbox) {
  const anonymous = { cookies: new Map() };
  async function request(path, { user = anonymous, method = 'GET', data, raw, origin = method !== 'GET' } = {}) {
    assert.ok(path.startsWith('/') && !path.startsWith('//'));
    assert.equal(raw !== undefined && data !== undefined, false, 'Use raw or JSON body, not both');
    const headers = new Headers();
    if (origin) headers.set('Origin', origin === true ? sandbox.baseUrl : origin);
    if (data !== undefined || raw !== undefined) headers.set('Content-Type', 'application/json');
    if (user.cookies.size) headers.set('Cookie', [...user.cookies].map(([key, value]) => key + '=' + value).join('; '));
    const response = await fetch(sandbox.baseUrl + path, {
      method, headers, body: raw ?? (data === undefined ? undefined : JSON.stringify(data)),
      redirect: 'manual', signal: AbortSignal.timeout(180_000),
    });
    for (const cookie of response.headers.getSetCookie()) {
      const [name, ...rest] = cookie.split(';')[0].split('=');
      const value = rest.join('=');
      if (value) user.cookies.set(name, value); else user.cookies.delete(name);
    }
    const rawBody = await response.text();
    let body; try { body = JSON.parse(rawBody); } catch { body = rawBody; }
    return { status: response.status, body, headers: response.headers };
  }
  return { request, actor: () => ({ cookies: new Map() }) };
}
async function toolPath(name, configured) {
  const executable = name + (process.platform === 'win32' ? '.exe' : '');
  const candidates = configured ? [configured] : (process.env.PATH || process.env.Path || '').split(delimiter).filter(Boolean).map(path => join(path.replace(/^"|"$/g, ''), executable));
  for (const candidate of candidates) {
    if (!isAbsolute(candidate)) continue;
    try { if ((await lstat(candidate)).isFile()) return await realpath(candidate); } catch (error) { if (!['ENOENT', 'ENOTDIR'].includes(error.code)) throw error; }
  }
  throw new Error('Install trusted PostgreSQL tools and configure an absolute ' + (name === 'pg_dump' ? 'PG_DUMP_PATH' : 'PG_RESTORE_PATH') + ' before running backup acceptance.');
}
async function fixture(name, tools, callback) {
  const previous = { PG_DUMP_PATH: process.env.PG_DUMP_PATH, PG_RESTORE_PATH: process.env.PG_RESTORE_PATH };
  let sandbox;
  try {
    Object.assign(process.env, tools);
    sandbox = await startSandbox({ development: false, port, rateLimitEnabled: true });
    privateValues.add(sandbox.directory); privateValues.add(sandbox.database.schema);
    await callback(sandbox, client(sandbox), (label, run) => check(name, label, run));
  } catch (error) {
    if (results.at(-1)?.fixture !== name || results.at(-1)?.status !== 'FAIL') {
      results.push({ fixture: name, name: 'fixture lifecycle', status: 'FAIL', error: safeMessage(error) });
      console.error('FAIL ' + name + ': ' + safeMessage(error));
    }
  } finally {
    try {
      if (sandbox) {
        const cleanup = await sandbox.stop();
        const safe = Object.fromEntries(['nextExited', 'dataDirectoryRemoved', 'schemaRemoved', 'smtpClosed', 'controlClosed'].map(key => [key, cleanup[key]]));
        cleanups.push({ fixture: name, ...safe });
        await check(name, 'owned schema, private files, server and local sinks are cleaned', async () => { for (const value of Object.values(safe)) assert.equal(value, true); });
      }
    } catch (error) {
      if (results.at(-1)?.status !== 'FAIL') results.push({ fixture: name, name: 'fixture cleanup', status: 'FAIL', error: safeMessage(error) });
    } finally {
      for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    }
  }
}

try {
  assert.ok(Number.isSafeInteger(port) && port >= 1024 && port <= 65535, 'QA_BACKUP_PORT must be an unprivileged port');
  const dump = await toolPath('pg_dump', process.env.PG_DUMP_PATH);
  const restore = await toolPath('pg_restore', process.env.PG_RESTORE_PATH);
  privateValues.add(dump); privateValues.add(restore);
  await fixture('real-tools', { PG_DUMP_PATH: dump, PG_RESTORE_PATH: restore }, async (sandbox, { request, actor }, check) => {
    const root = actor(); const staff = actor();
    let first; let second;
    await check('anonymous and forged sessions cannot access backup API or SSR', async () => {
      for (const user of [actor(), { cookies: new Map([['shopee_admin', 'forged'], ['thienstore_staff', 'forged']]) }]) {
        const denied = await request('/api/admin/backups', { user }); status(denied, 401); noStore(denied);
        const page = await request('/admin/backups', { user }); status(page, 307);
        assert.equal(new URL(page.headers.get('location'), sandbox.baseUrl).pathname, '/admin/login');
      }
      status(await request('/api/admin/backups', { method: 'POST', data: creation, origin: false }), 401);
    });
    await check('bootstrap session opens SSR and reads private, empty capability metadata without Origin', async () => {
      status(await request('/api/admin/login', { user: root, method: 'POST', data: { username: 'sandbox-admin', password: adminPassword } }), 200);
      const html = status(await request('/admin/backups', { user: root }), 200);
      assert.match(html, /Sao lưu/); assert.match(html, /PostgreSQL/);
      const response = await request('/api/admin/backups', { user: root }); noStore(response);
      const page = listDto(status(response, 200), sandbox);
      assert.equal(page.total, 0); assert.deepEqual(page.items, []); assert.deepEqual(page.audit, []);
      assert.equal(page.capabilities.available, true); assert.equal(page.capabilities.reason, 'ready');
      assert.ok(Number.isInteger(page.capabilities.dumpMajor)); assert.ok(Number.isInteger(page.capabilities.restoreMajor));
    });
    await check('CSRF, JSON bounds, explicit confirmation and offline-only restore protect mutations', async () => {
      for (const origin of [false, 'https://untrusted.example']) status(await request('/api/admin/backups', { user: root, method: 'POST', origin, data: creation }), 403);
      for (const raw of ['{', 'null', '[]', '42', '"synthetic"']) status(await request('/api/admin/backups', { user: root, method: 'POST', raw }), 400);
      status(await request('/api/admin/backups', { user: root, method: 'POST', raw: JSON.stringify({ padding: 'x'.repeat(256_001) }) }), 413);
      for (const data of [{ action: 'create' }, { ...creation, confirmation: 'wrong' }, { action: 'verify', id: '../outside.dump' }, { action: 'restore' }, { action: 'delete' }, { action: 'download' }]) status(await request('/api/admin/backups', { user: root, method: 'POST', data }), 400);
      status(await request('/api/admin/backups', { user: root, method: 'POST', data: { action: 'verify', id: randomUUID() } }), 404);
      assert.equal(status(await request('/api/admin/backups', { user: root }), 200).total, 0);
    });
    await check('filters and pagination reject malformed values and SQL payloads', async () => {
      for (const query of ['page=-1', 'page=0', 'page=1.5', 'page=1000001', 'pageSize=0', 'pageSize=101', 'pageSize=1.5', 'status=invalid', 'status=' + encodeURIComponent("' OR 1=1 --")]) status(await request('/api/admin/backups?' + query, { user: root }), 400);
      const page = listDto(status(await request('/api/admin/backups?page=999&pageSize=1&status=verified', { user: root }), 200), sandbox);
      assert.equal(page.page, 1); assert.equal(page.total, 0);
    });
    await check('actual custom-format backup and manifest match safe HTTP metadata', async () => {
      const response = await request('/api/admin/backups', { user: root, method: 'POST', data: { ...creation, actor: 'spoofed-client', createdBy: 'spoofed-client' } });
      noStore(response); first = jobDto(status(response, 200), sandbox); assert.equal(first.status, 'verified');
      const archive = join(sandbox.directory, 'postgres-backups', first.fileName);
      const info = await lstat(archive); assert.equal(info.isFile(), true); assert.equal(info.isSymbolicLink(), false);
      const bytes = await readFile(archive); assert.equal(bytes.subarray(0, 5).toString('ascii'), 'PGDMP');
      assert.equal(bytes.length, first.sizeBytes); assert.equal(createHash('sha256').update(bytes).digest('hex'), first.sha256);
      const manifest = JSON.parse(await readFile(archive + '.json', 'utf8'));
      assert.equal(manifest.id, first.id); assert.equal(manifest.schema, sandbox.database.schema);
      assert.equal(manifest.fileName, first.fileName); assert.equal(manifest.sha256, first.sha256);
      assert.equal(manifest.sizeBytes, first.sizeBytes); assert.equal(manifest.migrationVersion, first.migrationVersion);
      assert.deepEqual((await readdir(join(sandbox.directory, 'postgres-backups'))).sort(), [first.fileName, first.fileName + '.json'].sort());
    });
    await check('verification uses the stored archive and private files have no HTTP download route', async () => {
      const verified = jobDto(status(await request('/api/admin/backups', { user: root, method: 'POST', data: { action: 'verify', id: first.id, actor: 'spoofed-client' } }), 200), sandbox);
      assert.equal(verified.id, first.id); assert.equal(verified.sha256, first.sha256);
      for (const path of ['/postgres-backups/' + first.fileName, '/data/postgres-backups/' + first.fileName, '/api/admin/backups/' + first.id + '/download']) status(await request(path, { user: root }), 404);
    });
    await check('real backup filters, pagination and audit reflect persisted jobs', async () => {
      second = jobDto(status(await request('/api/admin/backups', { user: root, method: 'POST', data: creation }), 200), sandbox);
      assert.notEqual(first.id, second.id);
      const page = listDto(status(await request('/api/admin/backups?status=verified&pageSize=1&page=1', { user: root }), 200), sandbox);
      assert.equal(page.total, 2); assert.equal(page.pageCount, 2); assert.equal(page.items.length, 1); assert.equal(page.items[0].id, second.id);
      const last = listDto(status(await request('/api/admin/backups?status=verified&pageSize=1&page=999', { user: root }), 200), sandbox);
      assert.equal(last.page, 2); assert.equal(last.items[0].id, first.id);
      assert.equal(page.audit.filter(item => item.action === 'created').length, 2);
      assert.ok(page.audit.some(item => item.action === 'verified' && item.jobId === first.id));
    });
    await check('staff holding every ordinary permission remains denied bootstrap backup tools', async () => {
      const role = status(await request('/api/admin/staff', { user: root, method: 'POST', data: { action: 'saveRole', name: 'Synthetic all-permissions role', description: 'Isolated QA only', permissions: [...adminPermissions] } }), 200).role;
      assert.deepEqual([...role.permissions].sort(), [...adminPermissions].sort());
      status(await request('/api/admin/staff', { user: root, method: 'POST', data: { action: 'saveStaff', username: 'qa.backups', name: 'Synthetic backup-denied staff', email: 'backups@example.test', roleId: role.id, status: 'active', password: testPassword } }), 200);
      status(await request('/api/admin/login', { user: staff, method: 'POST', data: { username: 'qa.backups', password: testPassword } }), 200);
      status(await request('/api/admin/staff', { user: staff }), 403);
      for (const options of [{}, { method: 'POST', data: creation }, { method: 'POST', data: { action: 'verify', id: first.id } }]) {
        const denied = await request('/api/admin/backups', { user: staff, ...options }); status(denied, 403); noStore(denied);
      }
      const deniedPage = await request('/admin/backups', { user: staff }); status(deniedPage, 307);
      assert.equal(new URL(deniedPage.headers.get('location'), sandbox.baseUrl).pathname, '/admin/access-denied');
      assert.equal(status(await request('/api/admin/backups', { user: root }), 200).total, 2);
    });
    await check('corrupted owned archive fails checksum, keeps a failed job and append-only audit', async () => {
      const archive = join(sandbox.directory, 'postgres-backups', first.fileName);
      const file = await open(archive, 'r+');
      try {
        const byte = Buffer.alloc(1); await file.read(byte, 0, 1, first.sizeBytes - 1);
        byte[0] ^= 1; await file.write(byte, 0, 1, first.sizeBytes - 1);
      } finally { await file.close(); }
      const failed = await request('/api/admin/backups', { user: root, method: 'POST', data: { action: 'verify', id: first.id } });
      status(failed, 409); noStore(failed); privateDto(failed.body, sandbox);
      const page = listDto(status(await request('/api/admin/backups?status=failed', { user: root }), 200), sandbox);
      assert.equal(page.total, 1); assert.equal(page.items[0].id, first.id); assert.equal(page.items[0].errorCode, 'checksum_mismatch');
      assert.ok(page.audit.some(item => item.jobId === first.id && item.action === 'verification_failed'));
      const row = (await sandbox.database.query('SELECT (SELECT count(*) FROM postgres_backup_jobs) AS jobs,(SELECT count(*) FROM postgres_backup_audit) AS audits')).rows[0];
      assert.equal(Number(row.jobs), 2); assert.equal(Number(row.audits), 6);
      await assert.rejects(() => sandbox.database.query('DELETE FROM postgres_backup_audit'), /append-only/i);
      assert.equal(status(await request('/api/admin/backups?status=verified', { user: root }), 200).total, 1);
    });
  });
  // Absolute, nonexistent executable is a configuration failure, never a shell.
  const absent = resolve(directory, 'not-installed-' + randomUUID(), 'pg_dump' + (process.platform === 'win32' ? '.exe' : ''));
  privateValues.add(absent);
  await fixture('missing-tools', { PG_DUMP_PATH: absent, PG_RESTORE_PATH: restore }, async (sandbox, { request, actor }, check) => {
    const root = actor();
    await check('missing native tool leaves SSR and private capability listing usable', async () => {
      status(await request('/api/admin/login', { user: root, method: 'POST', data: { username: 'sandbox-admin', password: adminPassword } }), 200);
      status(await request('/admin/backups', { user: root }), 200);
      const response = await request('/api/admin/backups', { user: root }); noStore(response);
      const page = listDto(status(response, 200), sandbox);
      assert.equal(page.total, 0); assert.equal(page.capabilities.available, false);
      assert.equal(page.capabilities.reason, 'tools_unavailable'); assert.equal(page.capabilities.dumpMajor, null);
    });
    await check('missing native tool returns sanitized 503 without recording jobs or files', async () => {
      const response = await request('/api/admin/backups', { user: root, method: 'POST', data: creation });
      status(response, 503); noStore(response); privateDto(response.body, sandbox);
      assert.equal(JSON.stringify(response.body).includes(absent), false);
      const page = listDto(status(await request('/api/admin/backups', { user: root }), 200), sandbox);
      assert.equal(page.total, 0); assert.equal(page.audit.length, 0);
      const row = (await sandbox.database.query('SELECT (SELECT count(*) FROM postgres_backup_jobs) AS jobs,(SELECT count(*) FROM postgres_backup_audit) AS audits')).rows[0];
      assert.equal(Number(row.jobs), 0); assert.equal(Number(row.audits), 0);
      assert.equal((await readdir(sandbox.directory)).includes('postgres-backups'), false);
    });
  });
} catch (error) {
  results.push({ fixture: 'preflight', name: 'trusted tool and port configuration', status: 'FAIL', error: safeMessage(error) });
  console.error('FAIL preflight: ' + safeMessage(error));
} finally {
  const counts = { pass: results.filter(value => value.status === 'PASS').length, fail: results.filter(value => value.status === 'FAIL').length };
  await writeFile(join(directory, 'results.json'), JSON.stringify({ fixture: 'PRODUCTION_BUILD_POSTGRES_TLS', scope: 'BACKUP_HTTP_SSR_ONLY_NO_RUNTIME_RESTORE', results, counts, cleanup: cleanups }, null, 2) + '\n');
  if (counts.fail || cleanups.length !== 2) process.exitCode = 1;
  console.log('Backup HTTP acceptance: ' + counts.pass + ' PASS, ' + counts.fail + ' FAIL. Evidence: ' + directory);
}
