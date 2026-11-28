import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Pool, type PoolClient, type PoolConfig } from 'pg';

type Environment = Readonly<Record<string, string | undefined>>;

export class PostgresConfigurationError extends Error {
  constructor(message: string) { super(message); this.name = 'PostgresConfigurationError'; }
}

export class PostgresMigrationError extends Error {
  constructor(message: string) { super(message); this.name = 'PostgresMigrationError'; }
}

/** A dedicated schema keeps application migrations out of public/system schemas. */
export function postgresIdentifier(value: string): string {
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(value) || value === 'public' || value === 'information_schema' || value.startsWith('pg_')) {
    throw new PostgresConfigurationError('POSTGRES_SCHEMA must name a dedicated lowercase application schema.');
  }
  return '"' + value + '"';
}

function boundedInteger(environment: Environment, key: string, fallback: number, minimum: number, maximum: number): number {
  const raw = environment[key];
  if (raw === undefined) return fallback;
  if (!/^\d+$/.test(raw)) throw new PostgresConfigurationError(key + ' must be a bounded positive integer.');
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new PostgresConfigurationError(key + ' is outside its supported range.');
  }
  return value;
}

/** Parse explicitly: pg connection-string query parameters must not override TLS. */
export function postgresSettings(environment: Environment = process.env): { schema: string; pool: PoolConfig } {
  const raw = environment.DATABASE_URL;
  if (!raw || raw.length > 8192) throw new PostgresConfigurationError('A valid DATABASE_URL is required.');
  let url: URL;
  try { url = new URL(raw); } catch { throw new PostgresConfigurationError('DATABASE_URL is not a valid PostgreSQL URL.'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.hash) {
    throw new PostgresConfigurationError('DATABASE_URL must use PostgreSQL without a URL fragment.');
  }
  if ([...url.searchParams.keys()].some(key => key !== 'sslmode') || url.searchParams.getAll('sslmode').length > 1) {
    throw new PostgresConfigurationError('DATABASE_URL supports only a single sslmode query parameter.');
  }
  let user: string; let password: string; let database: string;
  try {
    user = decodeURIComponent(url.username); password = decodeURIComponent(url.password);
    database = decodeURIComponent(url.pathname.slice(1));
  } catch { throw new PostgresConfigurationError('DATABASE_URL contains invalid URL encoding.'); }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!host || !user || !password || !database || /[\u0000-\u001f\u007f]/.test(user + password + database + host) || database.includes('/')) {
    throw new PostgresConfigurationError('DATABASE_URL must explicitly include host, user, password and database.');
  }
  const port = url.port ? Number(url.port) : 5432;
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw new PostgresConfigurationError('DATABASE_URL has an invalid port.');
  const schema = environment.POSTGRES_SCHEMA ?? 'thienstore';
  postgresIdentifier(schema);
  const local = ['localhost', '127.0.0.1', '::1'].includes(host.toLowerCase());
  const testOrDevelopment = environment.APP_ENV !== 'production' && ['test','development'].includes(environment.NODE_ENV ?? '');
  const urlMode = url.searchParams.get('sslmode');
  const explicitMode = environment.POSTGRES_SSL_MODE;
  if (urlMode && explicitMode && urlMode !== explicitMode) throw new PostgresConfigurationError('PostgreSQL TLS settings conflict.');
  const mode = explicitMode ?? urlMode ?? (local && testOrDevelopment ? 'disable' : 'verify-full');
  if (!['verify-full', 'disable'].includes(mode)) throw new PostgresConfigurationError('PostgreSQL TLS mode must be verify-full or disable.');
  if (mode === 'disable' && !(local && testOrDevelopment)) {
    throw new PostgresConfigurationError('Unencrypted PostgreSQL is permitted only on loopback in development/test.');
  }
  const ca = environment.POSTGRES_CA_CERT?.trim() || undefined;
  if (ca !== undefined && (!ca.includes('-----BEGIN CERTIFICATE-----') || !ca.includes('-----END CERTIFICATE-----') || ca.length > 65_536)) {
    throw new PostgresConfigurationError('POSTGRES_CA_CERT must contain a PEM certificate bundle.');
  }
  if (ca && mode === 'disable') throw new PostgresConfigurationError('A PostgreSQL CA certificate requires verified TLS.');
  const statementTimeout = boundedInteger(environment, 'POSTGRES_STATEMENT_TIMEOUT_MS', 15_000, 100, 120_000);
  const queryTimeout = boundedInteger(environment, 'POSTGRES_QUERY_TIMEOUT_MS', statementTimeout + 2_000, 200, 125_000);
  if (queryTimeout <= statementTimeout) throw new PostgresConfigurationError('POSTGRES_QUERY_TIMEOUT_MS must exceed the server statement timeout.');
  return {
    schema,
    pool: {
      host, port, user, password, database,
      ssl: mode === 'disable' ? false : { rejectUnauthorized: true, minVersion: 'TLSv1.2', ...(ca ? { ca } : {}) },
      max: boundedInteger(environment, 'POSTGRES_POOL_MAX', 10, 1, 50),
      connectionTimeoutMillis: boundedInteger(environment, 'POSTGRES_CONNECT_TIMEOUT_MS', 10_000, 1_000, 30_000),
      idleTimeoutMillis: boundedInteger(environment, 'POSTGRES_IDLE_TIMEOUT_MS', 30_000, 1_000, 120_000),
      statement_timeout: statementTimeout,
      query_timeout: queryTimeout,
      lock_timeout: boundedInteger(environment, 'POSTGRES_LOCK_TIMEOUT_MS', 5_000, 100, 30_000),
      idle_in_transaction_session_timeout: boundedInteger(environment, 'POSTGRES_IDLE_TRANSACTION_TIMEOUT_MS', 10_000, 1_000, 60_000),
      application_name: 'thienstore',
      options: '-c search_path=' + schema + ',pg_catalog -c timezone=UTC',
      keepAlive: true,
      keepAliveInitialDelayMillis: 10_000,
      maxLifetimeSeconds: 300,
    },
  };
}

export type PostgresIdleError = Readonly<{ code?: string }>;

/** Creates the pool lazily; callers own pool.end() during controlled shutdown. */
export function createPostgresPool(
  environment: Environment = process.env,
  onIdleError: (event: PostgresIdleError) => void = event => console.error('PostgreSQL idle connection failed.', event),
): Pool {
  const pool = new Pool(postgresSettings(environment).pool);
  pool.on('error', (error: Error & { code?: string }) => {
    // Error messages can contain connection details. Report only a bounded code.
    const code = typeof error.code === 'string' && /^[A-Z0-9_]{1,32}$/.test(error.code) ? error.code : undefined;
    try { onIdleError(Object.freeze(code ? { code } : {})); }
    catch { console.error('PostgreSQL idle connection monitoring failed.'); }
  });
  return pool;
}

export type PostgresTransactionOptions = {
  isolation?: 'read committed' | 'repeatable read' | 'serializable';
  readOnly?: boolean;
};

/** No automatic retries: the callback may have external, non-repeatable effects. */
export async function withPostgresTransaction<T>(
  pool: Pick<Pool, 'connect'>,
  action: (client: PoolClient) => Promise<T>,
  options: PostgresTransactionOptions = {},
): Promise<T> {
  const isolation = options.isolation ?? 'read committed';
  if (!['read committed', 'repeatable read', 'serializable'].includes(isolation) || (options.readOnly !== undefined && typeof options.readOnly !== 'boolean')) {
    throw new PostgresConfigurationError('Unsupported PostgreSQL transaction options.');
  }
  const client = await pool.connect();
  let began = false; let committing = false; let destroy = false;
  try {
    await client.query('BEGIN ISOLATION LEVEL ' + isolation.toUpperCase() + (options.readOnly ? ' READ ONLY' : ' READ WRITE'));
    began = true;
    const result = await action(client);
    committing = true;
    await client.query('COMMIT');
    return result;
  } catch (error) {
    // A failed BEGIN/COMMIT can leave protocol/transaction outcome uncertain.
    destroy = !began || committing;
    if (began) {
      try { await client.query('ROLLBACK'); }
      catch (rollbackError) {
        destroy = true;
        throw new AggregateError([error, rollbackError], 'PostgreSQL transaction and rollback failed.');
      }
    }
    throw error;
  } finally {
    client.release(destroy);
  }
}

export type PostgresMigration = Readonly<{ version: number; name: string; sql: string; checksum: string }>;

export function postgresMigration(version: number, name: string, sql: string): PostgresMigration {
  if (!Number.isInteger(version) || version < 1 || version > 9999 || !/^[a-z][a-z0-9_]{0,79}$/.test(name)) {
    throw new PostgresMigrationError('Invalid PostgreSQL migration version or name.');
  }
  const normalized = sql.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  if (!normalized.trim() || normalized.includes('\u0000')) throw new PostgresMigrationError('PostgreSQL migration SQL must be nonempty text.');
  return Object.freeze({ version, name, sql: normalized, checksum: createHash('sha256').update(normalized, 'utf8').digest('hex') });
}

function validateMigrations(migrations: readonly PostgresMigration[]): void {
  if (!migrations.length) throw new PostgresMigrationError('No PostgreSQL migrations were supplied.');
  for (const [index, migration] of migrations.entries()) {
    const checked = postgresMigration(migration.version, migration.name, migration.sql);
    if (migration.version !== index + 1 || checked.checksum !== migration.checksum) {
      throw new PostgresMigrationError('PostgreSQL migrations must be contiguous and match their checksums.');
    }
  }
}

export async function readPostgresMigrations(directory: string | URL = join(process.cwd(),'lib/storage/postgres-migrations')): Promise<readonly PostgresMigration[]> {
  // Runtime-selected fixture directories are deliberately not traced. The
  // application migration directory is explicitly included by next.config.ts.
  const entries = await readdir(/* turbopackIgnore: true */ directory, { withFileTypes: true });
  const filenames = entries.filter(entry => entry.isFile() && /\.sql$/i.test(entry.name)).map(entry => entry.name).sort();
  const migrations: PostgresMigration[] = [];
  for (const filename of filenames) {
    const match = /^(\d{4})_([a-z][a-z0-9_]*)\.sql$/.exec(filename);
    if (!match) throw new PostgresMigrationError('PostgreSQL migration filenames must be NNNN_name.sql.');
    const path = typeof directory === 'string' ? join(/* turbopackIgnore: true */ directory, filename) : new URL(filename, directory);
    migrations.push(postgresMigration(Number(match[1]), match[2], await readFile(/* turbopackIgnore: true */ path, 'utf8')));
  }
  validateMigrations(migrations);
  return migrations;
}

type AppliedMigration = { version: number; name: string; checksum: string };

/** DDL, history and application of every pending migration commit atomically. */
export async function migratePostgres(
  pool: Pick<Pool, 'connect'>,
  options: { schema?: string; migrations?: readonly PostgresMigration[] } = {},
): Promise<{ schema: string; currentVersion: number; applied: number[] }> {
  const schema = options.schema ?? 'thienstore';
  const identifier = postgresIdentifier(schema);
  const migrations = options.migrations ?? await readPostgresMigrations();
  validateMigrations(migrations);
  const lockKey = createHash('sha256').update('thienstore-schema:' + schema).digest().readInt32BE(0);
  return withPostgresTransaction(pool, async client => {
    // Acquire before CREATE SCHEMA: simultaneous initializers must serialize too.
    await client.query('SELECT pg_advisory_xact_lock($1, $2)', [1_414_021_713, lockKey]);
    await client.query('CREATE SCHEMA IF NOT EXISTS ' + identifier);
    await client.query("SELECT set_config('search_path', $1, true)", [identifier + ',pg_catalog']);
    const table = identifier + '.schema_migrations';
    await client.query('CREATE TABLE IF NOT EXISTS ' + table + ' (' +
      'version integer PRIMARY KEY CHECK (version BETWEEN 1 AND 9999),' +
      "name text NOT NULL, checksum text NOT NULL CHECK (checksum ~ '^[a-f0-9]{64}$')," +
      'applied_at timestamptz NOT NULL DEFAULT clock_timestamp())');
    const result = await client.query<AppliedMigration>('SELECT version, name, checksum FROM ' + table + ' ORDER BY version');
    if (result.rows.length > migrations.length) throw new PostgresMigrationError('PostgreSQL schema is newer than this application.');
    for (const [index, existing] of result.rows.entries()) {
      const expected = migrations[index];
      if (!expected || existing.version !== expected.version || existing.name !== expected.name || existing.checksum !== expected.checksum) {
        throw new PostgresMigrationError('Applied PostgreSQL migration history does not match this application.');
      }
    }
    const applied: number[] = [];
    for (const migration of migrations.slice(result.rows.length)) {
      await client.query(migration.sql);
      await client.query('INSERT INTO ' + table + ' (version, name, checksum) VALUES ($1, $2, $3)', [migration.version, migration.name, migration.checksum]);
      applied.push(migration.version);
    }
    return { schema, currentVersion: migrations[migrations.length - 1].version, applied };
  });
}
