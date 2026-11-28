import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createStore, InventoryUnavailableError } from '../../lib/storage/db.ts';
import { encryptAccounts } from '../../lib/orders/account-delivery.ts';
import { inventoryAccountDigest } from '../../lib/orders/credential-registry.ts';

process.env.SESSION_SECRET = 'synthetic-global-legacy-credential-secret-at-least-32-characters';
process.env.PAYMENT_SANDBOX = 'true';
const credential = { email: 'synthetic-shared@example.test', password: 'SYNTHETIC_SHARED_PASSWORD' };
const fresh = { email: 'synthetic-fresh@example.test', password: 'SYNTHETIC_FRESH_PASSWORD' };
const input = { type: 'account' as const, accountPlan: 'phone_only', quantity: 1, name: 'Synthetic legacy security', phone: '0900000000', email: '', address: '', note: '', productUrl: '', productDetails: '', voucher: '', warranty: false };
function fixture(t: TestContext) { const db = new DatabaseSync(':memory:'); t.after(() => db.close()); return { db, store: createStore(db) }; }
function count(db: DatabaseSync, table: string) { return Number(db.prepare('SELECT count(*) AS n FROM ' + table).get()!.n); }
function oldRegistry(db: DatabaseSync) { db.exec('DROP TABLE IF EXISTS legacy_credential_registry; DROP TABLE IF EXISTS legacy_credential_quarantines; DROP TABLE IF EXISTS legacy_credential_migrations'); }
function oldInventory(db: DatabaseSync, id: string, plan: string, status = 'available', requestId: string | null = null, value = credential) {
  db.prepare('INSERT INTO account_inventory (id,plan,encrypted,status,requestId,createdAt,updatedAt,payloadDigest) VALUES (?,?,?,?,?,?,?,?)').run(id, plan, encryptAccounts([value]), status, requestId, '2026-11-18T00:00:00.000Z', '2026-11-18T00:00:00.000Z', '');
}
function integrity(db: DatabaseSync) { assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []); assert.equal(db.prepare('PRAGMA integrity_check').get()!.integrity_check, 'ok'); }

test('legacy inventory deduplicates canonical credentials across every account plan', t => {
  const { db, store } = fixture(t); store.addAccountInventory('phone_only', [credential]);
  assert.throws(() => store.addAccountInventory('email_phone_voucher', [{ ...credential, email: credential.email.toUpperCase() }]), /trùng|tồn tại|được dùng/);
  assert.equal(count(db, 'account_inventory'), 1); integrity(db);
});

test('manual legacy delivery rejects duplicate credentials within one batch atomically', t => {
  const { db, store } = fixture(t); const request = store.createRequest({ ...input, quantity: 2 });
  assert.throws(() => store.updateRequest(request.id, 'completed', '', 'confirmed', [credential, credential]), /trùng|tồn tại|được dùng/);
  assert.equal(store.getRequest(request.id)!.paymentStatus, 'pending'); assert.equal(store.getRequest(request.id)!.status, 'new');
  assert.equal(count(db, 'delivered_accounts'), 0); integrity(db);
});

test('save and update delivery cannot sell an existing manual credential twice or import it in another plan', t => {
  const { db, store } = fixture(t); const first = store.createRequest(input); const second = store.createRequest({ ...input, accountPlan: 'email_phone_voucher' });
  store.updateRequest(first.id, 'completed', '', 'confirmed', [credential]);
  store.updateRequest(second.id, 'processing', '', 'confirmed');
  assert.throws(() => store.saveDeliveredAccounts(second.id, [credential]), /trùng|tồn tại|được dùng/);
  assert.throws(() => store.updateRequest(second.id, 'completed', '', 'confirmed', [credential]), /trùng|tồn tại|được dùng/);
  assert.throws(() => store.addAccountInventory('email_phone_voucher', [credential]), /trùng|tồn tại|được dùng/);
  assert.equal(store.getRequest(second.id)!.status, 'processing'); assert.equal(count(db, 'delivered_accounts'), 1); integrity(db);
});

test('manual delivery cannot bypass a reserved or sold inventory credential from another request', t => {
  const { db, store } = fixture(t); const manual = store.createRequest(input);
  store.addAccountInventory('phone_only', [credential]); const managed = store.createRequest(input);
  store.updateRequest(manual.id, 'processing', '', 'confirmed');
  assert.throws(() => store.saveDeliveredAccounts(manual.id, [credential]), /trùng|tồn tại|được dùng|giữ/);
  assert.equal(store.confirmSePayPayment('synthetic-global-stock-tx', managed.id, managed.feeAmount, '{}'), 'confirmed');
  assert.throws(() => store.updateRequest(manual.id, 'completed', '', 'confirmed', [credential]), /trùng|tồn tại|được dùng|giữ/);
  assert.equal(count(db, 'delivered_accounts'), 1); assert.deepEqual(store.getDeliveredAccounts(managed.id), [credential]); integrity(db);
});

test('manual credentials retain a global duplicate tombstone after privacy erases every ciphertext', t => {
  const { db, store } = fixture(t); const owner = store.createCustomer('Synthetic owner', '0900000000', 'synthetic-hash');
  const request = store.createRequest(input, owner.id); store.updateRequest(request.id, 'completed', '', 'confirmed', [credential]);
  const privacy = store.createPrivacyRequest({ type: 'deletion', userId: owner.id, phone: owner.phone!, message: 'Synthetic deletion only' });
  store.updatePrivacyRequest(privacy.id, 'completed', '', true);
  assert.equal(count(db, 'delivered_accounts'), 0); assert.equal(store.getDeliveredAccounts(request.id), null);
  assert.throws(() => store.addAccountInventory('email_phone_voucher', [credential]), /trùng|tồn tại|được dùng/);
  const other = store.createRequest(input);
  assert.throws(() => store.updateRequest(other.id, 'completed', '', 'confirmed', [credential]), /trùng|tồn tại|được dùng/);
  store.updateRequest(other.id, 'completed', '', 'confirmed', [fresh]); assert.deepEqual(store.getDeliveredAccounts(other.id), [fresh]); integrity(db);
});

test('owned reserved credentials remain deliverable and failed delivery rolls back their global claims', t => {
  const { db, store } = fixture(t); store.addAccountInventory('phone_only', [credential]); const managed = store.createRequest(input);
  store.updateRequest(managed.id, 'completed', '', 'confirmed', [credential]); assert.deepEqual(store.getDeliveredAccounts(managed.id), [credential]);
  const manual = store.createRequest({ ...input, accountPlan: 'email_phone_voucher' });
  db.exec("CREATE TRIGGER synthetic_reject_delivery BEFORE UPDATE OF status ON requests WHEN NEW.status='completed' AND OLD.id='" + manual.id + "' BEGIN SELECT RAISE(ABORT, 'synthetic rejected completion'); END");
  assert.throws(() => store.updateRequest(manual.id, 'completed', '', 'confirmed', [fresh]), /synthetic rejected completion/);
  db.exec('DROP TRIGGER synthetic_reject_delivery');
  const retry = store.createRequest({ ...input, accountPlan: 'email_phone_voucher' });
  store.updateRequest(retry.id, 'completed', '', 'confirmed', [fresh]); assert.deepEqual(store.getDeliveredAccounts(retry.id), [fresh]); integrity(db);
});

test('migration quarantines historical duplicate available stock within and across plans without choosing a winner', t => {
  for (const samePlan of [true, false]) {
    const { db, store } = fixture(t); oldInventory(db, 'old-a', 'phone_only'); oldInventory(db, 'old-b', samePlan ? 'phone_only' : 'email_phone_voucher'); oldRegistry(db);
    const before = db.prepare('SELECT id,plan,status,requestId,encrypted FROM account_inventory ORDER BY id').all();
    const migrated = createStore(db); createStore(db);
    assert.equal(migrated.getAccountInventory().find(item => item.value === 'phone_only')!.availableCount, 0);
    assert.throws(() => migrated.createRequest(input), InventoryUnavailableError);
    if (!samePlan) assert.throws(() => migrated.createRequest({ ...input, accountPlan: 'email_phone_voucher' }), InventoryUnavailableError);
    assert.deepEqual(db.prepare('SELECT id,plan,status,requestId,encrypted FROM account_inventory ORDER BY id').all(), before);
    assert.equal(count(db, 'account_inventory'), 2); assert.equal(store.getRequestStats().total, 0); integrity(db);
  }
});

test('migration blocks duplicate reserved credentials before payment ledgers and permits a fresh manual remedy', t => {
  const { db, store } = fixture(t); const first = store.createRequest(input); const second = store.createRequest({ ...input, accountPlan: 'email_phone_voucher' });
  oldInventory(db, 'old-held-a', 'phone_only', 'reserved', first.id); oldInventory(db, 'old-held-b', 'email_phone_voucher', 'reserved', second.id); oldRegistry(db);
  const migrated = createStore(db); createStore(db);
  assert.throws(() => migrated.confirmSePayPayment('synthetic-quarantined-a', first.id, first.feeAmount, '{}'), InventoryUnavailableError);
  assert.throws(() => migrated.confirmSePayPayment('synthetic-quarantined-b', second.id, second.feeAmount, '{}'), InventoryUnavailableError);
  assert.equal(count(db, 'sepay_transactions'), 0); assert.equal(count(db, 'payment_transaction_registry'), 0); assert.equal(count(db, 'delivered_accounts'), 0);
  assert.equal(migrated.getRequest(first.id)!.paymentStatus, 'pending'); assert.equal(migrated.getRequest(second.id)!.paymentStatus, 'pending');
  migrated.updateRequest(first.id, 'completed', 'Synthetic fresh manual remedy', 'confirmed', [fresh]);
  assert.deepEqual(migrated.getDeliveredAccounts(first.id), [fresh]); assert.equal(db.prepare('SELECT status FROM account_inventory WHERE id=?').get('old-held-a')!.status, 'retired');
  assert.equal(db.prepare('SELECT status FROM account_inventory WHERE id=?').get('old-held-b')!.status, 'reserved'); integrity(db);
});

test('migration preserves paid duplicate history and ownership while globally denying all future reuse', t => {
  const { db, store } = fixture(t); const owner = store.createCustomer('Synthetic paid owner', '0900000000', 'hash');
  const first = store.createRequest(input, owner.id); const second = store.createRequest({ ...input, accountPlan: 'email_phone_voucher' }, owner.id);
  for (const request of [first, second]) {
    db.prepare("UPDATE requests SET status='completed',paymentStatus='confirmed' WHERE id=?").run(request.id);
    db.prepare('INSERT INTO delivered_accounts VALUES (?,?)').run(request.id, encryptAccounts([credential]));
  }
  oldInventory(db, 'old-sold-a', 'phone_only', 'sold', first.id); oldInventory(db, 'old-sold-b', 'email_phone_voucher', 'sold', second.id); oldRegistry(db);
  const before = db.prepare('SELECT id,userId,status,paymentStatus FROM requests ORDER BY id').all();
  const migrated = createStore(db); createStore(db);
  assert.deepEqual(db.prepare('SELECT id,userId,status,paymentStatus FROM requests ORDER BY id').all(), before);
  assert.deepEqual(migrated.getDeliveredAccounts(first.id), [credential]); assert.deepEqual(migrated.getDeliveredAccounts(second.id), [credential]);
  assert.throws(() => migrated.addAccountInventory('phone_only', [credential]), /trùng|tồn tại|được dùng/); integrity(db);
});

test('migration backfills historical manual ciphertext and retains its denial after erasure and rerun', t => {
  const { db, store } = fixture(t); const owner = store.createCustomer('Synthetic manual owner', '0900000000', 'hash');
  const request = store.createRequest(input, owner.id);
  db.prepare("UPDATE requests SET status='completed',paymentStatus='confirmed' WHERE id=?").run(request.id);
  db.prepare('INSERT INTO delivered_accounts VALUES (?,?)').run(request.id, encryptAccounts([credential])); oldRegistry(db);
  const migrated = createStore(db);
  assert.throws(() => migrated.addAccountInventory('email_phone_voucher', [credential]), /trùng|tồn tại|được dùng/);
  const privacy = migrated.createPrivacyRequest({ type: 'deletion', userId: owner.id, phone: owner.phone!, message: 'Synthetic historical erasure' });
  migrated.updatePrivacyRequest(privacy.id, 'completed', '', true); const reopened = createStore(db);
  assert.equal(count(db, 'delivered_accounts'), 0); assert.throws(() => reopened.addAccountInventory('phone_only', [credential]), /trùng|tồn tại|được dùng/); integrity(db);
});

test('a manual replacement cannot discard a clean owned reservation and failed bulk import leaves no digest claims', t => {
  const { db, store } = fixture(t); store.addAccountInventory('phone_only', [credential]); const request = store.createRequest(input);
  assert.throws(() => store.updateRequest(request.id, 'completed', '', 'confirmed', [fresh]), /giữ chỗ/);
  assert.equal(store.getRequest(request.id)!.paymentStatus, 'pending'); assert.equal(count(db, 'delivered_accounts'), 0);
  assert.equal(count(db, 'legacy_credential_registry'), 1);
  assert.throws(() => store.addAccountInventory('email_phone_voucher', [fresh, fresh]), /trùng|tồn tại|được dùng/);
  assert.equal(count(db, 'legacy_credential_registry'), 1); assert.equal(count(db, 'account_inventory'), 1);
  store.updateRequest(request.id, 'completed', '', 'confirmed', [credential]); integrity(db);
});

test('migration recognizes one historical inventory unit and its same-owner delivery as one credential', t => {
  const { db, store } = fixture(t); const request = store.createRequest(input);
  db.prepare("UPDATE requests SET status='completed',paymentStatus='confirmed' WHERE id=?").run(request.id);
  db.prepare('INSERT INTO delivered_accounts VALUES (?,?)').run(request.id, encryptAccounts([credential]));
  oldInventory(db, 'old-owned', 'phone_only', 'sold', request.id); oldRegistry(db);
  const migrated = createStore(db);
  assert.deepEqual(migrated.getLegacyCredentialQuarantines(), []);
  assert.equal(count(db, 'legacy_credential_registry'), 1); assert.deepEqual(migrated.getDeliveredAccounts(request.id), [credential]);
  assert.throws(() => migrated.addAccountInventory('email_phone_voucher', [credential]), /trùng|tồn tại|được dùng/); integrity(db);
});

test('migration quarantines both stored and ciphertext identities when their historical digests disagree', t => {
  const { db } = fixture(t); oldInventory(db, 'old-mismatched', 'phone_only');
  db.prepare('UPDATE account_inventory SET payloadDigest=? WHERE id=?').run(inventoryAccountDigest(fresh), 'old-mismatched'); oldRegistry(db);
  const migrated = createStore(db);
  assert.equal(migrated.getAccountInventory().find(item => item.value === 'phone_only')!.availableCount, 0);
  for (const value of [credential, fresh]) assert.throws(() => migrated.addAccountInventory('email_phone_voucher', [value]), /trùng|tồn tại|được dùng/);
  const metadata = migrated.getLegacyCredentialQuarantines(); assert.equal(metadata.length, 1); assert.equal(count(db, 'legacy_credential_quarantines'), 2);
  assert.ok(metadata.every(row => row.reason === 'identity_mismatch'));
  assert.ok(!JSON.stringify(metadata).includes(credential.email)); assert.ok(!JSON.stringify(metadata).includes(credential.password)); integrity(db);
});

test('unrecoverable historical identity blocks resale without inventing a digest or erasing history', t => {
  const { db, store } = fixture(t); const request = store.createRequest(input); const pending = store.createRequest(input);
  db.prepare("UPDATE requests SET status='completed',paymentStatus='confirmed' WHERE id=?").run(request.id);
  db.prepare('INSERT INTO delivered_accounts VALUES (?,?)').run(request.id, 'synthetic-unreadable-ciphertext'); oldRegistry(db);
  const migrated = createStore(db);
  assert.equal(migrated.getLegacyCredentialQuarantines()[0].reason, 'identity_unrecoverable');
  assert.equal(count(db, 'legacy_credential_registry'), 0); assert.equal(count(db, 'delivered_accounts'), 1);
  assert.throws(() => migrated.addAccountInventory('phone_only', [fresh]), /không thể khôi phục/);
  assert.throws(() => migrated.createRequest(input), /không thể khôi phục/);
  assert.throws(() => migrated.confirmSePayPayment('synthetic-unrecoverable-payment', pending.id, pending.feeAmount, '{}'), /không thể khôi phục/);
  assert.equal(count(db, 'sepay_transactions'), 0); assert.equal(count(db, 'payment_transaction_registry'), 0);
  assert.throws(() => migrated.updateRequest(pending.id, 'completed', '', 'confirmed', [fresh]), /không thể khôi phục/); integrity(db);
});

test('credential migration failure rolls back backfill and schema before a clean retry', t => {
  const { db } = fixture(t); oldInventory(db, 'old-atomic', 'phone_only'); oldRegistry(db);
  db.exec('CREATE TABLE legacy_credential_migrations (version INTEGER PRIMARY KEY, appliedAt TEXT NOT NULL) STRICT');
  db.exec("CREATE TRIGGER synthetic_abort_credential_migration BEFORE INSERT ON legacy_credential_migrations BEGIN SELECT RAISE(ABORT,'synthetic migration abort'); END");
  assert.throws(() => createStore(db), /synthetic migration abort/);
  assert.equal(db.prepare('SELECT payloadDigest FROM account_inventory WHERE id=?').get('old-atomic')!.payloadDigest, '');
  assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name='legacy_credential_registry'").get()!.n, 0);
  db.exec('DROP TRIGGER synthetic_abort_credential_migration');
  const migrated = createStore(db); assert.equal(migrated.getAccountInventory().find(item => item.value === 'phone_only')!.availableCount, 1); integrity(db);
});

test('missing encryption configuration cannot permanently misclassify valid historical credentials', t => {
  const { db } = fixture(t); oldInventory(db, 'old-valid-config', 'phone_only'); oldRegistry(db);
  const previous = process.env.SESSION_SECRET; t.after(() => { process.env.SESSION_SECRET = previous; });
  process.env.SESSION_SECRET = '';
  assert.throws(() => createStore(db), /SESSION_SECRET/);
  assert.equal(db.prepare('SELECT payloadDigest FROM account_inventory WHERE id=?').get('old-valid-config')!.payloadDigest, '');
  process.env.SESSION_SECRET = previous;
  const migrated = createStore(db); assert.deepEqual(migrated.getLegacyCredentialQuarantines(), []);
  assert.equal(migrated.getAccountInventory().find(item => item.value === 'phone_only')!.availableCount, 1); integrity(db);
});
