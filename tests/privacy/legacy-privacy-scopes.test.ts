import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createStore } from '../../lib/storage/db.ts';
import type { PrivacyRequestRecord } from '../../lib/privacy/privacy.ts';

process.env.PAYMENT_SANDBOX = 'true';
process.env.SESSION_SECRET = 'synthetic-legacy-privacy-scopes-secret-over-32-characters';
type Store = ReturnType<typeof createStore>;

function fixture(t: TestContext) {
  const db = new DatabaseSync(':memory:');
  const store = createStore(db);
  t.after(() => db.close());
  store.setVoucherInventory('40', 20);
  const owner = store.createCustomer('Synthetic Owner', '0900000000', 'synthetic-owner-hash');
  const other = store.createCustomer('Synthetic Other', '0900000001', 'synthetic-other-hash');
  return { db, store, owner, other };
}

function completedRequest(store: Store, userId?: string, phone = '0900000000') {
  const request = store.createRequest({ type: 'order', quantity: 1, name: 'Synthetic Privacy Customer', phone, email: '', address: 'Synthetic local address', note: '', productUrl: 'https://shopee.vn/synthetic-privacy-scope', productDetails: '', voucher: '40', warranty: false }, userId);
  store.confirmSePayPayment('synthetic-scoped-payment-' + request.id, request.id, request.feeAmount, '{}');
  return store.updateRequest(request.id, 'completed', '')!;
}

function assertAnonymized(store: Store, original: PrivacyRequestRecord) {
  const saved = store.getPrivacyRequest(original.id)!;
  assert.equal(saved.userId, null, 'Related privacy owner must be removed');
  assert.equal(saved.requestId, null, 'Related privacy request linkage must be removed');
  assert.equal(saved.phone, '', 'Related privacy phone must be removed');
  assert.equal(saved.message, '', 'Related privacy customer text must be removed');
}

test('account erasure anonymizes mixed account and request privacy scopes for every owned order only', t => {
  const { db, store, owner, other } = fixture(t);
  const first = completedRequest(store, owner.id);
  const second = completedRequest(store, owner.id);
  const unrelated = completedRequest(store, other.id, '0900000001');
  // The same contact phone is not evidence that an unlinked order is owned.
  const guest = completedRequest(store);
  const firstScope = store.createPrivacyRequest({ type: 'access', requestId: first.id, phone: first.phone, message: 'SYNTHETIC-FIRST-PRIVATE-MESSAGE' });
  const secondScope = store.createPrivacyRequest({ type: 'correction', requestId: second.id, phone: second.phone, message: 'SYNTHETIC-SECOND-PRIVATE-MESSAGE' });
  const accountScope = store.createPrivacyRequest({ type: 'withdrawal', userId: owner.id, phone: owner.phone!, message: 'SYNTHETIC-ACCOUNT-PRIVATE-MESSAGE' });
  const unrelatedScope = store.createPrivacyRequest({ type: 'access', requestId: unrelated.id, phone: unrelated.phone, message: 'SYNTHETIC-OTHER-PRIVATE-MESSAGE' });
  const guestScope = store.createPrivacyRequest({ type: 'access', requestId: guest.id, phone: guest.phone, message: 'SYNTHETIC-UNLINKED-PRIVATE-MESSAGE' });
  const otherAccountScope = store.createPrivacyRequest({ type: 'access', userId: other.id, phone: other.phone!, message: 'SYNTHETIC-OTHER-ACCOUNT-MESSAGE' });
  const deletion = store.createPrivacyRequest({ type: 'deletion', userId: owner.id, phone: owner.phone!, message: 'Synthetic account erasure' });
  const retainedRequests = [store.getRequest(unrelated.id), store.getRequest(guest.id)];
  const retainedLedger = db.prepare('SELECT transactionId,requestId,amount,createdAt FROM sepay_transactions ORDER BY transactionId').all();

  store.updatePrivacyRequest(deletion.id, 'completed', '', true);

  assert.equal(store.getCustomer(owner.id), null);
  for (const ticket of [firstScope, secondScope, accountScope, deletion]) assertAnonymized(store, ticket);
  assert.deepEqual(store.getPrivacyRequest(unrelatedScope.id), unrelatedScope);
  assert.deepEqual(store.getPrivacyRequest(guestScope.id), guestScope);
  assert.deepEqual(store.getPrivacyRequest(otherAccountScope.id), otherAccountScope);
  assert.deepEqual([store.getRequest(unrelated.id), store.getRequest(guest.id)], retainedRequests);
  assert.equal(store.getCustomer(other.id)!.phone, other.phone);
  assert.deepEqual(db.prepare('SELECT transactionId,requestId,amount,createdAt FROM sepay_transactions ORDER BY transactionId').all(), retainedLedger);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(db.prepare('PRAGMA integrity_check').get()!.integrity_check, 'ok');
});

test('request erasure sanitizes that request scope without erasing sibling, account or unrelated privacy tickets', t => {
  const { db, store, owner, other } = fixture(t);
  const target = completedRequest(store, owner.id);
  const sibling = completedRequest(store, owner.id);
  const unrelated = completedRequest(store, other.id, '0900000001');
  const targetScope = store.createPrivacyRequest({ type: 'access', requestId: target.id, phone: target.phone, message: 'SYNTHETIC-TARGET-PRIVATE-MESSAGE' });
  const siblingScope = store.createPrivacyRequest({ type: 'correction', requestId: sibling.id, phone: sibling.phone, message: 'SYNTHETIC-SIBLING-PRIVATE-MESSAGE' });
  const accountScope = store.createPrivacyRequest({ type: 'access', userId: owner.id, phone: owner.phone!, message: 'SYNTHETIC-ACCOUNT-KEEP-MESSAGE' });
  const unrelatedScope = store.createPrivacyRequest({ type: 'access', requestId: unrelated.id, phone: unrelated.phone, message: 'SYNTHETIC-UNRELATED-KEEP-MESSAGE' });
  const deletion = store.createPrivacyRequest({ type: 'deletion', requestId: target.id, phone: target.phone, message: 'Synthetic request erasure only' });
  const retainedRequests = [store.getRequest(sibling.id), store.getRequest(unrelated.id)];

  store.updatePrivacyRequest(deletion.id, 'completed', '', true);

  for (const ticket of [targetScope, deletion]) assertAnonymized(store, ticket);
  for (const ticket of [siblingScope, accountScope, unrelatedScope]) assert.deepEqual(store.getPrivacyRequest(ticket.id), ticket);
  assert.deepEqual([store.getRequest(sibling.id), store.getRequest(unrelated.id)], retainedRequests);
  assert.equal(store.getCustomer(owner.id)!.phone, owner.phone);
  assert.equal(store.getRequest(target.id)!.userId, null);
  assert.equal(store.getRequest(target.id)!.phone, '');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('mixed-scope privacy sanitization rolls back if later account erasure fails', t => {
  const { db, store, owner } = fixture(t);
  const target = completedRequest(store, owner.id);
  const scoped = store.createPrivacyRequest({ type: 'access', requestId: target.id, phone: target.phone, message: 'SYNTHETIC-ROLLBACK-PRIVATE-MESSAGE' });
  const deletion = store.createPrivacyRequest({ type: 'deletion', userId: owner.id, phone: owner.phone!, message: 'Synthetic rollback fixture' });
  const beforeRequest = store.getRequest(target.id);
  db.exec("CREATE TRIGGER synthetic_block_privacy_delete BEFORE DELETE ON users BEGIN SELECT RAISE(ABORT,'Synthetic later erasure failure'); END");

  assert.throws(() => store.updatePrivacyRequest(deletion.id, 'completed', '', true), /Synthetic later erasure failure/);

  assert.deepEqual(store.getPrivacyRequest(scoped.id), scoped);
  assert.deepEqual(store.getPrivacyRequest(deletion.id), deletion);
  assert.deepEqual(store.getRequest(target.id), beforeRequest);
  assert.equal(store.getCustomer(owner.id)!.phone, owner.phone);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});
