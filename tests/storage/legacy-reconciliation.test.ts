import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createStore, InventoryUnavailableError } from '../../lib/storage/db.ts';

process.env.SESSION_SECRET = 'legacy-reconciliation-synthetic-secret-at-least-32-characters';
process.env.PAYMENT_SANDBOX = 'true';
const orderInput = { type: 'order' as const, quantity: 1, name: 'Synthetic fixture', phone: '0900000000', email: '', address: 'Fixture only', note: '', productUrl: 'https://shopee.vn/fixture', productDetails: '', voucher: '40', warranty: false };
type Store = ReturnType<typeof createStore>;
function count(db: DatabaseSync, table: string) { return Number(db.prepare('SELECT COUNT(*) AS n FROM ' + table).get()!.n); }
function stock(store: Store) { return store.getVoucherInventory().find(item => item.voucher === '40')!; }
function fixture(candidateCount = 2, heldCount = 1, stockCount = heldCount) {
  const db = new DatabaseSync(':memory:');
  const initial = createStore(db);
  const candidates = Array.from({ length: candidateCount }, () => initial.createRequest(orderInput));
  db.prepare('UPDATE voucher_inventory SET tracked=1,stockCount=?,reservedCount=? WHERE voucher=?').run(stockCount, heldCount, '40');
  db.prepare('DELETE FROM legacy_migrations WHERE version IN (1,2)').run();
  return { db, candidates, store: createStore(db) };
}
function assertIntegrity(db: DatabaseSync) {
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(db.prepare('PRAGMA integrity_check').get()!.integrity_check, 'ok');
}

test('ambiguous aggregate holds remain locked without guessing request ownership', t => {
  const { db, store, candidates } = fixture(); t.after(() => db.close());
  assert.equal(stock(store).reservedCount, 1);
  assert.equal(stock(store).availableCount, 0);
  assert.equal(count(db, 'request_reservations'), 0);
  const pending = store.getLegacyReconciliations();
  assert.equal(pending.length, 1); assert.equal(pending[0].heldCount, 1);
  assert.deepEqual(new Set(pending[0].candidates.map(item => item.id)), new Set(candidates.map(item => item.id)));
  createStore(db); createStore(db);
  assert.equal(count(db, 'legacy_voucher_quarantines'), 1);
  assert.equal(count(db, 'legacy_voucher_candidates'), 2);
  assert.equal(stock(store).reservedCount, 1);
  assertIntegrity(db);
});

test('orphan aggregate holds survive migration until an explicit audited release', t => {
  const { db, store } = fixture(1, 3, 3); t.after(() => db.close());
  assert.equal(stock(store).reservedCount, 3);
  assert.equal(store.getLegacyReconciliations()[0].heldCount, 3);
  assert.equal(count(db, 'request_reservations'), 0);
  const result = store.reconcileLegacyVoucher('40', [], 'Verified all three holds are orphaned');
  assert.deepEqual(result, { voucher: '40', mappedCount: 0, releasedCount: 3 });
  assert.equal(stock(store).reservedCount, 0);
  assert.equal(stock(store).availableCount, 3);
  assert.equal(count(db, 'legacy_voucher_reconciliation_audit'), 1);
});

test('unambiguous historical holds receive exact reservations and rerun safely', t => {
  const { db, store, candidates } = fixture(1, 1, 2); t.after(() => db.close());
  assert.deepEqual(store.getLegacyReconciliations(), []);
  const held = db.prepare('SELECT requestId,quantity,state FROM request_reservations').get()!;
  assert.equal(held.requestId, candidates[0].id); assert.equal(held.quantity, 1); assert.equal(held.state, 'reserved');
  createStore(db); createStore(db);
  assert.equal(count(db, 'request_reservations'), 1);
  store.updateRequest(candidates[0].id, 'completed', 'fixture', 'confirmed');
  assert.equal(stock(store).stockCount, 1); assert.equal(stock(store).reservedCount, 0);
  assertIntegrity(db);
});

test('exact new holds remain separate from unknown historical aggregate holds', t => {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  const initial = createStore(db);
  initial.createRequest(orderInput); initial.createRequest(orderInput);
  initial.setVoucherInventory('40', 4);
  const known = initial.createRequest(orderInput);
  db.prepare('UPDATE voucher_inventory SET reservedCount=2 WHERE voucher=?').run('40');
  db.prepare('DELETE FROM legacy_migrations WHERE version IN (1,2)').run();
  const store = createStore(db);
  assert.equal(stock(store).reservedCount, 2);
  assert.equal(store.getLegacyReconciliations()[0].heldCount, 1);
  assert.equal(store.getLegacyReconciliations()[0].candidates.length, 2);
  assert.equal(db.prepare('SELECT state FROM request_reservations WHERE requestId=?').get(known.id)!.state, 'reserved');
  store.updateRequest(known.id, 'cancelled', 'fixture');
  assert.equal(stock(store).reservedCount, 1);
  const newOrder = store.createRequest(orderInput);
  assert.equal(stock(store).reservedCount, 2);
  store.reconcileLegacyVoucher('40', [], 'Historical hold proven orphaned');
  assert.equal(stock(store).reservedCount, 1);
  assert.equal(db.prepare('SELECT state FROM request_reservations WHERE requestId=?').get(newOrder.id)!.state, 'reserved');
  assertIntegrity(db);
});

test('quarantined payments throw for retry and leave payment ledgers untouched', t => {
  const { db, store, candidates } = fixture(); t.after(() => db.close());
  const candidate = candidates[0];
  assert.throws(() => store.confirmSePayPayment('synthetic-quarantined-payment', candidate.id, candidate.feeAmount, '{}'), InventoryUnavailableError);
  assert.equal(count(db, 'sepay_transactions'), 0); assert.equal(count(db, 'payment_transaction_registry'), 0);
  assert.equal(store.getRequest(candidate.id)!.paymentStatus, 'pending');
  assert.equal(stock(store).reservedCount, 1);
});

test('quarantined Admin confirmation and completion are blocked atomically', t => {
  const { db, store, candidates } = fixture(); t.after(() => db.close());
  const id = candidates[0].id;
  assert.throws(() => store.updateRequest(id, 'processing', 'manual payment', 'confirmed'), InventoryUnavailableError);
  assert.throws(() => store.updateRequest(id, 'completed', 'manual delivery', 'confirmed'), InventoryUnavailableError);
  assert.equal(store.getRequest(id)!.status, 'new'); assert.equal(store.getRequest(id)!.paymentStatus, 'pending');
  assert.equal(stock(store).reservedCount, 1);
});

test('cancellation and expiry never release a quarantined hold with unknown ownership', t => {
  const { db, store, candidates } = fixture(); t.after(() => db.close());
  store.updateRequest(candidates[0].id, 'cancelled', 'customer cancelled');
  assert.equal(store.expireReservations(Date.now() + 60 * 60_000), 0);
  assert.equal(stock(store).reservedCount, 1);
  assert.equal(store.getLegacyReconciliations()[0].candidates.find(item => item.id === candidates[0].id)!.status, 'cancelled');
  assert.throws(() => store.createRequest(orderInput), InventoryUnavailableError);
  assert.equal(store.getRequestStats().total, 2);
});

test('explicit mapping grants unpaid candidates a fresh grace period and audits orphan release', t => {
  const { db, store, candidates } = fixture(2, 3, 4); t.after(() => db.close());
  db.prepare('UPDATE requests SET createdAt=? WHERE id=?').run('2000-01-01T00:00:00.000Z', candidates[0].id);
  const before = Date.now();
  assert.deepEqual(store.reconcileLegacyVoucher('40', [candidates[0].id], '  Verified the receipt and released orphan holds  '), { voucher: '40', mappedCount: 1, releasedCount: 2 });
  assert.deepEqual(store.getLegacyReconciliations(), []);
  assert.equal(stock(store).reservedCount, 1); assert.equal(stock(store).availableCount, 3);
  const reservation = db.prepare('SELECT expiresAt,state FROM request_reservations WHERE requestId=?').get(candidates[0].id)!;
  assert.ok(Date.parse(String(reservation.expiresAt)) >= before + 30 * 60_000);
  const audit = db.prepare('SELECT heldCount,mappedCount,releasedCount,requestIds,reason FROM legacy_voucher_reconciliation_audit').get()!;
  assert.equal(audit.heldCount, 3); assert.equal(audit.mappedCount, 1); assert.equal(audit.releasedCount, 2);
  assert.equal(audit.requestIds, JSON.stringify([candidates[0].id]));
  assert.equal(audit.reason, 'Verified the receipt and released orphan holds');
  assert.throws(() => db.prepare('UPDATE legacy_voucher_reconciliation_audit SET reason=?').run('tampered'), /immutable/);
  assert.throws(() => db.exec('DELETE FROM legacy_voucher_reconciliation_audit'), /immutable/);
  const publicAudit = store.commerce.listAudit().find(item => item.action === 'legacy.reservation_reconciled')!;
  assert.deepEqual(publicAudit.details, { heldCount: 3, mappedCount: 1, releasedCount: 2 });
  assert.equal(store.confirmSePayPayment('synthetic-reconciled-payment', candidates[0].id, candidates[0].feeAmount, '{}'), 'confirmed');
  store.updateRequest(candidates[0].id, 'completed', 'delivered after reconciliation');
  assert.equal(stock(store).stockCount, 3); assert.equal(stock(store).reservedCount, 0);
  assertIntegrity(db);
});

test('mapped paid historical holds never expire before delivery', t => {
  const { db, store, candidates } = fixture(); t.after(() => db.close());
  db.prepare("UPDATE requests SET paymentStatus='confirmed' WHERE id=?").run(candidates[0].id);
  store.reconcileLegacyVoucher('40', [candidates[0].id], 'Verified a historical paid receipt');
  db.prepare('UPDATE request_reservations SET expiresAt=?').run('2000-01-01T00:00:00.000Z');
  assert.equal(store.expireReservations(), 0); assert.equal(stock(store).reservedCount, 1);
  store.updateRequest(candidates[0].id, 'completed', 'delivered');
  assert.equal(stock(store).stockCount, 0); assert.equal(stock(store).reservedCount, 0);
});

test('identical sorted reconciliation retries return the original result without another audit', t => {
  const { db, store, candidates } = fixture(3, 2, 3); t.after(() => db.close());
  const ids = [candidates[0].id, candidates[1].id];
  const first = store.reconcileLegacyVoucher('40', ids, 'Reviewed two receipts');
  assert.deepEqual(store.reconcileLegacyVoucher('40', [...ids].reverse(), ' Reviewed two receipts '), first);
  assert.equal(count(db, 'legacy_voucher_reconciliation_audit'), 1);
  assert.throws(() => store.reconcileLegacyVoucher('40', [ids[0]], 'Reviewed two receipts'), InventoryUnavailableError);
  assert.throws(() => store.reconcileLegacyVoucher('40', ids, 'Different conclusion'), InventoryUnavailableError);
  assert.equal(stock(store).reservedCount, 2);
});

test('invalid and ineligible reconciliation selections roll back all stock and audit writes', t => {
  const { db, store, candidates } = fixture(3, 2, 3); t.after(() => db.close());
  store.updateRequest(candidates[2].id, 'cancelled', 'fixture');
  const foreign = store.createRequest({ ...orderInput, voucher: '50' });
  for (const ids of [[candidates[0].id, candidates[0].id], [foreign.id], ['missing-id'], [candidates[2].id], candidates.map(item => item.id)]) {
    assert.throws(() => store.reconcileLegacyVoucher('40', ids, 'Synthetic invalid selection'), InventoryUnavailableError);
    assert.equal(stock(store).reservedCount, 2); assert.equal(count(db, 'request_reservations'), 0);
    assert.equal(count(db, 'legacy_voucher_reconciliation_audit'), 0);
    assert.equal(store.getLegacyReconciliations().length, 1);
  }
  assert.throws(() => store.reconcileLegacyVoucher('40', [], '   '), InventoryUnavailableError);
  assert.throws(() => store.reconcileLegacyVoucher('invalid', [], 'Invalid voucher'), InventoryUnavailableError);
  assertIntegrity(db);
});

test('reconciliation rejects inconsistent or insufficient current stock without partial mapping', t => {
  const { db, store, candidates } = fixture(); t.after(() => db.close());
  db.prepare('UPDATE voucher_inventory SET stockCount=0 WHERE voucher=?').run('40');
  assert.throws(() => store.reconcileLegacyVoucher('40', [candidates[0].id], 'Receipt reviewed'), InventoryUnavailableError);
  db.prepare('UPDATE voucher_inventory SET stockCount=1,reservedCount=0 WHERE voucher=?').run('40');
  assert.throws(() => store.reconcileLegacyVoucher('40', [candidates[0].id], 'Receipt reviewed'), InventoryUnavailableError);
  assert.equal(count(db, 'request_reservations'), 0); assert.equal(count(db, 'legacy_voucher_reconciliation_audit'), 0);
  assert.equal(store.getLegacyReconciliations().length, 1);
});

test('audit insertion failure rolls back reservations, stock release and quarantine resolution', t => {
  const { db, store, candidates } = fixture(2, 3, 3); t.after(() => db.close());
  db.exec("CREATE TRIGGER reject_reconciliation_audit BEFORE INSERT ON legacy_voucher_reconciliation_audit BEGIN SELECT RAISE(ABORT,'synthetic audit failure'); END");
  assert.throws(() => store.reconcileLegacyVoucher('40', [candidates[0].id], 'Receipt reviewed'), /synthetic audit failure/);
  assert.equal(stock(store).reservedCount, 3); assert.equal(count(db, 'request_reservations'), 0);
  assert.equal(count(db, 'legacy_voucher_reconciliation_audit'), 0); assert.equal(store.getLegacyReconciliations().length, 1);
  assertIntegrity(db);
});

test('v1 oldest-first attribution is removed when its historical ownership is ambiguous', t => {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  const initial = createStore(db); const older = initial.createRequest(orderInput); initial.createRequest(orderInput);
  db.prepare('UPDATE requests SET createdAt=?').run('2000-01-01T00:00:00.000Z');
  db.prepare('UPDATE voucher_inventory SET tracked=1,stockCount=2,reservedCount=1 WHERE voucher=?').run('40');
  db.prepare("INSERT INTO request_reservations VALUES (?,'voucher','40',1,'reserved',?)").run(older.id, '2099-01-01T00:00:00.000Z');
  db.prepare('UPDATE legacy_migrations SET appliedAt=? WHERE version=1').run('2001-01-01T00:00:00.000Z');
  db.prepare('DELETE FROM legacy_migrations WHERE version=2').run();
  const store = createStore(db);
  assert.equal(count(db, 'request_reservations'), 0); assert.equal(stock(store).reservedCount, 1);
  assert.equal(store.getLegacyReconciliations()[0].candidates.length, 2);
  assertIntegrity(db);
});

test('v1 exact historical holds and newer exact holds are preserved', t => {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  const initial = createStore(db); initial.setVoucherInventory('40', 3);
  const historical = initial.createRequest(orderInput); const newer = initial.createRequest(orderInput);
  db.prepare('UPDATE requests SET createdAt=? WHERE id=?').run('2000-01-01T00:00:00.000Z', historical.id);
  db.prepare('UPDATE requests SET createdAt=? WHERE id=?').run('2002-01-01T00:00:00.000Z', newer.id);
  db.prepare('UPDATE legacy_migrations SET appliedAt=? WHERE version=1').run('2001-01-01T00:00:00.000Z');
  db.prepare('DELETE FROM legacy_migrations WHERE version=2').run();
  const store = createStore(db);
  assert.equal(count(db, 'request_reservations'), 2); assert.equal(stock(store).reservedCount, 2);
  assert.deepEqual(store.getLegacyReconciliations(), []);
  assertIntegrity(db);
});

test('migration refuses an aggregate smaller than exact owned holds without altering ownership', t => {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  const initial = createStore(db); initial.setVoucherInventory('40', 1); initial.createRequest(orderInput);
  db.prepare('UPDATE voucher_inventory SET reservedCount=0 WHERE voucher=?').run('40');
  db.prepare('DELETE FROM legacy_migrations WHERE version IN (1,2)').run();
  assert.throws(() => createStore(db), InventoryUnavailableError);
  assert.equal(count(db, 'request_reservations'), 1); assert.equal(count(db, 'legacy_migrations'), 0);
  assert.equal(count(db, 'legacy_voucher_quarantines'), 0); assertIntegrity(db);
});
