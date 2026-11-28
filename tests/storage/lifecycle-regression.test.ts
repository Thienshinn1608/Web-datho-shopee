import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createStore } from '../../lib/storage/db.ts';
import { privacyNoticeVersion } from '../../lib/privacy/privacy.ts';
import { commerceTermsVersion } from '../../lib/commerce/policies.ts';

process.env.SESSION_SECRET = 'legacy-lifecycle-fixture-secret-at-least-32-characters';
process.env.PAYMENT_SANDBOX = 'true';
const orderInput = { type: 'order' as const, quantity: 1, name: 'Fixture', phone: '0900000000', email: '', address: 'Test', note: '', productUrl: 'https://shopee.vn/test', productDetails: '', voucher: '40', warranty: false };
const accountInput = { ...orderInput, type: 'account' as const, accountPlan: 'phone_only' as const, voucher: '' };
const credentials = [{ email: 'synthetic@example.test', password: 'not-a-real-password' }];
function fixture() { const db = new DatabaseSync(':memory:'); return { db, store: createStore(db) }; }

test('an old untracked voucher cannot release another request reservation', t => {
  const { db, store } = fixture(); t.after(() => db.close());
  const old = store.createRequest(orderInput);
  store.setVoucherInventory('40', 1);
  const held = store.createRequest(orderInput);
  store.updateRequest(old.id, 'cancelled', '');
  assert.equal(store.getVoucherInventory().find(v => v.voucher === '40')!.reservedCount, 1);
  assert.throws(() => store.createRequest(orderInput), /hết mã/);
  store.updateRequest(held.id, 'cancelled', '');
  store.updateRequest(held.id, 'cancelled', 'same state');
  assert.equal(store.getVoucherInventory().find(v => v.voucher === '40')!.availableCount, 1);
  assert.throws(() => store.updateRequest(held.id, 'new', ''), /kết thúc/);
});
test('completion consumes the owned voucher once and payment cannot regress', t => {
  const { db, store } = fixture(); t.after(() => db.close());
  store.setVoucherInventory('40', 2); const held = store.createRequest(orderInput);
  store.updateRequest(held.id, 'completed', '', 'confirmed');
  store.updateRequest(held.id, 'completed', 'repeat');
  const stock = store.getVoucherInventory().find(v => v.voucher === '40')!;
  assert.equal(stock.stockCount, 1); assert.equal(stock.reservedCount, 0);
  assert.throws(() => store.updateRequest(held.id, 'completed', '', 'pending'), /đảo ngược/);
  assert.throws(() => store.updateRequest(held.id, 'cancelled', ''), /kết thúc/);
});
test('unpaid legacy holds expire and reject late payment without leaking stock', t => {
  const { db, store } = fixture(); t.after(() => db.close());
  store.addAccountInventory('phone_only', credentials); const held = store.createRequest(accountInput);
  db.prepare('UPDATE request_reservations SET expiresAt=? WHERE requestId=?').run('2000-01-01', held.id);
  assert.equal(store.expireReservations(), 1); assert.equal(store.expireReservations(), 0);
  assert.equal(store.getRequest(held.id)!.status, 'cancelled');
  assert.equal(store.confirmSePayPayment('late-test', held.id, held.feeAmount, '{}'), 'ignored');
  assert.equal(store.getAccountInventory().find(v => v.value === 'phone_only')!.availableCount, 1);
  assert.equal(store.getDeliveredAccounts(held.id), null);
});
test('a completed request cannot reopen or consume an independent voucher hold on a repeated completion', t => {
  const { db, store } = fixture(); t.after(() => db.close());
  store.setVoucherInventory('40', 3);
  const completed = store.createRequest(orderInput); const independent = store.createRequest(orderInput);
  store.updateRequest(completed.id, 'completed', '', 'confirmed');
  assert.throws(() => store.updateRequest(completed.id, 'new', 'attempted reopen'), /kết thúc/);
  store.updateRequest(completed.id, 'completed', 'repeat after rejected reopen');
  assert.deepEqual({ ...db.prepare('SELECT stockCount,reservedCount FROM voucher_inventory WHERE voucher=?').get('40')! }, { stockCount: 2, reservedCount: 1 });
  assert.equal(db.prepare('SELECT state FROM request_reservations WHERE requestId=?').get(independent.id)!.state, 'reserved');
  store.updateRequest(independent.id, 'completed', '', 'confirmed');
  store.updateRequest(completed.id, 'completed', 'another repeat');
  assert.deepEqual({ ...db.prepare('SELECT stockCount,reservedCount FROM voucher_inventory WHERE voucher=?').get('40')! }, { stockCount: 1, reservedCount: 0 });
});
test('confirmed holds survive unpaid expiry and no second transaction redelivers', t => {
  const { db, store } = fixture(); t.after(() => db.close());
  store.setVoucherInventory('40', 1); const held = store.createRequest(orderInput);
  assert.equal(store.confirmSePayPayment('confirmed-test', held.id, held.feeAmount, '{}'), 'confirmed');
  db.prepare('UPDATE request_reservations SET expiresAt=? WHERE requestId=?').run('2000-01-01', held.id);
  assert.equal(store.expireReservations(), 0);
  assert.equal(store.confirmSePayPayment('confirmed-test', held.id, held.feeAmount, '{}'), 'duplicate');
  assert.equal(store.confirmSePayPayment('second-test', held.id, held.feeAmount, '{}'), 'ignored');
  assert.throws(() => store.updateRequest(held.id, 'cancelled', ''), /hoàn tiền/);
  store.updateRequest(held.id, 'completed', '');
  assert.equal(store.getVoucherInventory().find(v => v.voucher === '40')!.stockCount, 0);
});
test('manual delivery enforces payment and rolls back credentials if status update fails', t => {
  const { db, store } = fixture(); t.after(() => db.close());
  const held = store.createRequest(accountInput);
  assert.throws(() => store.saveDeliveredAccounts(held.id, credentials), /thanh toán/);
  assert.throws(() => store.updateRequest(held.id, 'completed', '', 'pending', credentials), /thanh toán/);
  db.exec("CREATE TRIGGER reject_delivery BEFORE UPDATE OF status ON requests WHEN NEW.status='completed' BEGIN SELECT RAISE(ABORT, 'fixture failure'); END");
  assert.throws(() => store.updateRequest(held.id, 'completed', '', 'confirmed', credentials), /fixture failure/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM delivered_accounts').get()!.n, 0);
  assert.equal(store.getRequest(held.id)!.paymentStatus, 'pending');
  db.exec('DROP TRIGGER reject_delivery');
  assert.equal(store.updateRequest(held.id, 'completed', '', 'confirmed', credentials)!.status, 'completed');
  assert.deepEqual(store.lookupDeliveredAccounts(held.id, accountInput.phone), credentials);
  assert.throws(() => store.saveDeliveredAccounts(held.id, credentials), /hợp lệ/);
});
test('duplicate legacy credentials are rejected atomically before import', t => {
  const { db, store } = fixture(); t.after(() => db.close());
  assert.throws(() => store.addAccountInventory('phone_only', [...credentials, ...credentials]), /trùng/);
  assert.equal(store.getAccountInventory().find(v => v.value === 'phone_only')!.totalCount, 0);
  store.addAccountInventory('phone_only', credentials);
  assert.throws(() => store.addAccountInventory('phone_only', credentials), /tồn tại/);
});
test('global transaction registry cannot pay both legacy and commerce orders', t => {
  const { db, store } = fixture(); t.after(() => db.close());
  const customer = store.createCustomer('Fixture', '0900000000', 'hash');
  const p = store.commerce.saveProduct({ slug: 'digital-fixture', name: 'Digital fixture', description: '', kind: 'digital', fulfillment: 'instant', price: 10000, durationDays: 0, warrantyDays: 7, active: true });
  store.commerce.addInventory(p.id, ['fixture-secret']); store.commerce.setCartItem(customer.id, p.id, 1);
  const modern = store.commerce.checkout(customer.id, 'idempotency-fixture-key', JSON.stringify({privacy:privacyNoticeVersion,terms:commerceTermsVersion}));
  const legacy = store.createRequest(accountInput);
  assert.equal(store.confirmIncomingPayment('global-test', modern.transferCode, modern.totalAmount, '{}'), 'confirmed');
  assert.equal(store.confirmSePayPayment('global-test', legacy.id, legacy.feeAmount, '{}'), 'duplicate');
  assert.equal(store.getRequest(legacy.id)!.paymentStatus, 'pending');
  assert.equal(store.confirmIncomingPayment('another-test', 'invalid-code', modern.totalAmount, '{}'), 'ignored');
});
test('legacy reservation migration is idempotent and leaves referential integrity intact', t => {
  const { db, store } = fixture(); t.after(() => db.close());
  store.setVoucherInventory('40', 1); const held = store.createRequest(orderInput);
  db.prepare('DELETE FROM legacy_migrations WHERE version IN (1,2)').run(); db.prepare('DELETE FROM request_reservations').run();
  const reopened = createStore(db); createStore(db);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM request_reservations WHERE requestId=?').get(held.id)!.n, 1);
  reopened.updateRequest(held.id, 'cancelled', '');
  assert.equal(reopened.getVoucherInventory().find(v => v.voucher === '40')!.availableCount, 1);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(db.prepare('PRAGMA integrity_check').get()!.integrity_check, 'ok');
});
