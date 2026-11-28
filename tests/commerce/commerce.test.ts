import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { createCommerceStore } from '../../lib/commerce/store.ts';
import { commerceTermsVersion } from '../../lib/commerce/policies.ts';
import { privacyNoticeVersion } from '../../lib/privacy/privacy.ts';
import { CommerceError } from '../../lib/commerce/types.ts';
import { createStore } from '../../lib/storage/db.ts';

// These fixtures contain synthetic inventory and must never be live offers.
process.env.PAYMENT_SANDBOX = 'true';

const consent = JSON.stringify({ privacy: privacyNoticeVersion, terms: commerceTermsVersion });
const secret = 'commerce-tests-secret-with-more-than-32-characters';
const day = 86_400_000;
function fixture(t: TestContext, path = ':memory:') {
  process.env.SESSION_SECRET = secret;
  const db = new DatabaseSync(path);
  db.exec('CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT) STRICT');
  db.exec('CREATE TABLE IF NOT EXISTS requests (id TEXT PRIMARY KEY) STRICT');
  db.exec('CREATE TABLE IF NOT EXISTS sepay_transactions (transactionId TEXT PRIMARY KEY,requestId TEXT NOT NULL,amount INTEGER NOT NULL,payload TEXT NOT NULL,createdAt TEXT NOT NULL) STRICT');
  db.prepare('INSERT OR IGNORE INTO users (id,email) VALUES (?,?)').run('alice', 'alice@example.test');
  db.prepare('INSERT OR IGNORE INTO users (id,email) VALUES (?,?)').run('bob', 'bob@example.test');
  let time = Date.parse('2026-11-18T12:00:00.000Z');
  const store = createCommerceStore(db, () => time);
  t.after(() => db.close());
  const product = (slug = 'digital-test', kind: 'digital' | 'subscription' = 'digital', fulfillment: 'instant' | 'manual' = 'instant') => store.saveProduct({ slug, name: 'Test ' + slug, description: 'Fixture product', kind, fulfillment, price: 25_000, durationDays: kind === 'subscription' ? 30 : 0, warrantyDays: 14, active: true });
  const advance = (milliseconds: number) => { time += milliseconds; };
  const purchase = (productId: string, userId = 'alice', key = 'checkout-key') => { store.setCartItem(userId, productId, 1); return store.checkout(userId, key, consent); };
  return { db, store, product, advance, purchase };
}
function throwsStatus(fn: () => unknown, status: number) {
  assert.throws(fn, error => error instanceof CommerceError && error.status === status);
}
type WorkerResult = { ok: boolean; status?: number; result?: string };
function operationWorker(data: Record<string, unknown>): Promise<WorkerResult> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./checkout-worker.ts', import.meta.url), { workerData: { secret, consent, ...data } });
    let result: WorkerResult | undefined;
    worker.once('message', value => { result = value; }); worker.once('error', reject);
    worker.once('exit', code => { if (code !== 0 || !result) reject(new Error('Worker exit ' + code)); else resolve(result); });
  });
}
function fileFixture(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), 'webshopee-commerce-race-')); const path = join(directory, 'commerce.sqlite');
  const base = fixture(t, path);
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return { ...base, path };
}

test('commerce migrations preserve legacy rows, reopen idempotently, and enforce foreign keys', t => {
  const { db, store } = fixture(t);
  db.prepare('INSERT INTO requests(id) VALUES (?)').run('legacy-request');
  db.prepare('INSERT INTO sepay_transactions VALUES (?,?,?,?,?)').run('legacy-before-reopen', 'legacy-request', 1, '{}', '2026-01-01');
  createCommerceStore(db);
  createCommerceStore(db);
  assert.equal((db.prepare('SELECT count(*) AS total FROM commerce_schema_migrations').get() as { total: number }).total, 4);
  assert.equal((db.prepare('SELECT count(*) AS total FROM requests').get() as { total: number }).total, 1);
  assert.equal((db.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check, 'ok');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(store.dashboard().orders, 0);
  assert.equal((db.prepare('SELECT domain FROM payment_transaction_registry WHERE transactionId=?').get('legacy-before-reopen') as { domain: string }).domain, 'legacy');
});

test('catalogue validation and encrypted inventory never expose fulfillment secrets', t => {
  const { db, store, product } = fixture(t); const p = product();
  store.addInventory(p.id, ['login|strong-password|recovery']);
  const serialized = JSON.stringify([store.listProducts(), store.getProduct(p.slug), store.dashboard()]);
  assert.ok(!serialized.includes('strong-password'));
  const inventory = db.prepare('SELECT encrypted,digest FROM commerce_inventory').get() as { encrypted: string; digest: string };
  assert.ok(!inventory.encrypted.includes('login')); assert.equal(inventory.digest.length, 64);
  throwsStatus(() => store.addInventory(p.id, ['login|strong-password|recovery']), 409);
  throwsStatus(() => store.addInventory(p.id, ['new-unit', 'new-unit']), 409);
  assert.equal(store.getProduct(p.id)?.availableCount, 1);
  throwsStatus(() => store.saveProduct({ ...p, price: '1' }), 400);
  throwsStatus(() => store.saveProduct({ ...p, slug: '../secret' }), 400);
  throwsStatus(() => store.saveProduct({ ...p, price: -1 }), 400);
  throwsStatus(() => store.saveProduct({ ...p, slug: 'another', kind: 'subscription', durationDays: 0 }), 400);
});

test('cart is persistent, owner scoped, bounded, and removes inactive products', t => {
  const { db, store, product } = fixture(t); const p = product(); store.addInventory(p.id, ['a', 'b']);
  assert.equal(store.setCartItem('alice', p.id, 2).totalAmount, 50_000);
  assert.equal(createCommerceStore(db).getCart('alice').items[0].quantity, 2);
  assert.equal(store.getCart('bob').items.length, 0);
  throwsStatus(() => store.setCartItem('alice', p.id, 3), 409);
  throwsStatus(() => store.setCartItem('alice', p.id, 1.1), 400);
  throwsStatus(() => store.getCart('unknown'), 401);
  store.saveProduct({ ...p, active: false }, p.id);
  assert.equal(store.getProduct(p.id), null);
  assert.equal(store.setCartItem('alice', p.id, 0).items.length, 0);
});

test('checkout snapshots server price and consent, empties cart, and safely retries a key', t => {
  const { store, product, purchase } = fixture(t); const p = product(); store.addInventory(p.id, ['a', 'b', 'c']);
  store.setCartItem('alice', p.id, 1);
  const updated = store.saveProduct({ ...p, price: 30_000 }, p.id);
  const order = store.checkout('alice', 'same-key', consent);
  assert.equal(order.totalAmount, 30_000); assert.equal(order.consentVersion, consent);
  assert.equal(order.items[0].unitPrice, updated.price); assert.equal(order.items[0].deliveries.length, 0);
  assert.match(order.transferCode, /^DATHO[A-F0-9]{12}$/);
  assert.equal(store.getCart('alice').items.length, 0);
  assert.equal(store.checkout('alice', 'same-key', consent).id, order.id);
  store.setCartItem('alice', p.id, 2);
  throwsStatus(() => store.checkout('alice', 'same-key', consent), 409);
  assert.equal(store.getCart('alice').items[0].quantity, 2);
  store.clearCart('alice');
  const another = purchase(p.id, 'bob', 'same-key'); assert.notEqual(another.id, order.id);
  assert.equal(store.getOrder(order.id, 'bob'), null);
  throwsStatus(() => store.cancelOrder(order.id, 'bob'), 404);
});

test('checkout rejects missing or outdated legal consent without consuming stock or cart', t => {
  const { store, product } = fixture(t); const p = product(); store.addInventory(p.id, ['a']); store.setCartItem('alice', p.id, 1);
  throwsStatus(() => store.checkout('alice', 'no-consent', ''), 400);
  throwsStatus(() => store.checkout('alice', 'old-consent', JSON.stringify({ privacy: 'old', terms: commerceTermsVersion })), 400);
  assert.equal(store.getProduct(p.id)?.availableCount, 1); assert.equal(store.getCart('alice').items.length, 1); assert.equal(store.listOrders().length, 0);
});

test('checkout revalidates a saved digital cart changed to subscription and preserves its purchased term', t => {
  const { db, store, product } = fixture(t); const digital = product('cart-kind-revalidation');
  store.addInventory(digital.id, ['kind-revalidation-unit-a', 'kind-revalidation-unit-b']);
  store.setCartItem('alice', digital.id, 2);
  const subscription = store.saveProduct({ ...digital, kind: 'subscription', durationDays: 30 }, digital.id);
  throwsStatus(() => store.checkout('alice', 'kind-revalidation-checkout', consent), 400);
  assert.equal(Number(db.prepare('SELECT count(*) AS n FROM commerce_orders').get()!.n), 0);
  assert.equal(store.getProduct(subscription.id)!.availableCount, 2);
  assert.equal(store.getProduct(subscription.id)!.reservedCount, 0);
  assert.equal(store.getCart('alice').items[0].quantity, 2);
  store.setCartItem('alice', subscription.id, 1);
  const order = store.checkout('alice', 'kind-revalidation-checkout', consent);
  assert.equal(order.items[0].kind, 'subscription'); assert.equal(order.items[0].quantity, 1);
  assert.equal(order.totalAmount, subscription.price); assert.equal(order.items[0].durationDays, 30);
  store.saveProduct({ ...subscription, durationDays: 90, warrantyDays: 1 }, subscription.id);
  assert.equal(store.confirmPayment('kind-revalidation-payment', order.id, order.totalAmount, '{}'), 'confirmed');
  const purchased = store.listSubscriptions('alice');
  assert.equal(purchased.length, 1);
  assert.equal(Date.parse(purchased[0].endsAt) - Date.parse(purchased[0].startsAt), 30 * day);
  assert.equal(store.getOrder(order.id, 'alice')!.items[0].warrantyDays, subscription.warrantyDays);
  assert.equal(store.getProduct(subscription.id)!.availableCount, 1);
});

test('competing carts cannot oversell; failed multi-line checkout rolls back every reservation', t => {
  const { store, product, purchase } = fixture(t); const a = product('first'); const b = product('second');
  store.addInventory(a.id, ['first-unit']); store.addInventory(b.id, ['last-unit']);
  store.setCartItem('alice', a.id, 1); store.setCartItem('alice', b.id, 1);
  purchase(b.id, 'bob');
  throwsStatus(() => store.checkout('alice', 'shortage', consent), 409);
  assert.equal(store.getProduct(a.id)?.availableCount, 1); assert.equal(store.getProduct(a.id)?.reservedCount, 0);
  assert.equal(store.getCart('alice').items.length, 2); assert.equal(store.listOrders('alice').length, 0);
});

test('unpaid cancellations and expiry release only reserved stock and ignore late payment', t => {
  const { store, product, purchase, advance } = fixture(t); const p = product(); store.addInventory(p.id, ['a', 'b']);
  const first = purchase(p.id); assert.equal(store.getProduct(p.id)?.reservedCount, 1);
  store.cancelOrder(first.id, 'alice'); store.cancelOrder(first.id, 'alice');
  assert.equal(store.getProduct(p.id)?.availableCount, 2);
  assert.equal(store.confirmPayment('cancelled-payment', first.id, first.totalAmount, '{}'), 'ignored');
  const second = purchase(p.id, 'alice', 'expires'); advance(30 * 60_000);
  assert.equal(store.getOrder(second.id, 'alice')?.status, 'expired'); assert.equal(store.getProduct(p.id)?.availableCount, 2);
  assert.equal(store.confirmPayment('late-payment', second.id, second.totalAmount, '{}'), 'ignored');
});

test('exact verified payment fulfills once, rejects mismatches, and prevents replay across domains', t => {
  const { db, store, product, purchase } = fixture(t); const p = product(); store.addInventory(p.id, ['first-credentials', 'second-credentials']); const order = purchase(p.id);
  assert.equal(store.confirmPayment('wrong-amount', order.id, order.totalAmount - 1, '{}'), 'ignored');
  db.prepare('INSERT INTO sepay_transactions VALUES (?,?,?,?,?)').run('legacy-tx', 'request', order.totalAmount, '{}', '2026-11-18');
  assert.equal(store.confirmPayment('legacy-tx', order.id, order.totalAmount, '{}'), 'duplicate');
  assert.equal(store.confirmPayment('new-tx', order.id, order.totalAmount, '{}'), 'confirmed');
  assert.equal(store.confirmPayment('new-tx', order.id, order.totalAmount, '{}'), 'duplicate');
  assert.equal(store.confirmPayment('different-tx', order.id, order.totalAmount, '{}'), 'ignored');
  const paid = store.getOrder(order.id, 'alice')!; assert.equal(paid.status, 'fulfilled'); assert.equal(paid.items[0].deliveries.length, 1);
  assert.equal(store.listOrders('alice')[0].items[0].deliveries.length, 0);
  assert.equal(store.dashboard().grossRevenue, order.totalAmount); assert.equal(store.getProduct(p.id)?.soldCount, 1);
  assert.equal((db.prepare('SELECT domain FROM payment_transaction_registry WHERE transactionId=?').get('new-tx') as { domain: string }).domain, 'commerce');
  assert.throws(() => db.exec("UPDATE commerce_inventory SET status='available' WHERE status='sold'"), /cannot return/);
  assert.equal(store.findOrderByTransferCode('prefix' + order.transferCode), null);
  assert.equal(store.findOrderByTransferCode(order.transferCode)?.id, order.id);
});

test('payment and all automatic deliveries roll back together when encrypted stock is damaged', t => {
  const { db, store, product, purchase } = fixture(t); const p = product(); store.addInventory(p.id, ['valid-before-tamper']); const order = purchase(p.id);
  db.prepare("UPDATE commerce_inventory SET encrypted='damaged' WHERE itemId=?").run(order.items[0].id);
  assert.throws(() => store.confirmPayment('rollback-tx', order.id, order.totalAmount, '{}'));
  assert.equal(store.getOrder(order.id, 'alice')?.status, 'pending_payment');
  assert.equal((db.prepare('SELECT count(*) AS count FROM commerce_payments').get() as { count: number }).count, 0);
  assert.equal((db.prepare('SELECT count(*) AS count FROM payment_transaction_registry WHERE transactionId=?').get('rollback-tx') as { count: number }).count, 0);
  assert.equal(store.getProduct(p.id)?.reservedCount, 1);
});

test('mixed manual and automatic products require payment and finish atomically without extra deliveries', t => {
  const { store, product } = fixture(t); const instant = product('automatic'); const manual = product('manual', 'digital', 'manual');
  store.addInventory(instant.id, ['instant-content']); store.addInventory(manual.id, ['manual-stock']);
  store.setCartItem('alice', instant.id, 1); store.setCartItem('alice', manual.id, 1); const order = store.checkout('alice', 'mixed', consent);
  throwsStatus(() => store.fulfillOrder(order.id), 409);
  assert.equal(store.confirmPayment('mixed-tx', order.id, order.totalAmount, '{}'), 'confirmed');
  const paid = store.getOrder(order.id, 'alice')!; assert.equal(paid.status, 'paid'); assert.equal(paid.items.filter(item => item.deliveredAt).length, 1);
  const manualItem = paid.items.find(item => item.productId === manual.id)!;
  throwsStatus(() => store.fulfillOrder(order.id, [{ itemId: manualItem.id, payloads: [] }]), 400);
  assert.equal(store.getOrder(order.id, 'alice')?.status, 'paid');
  const fulfilled = store.fulfillOrder(order.id, [{ itemId: manualItem.id, payloads: ['final-manual-content'] }]);
  assert.equal(fulfilled.status, 'fulfilled'); assert.deepEqual(fulfilled.items.find(item => item.id === manualItem.id)?.deliveries, ['final-manual-content']);
  assert.equal(store.fulfillOrder(order.id).items.reduce((count, item) => count + item.deliveries.length, 0), 2);
});

test('subscription cancellation preserves its purchased term and renewal extends only after payment', t => {
  const { store, product, purchase, advance } = fixture(t); const p = product('subscription', 'subscription'); store.addInventory(p.id, ['subscription-account']);
  throwsStatus(() => store.setCartItem('alice', p.id, 2), 400);
  const order = purchase(p.id); assert.equal(store.listSubscriptions('alice').length, 0);
  store.confirmPayment('sub-initial', order.id, order.totalAmount, '{}'); const sub = store.listSubscriptions('alice')[0];
  const end = sub.endsAt; const cancelled = store.cancelSubscription(sub.id, 'alice'); assert.equal(cancelled.status, 'cancelled'); assert.equal(cancelled.endsAt, end);
  throwsStatus(() => store.cancelSubscription(sub.id, 'bob'), 404);
  const renewal = store.renewSubscription(sub.id, 'alice', 'renewal', consent); assert.equal(store.listSubscriptions('alice')[0].endsAt, end);
  assert.equal(store.renewSubscription(sub.id, 'alice', 'renewal', consent).id, renewal.id);
  throwsStatus(() => store.renewSubscription(sub.id, 'bob', 'other-owner', consent), 404);
  store.confirmPayment('sub-renewal', renewal.id, renewal.totalAmount, '{}');
  const renewed = store.listSubscriptions('alice')[0]; assert.equal(renewed.status, 'active'); assert.equal(Date.parse(renewed.endsAt) - Date.parse(end), 30 * day);
  assert.equal(store.getProduct(p.id)?.soldCount, 1); assert.equal(store.getProduct(p.id)?.reservedCount, 0);
  advance(61 * day); assert.equal(store.listSubscriptions('alice')[0].status, 'expired');
});

test('warranty claims enforce ownership, duplicate protection, and replace from fresh inventory', t => {
  const { store, product, purchase } = fixture(t); const p = product(); store.addInventory(p.id, ['initial', 'replacement']); const order = purchase(p.id); store.confirmPayment('warranty-pay', order.id, order.totalAmount, '{}');
  const originalDelivery = store.getOrder(order.id, 'alice')!.items[0].deliveries[0];
  throwsStatus(() => store.createClaim('bob', order.id, { itemId: order.items[0].id, kind: 'warranty', reason: 'broken' }), 404);
  const claim = store.createClaim('alice', order.id, { itemId: order.items[0].id, kind: 'warranty', reason: 'broken' });
  throwsStatus(() => store.createClaim('alice', order.id, { itemId: order.items[0].id, kind: 'refund', reason: 'duplicate' }), 409);
  throwsStatus(() => store.resolveClaim(claim.id, { action: 'approve_refund', note: '' }), 409);
  assert.equal(store.resolveClaim(claim.id, { action: 'replace', note: 'Replaced from test inventory' }).status, 'replaced');
  const currentDelivery = store.getOrder(order.id, 'alice')!.items[0].deliveries;
  assert.equal(currentDelivery.length, 1); assert.notEqual(currentDelivery[0], originalDelivery);
  assert.equal(store.getProduct(p.id)?.availableCount, 0); assert.equal(store.getProduct(p.id)?.soldCount, 1);
});

test('warranty stock shortages preserve open claim; support windows use the saved delivery policy', t => {
  const { store, product, purchase, advance } = fixture(t); const p = product(); store.addInventory(p.id, ['only-one']); const order = purchase(p.id); store.confirmPayment('window-pay', order.id, order.totalAmount, '{}');
  const claim = store.createClaim('alice', order.id, { itemId: order.items[0].id, kind: 'warranty', reason: 'broken' });
  throwsStatus(() => store.resolveClaim(claim.id, { action: 'replace', note: '' }), 409); assert.equal(store.listClaims('alice')[0].status, 'open');
  store.resolveClaim(claim.id, { action: 'reject', note: 'Test only' }); advance(15 * day);
  throwsStatus(() => store.createClaim('alice', order.id, { itemId: order.items[0].id, kind: 'warranty', reason: 'expired' }), 409);
  throwsStatus(() => store.createClaim('alice', order.id, { itemId: order.items[0].id, kind: 'refund', reason: 'expired' }), 409);
});

test('refunds require approval, record bounded partial external references, and never recycle sold units', t => {
  const { db, store, product, purchase } = fixture(t); const p = product(); store.addInventory(p.id, ['refundable-secret']); const order = purchase(p.id); store.confirmPayment('refund-pay', order.id, order.totalAmount, '{}');
  const claim = store.createClaim('alice', order.id, { itemId: order.items[0].id, kind: 'refund', reason: 'Refund request' });
  throwsStatus(() => store.recordRefund(claim.id, { reference: 'unapproved', amount: 1 }), 409);
  const approved = store.resolveClaim(claim.id, { action: 'approve_refund', note: 'Approved test refund' }); assert.equal(approved.approvedAmount, order.totalAmount); assert.equal(store.dashboard().refundedAmount, 0);
  store.recordRefund(claim.id, { reference: 'safe-simulation-1', amount: 10_000 });
  assert.equal(store.getOrder(order.id, 'alice')?.paymentStatus, 'partially_refunded'); assert.deepEqual(store.getOrder(order.id, 'alice')?.items[0].deliveries, []);
  assert.equal(store.recordRefund(claim.id, { reference: 'safe-simulation-1', amount: 10_000 }).refundedAmount, 10_000);
  throwsStatus(() => store.recordRefund(claim.id, { reference: 'safe-simulation-1', amount: 10_001 }), 409);
  throwsStatus(() => store.recordRefund(claim.id, { reference: 'too-much', amount: 20_000 }), 409);
  const complete = store.recordRefund(claim.id, { reference: 'safe-simulation-2', amount: 15_000 }); assert.equal(complete.status, 'refunded');
  assert.equal(store.getOrder(order.id, 'alice')?.status, 'refunded'); assert.equal(store.dashboard().netRevenue, 0); assert.equal(store.getProduct(p.id)?.availableCount, 0);
  assert.equal((db.prepare('SELECT count(*) AS count FROM commerce_refunds').get() as { count: number }).count, 2);
  assert.throws(() => db.exec("UPDATE commerce_inventory SET status='available' WHERE status='retired'"), /cannot return/);
});

test('modern refunds reject a reference already recorded in the legacy ledger atomically', t => {
  const { db, store, product, purchase } = fixture(t); const p = product('cross-ledger-refund');
  store.addInventory(p.id, ['synthetic-cross-ledger-secret']); const order = purchase(p.id);
  store.confirmPayment('cross-ledger-payment', order.id, order.totalAmount, '{}');
  const selected = store.createClaim('alice', order.id, { itemId: order.items[0].id, kind: 'refund', reason: 'Synthetic refund request' });
  store.resolveClaim(selected.id, { action: 'approve_refund', note: 'Synthetic review' });
  db.exec('CREATE TABLE legacy_support_refunds (id TEXT PRIMARY KEY,reference TEXT NOT NULL UNIQUE) STRICT');
  db.prepare('INSERT INTO legacy_support_refunds VALUES (?,?)').run('legacy-refund', 'shared-external-reference');
  throwsStatus(() => store.recordRefund(selected.id, { reference: 'shared-external-reference', amount: order.totalAmount }), 409);
  assert.equal(store.listClaims()[0].refundedAmount, 0);
  assert.equal(db.prepare('SELECT count(*) AS n FROM commerce_refunds').get()!.n, 0);
  assert.equal(store.getOrder(order.id)!.paymentStatus, 'confirmed');
  assert.equal(db.prepare('SELECT status FROM commerce_inventory').get()!.status, 'sold');
  const result = store.recordRefund(selected.id, { reference: 'independent-external-reference', amount: order.totalAmount });
  assert.equal(result.status, 'refunded');
});

test('refund revokes subscription access and account deletion preserves financial ledgers without broken references', t => {
  const { db, store, product, purchase } = fixture(t); const p = product('refunded-subscription', 'subscription'); store.addInventory(p.id, ['subscription-secret']); const order = purchase(p.id); store.confirmPayment('refund-sub-pay', order.id, order.totalAmount, '{}');
  const claim = store.createClaim('alice', order.id, { itemId: order.items[0].id, kind: 'refund', reason: 'Cancel and refund' }); store.resolveClaim(claim.id, { action: 'approve_refund', note: '' }); store.recordRefund(claim.id, { reference: 'simulation-sub-refund', amount: order.totalAmount });
  assert.equal(store.listSubscriptions('alice')[0].status, 'expired');
  db.prepare('DELETE FROM users WHERE id=?').run('alice');
  assert.equal(store.getOrder(order.id)?.userId, null); assert.equal(store.listClaims()[0].userId, null); assert.equal(store.listSubscriptions()[0].userId, null);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('file-backed database survives restart with encrypted delivery and two competing workers cannot oversell', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'webshopee-commerce-')); const path = join(directory, 'commerce.sqlite');
  const { db, store, product } = fixture(t, path); const p = product(); store.addInventory(p.id, ['last-concurrent-unit']); store.setCartItem('alice', p.id, 1); store.setCartItem('bob', p.id, 1);
  const workers = ['alice', 'bob'].map(userId => new Promise<{ ok: boolean; status?: number }>((resolve, reject) => {
    const worker = new Worker(new URL('./checkout-worker.ts', import.meta.url), { workerData: { path, userId, consent, secret } });
    let result: { ok: boolean; status?: number } | undefined;
    worker.once('message', value => { result = value; }); worker.once('error', reject);
    worker.once('exit', code => { if (code !== 0 || !result) reject(new Error('Worker exit ' + code)); else resolve(result); });
  }));
  const outcomes = await Promise.all(workers); assert.equal(outcomes.filter(result => result.ok).length, 1); assert.equal(outcomes.filter(result => result.status === 409).length, 1);
  const reopened = new DatabaseSync(path); t.after(() => reopened.close()); const persisted = createCommerceStore(reopened, () => Date.parse('2026-11-18T12:00:00.000Z'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  assert.equal(persisted.listOrders().length, 1); assert.equal(persisted.getProduct(p.id)?.reservedCount, 1);
  const successfulOrder = persisted.listOrders()[0];
  assert.equal(persisted.confirmPayment('persistent-simulation-payment', successfulOrder.id, successfulOrder.totalAmount, '{}'), 'confirmed');
  assert.deepEqual(persisted.getOrder(successfulOrder.id, successfulOrder.userId!)?.items[0].deliveries, ['last-concurrent-unit']);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('manual fulfillment and replacement never disclose internal capacity codes', t => {
  const { store, product, purchase } = fixture(t); const p = product('manual-credentials', 'digital', 'manual'); store.addInventory(p.id, ['INTERNAL-CAPACITY-1', 'INTERNAL-CAPACITY-2']);
  const order = purchase(p.id); store.confirmPayment('manual-capacity-payment', order.id, order.totalAmount, '{}');
  throwsStatus(() => store.fulfillOrder(order.id), 400);
  assert.deepEqual(store.getOrder(order.id, 'alice')?.items[0].deliveries, []);
  store.fulfillOrder(order.id, [{ itemId: order.items[0].id, payloads: ['real-first-credential'] }]);
  const claim = store.createClaim('alice', order.id, { itemId: order.items[0].id, kind: 'warranty', reason: 'Replace manual account' });
  throwsStatus(() => store.resolveClaim(claim.id, { action: 'replace', note: '' }), 400);
  assert.equal(store.listClaims()[0].status, 'open');
  store.resolveClaim(claim.id, { action: 'replace', note: 'Manual replacement fixture', payloads: ['real-replacement-credential'] });
  assert.deepEqual(store.getOrder(order.id, 'alice')?.items[0].deliveries, ['real-replacement-credential']);
  assert.ok(!JSON.stringify(store.getOrder(order.id, 'alice')).includes('INTERNAL-CAPACITY'));
});

test('fulfillment mode is fixed once inventory or sales can depend on its payload meaning', t => {
  const { store, product, purchase } = fixture(t);
  const manual = product('manual-mode-guard', 'digital', 'manual');
  store.addInventory(manual.id, ['INTERNAL-CAPACITY-MODE-GUARD']);
  throwsStatus(() => store.saveProduct({ ...manual, fulfillment: 'instant' }, manual.id), 409);
  assert.equal(store.getProduct(manual.id)!.fulfillment, 'manual');
  const pending = purchase(manual.id);
  store.confirmPayment('mode-guard-manual-payment', pending.id, pending.totalAmount, '{}');
  assert.deepEqual(store.getOrder(pending.id, 'alice')!.items[0].deliveries, []);

  const automatic = product('automatic-mode-guard');
  store.addInventory(automatic.id, ['customer-final-credential']);
  const paid = purchase(automatic.id, 'alice', 'mode-guard-automatic-checkout');
  store.confirmPayment('mode-guard-automatic-payment', paid.id, paid.totalAmount, '{}');
  throwsStatus(() => store.saveProduct({ ...automatic, fulfillment: 'manual' }, automatic.id), 409);
  assert.equal(store.getProduct(automatic.id)!.fulfillment, 'instant');
  assert.deepEqual(store.getOrder(paid.id, 'alice')!.items[0].deliveries, ['customer-final-credential']);

  const unused = product('unused-mode-change');
  assert.equal(store.saveProduct({ ...unused, fulfillment: 'manual' }, unused.id).fulfillment, 'manual');
});

test('manual subscription provisioning renews entitlement without another capacity code or secret', t => {
  const { store, product, purchase } = fixture(t); const p = product('manual-subscription', 'subscription', 'manual'); store.addInventory(p.id, ['CAPACITY-ONLY']);
  const initial = purchase(p.id); store.confirmPayment('manual-subscription-payment', initial.id, initial.totalAmount, '{}');
  assert.equal(store.listSubscriptions('alice').length, 0);
  store.fulfillOrder(initial.id, [{ itemId: initial.items[0].id, payloads: ['real-service-credentials'] }]);
  const sub = store.listSubscriptions('alice')[0]; const renewal = store.renewSubscription(sub.id, 'alice', 'manual-renew', consent);
  assert.equal(renewal.items[0].fulfillment, 'instant'); store.confirmPayment('manual-renewal-payment', renewal.id, renewal.totalAmount, '{}');
  assert.equal(store.getOrder(renewal.id, 'alice')?.status, 'fulfilled'); assert.deepEqual(store.getOrder(renewal.id, 'alice')?.items[0].deliveries, []);
  assert.equal(Date.parse(store.listSubscriptions('alice')[0].endsAt) - Date.parse(sub.endsAt), 30 * day);
});

test('refund approval cancels unpaid renewals and prevents further charges for revoked credentials', t => {
  const { store, product, purchase } = fixture(t); const p = product('revoked-base', 'subscription'); store.addInventory(p.id, ['base-service-credential']);
  const initial = purchase(p.id); store.confirmPayment('revoked-base-payment', initial.id, initial.totalAmount, '{}'); const sub = store.listSubscriptions('alice')[0];
  const renewal = store.renewSubscription(sub.id, 'alice', 'unpaid-renewal', consent);
  const claim = store.createClaim('alice', initial.id, { itemId: initial.items[0].id, kind: 'refund', reason: 'Cancel service' });
  store.resolveClaim(claim.id, { action: 'approve_refund', note: '' });
  assert.equal(store.getOrder(renewal.id, 'alice')?.status, 'cancelled'); assert.equal(store.confirmPayment('cancelled-renewal-payment', renewal.id, renewal.totalAmount, '{}'), 'ignored');
  throwsStatus(() => store.renewSubscription(sub.id, 'alice', 'forbidden-renewal', consent), 409);
  store.recordRefund(claim.id, { reference: 'revoked-base-simulated-refund', amount: initial.totalAmount });
  throwsStatus(() => store.renewSubscription(sub.id, 'alice', 'still-forbidden-renewal', consent), 409);
});

test('paid renewal must be refunded before base credentials, retaining a consistent financial entitlement', t => {
  const { store, product, purchase } = fixture(t); const p = product('renewal-refund-sequence', 'subscription'); store.addInventory(p.id, ['sequence-service-credential']);
  const initial = purchase(p.id); store.confirmPayment('sequence-base-payment', initial.id, initial.totalAmount, '{}'); const sub = store.listSubscriptions('alice')[0];
  const renewal = store.renewSubscription(sub.id, 'alice', 'paid-renewal', consent); store.confirmPayment('sequence-renewal-payment', renewal.id, renewal.totalAmount, '{}');
  const baseClaim = store.createClaim('alice', initial.id, { itemId: initial.items[0].id, kind: 'refund', reason: 'Cancel all terms' });
  throwsStatus(() => store.resolveClaim(baseClaim.id, { action: 'approve_refund', note: '' }), 409);
  assert.equal(store.listClaims('alice').find(claim => claim.id === baseClaim.id)?.status, 'open');
  const renewalClaim = store.createClaim('alice', renewal.id, { itemId: renewal.items[0].id, kind: 'refund', reason: 'Refund extension first' });
  store.resolveClaim(renewalClaim.id, { action: 'approve_refund', note: '' }); store.recordRefund(renewalClaim.id, { reference: 'sequence-renewal-refund', amount: renewal.totalAmount });
  assert.equal(store.listSubscriptions('alice')[0].endsAt, sub.endsAt);
  store.resolveClaim(baseClaim.id, { action: 'approve_refund', note: '' }); store.recordRefund(baseClaim.id, { reference: 'sequence-base-refund', amount: initial.totalAmount });
  assert.equal(store.listSubscriptions('alice')[0].status, 'expired'); assert.equal(store.dashboard().netRevenue, 0);
});

test('renewal after a gap starts at payment time and refund restores the original purchased expiry', t => {
  const { store, product, purchase, advance } = fixture(t); const p = product('gap-renewal', 'subscription'); store.addInventory(p.id, ['gap-service-credential']);
  const initial = purchase(p.id); store.confirmPayment('gap-base-payment', initial.id, initial.totalAmount, '{}'); const sub = store.listSubscriptions('alice')[0]; advance(45 * day);
  const renewal = store.renewSubscription(sub.id, 'alice', 'gap-renewal', consent); store.confirmPayment('gap-renewal-payment', renewal.id, renewal.totalAmount, '{}');
  assert.equal(Date.parse(store.listSubscriptions('alice')[0].endsAt) - Date.parse(sub.endsAt), 45 * day);
  const claim = store.createClaim('alice', renewal.id, { itemId: renewal.items[0].id, kind: 'refund', reason: 'Refund new period' }); store.resolveClaim(claim.id, { action: 'approve_refund', note: '' }); store.recordRefund(claim.id, { reference: 'gap-refund-simulation', amount: renewal.totalAmount });
  assert.equal(store.listSubscriptions('alice')[0].endsAt, sub.endsAt); assert.equal(store.listSubscriptions('alice')[0].status, 'expired');
});

test('renewal refund chains run newest first and restore only paid entitlement with idempotent receipts', t => {
  const { store, product, purchase } = fixture(t); const p = product('ordered-refund-chain', 'subscription');
  store.addInventory(p.id, ['ordered-chain-credential']);
  const base = purchase(p.id); store.confirmPayment('ordered-chain-base-pay', base.id, base.totalAmount, '{}');
  const original = store.listSubscriptions('alice')[0];
  const first = store.renewSubscription(original.id, 'alice', 'ordered-chain-first', consent);
  store.confirmPayment('ordered-chain-first-pay', first.id, first.totalAmount, '{}');
  const firstExpiry = store.listSubscriptions('alice')[0].endsAt;
  const latest = store.renewSubscription(original.id, 'alice', 'ordered-chain-latest', consent);
  store.confirmPayment('ordered-chain-latest-pay', latest.id, latest.totalAmount, '{}');
  const middleClaim = store.createClaim('alice', first.id, { itemId: first.items[0].id, kind: 'refund', reason: 'Synthetic refund chain' });
  throwsStatus(() => store.resolveClaim(middleClaim.id, { action: 'approve_refund', note: 'Middle period must wait' }), 409);
  assert.equal(store.listClaims('alice').find(item => item.id === middleClaim.id)!.status, 'open');
  assert.equal(Date.parse(store.listSubscriptions('alice')[0].endsAt) - Date.parse(original.startsAt), 90 * day);
  const latestClaim = store.createClaim('alice', latest.id, { itemId: latest.items[0].id, kind: 'refund', reason: 'Refund latest first' });
  store.resolveClaim(latestClaim.id, { action: 'approve_refund', note: 'Latest period approved' });
  store.recordRefund(latestClaim.id, { reference: 'ordered-chain-latest-partial', amount: 10_000 });
  throwsStatus(() => store.resolveClaim(middleClaim.id, { action: 'approve_refund', note: 'Newer payout still incomplete' }), 409);
  const latestReceipt = { reference: 'ordered-chain-latest-refund', amount: latest.totalAmount - 10_000 };
  store.recordRefund(latestClaim.id, latestReceipt);
  assert.equal(store.recordRefund(latestClaim.id, latestReceipt).status, 'refunded');
  assert.equal(store.listSubscriptions('alice')[0].endsAt, firstExpiry);
  store.resolveClaim(middleClaim.id, { action: 'approve_refund', note: 'Now the latest paid period' });
  const middleReceipt = { reference: 'ordered-chain-first-refund', amount: first.totalAmount };
  store.recordRefund(middleClaim.id, middleReceipt);
  assert.equal(store.recordRefund(middleClaim.id, middleReceipt).status, 'refunded');
  assert.equal(store.listSubscriptions('alice')[0].endsAt, original.endsAt);
  assert.equal(store.dashboard().grossRevenue, 3 * p.price);
  assert.equal(store.dashboard().refundedAmount, 2 * p.price);
  assert.equal(store.dashboard().netRevenue, p.price);
});

test('approved renewal refunds cancel pending extensions and block new ones until fully recorded', t => {
  const { store, product, purchase } = fixture(t); const p = product('pending-refund-renewal-guard', 'subscription');
  store.addInventory(p.id, ['pending-refund-credential']);
  const base = purchase(p.id); store.confirmPayment('pending-refund-base-pay', base.id, base.totalAmount, '{}');
  const original = store.listSubscriptions('alice')[0];
  const paid = store.renewSubscription(original.id, 'alice', 'pending-refund-paid', consent);
  store.confirmPayment('pending-refund-renewal-pay', paid.id, paid.totalAmount, '{}');
  const pending = store.renewSubscription(original.id, 'alice', 'pending-refund-unpaid', consent);
  const claim = store.createClaim('alice', paid.id, { itemId: paid.items[0].id, kind: 'refund', reason: 'Refund the latest paid term' });
  store.resolveClaim(claim.id, { action: 'approve_refund', note: 'Synthetic approval' });
  assert.equal(store.getOrder(pending.id, 'alice')!.status, 'cancelled');
  assert.equal(store.confirmPayment('pending-refund-cancelled-pay', pending.id, pending.totalAmount, '{}'), 'ignored');
  throwsStatus(() => store.renewSubscription(original.id, 'alice', 'pending-refund-blocked', consent), 409);
  store.recordRefund(claim.id, { reference: 'pending-refund-partial-one', amount: 10_000 });
  assert.equal(store.listSubscriptions('alice')[0].endsAt, original.endsAt);
  throwsStatus(() => store.renewSubscription(original.id, 'alice', 'pending-refund-still-blocked', consent), 409);
  store.recordRefund(claim.id, { reference: 'pending-refund-partial-two', amount: paid.totalAmount - 10_000 });
  const allowed = store.renewSubscription(original.id, 'alice', 'pending-refund-allowed', consent);
  store.confirmPayment('pending-refund-allowed-pay', allowed.id, allowed.totalAmount, '{}');
  assert.equal(Date.parse(store.listSubscriptions('alice')[0].endsAt) - Date.parse(original.endsAt), 30 * day);
});

test('audit trail is immutable and financial reporting excludes unpaid or cancelled orders', t => {
  const { db, store, product, purchase } = fixture(t); const p = product(); store.addInventory(p.id, ['audit-a', 'audit-b']); const cancelled = purchase(p.id); store.cancelOrder(cancelled.id, 'alice'); purchase(p.id, 'alice', 'audit-unpaid');
  assert.equal(store.dashboard().grossRevenue, 0); assert.equal(store.dashboard().netRevenue, 0);
  assert.throws(() => db.exec("UPDATE commerce_audit SET details='tampered'"), /immutable/);
  assert.throws(() => db.exec('DELETE FROM commerce_audit'), /immutable/);
  assert.ok(store.listAudit().every(entry => !JSON.stringify(entry).includes('audit-a') && !JSON.stringify(entry).includes('audit-b')));
  assert.equal(store.listAudit(1, 1).length, 1); assert.equal(store.listAudit(2, 1).length, 1); assert.equal(store.listAudit(Number.MAX_SAFE_INTEGER).length, 0);
});

test('two payment workers cannot reuse one transaction ID for different orders or double-sell stock', async t => {
  const { db, store, product, purchase, path } = fileFixture(t); const p = product('payment-race'); store.addInventory(p.id, ['race-account-a', 'race-account-b']);
  const alice = purchase(p.id); const bob = purchase(p.id, 'bob');
  const results = await Promise.all([alice, bob].map(order => operationWorker({ path, operation: 'payment', orderId: order.id, amount: order.totalAmount, transactionId: 'same-global-transaction' })));
  assert.equal(results.filter(result => result.result === 'confirmed').length, 1); assert.equal(results.filter(result => result.result === 'duplicate').length, 1);
  assert.equal((db.prepare('SELECT count(*) AS count FROM commerce_payments').get() as { count: number }).count, 1);
  assert.equal(store.getProduct(p.id)?.soldCount, 1); assert.equal(store.getProduct(p.id)?.reservedCount, 1); assert.equal(store.dashboard().grossRevenue, p.price);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('payment racing cancellation ends either paid with sold stock or cancelled with no payment', async t => {
  const { db, store, product, purchase, path } = fileFixture(t); const p = product('cancel-payment-race'); store.addInventory(p.id, ['cancel-race-account']); const order = purchase(p.id);
  await Promise.all([
    operationWorker({ path, operation: 'payment', orderId: order.id, amount: order.totalAmount, transactionId: 'cancel-race-transaction' }),
    operationWorker({ path, operation: 'cancel', orderId: order.id, userId: 'alice' }),
  ]);
  const final = store.getOrder(order.id, 'alice')!; const stock = store.getProduct(p.id)!;
  if (final.status === 'cancelled') { assert.equal(final.paymentStatus, 'pending'); assert.equal(stock.availableCount, 1); assert.equal(stock.soldCount, 0); assert.equal(store.dashboard().grossRevenue, 0); }
  else { assert.equal(final.status, 'fulfilled'); assert.equal(final.paymentStatus, 'confirmed'); assert.equal(stock.availableCount, 0); assert.equal(stock.soldCount, 1); assert.equal(store.dashboard().grossRevenue, p.price); }
  assert.equal(stock.reservedCount, 0); assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('version-one subscription periods migrate with exact chronological gap and renewal dates', t => {
  const { db, store, product, purchase, advance } = fixture(t); const p = product('migration-subscription', 'subscription'); store.addInventory(p.id, ['migration-service-credential']);
  const original = purchase(p.id); store.confirmPayment('migration-base-payment', original.id, original.totalAmount, '{}'); const sub = store.listSubscriptions('alice')[0]; advance(45 * day);
  const renewal = store.renewSubscription(sub.id, 'alice', 'migration-renewal', consent); store.confirmPayment('migration-renewal-payment', renewal.id, renewal.totalAmount, '{}');
  db.exec('ALTER TABLE commerce_subscription_periods RENAME TO commerce_subscription_periods_saved');
  db.exec('CREATE TABLE commerce_subscription_periods (itemId TEXT PRIMARY KEY REFERENCES commerce_order_items(id),subscriptionId TEXT NOT NULL REFERENCES commerce_subscriptions(id),durationDays INTEGER NOT NULL,revoked INTEGER NOT NULL DEFAULT 0) STRICT');
  db.exec('INSERT INTO commerce_subscription_periods (itemId,subscriptionId,durationDays,revoked) SELECT itemId,subscriptionId,durationDays,revoked FROM commerce_subscription_periods_saved');
  db.exec('DROP TABLE commerce_subscription_periods_saved'); db.exec('DELETE FROM commerce_schema_migrations WHERE version=2');
  createCommerceStore(db, () => Date.parse('2026-11-18T12:00:00.000Z') + 45 * day);
  const basePeriod = db.prepare('SELECT startsAt,endsAt FROM commerce_subscription_periods WHERE itemId=?').get(original.items[0].id) as { startsAt: string; endsAt: string };
  const renewalPeriod = db.prepare('SELECT startsAt,endsAt FROM commerce_subscription_periods WHERE itemId=?').get(renewal.items[0].id) as { startsAt: string; endsAt: string };
  assert.equal(basePeriod.startsAt, sub.startsAt); assert.equal(basePeriod.endsAt, sub.endsAt);
  assert.equal(Date.parse(renewalPeriod.startsAt) - Date.parse(sub.startsAt), 45 * day); assert.equal(Date.parse(renewalPeriod.endsAt) - Date.parse(sub.startsAt), 75 * day);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('real application factory upgrades old users before attaching commerce foreign keys', t => {
  process.env.SESSION_SECRET = secret;
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  db.exec('CREATE TABLE users (id TEXT PRIMARY KEY,name TEXT NOT NULL,phone TEXT NOT NULL UNIQUE,passwordHash TEXT NOT NULL,createdAt TEXT NOT NULL) STRICT');
  db.prepare('INSERT INTO users VALUES (?,?,?,?,?)').run('old-user', 'Legacy fixture', '0900000000', 'fixture-password-hash', '2026-01-01T00:00:00.000Z');
  const app = createStore(db); const p = app.commerce.saveProduct({ slug: 'legacy-user-product', name: 'Legacy migration', kind: 'digital', fulfillment: 'instant', price: 10_000, durationDays: 0, warrantyDays: 7, active: true });
  app.commerce.addInventory(p.id, ['legacy-user-safe-credentials']); app.commerce.setCartItem('old-user', p.id, 1); const order = app.commerce.checkout('old-user', 'legacy-migration-checkout', consent);
  assert.equal(app.confirmIncomingPayment('legacy-migration-payment', order.transferCode, order.totalAmount, '{}'), 'confirmed');
  assert.deepEqual(app.commerce.getOrder(order.id, 'old-user')?.items[0].deliveries, ['legacy-user-safe-credentials']);
  assert.equal((db.prepare('SELECT email FROM users WHERE id=?').get('old-user') as { email: string }).email, '');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('a newer schema is refused atomically rather than silently downgraded', t => {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close()); db.exec('CREATE TABLE users (id TEXT PRIMARY KEY) STRICT');
  db.exec('CREATE TABLE commerce_schema_migrations (version INTEGER PRIMARY KEY,appliedAt TEXT NOT NULL) STRICT'); db.prepare('INSERT INTO commerce_schema_migrations VALUES (?,?)').run(999, 'future-version');
  throwsStatus(() => createCommerceStore(db), 503);
  assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name='commerce_products'").get(), undefined);
  assert.equal((db.prepare('SELECT max(version) AS version FROM commerce_schema_migrations').get() as { version: number }).version, 999);
  assert.equal((db.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check, 'ok');
});

test('two refund workers record the same external reference once without over-refunding', async t => {
  const { db, store, product, purchase, path } = fileFixture(t); const p = product('concurrent-refund'); store.addInventory(p.id, ['refund-race-account']); const order = purchase(p.id);
  store.confirmPayment('refund-race-payment', order.id, order.totalAmount, '{}'); const claim = store.createClaim('alice', order.id, { itemId: order.items[0].id, kind: 'refund', reason: 'Concurrent reconciliation fixture' }); store.resolveClaim(claim.id, { action: 'approve_refund', note: '' });
  const args = { path, operation: 'refund', claimId: claim.id, amount: order.totalAmount, reference: 'single-external-simulated-refund' };
  const results = await Promise.all([operationWorker(args), operationWorker(args)]); assert.ok(results.every(result => result.result === 'refunded'));
  assert.equal((db.prepare('SELECT count(*) AS count FROM commerce_refunds').get() as { count: number }).count, 1); assert.equal(store.dashboard().refundedAmount, order.totalAmount); assert.equal(store.dashboard().netRevenue, 0);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('approved refunds block undelivered manual content and subscription activation atomically', t => {
  const { db, store, product, purchase } = fixture(t);
  for (const kind of ['digital', 'subscription'] as const) {
    const p = product('approved-before-delivery-' + kind, kind, 'manual'); store.addInventory(p.id, ['SYNTHETIC-CAPACITY-' + kind]);
    const order = purchase(p.id, 'alice', 'approved-before-delivery-' + kind); store.confirmPayment('approved-before-delivery-pay-' + kind, order.id, order.totalAmount, '{}');
    const claim = store.createClaim('alice', order.id, { itemId: order.items[0].id, kind: 'refund', reason: 'Cancel before any content is delivered' });
    store.resolveClaim(claim.id, { action: 'approve_refund', note: 'Synthetic approval before delivery' });
    const before = db.prepare('SELECT status,encrypted,digest FROM commerce_inventory WHERE itemId=?').get(order.items[0].id);
    const auditCount = db.prepare('SELECT count(*) AS total FROM commerce_audit').get();
    throwsStatus(() => store.fulfillOrder(order.id, [{ itemId: order.items[0].id, payloads: ['SYNTHETIC-FINAL-' + kind] }]), 409);
    throwsStatus(() => store.fulfillOrder(order.id), 409);
    assert.deepEqual(db.prepare('SELECT status,encrypted,digest FROM commerce_inventory WHERE itemId=?').get(order.items[0].id), before);
    assert.deepEqual(db.prepare('SELECT count(*) AS total FROM commerce_audit').get(), auditCount);
    assert.equal(store.getOrder(order.id, 'alice')?.status, 'paid');
    assert.equal(store.getOrder(order.id, 'alice')?.items[0].deliveredAt, null);
    assert.deepEqual(store.getOrder(order.id, 'alice')?.items[0].deliveries, []);
    assert.equal(store.listClaims('alice').find(value => value.id === claim.id)?.status, 'refund_approved');
  }
  assert.equal(store.listSubscriptions('alice').length, 0);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('mixed manual orders deliver remaining items only after the approved refund is reconciled', t => {
  const { db, store, product } = fixture(t); const first = product('mixed-refund-first', 'digital', 'manual'); const second = product('mixed-refund-second', 'digital', 'manual');
  store.addInventory(first.id, ['SYNTHETIC-FIRST-CAPACITY']); store.addInventory(second.id, ['SYNTHETIC-SECOND-CAPACITY']);
  store.setCartItem('alice', first.id, 1); store.setCartItem('alice', second.id, 1); const order = store.checkout('alice', 'mixed-refund-order', consent);
  store.confirmPayment('mixed-refund-order-pay', order.id, order.totalAmount, '{}'); const refundedItem = order.items.find(item => item.productId === first.id)!; const remaining = order.items.find(item => item.productId === second.id)!;
  const claim = store.createClaim('alice', order.id, { itemId: refundedItem.id, kind: 'refund', reason: 'Cancel only the first undelivered item' }); store.resolveClaim(claim.id, { action: 'approve_refund', note: '' });
  const payloads = [{ itemId: remaining.id, payloads: ['SYNTHETIC-REMAINING-CONTENT'] }];
  throwsStatus(() => store.fulfillOrder(order.id, payloads), 409);
  store.recordRefund(claim.id, { reference: 'mixed-refund-first-part', amount: 10_000 }); throwsStatus(() => store.fulfillOrder(order.id, payloads), 409);
  store.recordRefund(claim.id, { reference: 'mixed-refund-final-part', amount: refundedItem.totalAmount - 10_000 });
  const fulfilled = store.fulfillOrder(order.id, payloads); assert.equal(fulfilled.status, 'fulfilled'); assert.equal(fulfilled.paymentStatus, 'partially_refunded');
  assert.deepEqual(fulfilled.items.find(item => item.id === refundedItem.id)?.deliveries, []); assert.deepEqual(fulfilled.items.find(item => item.id === remaining.id)?.deliveries, ['SYNTHETIC-REMAINING-CONTENT']);
  assert.equal((db.prepare('SELECT status FROM commerce_inventory WHERE itemId=?').get(refundedItem.id) as { status: string }).status, 'retired');
  assert.equal(store.dashboard().refundedAmount, refundedItem.totalAmount); assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('concurrent refund approval and fulfillment never deliver after approval commits', async t => {
  const { db, store, product, purchase, path } = fileFixture(t); const p = product('approval-fulfillment-race', 'digital', 'manual'); store.addInventory(p.id, ['SYNTHETIC-RACE-CAPACITY']); const order = purchase(p.id);
  store.confirmPayment('approval-fulfillment-race-pay', order.id, order.totalAmount, '{}'); const claim = store.createClaim('alice', order.id, { itemId: order.items[0].id, kind: 'refund', reason: 'Race with fulfillment' });
  const [approval, fulfillment] = await Promise.all([operationWorker({ path, operation: 'approve-refund', claimId: claim.id }), operationWorker({ path, operation: 'fulfill', orderId: order.id, deliveries: [{ itemId: order.items[0].id, payloads: ['SYNTHETIC-RACE-DELIVERY'] }] })]);
  assert.equal(approval.result, 'refund_approved');
  if (fulfillment.ok) {
    const events = db.prepare("SELECT action FROM commerce_audit WHERE (action='item.delivered' AND targetId=?) OR (action='claim.approve_refund' AND targetId=?) ORDER BY rowid").all(order.items[0].id, claim.id) as { action: string }[];
    assert.deepEqual(events.map(event => event.action), ['item.delivered', 'claim.approve_refund']);
  } else { assert.equal(fulfillment.status, 409); assert.deepEqual(store.getOrder(order.id, 'alice')?.items[0].deliveries, []); }
  assert.equal(store.listClaims('alice')[0].status, 'refund_approved'); assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});
