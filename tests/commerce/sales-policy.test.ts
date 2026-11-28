import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createCommerceStore } from '../../lib/commerce/store.ts';
import { CommerceError } from '../../lib/commerce/types.ts';
import { productSalesFingerprint, reviewProductSales, type ProductSalesIdentity } from '../../lib/commerce/sales-policy.ts';
import { commerceTermsVersion } from '../../lib/commerce/policies.ts';
import { privacyNoticeVersion } from '../../lib/privacy/privacy.ts';
import { getPaymentDetails } from '../../lib/orders/payment.ts';

const consent = JSON.stringify({ privacy: privacyNoticeVersion, terms: commerceTermsVersion });
const offer: ProductSalesIdentity = { slug: 'synthetic-review-fixture', name: 'Synthetic review fixture', description: 'SYNTHETIC ONLY - no real product or distribution approval', kind: 'digital', fulfillment: 'instant', price: 10_000, durationDays: 0, warrantyDays: 7 };
function fixture(t: TestContext, sandbox = 'false') {
  const keys = ['PAYMENT_SANDBOX', 'COMMERCE_APPROVED_PRODUCT_HASHES', 'APP_MOCK', 'SESSION_SECRET'] as const;
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  process.env.PAYMENT_SANDBOX = sandbox; delete process.env.COMMERCE_APPROVED_PRODUCT_HASHES; delete process.env.APP_MOCK;
  process.env.SESSION_SECRET = 'synthetic-sales-policy-fixture-secret-at-least-32-characters';
  const db = new DatabaseSync(':memory:');
  db.exec("CREATE TABLE users (id TEXT PRIMARY KEY) STRICT; INSERT INTO users VALUES ('synthetic-user')");
  const store = createCommerceStore(db);
  t.after(() => { db.close(); for (const key of keys) { if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key]; } });
  const save = (input = offer) => store.saveProduct({ ...input, active: true });
  const approve = (input = offer) => { process.env.COMMERCE_APPROVED_PRODUCT_HASHES = productSalesFingerprint(input); };
  const units = () => db.prepare("SELECT status FROM commerce_inventory ORDER BY rowid").all().map(row => row.status);
  return { db, store, save, approve, units };
}
function reject(status: number) { return (error: unknown) => error instanceof CommerceError && error.status === status; }
function count(db: DatabaseSync, table: string) { return Number(db.prepare('SELECT count(*) AS n FROM ' + table).get()!.n); }

test('sales fingerprint covers each offer term and policy version deterministically', () => {
  const original = productSalesFingerprint(offer);
  assert.match(original, /^[a-f0-9]{64}$/); assert.equal(productSalesFingerprint({ ...offer }), original);
  const changes: Partial<ProductSalesIdentity>[] = [{ name: 'Changed fixture' }, { slug: 'changed-fixture' }, { description: 'Changed distribution claim' }, { kind: 'subscription' }, { fulfillment: 'manual' }, { price: 10_001 }, { durationDays: 30 }, { warrantyDays: 30 }];
  for (const change of changes) assert.notEqual(productSalesFingerprint({ ...offer, ...change }), original);
  assert.notEqual(productSalesFingerprint(offer, commerceTermsVersion + '-changed'), original);
  assert.equal(reviewProductSales(offer, { approvedProductHashes: original }).allowed, true);
  assert.equal(reviewProductSales(offer, { approvedProductHashes: original, termsVersion: commerceTermsVersion + '-changed' }).allowed, false);
});

test('sales review defaults closed and rejects missing, malformed or partial approval lists', () => {
  const fingerprint = productSalesFingerprint(offer);
  assert.equal(reviewProductSales(offer).salesReviewStatus, 'unverified');
  for (const configured of ['', ' ', '*', 'true', 'approved', fingerprint.slice(0, -1), fingerprint + ',', fingerprint + ',unknown', JSON.stringify([fingerprint]), 'a'.repeat(100_001)]) {
    assert.equal(reviewProductSales(offer, { approvedProductHashes: configured }).allowed, false);
  }
  assert.equal(reviewProductSales(offer, { approvedProductHashes: '0'.repeat(64) }).allowed, false);
  assert.equal(reviewProductSales(offer, { approvedProductHashes: '0'.repeat(64) + ', ' + fingerprint }).salesReviewStatus, 'approved');
});

test('all unverified named-service and arbitrary offers stay closed in LIVE even with stale raw active flags', t => {
  const { db, store, save, units } = fixture(t);
  const names = ['YouTube Premium', 'ChatGPT Plus', 'Valorant', 'Spotify', 'Netflix', 'Unknown synthetic service'];
  for (const [index, name] of names.entries()) {
    const saved = save({ ...offer, slug: 'unverified-synthetic-' + index, name });
    assert.equal(saved.active, false); assert.equal(saved.salesReviewStatus, 'unverified');
    assert.equal(db.prepare('SELECT active FROM commerce_products WHERE id=?').get(saved.id)!.active, 0);
    store.addInventory(saved.id, ['synthetic-capacity-' + index]);
    db.prepare('UPDATE commerce_products SET active=1 WHERE id=?').run(saved.id);
    assert.equal(store.getProduct(saved.id), null); assert.equal(store.getProduct(saved.id, true)!.active, false);
    assert.throws(() => store.setCartItem('synthetic-user', saved.id, 1), reject(404));
    db.prepare('INSERT INTO commerce_cart_items VALUES (?,?,1)').run('synthetic-user', saved.id);
  }
  assert.deepEqual(store.listProducts(), []); assert.equal(store.listProducts(true).length, 6); assert.equal(store.dashboard().activeProducts, 0);
  assert.ok(store.getCart('synthetic-user').items.every(item => item.product.active === false));
  assert.throws(() => store.checkout('synthetic-user', 'unverified-stale-cart', consent), reject(409));
  assert.equal(count(db, 'commerce_orders'), 0); assert.equal(count(db, 'commerce_order_items'), 0);
  assert.deepEqual(units(), Array(6).fill('available'));
});

test('only trusted exact offer approval enables a LIVE synthetic checkout', t => {
  const { db, store, save, approve } = fixture(t); approve();
  const product = save(); assert.equal(product.active, true); assert.equal(product.salesReviewStatus, 'approved');
  assert.equal(store.listProducts().length, 1); assert.equal(store.getProduct(product.slug)!.id, product.id);
  store.addInventory(product.id, ['synthetic-approved-content']); store.setCartItem('synthetic-user', product.id, 1);
  const order = store.checkout('synthetic-user', 'approved-synthetic-checkout', consent);
  assert.equal(store.isOrderSaleApproved(order.id), true);
  assert.equal(db.prepare('SELECT salesReviewFingerprint FROM commerce_order_items WHERE orderId=?').get(order.id)!.salesReviewFingerprint, product.salesReviewFingerprint);
  assert.equal(store.saveProduct({ ...offer, active: false }, product.id).active, false);
});

test('request-supplied approval fields and unrelated mock flags cannot open LIVE sales', t => {
  const { db, store } = fixture(t); process.env.APP_MOCK = 'true';
  delete process.env.PAYMENT_SANDBOX;
  const defaultProduct = store.saveProduct({ ...offer, slug: 'missing-payment-mode' });
  assert.equal(defaultProduct.active, false); assert.equal(defaultProduct.salesReviewStatus, 'unverified');
  assert.equal(db.prepare('SELECT active FROM commerce_products WHERE id=?').get(defaultProduct.id)!.active, 0);
  const fingerprint = productSalesFingerprint(offer);
  for (const [index, sandbox] of ['false', 'TRUE', '1', 'true ', 'appmock', ''].entries()) {
    process.env.PAYMENT_SANDBOX = sandbox;
    const product = store.saveProduct({ ...offer, slug: 'forged-review-' + index, active: true, salesReviewStatus: 'approved', salesReviewFingerprint: fingerprint, approved: true, approvedProductHashes: fingerprint, paymentSandbox: 'true', COMMERCE_APPROVED_PRODUCT_HASHES: fingerprint });
    assert.equal(product.active, false); assert.equal(product.salesReviewStatus, 'unverified');
  }
  assert.equal(count(db, 'commerce_orders'), 0); assert.deepEqual(store.listProducts(), []);
});

test('exact PAYMENT_SANDBOX=true supports synthetic sales with a non-payable payment display', t => {
  const { store, save } = fixture(t, 'true'); const product = save();
  assert.equal(product.active, true); assert.equal(product.salesReviewStatus, 'sandbox');
  store.addInventory(product.id, ['synthetic-sandbox-content']); store.setCartItem('synthetic-user', product.id, 1);
  const order = store.checkout('synthetic-user', 'sandbox-only-order', consent);
  const payment = getPaymentDetails(order.id, order.totalAmount);
  assert.equal(payment.sandbox, true); assert.match(payment.qrUrl, /^data:image\/svg\+xml,/); assert.equal(payment.accountNumber, 'TEST-ONLY');
  assert.equal(payment.qrUrl.includes('vietqr.io'), false); assert.equal(store.isOrderSaleApproved(order.id), true);
});

test('price or claims edits invalidate approval and stale-cart checkout without losing cart or stock', t => {
  const { db, store, save, approve, units } = fixture(t); approve(); const product = save();
  store.addInventory(product.id, ['synthetic-edit-content']); store.setCartItem('synthetic-user', product.id, 1);
  const changed = store.saveProduct({ ...offer, price: offer.price + 1, active: true }, product.id);
  assert.equal(changed.active, false); assert.equal(changed.salesReviewStatus, 'unverified');
  assert.notEqual(changed.salesReviewFingerprint, product.salesReviewFingerprint);
  assert.throws(() => store.checkout('synthetic-user', 'edited-offer-checkout', consent), reject(409));
  assert.equal(count(db, 'commerce_orders'), 0); assert.deepEqual(units(), ['available']); assert.equal(store.getCart('synthetic-user').items.length, 1);
  process.env.COMMERCE_APPROVED_PRODUCT_HASHES = changed.salesReviewFingerprint;
  assert.equal(store.saveProduct({ ...changed, active: true }, changed.id).active, true);
  const claimsChanged = store.saveProduct({ ...changed, description: 'Changed commercial claims', active: true }, changed.id);
  assert.equal(claimsChanged.active, false); assert.equal(claimsChanged.salesReviewStatus, 'unverified');
});

test('withdrawing approvals blocks existing cart and rolls back a partially processed mixed checkout', t => {
  const { db, store, save, units } = fixture(t, 'true');
  const first = save(); const second = save({ ...offer, slug: 'synthetic-second-fixture' });
  for (const product of [first, second]) { store.addInventory(product.id, ['synthetic-' + product.slug]); store.setCartItem('synthetic-user', product.id, 1); }
  process.env.PAYMENT_SANDBOX = 'false'; process.env.COMMERCE_APPROVED_PRODUCT_HASHES = first.salesReviewFingerprint;
  assert.equal(store.getProduct(second.id), null);
  assert.throws(() => store.checkout('synthetic-user', 'withdrawn-mixed-checkout', consent), reject(409));
  assert.equal(count(db, 'commerce_orders'), 0); assert.equal(count(db, 'commerce_order_items'), 0); assert.deepEqual(units(), ['available', 'available']);
  assert.equal(store.getCart('synthetic-user').items.length, 2);
});

test('unverified subscriptions cannot renew while paid history remains accessible', t => {
  const { db, store, save, units } = fixture(t, 'true');
  const product = save({ ...offer, kind: 'subscription', durationDays: 30 });
  store.addInventory(product.id, ['synthetic-subscription-content']); store.setCartItem('synthetic-user', product.id, 1);
  const base = store.checkout('synthetic-user', 'synthetic-base-period', consent);
  store.confirmPayment('synthetic-base-payment', base.id, base.totalAmount, '{}');
  const subscription = store.listSubscriptions('synthetic-user')[0];
  process.env.PAYMENT_SANDBOX = 'false';
  assert.throws(() => store.renewSubscription(subscription.id, 'synthetic-user', 'unverified-renewal', consent), reject(409));
  assert.equal(count(db, 'commerce_orders'), 1); assert.deepEqual(units(), ['sold']);
  assert.deepEqual(store.getOrder(base.id, 'synthetic-user')!.items[0].deliveries, ['synthetic-subscription-content']);
  assert.equal(store.isOrderSaleApproved(base.id), true);
});

test('pending sandbox-to-LIVE orders require immutable approved snapshots before any payment ledger write', t => {
  const { db, store, save, units } = fixture(t, 'true'); const product = save();
  store.addInventory(product.id, ['synthetic-pending-content']); store.setCartItem('synthetic-user', product.id, 1);
  const pending = store.checkout('synthetic-user', 'synthetic-pending-order', consent);
  process.env.PAYMENT_SANDBOX = 'false';
  assert.equal(store.isOrderSaleApproved(pending.id), false);
  assert.throws(() => store.checkout('synthetic-user', 'synthetic-pending-order', consent), reject(409));
  assert.throws(() => store.confirmPayment('synthetic-pending-payment', pending.id, pending.totalAmount, '{}'), reject(409));
  assert.equal(count(db, 'payment_transaction_registry'), 0); assert.equal(count(db, 'commerce_payments'), 0); assert.equal(count(db, 'commerce_deliveries'), 0);
  assert.equal(store.getOrder(pending.id)!.paymentStatus, 'pending'); assert.deepEqual(units(), ['reserved']);
  const changed = store.saveProduct({ ...offer, name: 'Changed current offer', price: 20_000, active: true }, product.id);
  process.env.COMMERCE_APPROVED_PRODUCT_HASHES = changed.salesReviewFingerprint;
  assert.equal(store.isOrderSaleApproved(pending.id), false);
  process.env.COMMERCE_APPROVED_PRODUCT_HASHES = product.salesReviewFingerprint;
  assert.equal(store.isOrderSaleApproved(pending.id), true);
  assert.equal(store.confirmPayment('synthetic-pending-payment', pending.id, pending.totalAmount, '{}'), 'confirmed');
  const paid = store.getOrder(pending.id)!; assert.equal(paid.totalAmount, offer.price); assert.equal(paid.items[0].productName, offer.name);
  delete process.env.COMMERCE_APPROVED_PRODUCT_HASHES;
  assert.equal(store.isOrderSaleApproved(pending.id), true); assert.deepEqual(paid.items[0].deliveries, ['synthetic-pending-content']);
});

test('a pending renewal cannot bypass review by replaying its idempotency key after switching to LIVE', t => {
  const { db, store, save } = fixture(t, 'true'); const product = save({ ...offer, kind: 'subscription', durationDays: 30 });
  store.addInventory(product.id, ['synthetic-renewal-content']); store.setCartItem('synthetic-user', product.id, 1);
  const base = store.checkout('synthetic-user', 'synthetic-renewal-base', consent);
  store.confirmPayment('synthetic-renewal-base-payment', base.id, base.totalAmount, '{}');
  const subscription = store.listSubscriptions('synthetic-user')[0];
  const pending = store.renewSubscription(subscription.id, 'synthetic-user', 'synthetic-pending-renewal', consent);
  process.env.PAYMENT_SANDBOX = 'false';
  assert.equal(store.isOrderSaleApproved(pending.id), false);
  assert.throws(() => store.renewSubscription(subscription.id, 'synthetic-user', 'synthetic-pending-renewal', consent), reject(409));
  assert.throws(() => store.confirmPayment('synthetic-pending-renewal-payment', pending.id, pending.totalAmount, '{}'), reject(409));
  assert.equal(count(db, 'commerce_orders'), 2); assert.equal(count(db, 'commerce_payments'), 1);
  assert.equal(store.listSubscriptions('synthetic-user')[0].endsAt, subscription.endsAt);
});

test('already paid manual obligations remain deliverable after sales approval is withdrawn', t => {
  const { store, save } = fixture(t, 'true'); const product = save({ ...offer, fulfillment: 'manual' });
  store.addInventory(product.id, ['synthetic-capacity-only']); store.setCartItem('synthetic-user', product.id, 1);
  const order = store.checkout('synthetic-user', 'synthetic-manual-obligation', consent);
  store.confirmPayment('synthetic-manual-payment', order.id, order.totalAmount, '{}');
  process.env.PAYMENT_SANDBOX = 'false';
  assert.equal(store.isOrderSaleApproved(order.id), true);
  const delivered = store.fulfillOrder(order.id, [{ itemId: order.items[0].id, payloads: ['synthetic-final-content'] }]);
  assert.equal(delivered.status, 'fulfilled'); assert.deepEqual(delivered.items[0].deliveries, ['synthetic-final-content']);
});

test('v2 migration never guesses an approval snapshot from the current product and reruns safely', t => {
  const { db, store, save, units } = fixture(t, 'true'); const product = save();
  store.addInventory(product.id, ['synthetic-historical-content']); store.setCartItem('synthetic-user', product.id, 1);
  const historical = store.checkout('synthetic-user', 'synthetic-historical-order', consent);
  db.exec('ALTER TABLE commerce_order_items DROP COLUMN salesReviewFingerprint; DELETE FROM commerce_schema_migrations WHERE version=3');
  const migrated = createCommerceStore(db); createCommerceStore(db);
  assert.equal(db.prepare('SELECT salesReviewFingerprint FROM commerce_order_items WHERE orderId=?').get(historical.id)!.salesReviewFingerprint, '');
  assert.equal(count(db, 'commerce_schema_migrations'), 4);
  process.env.PAYMENT_SANDBOX = 'false'; process.env.COMMERCE_APPROVED_PRODUCT_HASHES = product.salesReviewFingerprint;
  assert.equal(migrated.isOrderSaleApproved(historical.id), false);
  assert.throws(() => migrated.confirmPayment('synthetic-historical-payment', historical.id, historical.totalAmount, '{}'), reject(409));
  assert.deepEqual(units(), ['reserved']); assert.equal(migrated.getOrder(historical.id)!.totalAmount, historical.totalAmount);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []); assert.equal(db.prepare('PRAGMA integrity_check').get()!.integrity_check, 'ok');
});
