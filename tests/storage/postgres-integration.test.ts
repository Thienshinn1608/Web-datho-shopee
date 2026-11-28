import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import test from 'node:test';
import type { PoolClient } from 'pg';
import {
  createPostgresPool, migratePostgres, postgresIdentifier, postgresMigration,
  PostgresMigrationError, readPostgresMigrations, withPostgresTransaction,
} from '../../lib/storage/postgres.ts';

const target = process.env.TEST_POSTGRES_URL;

// Opt-in only. Never fall back to DATABASE_URL or an application schema.
function verifyTestTarget(raw: string): void {
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error('TEST_POSTGRES_URL must be a valid isolated local test database URL.'); }
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  let database: string;
  try { database = decodeURIComponent(url.pathname.slice(1)); } catch { throw new Error('Invalid test database name.'); }
  if (!['localhost','127.0.0.1','::1'].includes(host) || !/(^|_)(test|fixture)(_|$)/i.test(database)) {
    throw new Error('PostgreSQL integration tests require loopback and an explicitly test/fixture-named database.');
  }
}

const databaseError = (code: string) => (error: unknown) => {
  assert.equal((error as { code?: string }).code, code); return true;
};

test('real PostgreSQL foundation: migrations, constraints, concurrency and rollback', {
  skip: target ? false : 'Set TEST_POSTGRES_URL to an isolated loopback test database to run real PostgreSQL tests.',
  timeout: 60_000,
}, async t => {
  verifyTestTarget(target!);
  const schema = 'thienstore_test_' + randomUUID().replaceAll('-', '');
  const ownedSchemas = new Set([schema]);
  const pool = createPostgresPool({ DATABASE_URL: target!, NODE_ENV: 'test', POSTGRES_SCHEMA: schema, POSTGRES_POOL_MAX: '4' });
  t.after(async () => {
    try {
      for (const owned of ownedSchemas) {
        assert.match(owned, /^thienstore_test_[a-f0-9]{32}(?:_[a-z]+)?$/);
        await pool.query('DROP SCHEMA IF EXISTS ' + postgresIdentifier(owned) + ' CASCADE');
      }
    } finally { await pool.end(); }
  });
  const migrations = await readPostgresMigrations();
  const userId = randomUUID(); const productId = randomUUID(); const inventoryId = randomUUID();
  const digest = createHash('sha256').update('postgres-integration-fixture').digest('hex');
  let orderId: string; let itemId: string; let legacyId: string;

  async function order(client: Pick<PoolClient, 'query'> = pool): Promise<{ orderId: string; itemId: string }> {
    const orderId = randomUUID(); const itemId = randomUUID();
    await client.query("INSERT INTO commerce_orders(id,user_id,total_amount,transfer_code,status,payment_status,idempotency_key,fingerprint,consent_version,expires_at) VALUES($1,$2,20000,$3,'pending_payment','pending',$4,'fixture','fixture',clock_timestamp()+interval '30 minutes')", [orderId,userId,'TEST' + orderId,orderId]);
    await client.query("INSERT INTO commerce_order_items(id,order_id,product_id,product_name,kind,fulfillment,quantity,unit_price,total_amount,duration_days,warranty_days) VALUES($1,$2,$3,'Synthetic test product','digital','instant',1,20000,20000,0,7)", [itemId,orderId,productId]);
    return { orderId,itemId };
  }
  async function request(): Promise<string> {
    const id = randomUUID();
    await pool.query("INSERT INTO requests(id,type,voucher,quantity,name,phone,status,user_id,fee_amount,payment_status) VALUES($1,'order','40',1,'Synthetic fixture','0900000000','new',$2,20000,'pending')", [id,userId]);
    return id;
  }

  await t.test('concurrent initializers serialize and every version commits once', async () => {
    const results = await Promise.all([migratePostgres(pool,{ schema }),migratePostgres(pool,{ schema })]);
    assert.deepEqual(results.map(result => result.applied.length).sort(), [0,migrations.length]);
    assert.equal((await pool.query('SELECT count(*)::integer AS count FROM schema_migrations')).rows[0].count, migrations.length);
    assert.equal((await pool.query('SELECT current_schema() AS schema')).rows[0].schema, schema);
    assert.equal((await pool.query('SELECT count(*)::integer AS count FROM voucher_inventory')).rows[0].count, 5);
    assert.deepEqual((await migratePostgres(pool,{ schema })).applied, []);
  });

  await t.test('checksum drift, newer schemas and failed migrations fail atomically', async () => {
    const changed = [postgresMigration(1,migrations[0].name,migrations[0].sql + '\nSELECT 1;'),...migrations.slice(1)];
    await assert.rejects(migratePostgres(pool,{ schema,migrations: changed }), PostgresMigrationError);
    const fourth = postgresMigration(migrations.length + 1,'integration_fixture','CREATE TABLE migration_fixture(id integer PRIMARY KEY);');
    assert.deepEqual((await migratePostgres(pool,{ schema,migrations: [...migrations,fourth] })).applied, [migrations.length + 1]);
    await assert.rejects(migratePostgres(pool,{ schema,migrations }), /newer/);
    const fifth = postgresMigration(migrations.length + 2,'rollback_fixture','CREATE TABLE migration_rollback_fixture(id integer); SELECT 1/0;');
    await assert.rejects(migratePostgres(pool,{ schema,migrations: [...migrations,fourth,fifth] }), databaseError('22012'));
    assert.equal((await pool.query("SELECT to_regclass('migration_rollback_fixture') AS relation")).rows[0].relation, null);
    assert.equal((await pool.query('SELECT max(version) AS version FROM schema_migrations')).rows[0].version, migrations.length + 1);
    const failedSchema = schema + '_failed'; ownedSchemas.add(failedSchema);
    await assert.rejects(migratePostgres(pool,{ schema: failedSchema,migrations: [
      postgresMigration(1,'first','CREATE TABLE rolled_back_fixture(id integer);'),
      postgresMigration(2,'second','SELECT 1/0;'),
    ] }), databaseError('22012'));
    assert.equal((await pool.query('SELECT count(*)::integer AS count FROM pg_namespace WHERE nspname=$1',[failedSchema])).rows[0].count, 0);
  });

  await t.test('schema enforces normalized identity, stock, money and foreign keys', async () => {
    await pool.query("INSERT INTO users(id,name,email,password_hash) VALUES($1,'Synthetic fixture','postgres-fixture@example.test','fixture-hash')",[userId]);
    await assert.rejects(pool.query("INSERT INTO users(id,name,email,password_hash) VALUES($1,'Duplicate','postgres-fixture@example.test','fixture')",[randomUUID()]),databaseError('23505'));
    await assert.rejects(pool.query("INSERT INTO users(id,name,email,password_hash) VALUES($1,'Invalid','UPPER@example.test','fixture')",[randomUUID()]),databaseError('23514'));
    await pool.query("INSERT INTO commerce_products(id,slug,name,description,kind,fulfillment,price,duration_days,warranty_days) VALUES($1,'postgres-fixture','Synthetic fixture','','digital','instant',20000,0,7)",[productId]);
    ({ orderId,itemId } = await order()); legacyId = await request();
    await pool.query("INSERT INTO commerce_inventory(id,product_id,encrypted,digest,status) VALUES($1,$2,'encrypted-fixture',$3,'available')",[inventoryId,productId,digest]);
    await assert.rejects(pool.query("INSERT INTO commerce_inventory(id,product_id,encrypted,digest,status) VALUES($1,$2,'fixture',$3,'available')",[randomUUID(),productId,digest]),databaseError('23505'));
    await assert.rejects(pool.query("UPDATE voucher_inventory SET stock_count=0,reserved_count=1 WHERE voucher='40'"),databaseError('23514'));
    await assert.rejects(pool.query("INSERT INTO commerce_cart_items(user_id,product_id,quantity) VALUES($1,$2,1)",[randomUUID(),productId]),databaseError('23503'));
    await assert.rejects(pool.query('UPDATE commerce_order_items SET total_amount=1 WHERE id=$1',[itemId]),databaseError('23514'));
  });

  await t.test('failed business transactions roll back and release a usable connection', async () => {
    const rollbackId = randomUUID();
    await assert.rejects(withPostgresTransaction(pool,async client => {
      await client.query("INSERT INTO users(id,name,email,password_hash) VALUES($1,'Rollback','rollback@example.test','fixture')",[rollbackId]);
      await client.query("UPDATE voucher_inventory SET reserved_count=-1 WHERE voucher='40'");
    }),databaseError('23514'));
    assert.equal((await pool.query('SELECT count(*)::integer AS count FROM users WHERE id=$1',[rollbackId])).rows[0].count, 0);
    assert.equal((await pool.query('SELECT 1 AS alive')).rows[0].alive, 1);
    assert.equal(pool.waitingCount, 0);
    await assert.rejects(withPostgresTransaction(pool,async client => {
      await client.query("UPDATE voucher_inventory SET stock_count=1 WHERE voucher='40'");
    },{ readOnly: true }),databaseError('25006'));
  });

  await t.test('delivery cannot claim another item or re-use an allocated inventory row', async () => {
    const another = await order();
    await pool.query("UPDATE commerce_inventory SET status='sold',item_id=$1 WHERE id=$2",[itemId,inventoryId]);
    await assert.rejects(pool.query("INSERT INTO commerce_deliveries(id,item_id,inventory_id,encrypted) VALUES($1,$2,$3,'fixture')",[randomUUID(),another.itemId,inventoryId]),databaseError('23503'));
    await pool.query("INSERT INTO commerce_deliveries(id,item_id,inventory_id,encrypted) VALUES($1,$2,$3,'fixture')",[randomUUID(),itemId,inventoryId]);
    await assert.rejects(pool.query("INSERT INTO commerce_deliveries(id,item_id,inventory_id,encrypted) VALUES($1,$2,$3,'fixture')",[randomUUID(),itemId,inventoryId]),databaseError('23505'));
    await assert.rejects(pool.query("UPDATE commerce_inventory SET status='available',item_id=NULL WHERE id=$1",[inventoryId]),databaseError('23514'));
    await pool.query("UPDATE commerce_inventory SET encrypted='',status='retired' WHERE id=$1",[inventoryId]);
    await assert.rejects(pool.query("UPDATE commerce_inventory SET status='sold' WHERE id=$1",[inventoryId]),databaseError('23514'));
  });

  await t.test('two PostgreSQL transactions compete for one stock unit without duplicate delivery', async () => {
    const unit = randomUUID(); const first = await order(); const second = await order();
    await pool.query("INSERT INTO commerce_inventory(id,product_id,encrypted,digest,status) VALUES($1,$2,'fixture',$3,'available')",[unit,productId,createHash('sha256').update(unit).digest('hex')]);
    let arrivals = 0; let ready!: () => void;
    const bothStarted = new Promise<void>(resolve => { ready = resolve; });
    const allocate = (item: string) => withPostgresTransaction(pool,async client => {
      if (++arrivals === 2) ready(); await bothStarted;
      const found = await client.query("SELECT id FROM commerce_inventory WHERE product_id=$1 AND status='available' ORDER BY created_at,id LIMIT 1 FOR UPDATE SKIP LOCKED",[productId]);
      if (!found.rowCount) return null;
      const selected = found.rows[0].id as string;
      await client.query("UPDATE commerce_inventory SET status='sold',item_id=$1 WHERE id=$2",[item,selected]);
      await client.query("INSERT INTO commerce_deliveries(id,item_id,inventory_id,encrypted) VALUES($1,$2,$3,'fixture')",[randomUUID(),item,selected]);
      return selected;
    });
    const allocated = await Promise.all([allocate(first.itemId),allocate(second.itemId)]);
    assert.equal(allocated.filter(Boolean).length, 1);
    assert.equal((await pool.query('SELECT count(*)::integer AS count FROM commerce_deliveries WHERE inventory_id=$1',[unit])).rows[0].count, 1);
  });

  await t.test('credential tombstones arbitrate concurrent manual delivery and retain ownership', async () => {
    const otherRequest = await request();
    const identity = createHash('sha256').update('manual-postgres-fixture').digest('hex');
    const claims = await Promise.allSettled([legacyId,otherRequest].map(owner => withPostgresTransaction(pool,async client => {
      await client.query('INSERT INTO legacy_credential_registry(digest,request_id) VALUES($1,$2)',[identity,owner]);
    })));
    assert.equal(claims.filter(result => result.status === 'fulfilled').length, 1);
    const rejected = claims.find(result => result.status === 'rejected');
    assert.equal((rejected as PromiseRejectedResult).reason.code, '23505');
    await assert.rejects(pool.query('UPDATE legacy_credential_registry SET request_id=NULL WHERE digest=$1',[identity]),databaseError('23514'));
    await assert.rejects(pool.query('DELETE FROM legacy_credential_registry WHERE digest=$1',[identity]),databaseError('23514'));
  });

  await t.test('payment replay registry cannot be shared across legacy and commerce domains', async () => {
    const transaction = 'synthetic-sepay-' + randomUUID();
    await withPostgresTransaction(pool,async client => {
      await client.query("INSERT INTO payment_transaction_registry(transaction_id,domain,legacy_request_id) VALUES($1,'legacy',$2)",[transaction,legacyId]);
      await client.query("INSERT INTO sepay_transactions(transaction_id,request_id,amount,payload) VALUES($1,$2,20000,'{}')",[transaction,legacyId]);
    });
    await assert.rejects(pool.query("INSERT INTO payment_transaction_registry(transaction_id,domain,commerce_order_id) VALUES($1,'commerce',$2)",[transaction,orderId]),databaseError('23505'));
    await assert.rejects(pool.query("INSERT INTO commerce_payments(transaction_id,order_id,amount,payload) VALUES($1,$2,20000,'{}')",[transaction,orderId]),databaseError('23503'));
    await assert.rejects(pool.query("INSERT INTO commerce_payments(transaction_id,order_id,amount,payload) VALUES($1,$2,20000,'{}')",['unregistered-' + randomUUID(),orderId]),databaseError('23503'));
  });

  await t.test('audit/migration histories reject UPDATE, DELETE and TRUNCATE', async () => {
    await pool.query("INSERT INTO commerce_audit(id,action,target_id,details) VALUES($1,'fixture','fixture','{}')",[randomUUID()]);
    for (const sql of ['UPDATE commerce_audit SET action=action','DELETE FROM commerce_audit','TRUNCATE commerce_audit','DELETE FROM schema_migrations']) {
      await assert.rejects(pool.query(sql),databaseError('55000'));
    }
  });

  await t.test('customer deletion preserves financial records and removes owned cart rows', async () => {
    await pool.query('INSERT INTO commerce_cart_items(user_id,product_id,quantity) VALUES($1,$2,1)',[userId,productId]);
    await pool.query('DELETE FROM users WHERE id=$1',[userId]);
    assert.equal((await pool.query('SELECT user_id FROM commerce_orders WHERE id=$1',[orderId])).rows[0].user_id, null);
    assert.equal((await pool.query('SELECT count(*)::integer AS count FROM commerce_cart_items WHERE user_id=$1',[userId])).rows[0].count, 0);
    assert.equal((await pool.query('SELECT count(*)::integer AS count FROM commerce_order_items WHERE order_id=$1',[orderId])).rows[0].count, 1);
  });
});
