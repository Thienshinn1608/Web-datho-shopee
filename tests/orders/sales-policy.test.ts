import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { legacySalesFingerprint, reviewLegacySales, isLegacySalesFingerprintApproved, LegacySalesPolicyError } from '../../lib/orders/sales-policy.ts';
import { createStore } from '../../lib/storage/db.ts';
import type { RequestInput } from '../../lib/orders/requests.ts';
import { getPaymentDetails } from '../../lib/orders/payment.ts';
import { commerceTermsVersion } from '../../lib/commerce/policies.ts';

const account: RequestInput = { type: 'account', accountPlan: 'phone_only', quantity: 1, name: 'Synthetic buyer', phone: '0900000000', email: 'buyer@example.test', address: '', note: '', productUrl: '', productDetails: '', voucher: '', warranty: false };
const physical: RequestInput = { ...account, type: 'order', accountPlan: '', productUrl: 'https://shopee.vn/synthetic-only', voucher: '40', address: 'Synthetic fixture only' };
function fixture(t: TestContext, sandbox = 'false') {
  const keys = ['PAYMENT_SANDBOX', 'LEGACY_APPROVED_SALES_FINGERPRINT', 'APP_MOCK', 'SESSION_SECRET'] as const;
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  process.env.PAYMENT_SANDBOX = sandbox; delete process.env.LEGACY_APPROVED_SALES_FINGERPRINT; delete process.env.APP_MOCK;
  process.env.SESSION_SECRET = 'synthetic-legacy-review-secret-at-least-thirty-two-characters';
  const db = new DatabaseSync(':memory:'); const store = createStore(db);
  t.after(() => { db.close(); for (const key of keys) { if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key]; } });
  const approve = () => { process.env.LEGACY_APPROVED_SALES_FINGERPRINT = legacySalesFingerprint(); };
  return { db, store, approve };
}
function blocked(error: unknown) { return error instanceof LegacySalesPolicyError && error.status === 409; }
function count(db: DatabaseSync, table: string) { return Number(db.prepare('SELECT count(*) AS n FROM ' + table).get()!.n); }
function stock(db: DatabaseSync) { return { vouchers: db.prepare('SELECT * FROM voucher_inventory ORDER BY voucher').all(), accounts: db.prepare('SELECT * FROM account_inventory ORDER BY id').all(), holds: db.prepare('SELECT * FROM request_reservations ORDER BY requestId').all() }; }

test('legacy offer fingerprint is deterministic and binds the policy version', () => {
  const fingerprint = legacySalesFingerprint();
  assert.match(fingerprint, /^[a-f0-9]{64}$/); assert.equal(legacySalesFingerprint(), fingerprint);
  assert.notEqual(legacySalesFingerprint(commerceTermsVersion + '-changed'), fingerprint);
  assert.equal(reviewLegacySales({ approvedSalesFingerprint: fingerprint }).salesReviewStatus, 'approved');
  assert.equal(reviewLegacySales({ approvedSalesFingerprint: fingerprint, termsVersion: 'changed-policy' }).allowed, false);
});

test('legacy sales default closed and require one exact trusted SHA-256 approval', () => {
  const fingerprint = legacySalesFingerprint(); assert.equal(reviewLegacySales().salesReviewStatus, 'unverified');
  for (const configured of ['', ' ', '*', 'true', 'approved', fingerprint.slice(0, -1), fingerprint.toUpperCase(), fingerprint + ',', fingerprint + ',unknown', ' ' + fingerprint, JSON.stringify([fingerprint]), 'a'.repeat(100_001)]) {
    assert.equal(reviewLegacySales({ approvedSalesFingerprint: configured }).allowed, false);
  }
  assert.equal(reviewLegacySales({ approvedSalesFingerprint: '0'.repeat(64) }).allowed, false);
  assert.equal(isLegacySalesFingerprintApproved('', { approvedSalesFingerprint: fingerprint }), false);
  assert.equal(isLegacySalesFingerprintApproved(fingerprint, { approvedSalesFingerprint: fingerprint }), true);
});

test('pure legacy policy cannot inherit environment approval or unrelated mock switches', t => {
  const { store, db } = fixture(t, 'true'); process.env.LEGACY_APPROVED_SALES_FINGERPRINT = legacySalesFingerprint();
  assert.equal(reviewLegacySales().allowed, false);
  delete process.env.LEGACY_APPROVED_SALES_FINGERPRINT; process.env.APP_MOCK = 'true';
  for (const value of ['', 'false', 'TRUE', '1', 'true ', 'sandbox']) {
    process.env.PAYMENT_SANDBOX = value;
    assert.equal(reviewLegacySales({ paymentSandbox: value }).allowed, false);
    assert.throws(() => store.createRequest(account), blocked);
  }
  delete process.env.PAYMENT_SANDBOX; assert.throws(() => store.createRequest(account), blocked); assert.equal(count(db, 'requests'), 0);
});

test('unapproved LIVE requests and forged client approval cause no orders, holds or stock changes', t => {
  const { db, store } = fixture(t); store.setVoucherInventory('40', 2);
  store.addAccountInventory('phone_only', [{ email: 'synthetic-stock@example.test', password: 'SYNTHETIC_STOCK_PASSWORD' }]);
  const before = stock(db); const fingerprint = legacySalesFingerprint();
  for (const input of [account, physical, { ...account, salesReviewFingerprint: fingerprint, salesReviewStatus: 'approved', paymentSandbox: 'true', approvedSalesFingerprint: fingerprint }]) {
    assert.throws(() => store.createRequest(input), blocked);
  }
  assert.deepEqual(stock(db), before); assert.equal(count(db, 'requests'), 0); assert.equal(count(db, 'submission_keys'), 0);
  assert.equal(count(db, 'sepay_transactions'), 0); assert.equal(count(db, 'payment_transaction_registry'), 0);
});

test('trusted LIVE approval records immutable server-generated offer snapshots', t => {
  const { db, store, approve } = fixture(t); approve();
  const first = store.createRequest(account); const second = store.createRequest({ ...physical, name: 'Another synthetic buyer' });
  assert.equal(first.salesReviewFingerprint, legacySalesFingerprint()); assert.equal(second.salesReviewFingerprint, first.salesReviewFingerprint);
  assert.equal(store.isRequestSaleApproved(first.id), true); assert.equal(store.isRequestSaleApproved('missing-request'), false);
  assert.equal(db.prepare('SELECT salesReviewFingerprint FROM requests WHERE id=?').get(first.id)!.salesReviewFingerprint, first.salesReviewFingerprint);
});

test('only exact sandbox true bypasses review and payment stays non-payable', t => {
  const { store } = fixture(t, 'true'); const saved = store.createRequest(account);
  assert.equal(reviewLegacySales({ paymentSandbox: 'true' }).salesReviewStatus, 'sandbox');
  assert.equal(saved.salesReviewFingerprint, legacySalesFingerprint());
  const payment = getPaymentDetails(saved.id, saved.feeAmount);
  assert.equal(payment.sandbox, true); assert.ok(payment.qrUrl.startsWith('data:image/svg+xml,'));
  assert.equal(payment.accountNumber, 'TEST-ONLY'); assert.ok(!payment.qrUrl.includes('vietqr.io'));
});

test('revoked pending approval rejects webhook and Admin confirmation before delivery or ledger writes', t => {
  const { db, store, approve } = fixture(t); approve();
  store.addAccountInventory('phone_only', [{ email: 'synthetic-pending@example.test', password: 'SYNTHETIC_PENDING_PASSWORD' }]);
  const saved = store.createRequest(account); const before = stock(db);
  delete process.env.LEGACY_APPROVED_SALES_FINGERPRINT;
  assert.equal(store.isRequestSaleApproved(saved.id), false);
  assert.throws(() => store.confirmSePayPayment('synthetic-rejected-tx', saved.id, saved.feeAmount, '{}'), blocked);
  assert.throws(() => store.updateRequest(saved.id, 'completed', '', 'confirmed', [{ email: 'forged@example.test', password: 'NOT_DELIVERED' }]), blocked);
  assert.deepEqual(store.getRequest(saved.id), saved); assert.deepEqual(stock(db), before); assert.equal(store.getDeliveredAccounts(saved.id), null);
  assert.equal(count(db, 'sepay_transactions'), 0); assert.equal(count(db, 'payment_transaction_registry'), 0);
  approve(); assert.equal(store.confirmSePayPayment('synthetic-rejected-tx', saved.id, saved.feeAmount, '{}'), 'confirmed');
  assert.equal(store.getRequest(saved.id)!.status, 'completed'); assert.equal(store.getDeliveredAccounts(saved.id)!.length, 1);
});

test('pending approval is checked against the immutable original snapshot', t => {
  const { db, store, approve } = fixture(t); approve(); const saved = store.createRequest(account);
  const historical = 'a'.repeat(64); db.prepare('UPDATE requests SET salesReviewFingerprint=? WHERE id=?').run(historical, saved.id);
  assert.equal(store.isRequestSaleApproved(saved.id), false);
  assert.throws(() => store.confirmSePayPayment('synthetic-snapshot-tx', saved.id, saved.feeAmount, '{}'), blocked);
  process.env.LEGACY_APPROVED_SALES_FINGERPRINT = historical;
  assert.equal(store.isRequestSaleApproved(saved.id), true);
  assert.throws(() => store.createRequest(account), blocked);
  assert.equal(store.confirmSePayPayment('synthetic-snapshot-tx', saved.id, saved.feeAmount, '{}'), 'confirmed');
});

test('historical pending rows migrate empty and cannot inherit current approval', t => {
  const { db, store, approve } = fixture(t, 'true'); const saved = store.createRequest(account);
  db.exec('ALTER TABLE requests DROP COLUMN salesReviewFingerprint');
  process.env.PAYMENT_SANDBOX = 'false'; approve();
  const migrated = createStore(db); createStore(db);
  assert.equal(migrated.getRequest(saved.id)!.salesReviewFingerprint, ''); assert.equal(migrated.isRequestSaleApproved(saved.id), false);
  assert.throws(() => migrated.confirmSePayPayment('synthetic-historical-tx', saved.id, saved.feeAmount, '{}'), blocked);
  assert.throws(() => migrated.updateRequest(saved.id, 'processing', '', 'confirmed'), blocked);
  assert.equal(count(db, 'sepay_transactions'), 0); assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(db.prepare('PRAGMA integrity_check').get()!.integrity_check, 'ok');
});

test('paid historical obligations stay readable and fulfillable after approval is revoked', t => {
  const { db, store } = fixture(t, 'true');
  const key = 'b4f5625d-2e4b-4bb3-9be5-1fa2dfffc213'; const saved = store.createRequest(account, undefined, '', key);
  assert.equal(store.confirmSePayPayment('synthetic-paid-obligation', saved.id, saved.feeAmount, '{}'), 'confirmed');
  db.exec('ALTER TABLE requests DROP COLUMN salesReviewFingerprint'); process.env.PAYMENT_SANDBOX = 'false';
  const migrated = createStore(db); assert.equal(migrated.isRequestSaleApproved(saved.id), true);
  assert.equal(migrated.createRequest(account, undefined, '', key).id, saved.id);
  const credentials = [{ email: 'synthetic-delivery@example.test', password: 'SYNTHETIC_PAID_OBLIGATION' }];
  assert.equal(migrated.updateRequest(saved.id, 'completed', '', 'confirmed', credentials)!.status, 'completed');
  assert.deepEqual(migrated.getDeliveredAccounts(saved.id), credentials);
  assert.equal(migrated.confirmSePayPayment('synthetic-paid-obligation', saved.id, saved.feeAmount, '{}'), 'duplicate');
});

test('unapproved pending idempotent retries fail closed and retain the existing hold', t => {
  const { db, store, approve } = fixture(t); approve(); store.setVoucherInventory('40', 1);
  const key = 'c4f5625d-2e4b-4bb3-9be5-1fa2dfffc213'; const saved = store.createRequest(physical, undefined, '', key);
  const before = stock(db); delete process.env.LEGACY_APPROVED_SALES_FINGERPRINT;
  assert.throws(() => store.createRequest(physical, undefined, '', key), blocked);
  assert.equal(count(db, 'requests'), 1); assert.equal(count(db, 'submission_keys'), 1); assert.deepEqual(stock(db), before);
  approve(); assert.equal(store.createRequest(physical, undefined, '', key).id, saved.id);
});

test('rejected LIVE creation cannot expire independent unpaid reservations', t => {
  const { db, store, approve } = fixture(t); approve(); store.setVoucherInventory('40', 1); const saved = store.createRequest(physical);
  db.prepare("UPDATE request_reservations SET expiresAt='2000-01-01T00:00:00.000Z' WHERE requestId=?").run(saved.id);
  const before = stock(db); delete process.env.LEGACY_APPROVED_SALES_FINGERPRINT;
  assert.throws(() => store.createRequest(account), blocked); assert.deepEqual(stock(db), before); assert.equal(store.getRequest(saved.id)!.status, 'new');
});
