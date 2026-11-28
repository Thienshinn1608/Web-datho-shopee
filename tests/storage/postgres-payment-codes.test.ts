import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test, { type TestContext } from 'node:test';
import { hashCustomerPassword } from '../../lib/auth/customer-auth.ts';
import { commerceTermsVersion } from '../../lib/commerce/policies.ts';
import { privacyNoticeVersion } from '../../lib/privacy/privacy.ts';
import { createApplicationStore } from '../../lib/storage/runtime.ts';
import { createPostgresPool, migratePostgres, postgresIdentifier, readPostgresMigrations } from '../../lib/storage/postgres.ts';

const target = process.env.TEST_POSTGRES_URL;
process.env.SESSION_SECRET = 'postgres-payment-codes-synthetic-fixture-secret-2026';
process.env.PAYMENT_SANDBOX = 'true';
const consent = JSON.stringify({ privacy: privacyNoticeVersion,terms: commerceTermsVersion });
const errorCode = (code: string) => (error: unknown) => (error as { code?: string }).code === code;
const code = (id: string) => 'DATHO' + id.replaceAll('-','').slice(0,12).toUpperCase();

async function fixture(t: TestContext, throughEight = false) {
  let url: URL; try { url = new URL(target!); } catch { throw new Error('Invalid isolated PostgreSQL test target.'); }
  assert.ok(['localhost','127.0.0.1','::1'].includes(url.hostname.replace(/^\[|\]$/g,'')),'Test database must use loopback.');
  assert.match(url.pathname,/(^|_|\/)(test|fixture)(_|$)/i,'Database must explicitly be named test/fixture.');
  const schema = 'thienstore_test_' + randomUUID().replaceAll('-','');
  const pool = createPostgresPool({ DATABASE_URL: target!,NODE_ENV: 'test',POSTGRES_SCHEMA: schema,POSTGRES_POOL_MAX: '8' });
  t.after(async () => { try { await pool.query('DROP SCHEMA IF EXISTS ' + postgresIdentifier(schema) + ' CASCADE'); } finally { await pool.end(); } });
  await migratePostgres(pool,{ schema,...(throughEight ? { migrations: (await readPostgresMigrations()).slice(0,8) } : {}) });
  const app = createApplicationStore(pool);
  const user = await app.createCustomer('Synthetic Owner','0900000000',hashCustomerPassword('Synthetic-test-pass123!'));
  const legacy = (id: string) => pool.query("INSERT INTO requests(id,type,voucher,quantity,name,phone,status,user_id,fee_amount,payment_status) VALUES($1,'order','40',1,'Synthetic','0900000000','new',$2,20000,'pending')",[id,user.id]);
  const modern = (id: string, transfer: string) => pool.query("INSERT INTO commerce_orders(id,user_id,total_amount,transfer_code,status,payment_status,idempotency_key,fingerprint,consent_version,expires_at) VALUES($1::uuid,$2,25000,$3,'pending_payment','pending',$1::uuid::text,'fixture','fixture',clock_timestamp()+interval '30 minutes')",[id,user.id,transfer]);
  return { pool,schema,app,user,legacy,modern };
}

test('real PostgreSQL cross-domain payment identities and runtime dispatch', {
  skip: target ? false : 'Set TEST_POSTGRES_URL to an isolated local test database.',timeout: 60_000,
}, async t => {
  await t.test('database arbitrates a reused bank code in either insertion order', async t => {
    const { pool,legacy,modern } = await fixture(t); const first = randomUUID(); await legacy(first);
    await assert.rejects(modern(randomUUID(),code(first)),errorCode('23505'));
    const second = randomUUID(); await modern(randomUUID(),code(second));
    await assert.rejects(legacy(second),errorCode('23505'));
    const registry = (await pool.query('SELECT domain FROM payment_code_registry ORDER BY domain')).rows;
    assert.deepEqual(registry.map(row => row.domain),['commerce','legacy']);
    assert.equal((await pool.query('SELECT count(*)::integer AS count FROM requests')).rows[0].count,1);
    assert.equal((await pool.query('SELECT count(*)::integer AS count FROM commerce_orders')).rows[0].count,1);
  });

  await t.test('simultaneous cross-domain inserts claim one code and roll back the losing order', async t => {
    const { pool,legacy,modern } = await fixture(t); const id = randomUUID();
    const attempts = await Promise.allSettled([legacy(id),modern(randomUUID(),code(id))]);
    assert.equal(attempts.filter(row => row.status === 'fulfilled').length,1);
    for (const result of attempts) if (result.status === 'rejected') assert.ok(errorCode('23505')(result.reason));
    assert.equal((await pool.query('SELECT count(*)::integer AS count FROM payment_code_registry')).rows[0].count,1);
    assert.equal((await pool.query('SELECT (SELECT count(*) FROM requests)+(SELECT count(*) FROM commerce_orders) AS count')).rows[0].count,'1');
  });

  await t.test('transfer identities and registry history cannot be reassigned or removed', async t => {
    const { pool,legacy,modern } = await fixture(t); const oldId = randomUUID(); const newId = randomUUID(); await legacy(oldId); await modern(newId,code(newId));
    await assert.rejects(pool.query('UPDATE requests SET id=$1 WHERE id=$2',[randomUUID(),oldId]),errorCode('23514'));
    await assert.rejects(pool.query('UPDATE commerce_orders SET transfer_code=$1 WHERE id=$2',[code(randomUUID()),newId]),errorCode('23514'));
    await assert.rejects(pool.query('UPDATE payment_code_registry SET code=code'),errorCode('55000'));
    await assert.rejects(pool.query('DELETE FROM payment_code_registry'),errorCode('55000'));
    await assert.rejects(pool.query('TRUNCATE payment_code_registry'),errorCode('55000'));
    assert.equal((await pool.query('SELECT count(*)::integer AS count FROM payment_code_registry')).rows[0].count,2);
  });

  await t.test('migration refuses ambiguous historical bank codes atomically without discarding orders', async t => {
    const { pool,schema,legacy,modern } = await fixture(t,true); const id = randomUUID(); await legacy(id); await modern(randomUUID(),code(id));
    await assert.rejects(migratePostgres(pool,{ schema }),/reconcile the conflicting legacy\/commerce codes/);
    assert.equal((await pool.query('SELECT max(version) AS version FROM schema_migrations')).rows[0].version,8);
    assert.equal((await pool.query("SELECT to_regclass('payment_code_registry') AS registry")).rows[0].registry,null);
    assert.equal((await pool.query('SELECT (SELECT count(*) FROM requests)+(SELECT count(*) FROM commerce_orders) AS count')).rows[0].count,'2');
  });

  await t.test('migration backfills valid transfer codes and preserves unpayable historical identifiers', async t => {
    const { pool,schema,legacy,modern } = await fixture(t,true); const first = randomUUID(); const second = randomUUID();
    await legacy(first); await modern(second,code(second)); await modern(randomUUID(),'synthetic-historical-unpayable');
    await migratePostgres(pool,{ schema });
    assert.equal((await pool.query('SELECT count(*)::integer AS count FROM payment_code_registry')).rows[0].count,2);
    assert.equal((await pool.query('SELECT count(*)::integer AS count FROM commerce_orders')).rows[0].count,2);
  });

  await t.test('composed runtime routes exact payments once and shares replay ownership across service types', async t => {
    const { pool,app,user } = await fixture(t);
    const request = await app.createRequest({ type: 'order',productUrl: 'https://shopee.vn/synthetic',productDetails: '',voucher: '40',warranty: false,quantity: 1,name: 'Synthetic',phone: '0900000000',email: '',address: 'Synthetic',note: '' },user.id);
    const product = await app.commerce.saveProduct({ slug: 'synthetic-runtime',name: 'Synthetic Runtime',description: '',kind: 'digital',fulfillment: 'instant',price: 25000,durationDays: 0,warrantyDays: 7,active: true });
    await app.commerce.addInventory(product.id,['synthetic-runtime-credential']); await app.commerce.setCartItem(user.id,product.id,1); const order = await app.commerce.checkout(user.id,'runtime-checkout',consent);
    assert.equal(await app.confirmIncomingPayment('runtime-tx',code(request.id),request.feeAmount,'{}'),'confirmed');
    assert.equal(await app.confirmIncomingPayment('runtime-tx',order.transferCode,order.totalAmount,'{}'),'duplicate');
    assert.equal((await app.commerce.getOrder(order.id,user.id))?.paymentStatus,'pending');
    assert.equal(await app.confirmIncomingPayment('runtime-modern',order.transferCode,order.totalAmount + 1,'{}'),'ignored');
    assert.equal(await app.confirmIncomingPayment('runtime-modern',order.transferCode,order.totalAmount,'{}'),'confirmed');
    assert.equal(await app.confirmIncomingPayment('runtime-modern',order.transferCode,order.totalAmount,'{}'),'duplicate');
    assert.equal(await app.confirmIncomingPayment('runtime-invalid','bad-code',order.totalAmount,'{}'),'ignored');
    assert.deepEqual((await app.commerce.getOrder(order.id,user.id))?.items[0].deliveries,['synthetic-runtime-credential']);
    assert.equal((await pool.query('SELECT count(*)::integer AS count FROM payment_transaction_registry')).rows[0].count,2);
    assert.equal((await pool.query('SELECT count(*)::integer AS count FROM payment_code_registry')).rows[0].count,2);
  });
});
