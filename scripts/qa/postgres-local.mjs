import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:net';
import pg from 'pg';

// A private, loopback-only QA cluster. Never reads DATABASE_URL or an existing service.
const root = fileURLToPath(new URL('../../', import.meta.url));
const privateDir = join(root, '.qa-private');
const stateFile = join(privateDir, 'postgres-test.json');
const bin = process.env.QA_POSTGRES_BIN || 'C:/Program Files/PostgreSQL/18/bin';
const action = process.argv[2] || 'status';
if (!['start', 'stop', 'status', 'tls'].includes(action)) throw new Error('Use start, stop, status or tls.');
function command(name, args) {
  // pg_ctl's server child must not retain this parent's capture pipes on Windows.
  const result = spawnSync(join(bin, name + (process.platform === 'win32' ? '.exe' : '')), args, { encoding: 'utf8', windowsHide: true, timeout: 45_000, stdio: name === 'pg_ctl' ? 'ignore' : 'pipe' });
  if (result.error || result.status !== 0) throw new Error(name + ' failed: ' + (result.error?.message || result.stderr || result.stdout || 'see isolated cluster server.log').slice(-1800));
  return result.stdout || '';
}
let state;
try { state = JSON.parse(await readFile(stateFile, 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
if (state) {
  if (dirname(resolve(state.directory)) !== resolve(tmpdir()) || !/^thienstore-pg-test-[A-Za-z0-9]+$/.test(state.directory.replaceAll(String.fromCharCode(92), '/').split('/').at(-1))) throw new Error('Unexpected QA cluster path.');
  if ((await readFile(join(state.directory, 'thienstore-fixture'), 'utf8')) !== 'isolated-local-test') throw new Error('Missing QA ownership marker.');
}
if (action === 'tls') {
  if (!state) throw new Error('Start the owned test cluster first.');
  const certificate = join(state.directory, 'loopback-server.crt');
  const key = join(state.directory, 'loopback-server.key');
  const openssl = process.env.QA_OPENSSL_BIN || 'C:/Program Files/Git/usr/bin/openssl.exe';
  const generated = spawnSync(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', certificate, '-days', '30', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1'], { encoding: 'utf8', windowsHide: true, timeout: 20_000 });
  if (generated.error || generated.status !== 0) throw new Error('Unable to generate an isolated loopback certificate.');
  const client = new pg.Client({ host: '127.0.0.1', port: state.port, user: 'thienstore_fixture', password: state.password, database: 'thienstore_test', connectionTimeoutMillis: 5000 });
  await client.connect();
  try {
    // Only this script-owned cluster is touched; reload preserves other QA sessions.
    const literal = value => "'" + value.replaceAll("'", "''").replaceAll('\\', '/') + "'";
    await client.query('ALTER SYSTEM SET ssl_cert_file = ' + literal(certificate));
    await client.query('ALTER SYSTEM SET ssl_key_file = ' + literal(key));
    await client.query("ALTER SYSTEM SET ssl = 'on'");
    await client.query('SELECT pg_reload_conf()');
  } finally { await client.end(); }
  const ca = await readFile(certificate, 'utf8');
  let verified = false;
  for (let attempt = 0; attempt < 20; attempt++) {
    const connection = new pg.Client({ host: '127.0.0.1', port: state.port, user: 'thienstore_fixture', password: state.password, database: 'thienstore_test', ssl: { ca, rejectUnauthorized: true, minVersion: 'TLSv1.2' }, connectionTimeoutMillis: 3000 });
    try { await connection.connect(); verified = (await connection.query('SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()')).rows[0]?.ssl === true; }
    catch { /* PostgreSQL processes a reload asynchronously. */ }
    finally { await connection.end().catch(() => {}); }
    if (verified) break;
    await new Promise(yes => setTimeout(yes, 250));
  }
  if (!verified) throw new Error('Verified loopback PostgreSQL TLS did not become available.');
  await writeFile(join(privateDir, 'postgres-test-tls.json'), JSON.stringify({ ca }), { mode: 0o600 });
  console.log(JSON.stringify({ tls: true, verified: true, productionProtectionUnchanged: true }));
} else if (action === 'stop') {
  if (!state) throw new Error('No owned test cluster exists.');
  command('pg_ctl', ['-D', state.directory, '-w', '-t', '25', '-m', 'fast', 'stop']);
  console.log(JSON.stringify({ stopped: true, dataPreserved: true }));
} else if (action === 'status') {
  if (!state) console.log(JSON.stringify({ initialized: false }));
  else { command('pg_ctl', ['-D', state.directory, 'status']); console.log(JSON.stringify({ running: true, host: '127.0.0.1', port: state.port, database: 'thienstore_test' })); }
} else {
  if (!state) {
    await mkdir(privateDir, { recursive: true });
    const directory = await mkdtemp(join(tmpdir(), 'thienstore-pg-test-'));
    const password = randomBytes(32).toString('hex');
    const passwordFile = join(privateDir, 'postgres-init-password');
    await writeFile(passwordFile, password, { mode: 0o600, flag: 'wx' });
    try { command('initdb', ['-D', directory, '-U', 'thienstore_fixture', '--auth-host=scram-sha-256', '--auth-local=scram-sha-256', '--encoding=UTF8', '--no-locale', '--pwfile=' + passwordFile]); }
    finally { await unlink(passwordFile); }
    await writeFile(join(directory, 'thienstore-fixture'), 'isolated-local-test');
    const probe = createServer();
    await new Promise((yes, no) => { probe.once('error', no); probe.listen(0, '127.0.0.1', yes); });
    const port = probe.address().port;
    await new Promise(yes => probe.close(yes));
    state = { directory, port, password };
    await writeFile(stateFile, JSON.stringify(state), { mode: 0o600, flag: 'wx' });
  }
  let running = false;
  try { command('pg_ctl', ['-D', state.directory, 'status']); running = true; } catch {}
  if (!running) command('pg_ctl', ['-D', state.directory, '-l', join(state.directory, 'server.log'), '-w', '-t', '25', '-o', '-h 127.0.0.1 -p ' + state.port + ' -c max_connections=25', 'start']);
  const client = new pg.Client({ host: '127.0.0.1', port: state.port, user: 'thienstore_fixture', password: state.password, database: 'postgres', connectionTimeoutMillis: 5000 });
  await client.connect();
  try { if (!(await client.query("SELECT 1 FROM pg_database WHERE datname='thienstore_test'")).rowCount) await client.query('CREATE DATABASE thienstore_test'); } finally { await client.end(); }
  const url = 'postgresql://thienstore_fixture:' + state.password + '@127.0.0.1:' + state.port + '/thienstore_test';
  await writeFile(join(privateDir, 'postgres-test.env'), 'TEST_POSTGRES_URL=' + url + '\n', { mode: 0o600 });
  console.log(JSON.stringify({ running: true, isolated: true, host: '127.0.0.1', port: state.port, database: 'thienstore_test', credentialsFile: '.qa-private/postgres-test.env' }));
}
