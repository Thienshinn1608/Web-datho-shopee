import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { getStore, closeApplicationStore } from '../../lib/storage/runtime.ts';
import { createPostgresPool, postgresIdentifier } from '../../lib/storage/postgres.ts';
import { hashCustomerPassword } from '../../lib/auth/customer-auth.ts';

const target = process.env.TEST_POSTGRES_URL;

test('application PostgreSQL lazy facade retries safely, shares initialization and closes/reopens without losing data', {
  skip: target ? false : 'Requires an isolated local TEST_POSTGRES_URL.', timeout: 60_000,
}, async t => {
  const url = new URL(target!);
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(url.hostname.replace(/^\[|\]$/g, '')));
  assert.match(url.pathname, /(^|_|\/)(test|fixture)(_|$)/i);
  const schema = 'thienstore_test_' + randomUUID().replaceAll('-', '');
  const environment = { DATABASE_URL: target!, POSTGRES_SCHEMA: schema, NODE_ENV: 'test', POSTGRES_SSL_MODE: 'disable', PAYMENT_SANDBOX: 'true', SESSION_SECRET: 'synthetic-runtime-lifecycle-secret-2026' };
  const previous = Object.fromEntries(Object.keys(environment).map(key => [key, process.env[key]]));
  const pool = createPostgresPool(environment);
  t.after(async () => {
    await closeApplicationStore();
    try { await pool.query('DROP SCHEMA IF EXISTS ' + postgresIdentifier(schema) + ' CASCADE'); }
    finally {
      await pool.end();
      for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    }
  });

  // Merely importing/constructing the facade cannot connect during a build.
  Object.assign(process.env, environment, { DATABASE_URL: 'not-a-postgresql-url' });
  const facade = getStore();
  assert.equal(getStore(), facade);
  assert.equal(typeof facade.commerce.getCart, 'function');
  await assert.rejects(facade.checkHealth(), /DATABASE_URL/);
  process.env.DATABASE_URL = target!;
  const concurrent = await Promise.all(Array.from({ length: 8 }, () => facade.checkHealth()));
  assert.ok(concurrent.every(Boolean));
  const versions = (await pool.query('SELECT version FROM schema_migrations')).rows.map(row => row.version);
  assert.ok(versions.length >= 9);
  assert.equal(new Set(versions).size, versions.length);

  const customer = await facade.createCustomer('Synthetic Runtime', '0900000099', hashCustomerPassword('Synthetic-runtime-123!'));
  assert.equal((await facade.getCustomer(customer.id))?.name, 'Synthetic Runtime');
  assert.equal((await facade.commerce.getCart(customer.id)).totalAmount, 0);
  await closeApplicationStore();
  assert.equal(getStore(), facade);
  assert.equal((await facade.getCustomer(customer.id))?.id, customer.id);
});
