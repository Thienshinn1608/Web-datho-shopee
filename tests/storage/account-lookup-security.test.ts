import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createStore } from '../../lib/storage/db.ts';

process.env.SESSION_SECRET = 'lookup-security-fixture-at-least-32-characters';
process.env.PAYMENT_SANDBOX = 'true';
const input = { type: 'account' as const, accountPlan: 'phone_only' as const, quantity: 1, name: 'Synthetic fixture', phone: '0900000000', email: '', address: '', note: '', productUrl: '', productDetails: '', voucher: '', warranty: false };
const credentials = [{ email: 'lookup@example.test', password: 'synthetic-only-secret' }];
const fixture = () => { const db = new DatabaseSync(':memory:'); return { db, store: createStore(db) }; };

test('linked delivered accounts require the authenticated owner even when the phone is known', t => {
  const { db, store } = fixture(); t.after(() => db.close());
  const owner = store.createCustomer('Owner', input.phone, 'hash');
  const other = store.createCustomer('Other', '0911111111', 'other-hash');
  const order = store.createRequest(input, owner.id);
  store.updateRequest(order.id, 'completed', '', 'confirmed', credentials);
  assert.equal(store.lookupDeliveredAccounts(order.id, input.phone), null);
  assert.equal(store.lookupDeliveredAccounts(order.id, input.phone, other.id), null);
  assert.deepEqual(store.lookupDeliveredAccounts(order.id, input.phone, owner.id), credentials);
});

test('email-only owners can read their linked account while anonymous empty-phone lookup and claim fail', t => {
  const { db, store } = fixture(); t.after(() => db.close());
  const owner = store.createCustomer('Email-only owner', '', 'hash');
  const linked = store.createRequest({ ...input, phone: '' }, owner.id);
  const guest = store.createRequest({ ...input, phone: '' });
  store.updateRequest(linked.id, 'completed', '', 'confirmed', credentials);
  store.updateRequest(guest.id, 'completed', '', 'confirmed', [{ email: 'lookup-guest@example.test', password: 'synthetic-distinct-guest-secret' }]);
  assert.equal(store.lookupDeliveredAccounts(linked.id, ''), null);
  assert.deepEqual(store.lookupDeliveredAccounts(linked.id, '', owner.id), credentials);
  assert.equal(store.lookupDeliveredAccounts(guest.id, ''), null);
  assert.equal(store.lookupDeliveredAccounts(guest.id, '', owner.id), null);
  assert.equal(store.claimRequest(guest.id, owner.id), false);
  assert.equal(store.getRequest(guest.id)!.userId, null);
});

test('historical guest delivery still requires a nonempty exact phone', t => {
  const { db, store } = fixture(); t.after(() => db.close());
  const order = store.createRequest(input);
  store.updateRequest(order.id, 'completed', '', 'confirmed', credentials);
  assert.equal(store.lookupDeliveredAccounts(order.id, ''), null);
  assert.equal(store.lookupDeliveredAccounts(order.id, '   '), null);
  assert.equal(store.lookupDeliveredAccounts(order.id, '0911111111'), null);
  assert.deepEqual(store.lookupDeliveredAccounts(order.id, input.phone), credentials);
});

test('historical unpaid positive-fee credentials are withheld from generic and owner lookup readers', t => {
  const { db, store } = fixture(); t.after(() => db.close());
  const owner = store.createCustomer('Owner', input.phone, 'hash');
  const order = store.createRequest(input, owner.id);
  store.updateRequest(order.id, 'completed', '', 'confirmed', credentials);
  // Simulate malformed credentials retained by an older application version.
  db.prepare("UPDATE requests SET paymentStatus='pending' WHERE id=?").run(order.id);
  assert.equal(store.getDeliveredAccounts(order.id), null);
  assert.equal(store.lookupDeliveredAccounts(order.id, input.phone, owner.id), null);
});
