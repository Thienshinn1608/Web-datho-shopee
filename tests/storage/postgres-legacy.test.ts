import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test, { type TestContext } from 'node:test';
import { hashCustomerPassword } from '../../lib/auth/customer-auth.ts';
import { ValidationError, type RequestInput } from '../../lib/orders/requests.ts';
import { ShippingError } from '../../lib/orders/shipping.ts';
import { LegacySalesPolicyError } from '../../lib/orders/sales-policy.ts';
import { IdempotencyConflictError, InventoryUnavailableError } from '../../lib/storage/errors.ts';
import { createPostgresAuthStore } from '../../lib/storage/postgres-auth.ts';
import { createPostgresLegacyStore } from '../../lib/storage/postgres-legacy.ts';
import { createPostgresPool, migratePostgres, postgresIdentifier } from '../../lib/storage/postgres.ts';

const target = process.env.TEST_POSTGRES_URL;
process.env.SESSION_SECRET = 'postgres-legacy-synthetic-fixture-secret-2026';
const base: RequestInput = {
  type: 'order',productUrl: 'https://shopee.vn/synthetic-test-i.123.456',productDetails: 'Synthetic fixture',
  voucher: '40',warranty: false,quantity: 1,name: 'Synthetic Customer',phone: '0900000000',
  email: 'synthetic@example.test',address: 'Synthetic test address',note: '',
};
const account = (overrides: Partial<RequestInput> = {}): RequestInput => ({ ...base,type: 'account',accountPlan: 'phone_only',productUrl: '',productDetails: '',voucher: '',address: '',...overrides });
async function fixture(t: TestContext) {
  let url: URL;
  try { url = new URL(target!); } catch { throw new Error('Invalid isolated PostgreSQL test target.'); }
  assert.ok(['localhost','127.0.0.1','::1'].includes(url.hostname.replace(/^\[|\]$/g,'')),'Test database must use loopback.');
  assert.match(url.pathname,/(^|_|\/)(test|fixture)(_|$)/i,'Database must explicitly be named test/fixture.');
  const schema = 'thienstore_test_' + randomUUID().replaceAll('-','');
  const pool = createPostgresPool({ DATABASE_URL: target!,NODE_ENV: 'test',POSTGRES_SCHEMA: schema,POSTGRES_POOL_MAX: '8' });
  t.after(async () => {
    try { await pool.query('DROP SCHEMA IF EXISTS ' + postgresIdentifier(schema) + ' CASCADE'); }
    finally { await pool.end(); }
  });
  await migratePostgres(pool,{ schema });
  let at = Date.parse('2026-11-19T00:00:00Z');
  const store = createPostgresLegacyStore(pool,{ clock: () => at,salesConfiguration: () => ({ paymentSandbox: 'true' }) });
  return { pool,store,auth: createPostgresAuthStore(pool),advance: (milliseconds: number) => { at += milliseconds; } };
}

test('real PostgreSQL legacy requests preserve fee, inventory, ownership and payment integrity', {
  skip: target ? false : 'Set TEST_POSTGRES_URL to an isolated local test database for real order tests.',timeout: 60_000,
}, async t => {
  await t.test('all supported fees are recomputed server-side with warranty and unchanged quantity rules', async t => {
    const { store } = await fixture(t);
    for (const voucher of ['40','50','60','80','100']) for (const warranty of [false,true]) {
      const request = await store.createRequest({ ...base,voucher,warranty,quantity: 3,feeAmount: 1 } as RequestInput);
      assert.equal(request.feeAmount,(voucher === '100' ? 25_000 : 20_000) + (warranty ? 5_000 : 0));
      assert.equal(request.quantity,3); assert.equal(request.paymentStatus,'pending');
    }
    assert.equal((await store.createRequest(account({ quantity: 3 }))).feeAmount,24_000);
    assert.equal((await store.createRequest(account({ accountPlan: 'email_phone_voucher',quantity: 3 }))).feeAmount,60_000);
    await assert.rejects(store.createRequest({ ...base,voucher: '75' }),ValidationError);
    await assert.rejects(store.createRequest({ ...base,quantity: 0 }),ValidationError);
    await assert.rejects(store.createRequest({ ...base,productUrl: 'https://shopee.vn.evil.test/product' }),ValidationError);
    const closed = createPostgresLegacyStore((await fixture(t)).pool,{ salesConfiguration: () => ({}) });
    await assert.rejects(closed.createRequest(base),LegacySalesPolicyError);
  });

  await t.test('concurrent retries create one order, reserve once and reject a changed payload', async t => {
    const { store,pool } = await fixture(t); await store.setVoucherInventory('40',2);
    const key = randomUUID();
    const results = await Promise.all([store.createRequest(base,undefined,'synthetic-v1',key),store.createRequest(base,undefined,'synthetic-v1',key)]);
    assert.equal(results[0].id,results[1].id);
    assert.equal((await pool.query('SELECT count(*)::integer AS count FROM requests')).rows[0].count,1);
    assert.equal((await store.getVoucherInventory()).find(row => row.voucher === '40')?.reservedCount,1);
    await assert.rejects(store.createRequest({ ...base,note: 'changed' },undefined,'synthetic-v1',key),IdempotencyConflictError);
    assert.equal((await store.listRequestsPage({ status: "new' OR '1'='1" })).total,0);
    assert.equal(await store.getRequest('invalid-uuid'),null);
  });

  await t.test('voucher reservations release or consume exactly once and terminal states cannot reopen', async t => {
    const { store } = await fixture(t); await store.setVoucherInventory('50',2);
    const cancelled = await store.createRequest({ ...base,voucher: '50' });
    await assert.rejects(store.setVoucherInventory('50',0),InventoryUnavailableError);
    await store.updateRequest(cancelled.id,'cancelled','synthetic cancellation');
    await store.updateRequest(cancelled.id,'cancelled','same terminal state');
    await assert.rejects(store.updateRequest(cancelled.id,'new','reopen'));
    let inventory = (await store.getVoucherInventory()).find(row => row.voucher === '50')!;
    assert.equal(inventory.stockCount,2); assert.equal(inventory.reservedCount,0);
    const completed = await store.createRequest({ ...base,voucher: '50' });
    await assert.rejects(store.updateRequest(completed.id,'completed','unpaid'));
    await store.updateRequest(completed.id,'completed','paid','confirmed');
    await store.updateRequest(completed.id,'completed','same terminal state','confirmed');
    inventory = (await store.getVoucherInventory()).find(row => row.voucher === '50')!;
    assert.equal(inventory.stockCount,1); assert.equal(inventory.reservedCount,0);
    await assert.rejects(store.updateRequest(completed.id,'completed','regress payment','pending'));
  });

  await t.test('expiry releases unpaid holds once and preserves paid holds', async t => {
    const { store,advance } = await fixture(t); await store.setVoucherInventory('60',2);
    const unpaid = await store.createRequest({ ...base,voucher: '60' });
    const paid = await store.createRequest({ ...base,voucher: '60' });
    await store.updateRequest(paid.id,'processing','paid','confirmed');
    advance(30 * 60_000);
    assert.equal(await store.expireReservations(),1); assert.equal(await store.expireReservations(),0);
    assert.equal((await store.getRequest(unpaid.id))?.status,'cancelled');
    assert.equal((await store.getRequest(paid.id))?.status,'processing');
    assert.equal((await store.getVoucherInventory()).find(row => row.voucher === '60')?.reservedCount,1);
    assert.equal(await store.confirmSePayPayment('late-payment',unpaid.id,unpaid.feeAmount,'{}'),'ignored');
  });

  await t.test('concurrent stock purchases cannot reserve or deliver the same account twice', async t => {
    const { store,pool } = await fixture(t);
    const credential = { email: 'stock@example.test',password: 'Synthetic-stock-secret' };
    await store.addAccountInventory('phone_only',[credential]);
    const attempts = await Promise.allSettled([store.createRequest(account()),store.createRequest(account())]);
    assert.equal(attempts.filter(result => result.status === 'fulfilled').length,1);
    assert.ok((attempts.find(result => result.status === 'rejected') as PromiseRejectedResult).reason instanceof InventoryUnavailableError);
    const request = (attempts.find(result => result.status === 'fulfilled') as PromiseFulfilledResult<Awaited<ReturnType<typeof store.createRequest>>>).value;
    assert.equal(await store.confirmSePayPayment('stock-payment',request.id,request.feeAmount,'{}'),'confirmed');
    assert.equal((await store.getRequest(request.id))?.status,'completed');
    assert.deepEqual(await store.getDeliveredAccounts(request.id),[credential]);
    assert.equal((await store.getAccountInventory()).find(row => row.value === 'phone_only')?.soldCount,1);
    assert.equal((await pool.query('SELECT count(*)::integer AS count FROM delivered_accounts')).rows[0].count,1);
    await assert.rejects(store.addAccountInventory('email_phone_voucher',[{ ...credential,email: 'STOCK@example.test' }]),InventoryUnavailableError);
    await assert.rejects(store.createRequest(account()),InventoryUnavailableError);
  });

  await t.test('manual concurrent fulfillment and duplicate import share immutable credential identity', async t => {
    const { store,pool } = await fixture(t);
    const requests = await Promise.all([store.createRequest(account()),store.createRequest(account())]);
    await Promise.all(requests.map(row => store.updateRequest(row.id,'processing','paid','confirmed')));
    const credential = { email: 'manual@example.test',password: 'Synthetic-manual-secret' };
    const attempts = await Promise.allSettled(requests.map(row => store.updateRequest(row.id,'completed','manual','confirmed',[credential])));
    assert.equal(attempts.filter(result => result.status === 'fulfilled').length,1);
    assert.ok((attempts.find(result => result.status === 'rejected') as PromiseRejectedResult).reason instanceof InventoryUnavailableError);
    assert.equal((await pool.query('SELECT count(*)::integer AS count FROM delivered_accounts')).rows[0].count,1);
    await assert.rejects(store.addAccountInventory('phone_only',[credential]),InventoryUnavailableError);
    const duplicate = { email: 'same-batch@example.test',password: 'Synthetic-secret' };
    await assert.rejects(store.addAccountInventory('phone_only',[duplicate,duplicate]),InventoryUnavailableError);
  });

  await t.test('payment replay and amount spoofing cannot confirm another order or regress payment state', async t => {
    const { store,pool } = await fixture(t);
    const first = await store.createRequest(base); const second = await store.createRequest(base);
    assert.equal(await store.confirmSePayPayment('wrong-amount',first.id,first.feeAmount - 1,'{}'),'ignored');
    const confirmations = await Promise.all([
      store.confirmSePayPayment('same-payment',first.id,first.feeAmount,'{}'),
      store.confirmSePayPayment('same-payment',first.id,first.feeAmount,'{}'),
    ]);
    assert.deepEqual(confirmations.sort(),['confirmed','duplicate']);
    assert.equal(await store.confirmSePayPayment('same-payment',second.id,second.feeAmount,'{}'),'duplicate');
    assert.equal((await store.getRequest(second.id))?.paymentStatus,'pending');
    assert.equal((await store.getRequest(first.id))?.status,'new');
    assert.equal(await store.confirmSePayPayment('new-payment',first.id,first.feeAmount,'{}'),'ignored');
    assert.equal((await pool.query('SELECT count(*)::integer AS count FROM payment_transaction_registry')).rows[0].count,1);
    await assert.rejects(store.updateRequest(first.id,'cancelled','paid cancellation'));
    const code = 'DATHO' + first.id.replaceAll('-','').slice(0,12).toUpperCase();
    assert.equal((await store.findRequestByTransferCode(code))?.id,first.id);
  });

  await t.test('owned credential lookup rejects a different customer even with the correct phone', async t => {
    const { store,auth } = await fixture(t);
    const hash = hashCustomerPassword('Synthetic-account-pass123!');
    const owner = await auth.createCustomer('Synthetic owner','0900000000',hash);
    const other = await auth.createCustomer('Synthetic other','0900000001',hash);
    const request = await store.createRequest(account(),owner.id);
    const credential = { email: 'owned@example.test',password: 'Synthetic-owned-secret' };
    await store.updateRequest(request.id,'completed','manual','confirmed',[credential]);
    assert.equal(await store.lookupDeliveredAccounts(request.id,request.phone,other.id),null);
    assert.equal(await store.lookupDeliveredAccounts(request.id,request.phone),null);
    assert.deepEqual(await store.lookupDeliveredAccounts(request.id,'',owner.id),[credential]);
    assert.equal((await store.listCustomerRequestsPage(other.id)).total,0);
    assert.equal((await store.listCustomerRequestsPage(owner.id)).total,1);
    assert.equal(await store.claimRequest(request.id,other.id),false);
    const guest = await store.createRequest(account({ phone: '0900000001' }));
    const guestCredential = { email: 'guest-owned@example.test',password: 'Synthetic-guest-secret' };
    await store.updateRequest(guest.id,'completed','synthetic historical delivery','confirmed',[guestCredential]);
    assert.equal(await store.lookupDeliveredAccounts(guest.id,guest.phone),null);
    assert.equal(await store.lookupDeliveredAccounts(guest.id,guest.phone,other.id),null);
    assert.equal(await store.claimRequest(guest.id,owner.id),false);
    assert.equal(await store.claimRequest(guest.id,other.id),true);
    assert.equal(await store.claimRequest(guest.id,other.id),false);
    assert.deepEqual(await store.lookupDeliveredAccounts(guest.id,'',other.id),[guestCredential]);
  });

  await t.test('shipping uses optimistic versions, legal transitions and a separate fulfillment timeline', async t => {
    const { store } = await fixture(t); await store.setVoucherInventory('80',1);
    const request = await store.createRequest({ ...base,voucher: '80' });
    const preparing = { status: 'preparing' as const,carrier: '',trackingNumber: '',expectedVersion: 0 };
    await assert.rejects(store.updateShipment(request.id,preparing),ShippingError);
    await store.updateRequest(request.id,'new','payment only','confirmed');
    assert.equal(await store.getShipment(request.id),null);
    assert.equal((await store.getRequest(request.id))?.status,'new');
    assert.equal((await store.updateShipment(request.id,preparing))?.version,1);
    assert.equal((await store.updateShipment(request.id,preparing))?.version,1);
    await assert.rejects(store.updateShipment(request.id,{ status: 'delivered',carrier: 'Synthetic carrier',trackingNumber: 'SYNTHETIC_1',expectedVersion: 1 }),ShippingError);
    const shipped = { status: 'shipped' as const,carrier: 'Synthetic carrier',trackingNumber: 'SYNTHETIC_1',expectedVersion: 1 };
    const results = await Promise.allSettled([store.updateShipment(request.id,shipped),store.updateShipment(request.id,{ ...shipped,trackingNumber: 'SYNTHETIC_2' })]);
    assert.equal(results.filter(result => result.status === 'fulfilled').length,1);
    const current = (await store.getShipment(request.id))!;
    assert.equal(current.version,2); assert.equal(current.events.length,2);
    await assert.rejects(store.updateRequest(request.id,'completed','bypass shipping'),ShippingError);
    await store.updateShipment(request.id,{ status: 'delivered',carrier: current.carrier,trackingNumber: current.trackingNumber,expectedVersion: 2 });
    assert.equal((await store.getShipment(request.id))?.events.length,3);
    assert.equal((await store.getRequest(request.id))?.status,'completed');
    assert.equal((await store.getRequest(request.id))?.paymentStatus,'confirmed');
    assert.equal((await store.getVoucherInventory()).find(row => row.voucher === '80')?.stockCount,0);
  });
});
