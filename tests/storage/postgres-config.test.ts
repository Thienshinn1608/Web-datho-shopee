import assert from 'node:assert/strict';
import test from 'node:test';
import type { Pool, PoolClient } from 'pg';
import {
  createPostgresPool, migratePostgres, postgresIdentifier, postgresMigration,
  postgresSettings, PostgresConfigurationError, PostgresMigrationError,
  readPostgresMigrations, withPostgresTransaction,
} from '../../lib/storage/postgres.ts';

const local = { DATABASE_URL: 'postgresql://thienstore:unit-secret%40safe@127.0.0.1:55433/thienstore_test', NODE_ENV: 'test' };

test('PostgreSQL config is explicit, bounded and isolated from public search_path', () => {
  const { pool, schema } = postgresSettings(local);
  assert.equal(schema, 'thienstore');
  assert.equal(pool.host, '127.0.0.1');
  assert.equal(pool.port, 55433);
  assert.equal(pool.user, 'thienstore');
  assert.equal(pool.password, 'unit-secret@safe');
  assert.equal(pool.database, 'thienstore_test');
  assert.equal(pool.ssl, false);
  assert.equal(pool.connectionString, undefined);
  assert.equal(pool.max, 10);
  assert.equal(pool.options, '-c search_path=thienstore,pg_catalog -c timezone=UTC');
  assert.ok(Number(pool.connectionTimeoutMillis) > 0);
  assert.ok(Number(pool.statement_timeout) > 0);
  assert.ok(Number(pool.query_timeout) > Number(pool.statement_timeout));
  assert.ok(Number(pool.idle_in_transaction_session_timeout) > 0);
});

test('PostgreSQL config fails closed for remote or production TLS downgrades', () => {
  const remote = { ...local, DATABASE_URL: local.DATABASE_URL.replace('127.0.0.1', 'db.example.test') };
  for (const environment of [
    { ...local, NODE_ENV: 'production' },
    { ...local, NODE_ENV: undefined },
    { ...local, APP_ENV: 'production' },
    remote,
  ]) {
    const ssl = postgresSettings(environment).pool.ssl;
    assert.deepEqual(ssl, { rejectUnauthorized: true, minVersion: 'TLSv1.2' });
    assert.throws(() => postgresSettings({ ...environment, POSTGRES_SSL_MODE: 'disable' }), PostgresConfigurationError);
  }
  assert.equal(postgresSettings({ ...local, DATABASE_URL: local.DATABASE_URL.replace('127.0.0.1', '[::1]') }).pool.host, '::1');
});

test('PostgreSQL config rejects SSL query overrides, malformed URLs and ambient pg fallbacks', () => {
  const invalid = [
    '', 'not-a-url', 'mysql://user:secret@127.0.0.1/test',
    'postgresql://user@127.0.0.1/test',
    'postgresql://:secret@127.0.0.1/test',
    'postgresql://user:secret@127.0.0.1/',
    'postgresql://user:secret@127.0.0.1/a%2Fb',
    'postgresql://user:secret@127.0.0.1/test#fragment',
    local.DATABASE_URL + '?options=-c%20search_path%3Dpublic',
    local.DATABASE_URL + '?sslmode=disable&sslmode=disable',
    local.DATABASE_URL + '?sslmode=no-verify',
    local.DATABASE_URL + '?sslmode=require',
    local.DATABASE_URL + '?sslcert=untrusted',
    local.DATABASE_URL.replace('unit-secret%40safe', '%00secret'),
    local.DATABASE_URL.replace('unit-secret%40safe', '%ZZ'),
  ];
  for (const DATABASE_URL of invalid) {
    assert.throws(() => postgresSettings({ ...local, DATABASE_URL }), error => {
      assert.ok(error instanceof PostgresConfigurationError);
      assert.ok(!error.message.includes('unit-secret'));
      assert.ok(!error.message.includes('postgresql://'));
      return true;
    });
  }
  assert.throws(() => postgresSettings({ ...local, DATABASE_URL: local.DATABASE_URL + '?sslmode=disable', POSTGRES_SSL_MODE: 'verify-full' }), /conflict/);
});

test('PostgreSQL schema names cannot inject SQL or target shared/system schemas', () => {
  assert.equal(postgresIdentifier('thienstore_test_abc'), '"thienstore_test_abc"');
  for (const schema of ['', 'public', 'information_schema', 'pg_catalog', 'pg_custom', 'UPPER', 'a'.repeat(64), 'test; DROP SCHEMA public CASCADE', 'a"b', 'a.b']) {
    assert.throws(() => postgresSettings({ ...local, POSTGRES_SCHEMA: schema }), PostgresConfigurationError);
  }
});

test('PostgreSQL config enforces pool, query and lock timeout ranges', () => {
  const invalid: Record<string, string>[] = [
    { POSTGRES_POOL_MAX: '0' }, { POSTGRES_POOL_MAX: '51' }, { POSTGRES_POOL_MAX: 'NaN' },
    { POSTGRES_POOL_MAX: '2.5' }, { POSTGRES_POOL_MAX: ' 2' },
    { POSTGRES_CONNECT_TIMEOUT_MS: '0' }, { POSTGRES_IDLE_TIMEOUT_MS: '999999' },
    { POSTGRES_STATEMENT_TIMEOUT_MS: '0' }, { POSTGRES_LOCK_TIMEOUT_MS: '999999' },
    { POSTGRES_IDLE_TRANSACTION_TIMEOUT_MS: '0' }, { POSTGRES_QUERY_TIMEOUT_MS: '1000' },
    { POSTGRES_STATEMENT_TIMEOUT_MS: '15000', POSTGRES_QUERY_TIMEOUT_MS: '15000' },
  ];
  for (const environment of invalid) assert.throws(() => postgresSettings({ ...local, ...environment }), PostgresConfigurationError);
  const pool = postgresSettings({ ...local, POSTGRES_POOL_MAX: '2', POSTGRES_STATEMENT_TIMEOUT_MS: '120000' }).pool;
  assert.equal(pool.max, 2);
  assert.equal(pool.query_timeout, 122000);
});

test('PostgreSQL custom CA requires verified TLS and a bounded PEM bundle', () => {
  const ca = '-----BEGIN CERTIFICATE-----\nfixture-not-a-live-certificate\n-----END CERTIFICATE-----';
  assert.deepEqual(postgresSettings({ ...local, POSTGRES_SSL_MODE: 'verify-full', POSTGRES_CA_CERT: ca }).pool.ssl, {
    rejectUnauthorized: true, minVersion: 'TLSv1.2', ca,
  });
  assert.throws(() => postgresSettings({ ...local, POSTGRES_CA_CERT: ca }), PostgresConfigurationError);
  assert.throws(() => postgresSettings({ ...local, POSTGRES_SSL_MODE: 'verify-full', POSTGRES_CA_CERT: 'bad' }), PostgresConfigurationError);
});

test('an empty optional PostgreSQL CA behaves as absent without relaxing TLS', () => {
  for (const POSTGRES_CA_CERT of ['', '   ', '\r\n']) {
    assert.equal(postgresSettings({ ...local, POSTGRES_CA_CERT }).pool.ssl, false);
    assert.deepEqual(postgresSettings({ ...local, NODE_ENV: 'production', POSTGRES_CA_CERT }).pool.ssl, {
      rejectUnauthorized: true, minVersion: 'TLSv1.2',
    });
  }
  assert.throws(() => postgresSettings({ ...local, NODE_ENV: 'production', POSTGRES_SSL_MODE: 'disable', POSTGRES_CA_CERT: '' }), PostgresConfigurationError);
});

test('PostgreSQL pool is lazy and idle errors redact sensitive driver messages', async () => {
  const events: unknown[] = [];
  const pool = createPostgresPool(local, event => events.push(event));
  try {
    assert.equal(pool.totalCount, 0);
    pool.emit('error', Object.assign(new Error('connection URL contains fixture-secret'), { code: 'ECONNRESET' }));
    pool.emit('error', Object.assign(new Error('fixture-secret'), { code: 'unsafe sensitive details' }));
    assert.deepEqual(events, [{ code: 'ECONNRESET' }, {}]);
    assert.ok(!JSON.stringify(events).includes('secret'));
    assert.equal(pool.totalCount, 0);
  } finally { await pool.end(); }
});

function fakePool(failures: Record<string, Error> = {}) {
  const queries: string[] = [];
  const releases: (boolean | Error | undefined)[] = [];
  let connections = 0;
  const client = {
    async query(sql: string) {
      queries.push(sql);
      if (failures[sql]) throw failures[sql];
      return { rows: [], rowCount: 0 };
    },
    release(error?: boolean | Error) { releases.push(error); },
  } as unknown as PoolClient;
  const pool = { async connect() { connections++; return client; } } as unknown as Pick<Pool, 'connect'>;
  return { pool, queries, releases, get connections() { return connections; } };
}

test('PostgreSQL transaction uses one client and commits before releasing it', async () => {
  const fixture = fakePool();
  const value = await withPostgresTransaction(fixture.pool, async client => {
    await client.query('SELECT fixture'); return 42;
  }, { isolation: 'serializable', readOnly: true });
  assert.equal(value, 42);
  assert.equal(fixture.connections, 1);
  assert.deepEqual(fixture.queries, ['BEGIN ISOLATION LEVEL SERIALIZABLE READ ONLY', 'SELECT fixture', 'COMMIT']);
  assert.deepEqual(fixture.releases, [false]);
});

test('PostgreSQL transaction rolls back failed work and never retries the callback', async () => {
  const fixture = fakePool(); const failure = new Error('unit failure'); let calls = 0;
  await assert.rejects(withPostgresTransaction(fixture.pool, async () => { calls++; throw failure; }), error => error === failure);
  assert.equal(calls, 1);
  assert.deepEqual(fixture.queries, ['BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE', 'ROLLBACK']);
  assert.deepEqual(fixture.releases, [false]);
});

test('PostgreSQL transaction destroys clients after failed BEGIN, COMMIT or ROLLBACK', async () => {
  for (const sql of ['BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE', 'COMMIT']) {
    const failure = new Error(sql); const fixture = fakePool({ [sql]: failure });
    await assert.rejects(withPostgresTransaction(fixture.pool, async () => 1), error => error === failure);
    assert.deepEqual(fixture.releases, [true]);
    assert.equal(fixture.queries.includes('ROLLBACK'), sql === 'COMMIT');
  }
  const failure = new Error('action'); const rollback = new Error('rollback');
  const fixture = fakePool({ ROLLBACK: rollback });
  await assert.rejects(withPostgresTransaction(fixture.pool, async () => { throw failure; }), error => {
    assert.ok(error instanceof AggregateError); assert.deepEqual(error.errors, [failure, rollback]); return true;
  });
  assert.deepEqual(fixture.releases, [true]);
});

test('PostgreSQL transaction options and migration sequences validate before connecting', async () => {
  const fixture = fakePool();
  await assert.rejects(withPostgresTransaction(fixture.pool, async () => 1, { isolation: 'read committed; DROP TABLE users' as 'read committed' }), PostgresConfigurationError);
  await assert.rejects(migratePostgres(fixture.pool, { migrations: [] }), PostgresMigrationError);
  await assert.rejects(migratePostgres(fixture.pool, { migrations: [postgresMigration(2, 'gap', 'SELECT 1;')] }), PostgresMigrationError);
  const migration = postgresMigration(1, 'fixture', 'SELECT 1;');
  await assert.rejects(migratePostgres(fixture.pool, { migrations: [{ ...migration, sql: 'SELECT 2;' }] }), PostgresMigrationError);
  assert.equal(fixture.connections, 0);
});

test('PostgreSQL migration checksums normalize BOM/CRLF but detect SQL changes', async () => {
  const first = postgresMigration(1, 'fixture', '\uFEFFSELECT 1;\r\n');
  assert.equal(first.checksum, postgresMigration(1, 'fixture', 'SELECT 1;\n').checksum);
  assert.notEqual(first.checksum, postgresMigration(1, 'fixture', 'SELECT 2;\n').checksum);
  assert.equal(first.sql, 'SELECT 1;\n');
  for (const sql of ['', '  ', 'SELECT\u0000 1;']) assert.throws(() => postgresMigration(1, 'fixture', sql), PostgresMigrationError);
  const migrations = await readPostgresMigrations();
  assert.deepEqual(migrations.map(row => [row.version, row.name]), [[1, 'identity_legacy'], [2, 'commerce'], [3, 'support_integrity'], [4, 'operational_extensions'], [5, 'shipping_audit_actor'], [6, 'refund_reference_registry'], [7, 'staff'], [8, 'revoked_subscription_chronology'], [9, 'payment_code_registry'], [10, 'support_tickets'], [11, 'postgres_backups'], [12, 'promotions'], [13, 'content'], [14, 'referrals'], [15, 'notifications'], [16, 'site_settings'], [17, 'product_media'], [18, 'customer_status'], [19, 'catalog_taxonomy']]);
  assert.ok(migrations.every(row => /^[a-f0-9]{64}$/.test(row.checksum)));
});
