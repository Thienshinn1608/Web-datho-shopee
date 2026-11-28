import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createCommerceStore } from '../../lib/commerce/store.ts';
import { createStore } from '../../lib/storage/db.ts';
import { commerceTermsVersion } from '../../lib/commerce/policies.ts';
import { privacyNoticeVersion } from '../../lib/privacy/privacy.ts';

process.env.SESSION_SECRET = 'synthetic-user-migration-regression-secret-at-least-32-characters';
process.env.PAYMENT_SANDBOX = 'true';
const consent = JSON.stringify({ privacy: privacyNoticeVersion, terms: commerceTermsVersion });
const userId = 'synthetic-legacy-owner';
function fixture(t: TestContext, duplicateEmail = false) {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  db.exec(duplicateEmail
    ? "CREATE TABLE users (id TEXT PRIMARY KEY,name TEXT NOT NULL,email TEXT NOT NULL DEFAULT '',phone TEXT NOT NULL UNIQUE,passwordHash TEXT NOT NULL,createdAt TEXT NOT NULL) STRICT"
    : 'CREATE TABLE users (id TEXT PRIMARY KEY,name TEXT NOT NULL,phone TEXT NOT NULL UNIQUE,passwordHash TEXT NOT NULL,createdAt TEXT NOT NULL) STRICT');
  const insert = db.prepare('INSERT INTO users (id,name,phone,passwordHash,createdAt) VALUES (?,?,?,?,?)');
  insert.run(userId, 'Synthetic legacy owner', '0900000000', 'synthetic-hash', '2026-01-01T00:00:00.000Z');
  if (duplicateEmail) {
    insert.run('synthetic-other-owner', 'Synthetic other owner', '0900000001', 'synthetic-hash', '2026-01-01T00:00:00.000Z');
    db.prepare('UPDATE users SET email=?').run('duplicate@example.test');
  }
  const store = createCommerceStore(db);
  const product = store.saveProduct({ slug: 'synthetic-existing-subscription', name: 'Synthetic existing subscription', description: 'Synthetic migration fixture only', kind: 'subscription', fulfillment: 'instant', price: 10_000, durationDays: 30, warrantyDays: 7, active: true });
  store.addInventory(product.id, ['SYNTHETIC_SOLD_PAYLOAD']);
  store.setCartItem(userId, product.id, 1);
  const order = store.checkout(userId, 'synthetic-existing-commerce-checkout', consent);
  store.confirmPayment('synthetic-existing-commerce-payment', order.id, order.totalAmount, '{}');
  store.addInventory(product.id, ['SYNTHETIC_FRESH_PAYLOAD']);
  const subscription = store.listSubscriptions(userId)[0];
  const claim = store.createClaim(userId, order.id, { itemId: order.items[0].id, kind: 'warranty', reason: 'Synthetic pre-existing warranty' });
  store.setCartItem(userId, product.id, 1);
  return { db, store, product, order, subscription, claim };
}
function ownerSnapshot(db: DatabaseSync) {
  return {
    orders: db.prepare('SELECT id,userId,paymentStatus FROM commerce_orders ORDER BY id').all(),
    subscriptions: db.prepare('SELECT id,userId,endsAt FROM commerce_subscriptions ORDER BY id').all(),
    claims: db.prepare('SELECT id,userId,status FROM commerce_claims ORDER BY id').all(),
    cart: db.prepare('SELECT userId,productId,quantity FROM commerce_cart_items ORDER BY userId,productId').all(),
  };
}
function originalUsersSchema(db: DatabaseSync) {
  const columns = db.prepare('PRAGMA table_info(users)').all() as { name: string; notnull: number }[];
  return columns.find(column => column.name === 'phone')!.notnull === 1;
}

test('legacy users rebuild preserves existing paid commerce ownership, subscriptions, claims and carts on every rerun', t => {
  const { db, order, subscription, claim } = fixture(t);
  const before = ownerSnapshot(db);
  const app = createStore(db); createStore(db); createStore(db);
  assert.deepEqual(ownerSnapshot(db), before);
  assert.equal(app.getCustomer(userId)!.phone, '0900000000'); assert.equal(app.getCustomer(userId)!.email, '');
  assert.deepEqual(app.commerce.getOrder(order.id, userId)!.items[0].deliveries, ['SYNTHETIC_SOLD_PAYLOAD']);
  assert.equal(app.commerce.listSubscriptions(userId)[0].id, subscription.id);
  assert.equal(app.commerce.listClaims(userId)[0].id, claim.id); assert.equal(app.commerce.getCart(userId).items[0].quantity, 1);
  assert.equal(originalUsersSchema(db), false); assert.equal(db.prepare('PRAGMA foreign_keys').get()!.foreign_keys, 1);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(db.prepare('PRAGMA integrity_check').get()!.integrity_check, 'ok');
});

test('a conflicting old email index rolls back the users rebuild and all commerce ownership without disabling constraints', t => {
  const { db } = fixture(t, true); const before = ownerSnapshot(db);
  assert.throws(() => createStore(db), /UNIQUE/);
  assert.equal(originalUsersSchema(db), true); assert.deepEqual(ownerSnapshot(db), before);
  assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name='users_migrating'").get(), undefined);
  assert.equal(db.prepare('PRAGMA foreign_keys').get()!.foreign_keys, 1);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  db.prepare("UPDATE users SET email='other@example.test' WHERE id='synthetic-other-owner'").run();
  const app = createStore(db); assert.deepEqual(ownerSnapshot(db), before);
  assert.equal(app.getCustomer(userId)!.email, 'duplicate@example.test');
});

test('pre-existing foreign-key corruption fails the users rebuild closed with original ownership and schema intact', t => {
  const { db, product } = fixture(t);
  db.exec('PRAGMA foreign_keys=OFF');
  db.prepare('INSERT INTO commerce_cart_items VALUES (?,?,1)').run('missing-synthetic-user', product.id);
  db.exec('PRAGMA foreign_keys=ON'); const before = ownerSnapshot(db);
  assert.throws(() => createStore(db), /foreign.key/i);
  assert.equal(originalUsersSchema(db), true); assert.deepEqual(ownerSnapshot(db), before);
  assert.equal(db.prepare('PRAGMA foreign_keys').get()!.foreign_keys, 1);
  assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name='users_migrating'").get(), undefined);
  db.prepare('DELETE FROM commerce_cart_items WHERE userId=?').run('missing-synthetic-user');
  createStore(db); assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('users rebuild refuses an enclosing transaction instead of allowing SQLite to ignore foreign-key toggles', t => {
  const { db } = fixture(t); const before = ownerSnapshot(db);
  db.exec('BEGIN IMMEDIATE');
  try {
    assert.throws(() => createStore(db), /outside.*transaction/i);
    assert.deepEqual(ownerSnapshot(db), before); assert.equal(originalUsersSchema(db), true);
  } finally { db.exec('ROLLBACK'); }
  assert.equal(db.prepare('PRAGMA foreign_keys').get()!.foreign_keys, 1);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});
