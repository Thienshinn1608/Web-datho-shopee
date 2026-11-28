import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test, { type TestContext } from 'node:test';
import { runWithAuditActor } from '../../lib/admin/audit-context.ts';
import { hashCustomerPassword } from '../../lib/auth/customer-auth.ts';
import { commerceTermsVersion } from '../../lib/commerce/policies.ts';
import { productSalesFingerprint } from '../../lib/commerce/sales-policy.ts';
import { CommerceError } from '../../lib/commerce/types.ts';
import { privacyNoticeVersion } from '../../lib/privacy/privacy.ts';
import { createPostgresAuthStore } from '../../lib/storage/postgres-auth.ts';
import { createPostgresCommerceStore } from '../../lib/storage/postgres-commerce.ts';
import { createPostgresLegacyStore } from '../../lib/storage/postgres-legacy.ts';
import { createPostgresPrivacyStore } from '../../lib/storage/postgres-privacy.ts';
import { createPostgresLegacySupportStore } from '../../lib/storage/postgres-support.ts';
import { createPostgresPool, migratePostgres, postgresIdentifier } from '../../lib/storage/postgres.ts';

const target = process.env.TEST_POSTGRES_URL; const day = 86_400_000;
process.env.SESSION_SECRET = 'postgres-commerce-synthetic-fixture-secret-2026';
const consent = JSON.stringify({ privacy: privacyNoticeVersion,terms: commerceTermsVersion });
const status = (value: number) => (error: unknown) => error instanceof CommerceError && error.status === value;
async function fixture(t: TestContext) {
  let url: URL;
  try { url = new URL(target!); } catch { throw new Error('Invalid isolated PostgreSQL test target.'); }
  assert.ok(['localhost','127.0.0.1','::1'].includes(url.hostname.replace(/^\[|\]$/g,'')),'Test database must use loopback.');
  assert.match(url.pathname,/(^|_|\/)(test|fixture)(_|$)/i,'Database must explicitly be named test/fixture.');
  const schema = 'thienstore_test_' + randomUUID().replaceAll('-','');
  const pool = createPostgresPool({ DATABASE_URL: target!,NODE_ENV: 'test',POSTGRES_SCHEMA: schema,POSTGRES_POOL_MAX: '10' });
  t.after(async () => { try { await pool.query('DROP SCHEMA IF EXISTS ' + postgresIdentifier(schema) + ' CASCADE'); } finally { await pool.end(); } });
  await migratePostgres(pool,{ schema });
  let at = Date.parse('2026-11-19T00:00:00.123Z'); const clock = () => at;
  const store = createPostgresCommerceStore(pool,{ clock,salesConfiguration: () => ({ paymentSandbox: 'true' }) });
  const auth = createPostgresAuthStore(pool); const hash = hashCustomerPassword('Synthetic-test-pass123!');
  const alice = await auth.createCustomer('Synthetic Alice','0900000000',hash); const bob = await auth.createCustomer('Synthetic Bob','0900000001',hash);
  const product = (slug = 'synthetic-digital',kind: 'digital' | 'subscription' = 'digital',fulfillment: 'instant' | 'manual' = 'instant') => store.saveProduct({ slug,name: 'Synthetic ' + slug,description: 'Synthetic fixture only',kind,fulfillment,price: 25_000,durationDays: kind === 'subscription' ? 30 : 0,warrantyDays: 14,active: true });
  const purchase = async (productId: string,userId: string = alice.id,key: string = randomUUID()) => { await store.setCartItem(userId,productId,1); return store.checkout(userId,key,consent); };
  return { pool,schema,store,auth,alice,bob,product,purchase,clock,advance: (milliseconds: number) => { at += milliseconds; } };
}

test('real PostgreSQL commerce lifecycle, concurrency and security regression', {
  skip: target ? false : 'Set TEST_POSTGRES_URL to an isolated local test database for real commerce tests.',timeout: 120_000,
}, async t => {
  await t.test('catalog and inventory validate input, encrypt contents, preserve approval and mode guards', async t => {
    const { store,product,pool } = await fixture(t); const p = await product();
    await store.addInventory(p.id,['synthetic-login|private-password']);
    const serialized = JSON.stringify([await store.listProducts(),await store.getProduct(p.slug),await store.dashboard()]);
    assert.ok(!serialized.includes('private-password'));
    const unit = (await pool.query('SELECT encrypted,digest FROM commerce_inventory')).rows[0]; assert.ok(!unit.encrypted.includes('synthetic-login')); assert.match(unit.digest,/^[a-f0-9]{64}$/);
    await assert.rejects(store.addInventory(p.id,['synthetic-login|private-password']),status(409));
    await assert.rejects(store.addInventory(p.id,['duplicate','duplicate']),status(409));
    await assert.rejects(store.saveProduct({ ...p,price: '1' }),status(400));
    await assert.rejects(store.saveProduct({ ...p,slug: '../secret' }),status(400));
    await assert.rejects(store.saveProduct({ ...p,fulfillment: 'manual' },p.id),status(409));
    const closed = createPostgresCommerceStore(pool,{ salesConfiguration: () => ({}) });
    assert.equal((await closed.listProducts()).length,0); assert.equal((await closed.listProducts(true)).length,1);
    const unverified = await closed.saveProduct({ ...p,slug: 'synthetic-unverified' }); assert.equal(unverified.active,false);
    const approved = createPostgresCommerceStore(pool,{ salesConfiguration: () => ({ approvedProductHashes: productSalesFingerprint(p) }) });
    assert.equal((await approved.getProduct(p.id))?.active,true); assert.equal((await approved.getProduct(p.id))?.salesReviewStatus,'approved');
  });

  await t.test('concurrent trusted admin contexts attribute audit without leaking to customer or system work', async t => {
    const { store,product,pool,alice,purchase } = await fixture(t);
    const actors = [randomUUID(),randomUUID()]; const spoofed = randomUUID();
    const created = await Promise.all(actors.map((id,index) => runWithAuditActor({ id },async () => {
      const p = await product('actor-' + index);
      await store.saveProduct({ ...p,name: 'Synthetic actor update',actor: spoofed },p.id);
      await store.addInventory(p.id,['Synthetic attributed secret ' + index]);
      return p;
    })));
    for (let index = 0; index < created.length; index++) {
      const events = (await pool.query("SELECT details->>'actor' AS actor FROM commerce_audit WHERE target_id=$1 ORDER BY created_at,id",[created[index].id])).rows;
      assert.equal(events.length,3); assert.ok(events.every(event => event.actor === actors[index]));
    }
    const plain = await product('actor-unattributed'); await store.saveProduct({ ...plain,actor: spoofed },plain.id);
    assert.ok((await pool.query("SELECT details->>'actor' AS actor FROM commerce_audit WHERE target_id=$1",[plain.id])).rows.every(row => row.actor === null));
    const order = await purchase(created[0].id,alice.id,'unattributed-customer-checkout');
    await store.confirmPayment('unattributed-system-payment',order.id,order.totalAmount,'{}');
    const events = (await pool.query("SELECT details->>'actor' AS actor FROM commerce_audit WHERE target_id=$1 OR details->>'orderId'=$1",[order.id])).rows;
    assert.ok(events.length >= 3); assert.ok(events.every(row => row.actor === null));
    assert.ok(!JSON.stringify(await store.listAudit()).includes('Synthetic attributed secret'));
  });

  await t.test('bulk inventory imports reject overlap atomically and roll back audit persistence failures', async t => {
    const { store,product,pool } = await fixture(t); const p = await product('bulk-import');
    const batch = Array.from({ length: 500 },(_,index) => 'synthetic-bulk-secret-' + index);
    const attempts = await Promise.allSettled([store.addInventory(p.id,batch),store.addInventory(p.id,batch)]);
    assert.equal(attempts.filter(result => result.status === 'fulfilled').length,1);
    for (const result of attempts) if (result.status === 'rejected') assert.ok(status(409)(result.reason));
    assert.equal((await store.getProduct(p.id))?.availableCount,500);
    await assert.rejects(store.addInventory(p.id,['synthetic-uncommitted-new',batch[499]]),status(409));
    assert.equal((await pool.query('SELECT count(*)::integer AS count FROM commerce_inventory')).rows[0].count,500);
    assert.equal((await pool.query("SELECT count(*)::integer AS count FROM commerce_audit WHERE action='inventory.imported'")).rows[0].count,1);
    await pool.query("CREATE FUNCTION synthetic_import_audit_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='inventory.imported' THEN RAISE EXCEPTION 'Synthetic inventory audit failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER synthetic_import_audit_failure BEFORE INSERT ON commerce_audit FOR EACH ROW EXECUTE FUNCTION synthetic_import_audit_failure()");
    await assert.rejects(store.addInventory(p.id,['synthetic-audit-uncommitted-a','synthetic-audit-uncommitted-b']),/Synthetic inventory audit failure/);
    assert.equal((await pool.query('SELECT count(*)::integer AS count FROM commerce_inventory')).rows[0].count,500);
    assert.equal((await store.getProduct(p.id))?.availableCount,500);
  });

  await t.test('cart and selected checkout recompute price, scope ownership and bind canonical idempotency', async t => {
    const { store,product,alice,bob,pool } = await fixture(t); const first = await product('first'); const second = await product('second');
    await store.addInventory(first.id,['first-1','first-2','first-3']); await store.addInventory(second.id,['second-1','second-2']);
    await store.setCartItem(alice.id,first.id,2); await store.setCartItem(alice.id,second.id,1);
    assert.equal((await store.getCart(bob.id)).items.length,0); await assert.rejects(store.getCart('invalid'),status(401));
    await store.saveProduct({ ...first,price: 27_000 },first.id);
    const [order,retry] = await Promise.all([store.checkout(alice.id,'selected-key',consent,[first.id]),store.checkout(alice.id,'selected-key',consent,[first.id])]);
    assert.equal(order.id,retry.id); assert.equal(order.totalAmount,54_000); assert.equal(order.items.length,1); assert.equal(order.items[0].unitPrice,27_000);
    assert.deepEqual((await store.getCart(alice.id)).items.map(row => row.productId),[second.id]);
    assert.equal((await store.checkout(alice.id,'selected-key',consent,[first.id])).id,order.id);
    await assert.rejects(store.checkout(alice.id,'selected-key',consent),status(409));
    await assert.rejects(store.checkout(bob.id,'other-key',consent,[first.id]),status(409));
    assert.equal(await store.getOrder(order.id,bob.id),null); await assert.rejects(store.cancelOrder(order.id,bob.id),status(404));
    for (const invalid of [null,[],[first.id,first.id],'all',[1],["' OR 1=1 --"]]) await assert.rejects(store.checkout(alice.id,'invalid-key',consent,invalid),CommerceError);
    assert.equal((await pool.query('SELECT count(*)::integer AS count FROM commerce_orders')).rows[0].count,1);
  });

  await t.test('consent and failed multiline checkout roll back reservations and preserve the whole cart', async t => {
    const { store,product,alice,bob } = await fixture(t); const first = await product('rollback-first'); const second = await product('rollback-second');
    await store.addInventory(first.id,['first-unit']); await store.addInventory(second.id,['second-unit']);
    await store.setCartItem(alice.id,first.id,1); await store.setCartItem(alice.id,second.id,1);
    await assert.rejects(store.checkout(alice.id,'no-consent',''),status(400));
    await assert.rejects(store.checkout(alice.id,'old-consent',JSON.stringify({ privacy: 'old',terms: commerceTermsVersion })),status(400));
    await store.setCartItem(bob.id,second.id,1); await store.checkout(bob.id,'bob-stock',consent);
    await assert.rejects(store.checkout(alice.id,'shortage',consent),status(409));
    assert.equal((await store.listOrders(alice.id)).length,0); assert.equal((await store.getCart(alice.id)).items.length,2);
    assert.equal((await store.getProduct(first.id))?.availableCount,1); assert.equal((await store.getProduct(first.id))?.reservedCount,0);
    assert.equal((await store.checkout(alice.id,'selected-success',consent,[first.id])).items.length,1);
  });

  await t.test('two connections cannot reserve the same stock and retry is durable across repository instances', async t => {
    const { store,product,alice,bob,pool,clock } = await fixture(t); const p = await product(); await store.addInventory(p.id,['last-concurrent-unit']);
    await Promise.all([store.setCartItem(alice.id,p.id,1),store.setCartItem(bob.id,p.id,1)]);
    const attempts = await Promise.allSettled([store.checkout(alice.id,'race',consent),store.checkout(bob.id,'race',consent)]);
    assert.equal(attempts.filter(row => row.status === 'fulfilled').length,1); assert.ok(status(409)((attempts.find(row => row.status === 'rejected') as PromiseRejectedResult).reason));
    const order = (attempts.find(row => row.status === 'fulfilled') as PromiseFulfilledResult<Awaited<ReturnType<typeof store.checkout>>>).value;
    const reopened = createPostgresCommerceStore(pool,{ clock,salesConfiguration: () => ({ paymentSandbox: 'true' }) });
    assert.equal((await reopened.checkout(order.userId!,'race',consent)).id,order.id);
    assert.equal((await pool.query("SELECT count(*)::integer AS count FROM commerce_inventory WHERE status='reserved'")).rows[0].count,1);
    assert.equal((await pool.query('SELECT count(*)::integer AS count FROM commerce_cart_items')).rows[0].count,1);
  });

  await t.test('expiry, cancellation and payment race preserve the stock/payment invariant', async t => {
    const { store,product,purchase,alice,advance,pool } = await fixture(t); const p = await product(); await store.addInventory(p.id,['expiry-unit','cancel-unit','race-unit']);
    const expired = await purchase(p.id); advance(30 * 60_000);
    assert.equal((await store.getOrder(expired.id,alice.id))?.status,'expired'); assert.equal(await store.confirmPayment('late',expired.id,expired.totalAmount,'{}'),'ignored');
    const cancelled = await purchase(p.id,alice.id,'cancelled-key'); await store.cancelOrder(cancelled.id,alice.id); await store.cancelOrder(cancelled.id,alice.id);
    assert.equal(await store.confirmPayment('cancelled',cancelled.id,cancelled.totalAmount,'{}'),'ignored');
    const racing = await purchase(p.id,alice.id,'race-key');
    await Promise.allSettled([store.confirmPayment('racing-payment',racing.id,racing.totalAmount,'{}'),store.cancelOrder(racing.id,alice.id)]);
    const final = (await store.getOrder(racing.id,alice.id))!;
    const paymentCount = (await pool.query('SELECT count(*)::integer AS count FROM commerce_payments WHERE order_id=$1',[racing.id])).rows[0].count;
    assert.ok(final.status === 'fulfilled' || final.status === 'cancelled'); assert.equal(paymentCount,final.status === 'fulfilled' ? 1 : 0);
    assert.equal((await store.getProduct(p.id))?.reservedCount,0);
  });

  await t.test('exact payment settles once, hides list secrets and prevents replay across both domains', async t => {
    const { store,product,purchase,alice,bob,pool,clock } = await fixture(t); const p = await product(); await store.addInventory(p.id,['first-private-secret','second-private-secret']);
    const first = await purchase(p.id); const second = await purchase(p.id,bob.id,'bob-order');
    assert.equal(await store.confirmPayment('wrong-amount',first.id,first.totalAmount - 1,'{}'),'ignored');
    const outcomes = await Promise.all([store.confirmPayment('shared-tx',first.id,first.totalAmount,'{}'),store.confirmPayment('shared-tx',second.id,second.totalAmount,'{}')]);
    assert.equal(outcomes.filter(row => row === 'confirmed').length,1); assert.equal(outcomes.filter(row => row === 'duplicate').length,1);
    const paid = (await store.listOrders()).find(row => row.status === 'fulfilled')!;
    assert.equal((await store.getOrder(paid.id,paid.userId!))?.items[0].deliveries.length,1);
    assert.equal((await store.listOrders())[0].items[0].deliveries.length,0);
    assert.equal((await store.dashboard()).grossRevenue,25_000);
    assert.equal(await store.confirmPayment('shared-tx',first.id,first.totalAmount,'{}'),'duplicate');
    const legacy = createPostgresLegacyStore(pool,{ clock,salesConfiguration: () => ({ paymentSandbox: 'true' }) });
    const legacyOrder = await legacy.createRequest({ type: 'order',productUrl: 'https://shopee.vn/fixture',productDetails: '',voucher: '40',warranty: false,quantity: 1,name: 'Synthetic',phone: '0900000000',email: '',address: 'Synthetic',note: '' },alice.id);
    assert.equal(await legacy.confirmSePayPayment('shared-tx',legacyOrder.id,legacyOrder.feeAmount,'{}'),'duplicate');
    assert.equal((await legacy.getRequest(legacyOrder.id))?.paymentStatus,'pending');
    assert.equal((await store.findOrderByTransferCode(paid.transferCode))?.id,paid.id);
    assert.equal(await store.findOrderByTransferCode('prefix-' + paid.transferCode),null);
    await assert.rejects(pool.query("UPDATE commerce_inventory SET status='available',item_id=NULL WHERE status='sold'"),error => (error as { code?: string }).code === '23514');
  });

  await t.test('corrupt automatic stock rolls back provider registry, payment and every delivery', async t => {
    const { store,product,purchase,pool,alice } = await fixture(t); const p = await product(); await store.addInventory(p.id,['private-before-corruption']); const order = await purchase(p.id);
    await pool.query("UPDATE commerce_inventory SET encrypted='damaged' WHERE item_id=$1",[order.items[0].id]);
    await assert.rejects(store.confirmPayment('rollback-tx',order.id,order.totalAmount,'{}'));
    assert.equal((await store.getOrder(order.id,alice.id))?.status,'pending_payment');
    assert.equal((await pool.query('SELECT count(*)::integer AS count FROM commerce_payments')).rows[0].count,0);
    assert.equal((await pool.query('SELECT count(*)::integer AS count FROM payment_transaction_registry')).rows[0].count,0);
    assert.equal((await store.getProduct(p.id))?.reservedCount,1);
  });

  await t.test('manual fulfillment and warranty replacement never expose internal capacity codes', async t => {
    const { store,product,purchase,alice,bob } = await fixture(t); const p = await product('manual','digital','manual'); await store.addInventory(p.id,['INTERNAL-CAPACITY-1','INTERNAL-CAPACITY-2']);
    const order = await purchase(p.id); await assert.rejects(store.fulfillOrder(order.id),status(409));
    await store.confirmPayment('manual-payment',order.id,order.totalAmount,'{}');
    await assert.rejects(store.fulfillOrder(order.id),status(400)); assert.deepEqual((await store.getOrder(order.id,alice.id))?.items[0].deliveries,[]);
    await store.fulfillOrder(order.id,[{ itemId: order.items[0].id,payloads: ['synthetic-real-credential'] }]);
    await assert.rejects(store.createClaim(bob.id,order.id,{ itemId: order.items[0].id,kind: 'warranty',reason: 'Synthetic issue' }),status(404));
    const claim = await store.createClaim(alice.id,order.id,{ itemId: order.items[0].id,kind: 'warranty',reason: 'Synthetic issue' });
    await assert.rejects(store.resolveClaim(claim.id,{ action: 'replace',note: '' }),status(400));
    assert.equal((await store.listClaims())[0].status,'open');
    await store.resolveClaim(claim.id,{ action: 'replace',note: 'Synthetic replacement',payloads: ['synthetic-replacement-credential'] });
    const current = await store.getOrder(order.id,alice.id); assert.deepEqual(current?.items[0].deliveries,['synthetic-replacement-credential']); assert.ok(!JSON.stringify(current).includes('INTERNAL-CAPACITY'));
  });

  await t.test('subscription keeps purchased term, renews once after payment and retains millisecond chronology', async t => {
    const { store,product,purchase,alice,bob,advance } = await fixture(t); const p = await product('subscription','subscription'); await store.addInventory(p.id,['synthetic-subscription-secret']);
    await assert.rejects(store.setCartItem(alice.id,p.id,2),status(400));
    const order = await purchase(p.id); await store.saveProduct({ ...p,durationDays: 90,warrantyDays: 1 },p.id);
    await store.confirmPayment('sub-initial',order.id,order.totalAmount,'{}'); const sub = (await store.listSubscriptions(alice.id))[0];
    assert.equal(Date.parse(sub.endsAt) - Date.parse(sub.startsAt),30 * day); assert.ok(sub.startsAt.endsWith('.123Z'));
    const cancelled = await store.cancelSubscription(sub.id,alice.id); assert.equal(cancelled.status,'cancelled'); assert.equal(cancelled.endsAt,sub.endsAt);
    await assert.rejects(store.renewSubscription(sub.id,bob.id,'wrong-owner',consent),status(404));
    const [renewal,retry] = await Promise.all([store.renewSubscription(sub.id,alice.id,'renewal-key',consent),store.renewSubscription(sub.id,alice.id,'renewal-key',consent)]); assert.equal(renewal.id,retry.id);
    assert.equal((await store.listSubscriptions(alice.id))[0].endsAt,sub.endsAt);
    await store.confirmPayment('sub-renewal',renewal.id,renewal.totalAmount,'{}');
    assert.equal(Date.parse((await store.listSubscriptions(alice.id))[0].endsAt) - Date.parse(sub.endsAt),90 * day);
    assert.equal((await store.getProduct(p.id))?.soldCount,1); assert.equal((await store.getProduct(p.id))?.reservedCount,0);
    advance(121 * day); assert.equal((await store.listSubscriptions(alice.id))[0].status,'expired');
  });

  await t.test('refund records require approval, replay safely and retire rather than recycle stock', async t => {
    const { store,product,purchase,alice,pool } = await fixture(t); const p = await product(); await store.addInventory(p.id,['synthetic-refundable']); const order = await purchase(p.id); await store.confirmPayment('refund-pay',order.id,order.totalAmount,'{}');
    const claim = await store.createClaim(alice.id,order.id,{ itemId: order.items[0].id,kind: 'refund',reason: 'Synthetic refund' });
    await assert.rejects(store.recordRefund(claim.id,{ reference: 'unapproved',amount: 1 }),status(409));
    await store.resolveClaim(claim.id,{ action: 'approve_refund',note: '' });
    const outcomes = await Promise.all([store.recordRefund(claim.id,{ reference: 'first-refund',amount: 10_000 }),store.recordRefund(claim.id,{ reference: 'first-refund',amount: 10_000 })]);
    assert.equal(outcomes[0].refundedAmount,10_000); assert.equal(outcomes[1].refundedAmount,10_000);
    assert.equal((await store.getOrder(order.id,alice.id))?.paymentStatus,'partially_refunded'); assert.deepEqual((await store.getOrder(order.id,alice.id))?.items[0].deliveries,[]);
    await assert.rejects(store.recordRefund(claim.id,{ reference: 'first-refund',amount: 10_001 }),status(409)); await assert.rejects(store.recordRefund(claim.id,{ reference: 'too-much',amount: 20_000 }),status(409));
    await store.recordRefund(claim.id,{ reference: 'second-refund',amount: 15_000 }); assert.equal((await store.getOrder(order.id,alice.id))?.status,'refunded'); assert.equal((await store.dashboard()).netRevenue,0);
    assert.equal((await pool.query('SELECT count(*)::integer AS count FROM commerce_refunds')).rows[0].count,2);
    await assert.rejects(store.addInventory(p.id,['synthetic-refundable']),status(409));
  });

  await t.test('refund approval blocks manual delivery until reconciled and supports remaining mixed items', async t => {
    const { store,product,alice } = await fixture(t); const first = await product('manual-refunded','digital','manual'); const second = await product('manual-kept','digital','manual');
    await store.addInventory(first.id,['CAPACITY-REFUND']); await store.addInventory(second.id,['CAPACITY-KEPT']); await store.setCartItem(alice.id,first.id,1); await store.setCartItem(alice.id,second.id,1);
    const order = await store.checkout(alice.id,'mixed-refund',consent); await store.confirmPayment('mixed-pay',order.id,order.totalAmount,'{}');
    const refunded = order.items.find(row => row.productId === first.id)!; const kept = order.items.find(row => row.productId === second.id)!;
    const claim = await store.createClaim(alice.id,order.id,{ itemId: refunded.id,kind: 'refund',reason: 'Synthetic undelivered' }); await store.resolveClaim(claim.id,{ action: 'approve_refund',note: '' });
    await assert.rejects(store.fulfillOrder(order.id,[{ itemId: kept.id,payloads: ['synthetic-final'] }]),status(409));
    await store.recordRefund(claim.id,{ reference: 'mixed-refund',amount: refunded.totalAmount });
    const fulfilled = await store.fulfillOrder(order.id,[{ itemId: kept.id,payloads: ['synthetic-final'] }]); assert.equal(fulfilled.status,'fulfilled'); assert.deepEqual(fulfilled.items.find(row => row.id === refunded.id)?.deliveries,[]);
  });

  await t.test('newest renewal refunds restore exact entitlement and immediate base refund satisfies chronology', async t => {
    const { store,product,purchase,alice,advance,pool,clock,auth } = await fixture(t); const p = await product('refundable-sub','subscription'); await store.addInventory(p.id,['synthetic-sub-secret']);
    const initial = await purchase(p.id); await store.confirmPayment('sub-base',initial.id,initial.totalAmount,'{}'); const base = (await store.listSubscriptions(alice.id))[0];
    const renewal = await store.renewSubscription(base.id,alice.id,'paid-renewal',consent); await store.confirmPayment('sub-extension',renewal.id,renewal.totalAmount,'{}');
    const baseClaim = await store.createClaim(alice.id,initial.id,{ itemId: initial.items[0].id,kind: 'refund',reason: 'Synthetic base refund' });
    await assert.rejects(store.resolveClaim(baseClaim.id,{ action: 'approve_refund',note: '' }),status(409));
    const extensionClaim = await store.createClaim(alice.id,renewal.id,{ itemId: renewal.items[0].id,kind: 'refund',reason: 'Synthetic extension refund' }); await store.resolveClaim(extensionClaim.id,{ action: 'approve_refund',note: '' });
    await assert.rejects(store.renewSubscription(base.id,alice.id,'blocked-renewal',consent),status(409));
    await store.recordRefund(extensionClaim.id,{ reference: 'extension-refund',amount: renewal.totalAmount }); assert.equal((await store.listSubscriptions(alice.id))[0].endsAt,base.endsAt);
    await store.resolveClaim(baseClaim.id,{ action: 'approve_refund',note: '' }); await store.recordRefund(baseClaim.id,{ reference: 'base-refund',amount: initial.totalAmount });
    const revoked = (await store.listSubscriptions(alice.id))[0]; assert.equal(revoked.status,'expired'); assert.equal(revoked.endsAt,revoked.startsAt);
    await assert.rejects(store.renewSubscription(base.id,alice.id,'revoked-renewal',consent),status(409));
    const privacy = createPostgresPrivacyStore(pool,{ clock }); const deletion = await privacy.createPrivacyRequest({ type: 'deletion',userId: alice.id,phone: alice.phone!,message: 'Synthetic erase' });
    await privacy.updatePrivacyRequest(deletion.id,'completed','',true); assert.equal(await auth.getCustomer(alice.id),null);
    assert.equal((await pool.query("SELECT encrypted FROM commerce_inventory WHERE status='retired'")).rows[0].encrypted,'');
    assert.equal((await store.listOrders()).length,2); advance(day);
  });

  await t.test('renewal after an expired gap starts at payment and refunds restore exact original expiry', async t => {
    const { store,product,purchase,alice,advance } = await fixture(t); const p = await product('gap-renewal','subscription');
    await store.addInventory(p.id,['synthetic-gap-credential']); const initial = await purchase(p.id);
    await store.confirmPayment('gap-base',initial.id,initial.totalAmount,'{}'); const original = (await store.listSubscriptions(alice.id))[0];
    advance(45 * day); const renewal = await store.renewSubscription(original.id,alice.id,'gap-renewal',consent);
    await store.confirmPayment('gap-extension',renewal.id,renewal.totalAmount,'{}');
    assert.equal(Date.parse((await store.listSubscriptions(alice.id))[0].endsAt) - Date.parse(original.endsAt),45 * day);
    const claim = await store.createClaim(alice.id,renewal.id,{ itemId: renewal.items[0].id,kind: 'refund',reason: 'Synthetic gap refund' });
    await store.resolveClaim(claim.id,{ action: 'approve_refund',note: '' }); await store.recordRefund(claim.id,{ reference: 'gap-refund',amount: renewal.totalAmount });
    const restored = (await store.listSubscriptions(alice.id))[0]; assert.equal(restored.endsAt,original.endsAt); assert.equal(restored.status,'expired');
  });

  await t.test('renewal refund chains stay newest first and block unpaid extensions until fully reconciled', async t => {
    const { store,product,purchase,alice } = await fixture(t); const p = await product('refund-chain','subscription');
    await store.addInventory(p.id,['synthetic-chain-credential']); const base = await purchase(p.id); await store.confirmPayment('chain-base',base.id,base.totalAmount,'{}');
    const original = (await store.listSubscriptions(alice.id))[0];
    const first = await store.renewSubscription(original.id,alice.id,'chain-first',consent); await store.confirmPayment('chain-first',first.id,first.totalAmount,'{}');
    const firstExpiry = (await store.listSubscriptions(alice.id))[0].endsAt;
    const latest = await store.renewSubscription(original.id,alice.id,'chain-latest',consent); await store.confirmPayment('chain-latest',latest.id,latest.totalAmount,'{}');
    const pending = await store.renewSubscription(original.id,alice.id,'chain-pending',consent);
    const middle = await store.createClaim(alice.id,first.id,{ itemId: first.items[0].id,kind: 'refund',reason: 'Synthetic middle period' });
    await assert.rejects(store.resolveClaim(middle.id,{ action: 'approve_refund',note: '' }),status(409));
    const newest = await store.createClaim(alice.id,latest.id,{ itemId: latest.items[0].id,kind: 'refund',reason: 'Synthetic newest period' });
    await store.resolveClaim(newest.id,{ action: 'approve_refund',note: '' });
    assert.equal((await store.getOrder(pending.id,alice.id))?.status,'cancelled');
    assert.equal(await store.confirmPayment('chain-pending',pending.id,pending.totalAmount,'{}'),'ignored');
    await store.recordRefund(newest.id,{ reference: 'chain-latest-partial',amount: 10_000 });
    assert.equal((await store.listSubscriptions(alice.id))[0].endsAt,firstExpiry);
    await assert.rejects(store.resolveClaim(middle.id,{ action: 'approve_refund',note: '' }),status(409));
    await assert.rejects(store.renewSubscription(original.id,alice.id,'chain-blocked',consent),status(409));
    const latestReceipt = { reference: 'chain-latest-final',amount: latest.totalAmount - 10_000 };
    await store.recordRefund(newest.id,latestReceipt); assert.equal((await store.recordRefund(newest.id,latestReceipt)).status,'refunded');
    await store.resolveClaim(middle.id,{ action: 'approve_refund',note: '' });
    const firstReceipt = { reference: 'chain-first-final',amount: first.totalAmount };
    await store.recordRefund(middle.id,firstReceipt); assert.equal((await store.recordRefund(middle.id,firstReceipt)).status,'refunded');
    assert.equal((await store.listSubscriptions(alice.id))[0].endsAt,original.endsAt);
    const report = await store.dashboard(); assert.equal(report.grossRevenue,3 * p.price); assert.equal(report.refundedAmount,2 * p.price); assert.equal(report.netRevenue,p.price);
    const allowed = await store.renewSubscription(original.id,alice.id,'chain-allowed',consent); await store.confirmPayment('chain-allowed',allowed.id,allowed.totalAmount,'{}');
    assert.equal((await store.listSubscriptions(alice.id))[0].endsAt,firstExpiry);
  });

  await t.test('repeated opposite-order multiline checkouts never deadlock, oversell or lose rejected carts', async t => {
    const { store,product,auth,alice,bob,pool } = await fixture(t);
    const hash = hashCustomerPassword('Synthetic-test-pass123!');
    const users = [alice,bob,await auth.createCustomer('Synthetic Charlie','0900000002',hash),await auth.createCustomer('Synthetic Delta','0900000003',hash)];
    for (let round = 0; round < 3; round++) {
      const a = await product('contention-a-' + round); const b = await product('contention-b-' + round);
      await store.addInventory(a.id,['synthetic-a-' + round + '-1','synthetic-a-' + round + '-2']);
      await store.addInventory(b.id,['synthetic-b-' + round + '-1','synthetic-b-' + round + '-2']);
      await Promise.all(users.map(async (user,index) => { await store.clearCart(user.id); for (const p of index % 2 ? [a,b] : [b,a]) await store.setCartItem(user.id,p.id,1); }));
      const outcomes = await Promise.allSettled(users.map(user => store.checkout(user.id,'contention-' + round,consent)));
      const successful = outcomes.filter(result => result.status === 'fulfilled'); assert.equal(successful.length,2);
      for (let index = 0; index < outcomes.length; index++) {
        const result = outcomes[index];
        if (result.status === 'rejected') { assert.ok(status(409)(result.reason)); assert.equal((await store.getCart(users[index].id)).items.length,2); }
        else assert.equal((await store.getCart(users[index].id)).items.length,0);
      }
      await Promise.all(successful.map(async result => { if (result.status === 'fulfilled') assert.equal(await store.confirmPayment('contention-' + result.value.id,result.value.id,result.value.totalAmount,'{}'),'confirmed'); }));
      for (const p of [a,b]) { const current = (await store.getProduct(p.id))!; assert.equal(current.availableCount,0); assert.equal(current.reservedCount,0); assert.equal(current.soldCount,2); }
    }
    const counts = (await pool.query('SELECT count(*)::integer AS delivered,count(DISTINCT inventory_id)::integer AS distinct_units FROM commerce_deliveries')).rows[0];
    assert.equal(counts.delivered,12); assert.equal(counts.distinct_units,12); assert.equal((await store.dashboard()).grossRevenue,300_000);
  });

  await t.test('concurrent refund approval and manual fulfillment serialize delivery before approval only', async t => {
    const { product,purchase,alice,pool,clock } = await fixture(t); const p = await product('approval-race','digital','manual');
    let tick = clock();
    const store = createPostgresCommerceStore(pool,{ clock: () => tick++,salesConfiguration: () => ({ paymentSandbox: 'true' }) });
    await store.addInventory(p.id,['synthetic-race-capacity']); const order = await purchase(p.id); await store.confirmPayment('approval-race',order.id,order.totalAmount,'{}');
    const claim = await store.createClaim(alice.id,order.id,{ itemId: order.items[0].id,kind: 'refund',reason: 'Synthetic fulfillment race' });
    const [approval,fulfillment] = await Promise.allSettled([store.resolveClaim(claim.id,{ action: 'approve_refund',note: '' }),store.fulfillOrder(order.id,[{ itemId: order.items[0].id,payloads: ['synthetic-race-final'] }])]);
    assert.equal(approval.status,'fulfilled');
    if (fulfillment.status === 'rejected') { assert.ok(status(409)(fulfillment.reason)); assert.deepEqual((await store.getOrder(order.id,alice.id))?.items[0].deliveries,[]); }
    else {
      const events = (await pool.query("SELECT action FROM commerce_audit WHERE (action='item.delivered' AND target_id=$1) OR (action='claim.approve_refund' AND target_id=$2) ORDER BY created_at,id",[order.items[0].id,claim.id])).rows;
      assert.deepEqual(events.map(row => row.action),['item.delivered','claim.approve_refund']);
    }
    await assert.rejects(store.fulfillOrder(order.id,[{ itemId: order.items[0].id,payloads: ['synthetic-too-late'] }]),status(409));
    await store.recordRefund(claim.id,{ reference: 'race-full-refund',amount: order.totalAmount });
    assert.equal((await store.getOrder(order.id,alice.id))?.status,'refunded'); assert.deepEqual((await store.getOrder(order.id,alice.id))?.items[0].deliveries,[]);
    assert.equal((await store.getProduct(p.id))?.availableCount,0);
  });

  await t.test('payment validates immutable approved sales snapshots and revoked approval fails closed', async t => {
    const { store,product,pool,clock,alice } = await fixture(t); const p = await product('approved-snapshot'); await store.addInventory(p.id,['synthetic-approved-a','synthetic-approved-b']);
    let hashes = productSalesFingerprint(p); const approved = createPostgresCommerceStore(pool,{ clock,salesConfiguration: () => ({ approvedProductHashes: hashes }) });
    await approved.setCartItem(alice.id,p.id,1); const accepted = await approved.checkout(alice.id,'approved-original',consent);
    await store.saveProduct({ ...p,price: 40_000,description: 'Synthetic edited offer' },p.id);
    assert.equal((await approved.getProduct(p.id)),null);
    assert.equal(await approved.confirmPayment('approved-original',accepted.id,p.price,'{}'),'confirmed');
    await store.saveProduct({ ...p },p.id); await approved.setCartItem(alice.id,p.id,1); const revoked = await approved.checkout(alice.id,'revoked-original',consent); hashes = '';
    await assert.rejects(approved.confirmPayment('revoked-original',revoked.id,revoked.totalAmount,'{}'),status(409));
    assert.equal((await store.getOrder(revoked.id,alice.id))?.paymentStatus,'pending'); assert.deepEqual((await store.getOrder(revoked.id,alice.id))?.items[0].deliveries,[]);
    assert.equal((await pool.query("SELECT count(*)::integer AS count FROM payment_transaction_registry WHERE transaction_id='revoked-original'")).rows[0].count,0);
  });

  await t.test('legacy and commerce simultaneous refund references can be recorded by only one domain', async t => {
    const { store,product,purchase,alice,pool,clock } = await fixture(t); const p = await product(); await store.addInventory(p.id,['synthetic-cross-refund']); const order = await purchase(p.id); await store.confirmPayment('modern-refund-pay',order.id,order.totalAmount,'{}');
    const claim = await store.createClaim(alice.id,order.id,{ itemId: order.items[0].id,kind: 'refund',reason: 'Synthetic refund' }); await store.resolveClaim(claim.id,{ action: 'approve_refund',note: '' });
    const legacy = createPostgresLegacyStore(pool,{ clock,salesConfiguration: () => ({ paymentSandbox: 'true' }) }); const support = createPostgresLegacySupportStore(pool,{ clock });
    const request = await legacy.createRequest({ type: 'order',productUrl: 'https://shopee.vn/fixture',productDetails: '',voucher: '40',warranty: false,quantity: 1,name: 'Synthetic',phone: '0900000000',email: '',address: 'Synthetic',note: '' },alice.id); await legacy.updateRequest(request.id,'completed','','confirmed');
    const legacyClaim = await support.createClaim(alice.id,request.id,{ kind: 'refund',reason: 'Synthetic legacy refund' }); await support.resolveClaim(legacyClaim.id,{ action: 'approve_refund',note: '',amount: request.feeAmount,expectedVersion: 1 });
    const attempts = await Promise.allSettled([store.recordRefund(claim.id,{ reference: 'shared-refund-ref',amount: order.totalAmount }),support.recordRefund(legacyClaim.id,{ reference: 'shared-refund-ref',amount: request.feeAmount,expectedVersion: 2 })]);
    assert.equal(attempts.filter(row => row.status === 'fulfilled').length,1);
    assert.equal((await pool.query('SELECT (SELECT count(*) FROM commerce_refunds)+(SELECT count(*) FROM legacy_support_refunds) AS count')).rows[0].count,'1');
  });
});
