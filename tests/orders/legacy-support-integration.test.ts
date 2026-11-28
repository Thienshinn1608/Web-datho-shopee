import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createStore } from '../../lib/storage/db.ts';
import type { RequestInput } from '../../lib/orders/requests.ts';
import type { ShipmentStatus } from '../../lib/orders/shipping.ts';

process.env.PAYMENT_SANDBOX = 'true';
process.env.SESSION_SECRET = 'synthetic-support-integration-secret-at-least-32-characters';
const physical: RequestInput = { type: 'order', quantity: 1, name: 'Synthetic Customer', phone: '0900000000', email: '', address: 'Synthetic fixture only', note: '', productUrl: 'https://shopee.vn/synthetic-support', productDetails: '', voucher: '40', warranty: true };
function fixture(t: TestContext) {
  const db = new DatabaseSync(':memory:'); const store = createStore(db); t.after(() => db.close());
  const user = store.createCustomer('Synthetic', '0900000000', 'synthetic-hash');
  store.setVoucherInventory('40', 5);
  const request = store.createRequest(physical, user.id);
  store.confirmSePayPayment('synthetic-support-' + request.id, request.id, request.feeAmount, '{}');
  return { db, store, user, request };
}
type Store = ReturnType<typeof createStore>;
function approve(store: Store, userId: string, requestId: string, amount: number) {
  const selected = store.legacySupport.createClaim(userId, requestId, { kind: 'refund', reason: 'Synthetic fee review request' });
  return store.legacySupport.resolveClaim(selected.id, { action: 'approve_refund', note: 'Synthetic manual review', amount, expectedVersion: selected.version });
}
function move(store: Store, id: string, status: ShipmentStatus) {
  return store.updateShipment(id, { status, carrier: status === 'preparing' ? '' : 'Synthetic Carrier', trackingNumber: status === 'preparing' ? '' : 'SYNTHETIC_SUPPORT', expectedVersion: store.getShipment(id)?.version ?? 0 })!;
}

test('legacy refund approval blocks new physical fulfillment without changing owned reservations', t => {
  const { db, store, user, request } = fixture(t);
  const selected = approve(store, user.id, request.id, request.feeAmount);
  assert.throws(() => store.updateRequest(request.id, 'completed', ''), /hoàn/);
  assert.throws(() => move(store, request.id, 'preparing'), /hoàn/);
  assert.equal(store.getShipment(request.id), null);
  assert.equal(store.getRequest(request.id)!.status, 'new');
  assert.equal(store.getVoucherInventory()[0].reservedCount, 1);
  assert.equal(db.prepare('SELECT state FROM request_reservations WHERE requestId=?').get(request.id)!.state, 'reserved');
  assert.equal(selected.refundedAmount, 0);
});

test('full undelivered service-fee refund cancels and releases only its own voucher hold exactly once', t => {
  const { db, store, user, request } = fixture(t);
  const other = store.createRequest(physical, user.id);
  const selected = approve(store, user.id, request.id, request.feeAmount);
  const input = { reference: 'synthetic-full-fee', amount: request.feeAmount, expectedVersion: selected.version };
  const refunded = store.legacySupport.recordRefund(selected.id, input);
  assert.equal(refunded.status, 'refunded');
  assert.equal(store.getRequest(request.id)!.status, 'cancelled');
  assert.equal(store.getRequest(request.id)!.paymentStatus, 'confirmed');
  for (let n = 0; n < 2; n++) assert.deepEqual(store.legacySupport.recordRefund(selected.id, input), refunded);
  assert.equal(db.prepare('SELECT state FROM request_reservations WHERE requestId=?').get(request.id)!.state, 'released');
  assert.equal(db.prepare('SELECT state FROM request_reservations WHERE requestId=?').get(other.id)!.state, 'reserved');
  assert.deepEqual({ stock: store.getVoucherInventory()[0].stockCount, held: store.getVoucherInventory()[0].reservedCount }, { stock: 5, held: 1 });
  assert.equal(db.prepare('SELECT count(*) AS n FROM legacy_support_refunds').get()!.n, 1);
  assert.equal(store.updateRequest(request.id, 'cancelled', 'Synthetic reconciliation note')!.status, 'cancelled');
});

test('refund approval stops a prepared shipment but recorded refund preserves its existing timeline', t => {
  const { store, user, request } = fixture(t); move(store, request.id, 'preparing');
  const selected = approve(store, user.id, request.id, request.feeAmount);
  assert.throws(() => move(store, request.id, 'shipped'), /hoàn/);
  store.legacySupport.recordRefund(selected.id, { reference: 'synthetic-prepared-refund', amount: request.feeAmount, expectedVersion: selected.version });
  assert.equal(store.getShipment(request.id)!.status, 'preparing');
  assert.equal(store.getShipment(request.id)!.events.length, 1);
  assert.equal(store.getRequest(request.id)!.status, 'cancelled');
  assert.equal(store.getVoucherInventory()[0].reservedCount, 0);
});

test('refunded in-flight physical requests keep shipment facts and consume rather than restock vouchers', t => {
  const { db, store, user, request } = fixture(t); move(store, request.id, 'preparing'); move(store, request.id, 'shipped');
  const selected = approve(store, user.id, request.id, request.feeAmount);
  store.legacySupport.recordRefund(selected.id, { reference: 'synthetic-inflight-refund', amount: request.feeAmount, expectedVersion: selected.version });
  assert.equal(store.getRequest(request.id)!.status, 'processing');
  assert.equal(store.getVoucherInventory()[0].reservedCount, 1);
  move(store, request.id, 'delivered'); move(store, request.id, 'returned');
  assert.equal(store.getRequest(request.id)!.status, 'completed');
  assert.deepEqual({ stock: store.getVoucherInventory()[0].stockCount, held: store.getVoucherInventory()[0].reservedCount }, { stock: 4, held: 0 });
  assert.equal(db.prepare('SELECT state FROM request_reservations WHERE requestId=?').get(request.id)!.state, 'consumed');
  assert.equal(store.getShipment(request.id)!.events.length, 4);
});

test('account fee refund blocks both manual writers, revokes reads and never recycles exposed reserved credentials', t => {
  const { db, store, user } = fixture(t);
  const credential = { email: 'support-account@example.test', password: 'SYNTHETIC-SUPPORT-ACCOUNT' };
  store.addAccountInventory('phone_only', [credential]);
  const request = store.createRequest({ ...physical, type: 'account', accountPlan: 'phone_only' }, user.id);
  store.updateRequest(request.id, 'processing', '', 'confirmed');
  store.saveDeliveredAccounts(request.id, [credential]);
  const selected = approve(store, user.id, request.id, request.feeAmount);
  assert.deepEqual(store.getDeliveredAccounts(request.id), [credential]);
  assert.throws(() => store.saveDeliveredAccounts(request.id, [credential]), /hoàn/);
  assert.throws(() => store.updateRequest(request.id, 'processing', '', undefined, [credential]), /hoàn/);
  assert.throws(() => store.updateRequest(request.id, 'completed', ''), /hoàn/);
  store.legacySupport.recordRefund(selected.id, { reference: 'synthetic-account-fee', amount: request.feeAmount, expectedVersion: selected.version });
  assert.equal(store.getDeliveredAccounts(request.id), null);
  assert.equal(store.lookupDeliveredAccounts(request.id, '', user.id), null);
  assert.equal(db.prepare('SELECT status FROM account_inventory WHERE requestId=?').get(request.id)!.status, 'retired');
  assert.throws(() => store.addAccountInventory('email_phone_voucher', [credential]));
});

test('partial actual refund revokes completed account credential views while preserving confirmed payment facts', t => {
  const { store, user } = fixture(t);
  const credential = { email: 'completed-support@example.test', password: 'SYNTHETIC-COMPLETED-SUPPORT' };
  store.addAccountInventory('phone_only', [credential]);
  const request = store.createRequest({ ...physical, type: 'account', accountPlan: 'phone_only' }, user.id);
  store.confirmSePayPayment('synthetic-completed-payment', request.id, request.feeAmount, '{}');
  const selected = approve(store, user.id, request.id, Math.floor(request.feeAmount / 2));
  assert.deepEqual(store.lookupDeliveredAccounts(request.id, '', user.id), [credential]);
  store.legacySupport.recordRefund(selected.id, { reference: 'synthetic-partial-account-fee', amount: selected.approvedAmount, expectedVersion: selected.version });
  assert.equal(store.getDeliveredAccounts(request.id), null);
  assert.equal(store.lookupDeliveredAccounts(request.id, '', user.id), null);
  assert.equal(store.getRequest(request.id)!.paymentStatus, 'confirmed');
  assert.equal(store.getRequest(request.id)!.status, 'completed');
});

test('active legacy support blocks both privacy scopes and closed case erasure preserves only accounting facts', t => {
  const { db, store, user, request } = fixture(t); store.updateRequest(request.id, 'completed', '');
  const selected = store.legacySupport.createClaim(user.id, request.id, { kind: 'warranty', reason: 'Synthetic private customer reason' });
  const perRequest = store.createPrivacyRequest({ type: 'deletion', requestId: request.id, phone: user.phone!, message: 'Synthetic scoped deletion' });
  const account = store.createPrivacyRequest({ type: 'deletion', userId: user.id, phone: user.phone!, message: 'Synthetic account deletion' });
  assert.throws(() => store.updatePrivacyRequest(perRequest.id, 'completed', '', true), /đang xử lý/);
  assert.throws(() => store.updatePrivacyRequest(account.id, 'completed', '', true), /đang xử lý/);
  store.legacySupport.resolveClaim(selected.id, { action: 'resolve', note: 'Synthetic private reviewer note', expectedVersion: selected.version });
  store.updatePrivacyRequest(perRequest.id, 'completed', '', true);
  const closed = store.legacySupport.listClaims(request.id)[0];
  assert.equal(closed.userId, null); assert.equal(closed.reason, ''); assert.equal(closed.note, '');
  assert.equal(store.getRequest(request.id)!.userId, null);
  assert.throws(() => store.legacySupport.createClaim(user.id, request.id, { kind: 'refund', reason: 'Synthetic erased owner attempt' }));
  assert.equal(db.prepare('SELECT count(*) AS n FROM legacy_support_audit').get()!.n, 2);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(db.prepare('PRAGMA integrity_check').get()!.integrity_check, 'ok');
});
