import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { createPostgresPool, migratePostgres, postgresIdentifier, readPostgresMigrations } from '../../lib/storage/postgres.ts';

/** Allocates a schema only in an explicitly named loopback test database. */
export async function allocatePostgresSandbox() {
  let target = process.env.TEST_POSTGRES_URL;
  if (!target) {
    const file = await readFile(new URL('../../.qa-private/postgres-test.env', import.meta.url), 'utf8');
    target = file.match(/^TEST_POSTGRES_URL=(.+)$/m)?.[1]?.trim();
  }
  let url;
  try { url = new URL(target); } catch { throw new Error('An isolated TEST_POSTGRES_URL is required for HTTP QA.'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !['localhost', '127.0.0.1', '::1'].includes(url.hostname.replace(/^\[|\]$/g, '')) || !/(^|_|\/)(test|fixture)(_|$)/i.test(url.pathname)) {
    throw new Error('HTTP QA only accepts a named loopback PostgreSQL test database.');
  }
  // Production-mode Next QA still verifies PostgreSQL TLS. It never weakens
  // the application's production configuration or uses NODE_TLS_REJECT_UNAUTHORIZED.
  const { ca } = JSON.parse(await readFile(new URL('../../.qa-private/postgres-test-tls.json', import.meta.url), 'utf8'));
  const schema = 'thienstore_qa_' + randomUUID().replaceAll('-', '');
  const environment = {
    DATABASE_URL: target, POSTGRES_SCHEMA: schema, POSTGRES_SSL_MODE: 'verify-full',
    POSTGRES_CA_CERT: ca, POSTGRES_POOL_MAX: '4',
  };
  const pool = createPostgresPool({ ...environment, NODE_ENV: 'test' });
  let closed = false;
  async function close() {
    if (closed) return { schemaRemoved: true };
    closed = true;
    try {
      await pool.query('DROP SCHEMA IF EXISTS ' + postgresIdentifier(schema) + ' CASCADE');
      return { schemaRemoved: true };
    } finally { await pool.end(); }
  }
  try {
    const migrations = await readPostgresMigrations(new URL('../../lib/storage/postgres-migrations/', import.meta.url));
    await migratePostgres(pool, { schema, migrations });
    return { pool, schema, environment, close };
  } catch (error) { await close(); throw error; }
}
