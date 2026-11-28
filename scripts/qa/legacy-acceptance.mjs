import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { withQaPostgres } from './postgres-assertions.mjs';

export async function checkLegacyReconciliation({ check, request, status, admin, customer, anonymous, sandbox, privacyConsentVersion, webhook }) {
  const fixtures = sandbox.legacyFixtures; assert.ok(fixtures);
  const api = fixtures.api; const candidate = api.candidateIds[0];
  const action = { action: 'reconcile_legacy_voucher', voucher: api.voucher, requestIds: [candidate], reason: 'Synthetic receipt checked; orphan hold released' };
  const transactionId = 700000001; let newRequestId;
  const read = callback => withQaPostgres(sandbox, callback);
  const inventory = async (voucher) => (await read(async (db) => ({ ...(await db.prepare("SELECT stock_count,reserved_count FROM voucher_inventory WHERE voucher=$1").get(voucher)) })));
  const reservation = async (id) => (await read(async (db) => { const row = (await db.prepare("SELECT state,expires_at FROM request_reservations WHERE request_id=$1").get(id)); return row ? { ...row } : null; }));
  const auditCount = async (voucher) => (await read(async (db) => (await db.prepare("SELECT COUNT(*) AS count FROM legacy_voucher_reconciliation_audit WHERE voucher=$1").get(voucher)).count));
  const act = async (data, expected = 200, overrides = {}) => status(await request('/api/admin/commerce', { method: 'POST', actor: admin, data, ...overrides }), expected);
  const transferCode = 'DATHO' + candidate.replaceAll('-', '').slice(0, 12).toUpperCase();
  await check('legacy migration quarantines ambiguous holds and reconciliation enforces role and CSRF', async () => {
    status(await request('/api/admin/commerce', { actor: anonymous }), 401);
    status(await request('/api/admin/commerce', { actor: customer }), 401);
    await act(action, 401, { actor: anonymous }); await act(action, 401, { actor: customer }); await act(action, 403, { origin: 'https://evil.example' });
    const items = status(await request('/api/admin/commerce', { actor: admin }), 200).reconciliations;
    for (const fixture of [fixtures.api, fixtures.orphan, fixtures.browser]) {
      const entry = items.find((item) => item.voucher === fixture.voucher); assert.ok(entry); assert.equal(entry.heldCount, 2);
      assert.deepEqual(new Set(entry.candidates.map((item) => item.id)), new Set(fixture.candidateIds));
    }
    assert.deepEqual((await inventory(api.voucher)), { stockCount: 6, reservedCount: 3 });
    assert.equal((await reservation(api.knownRequestId)).state, 'reserved'); assert.equal((await reservation(candidate)), null);
  });
  await check('legacy reconciliation rejects malformed, foreign, duplicate, excess and inactive selections atomically', async () => {
    await act({ ...action, requestIds: 'invalid' }, 400); await act({ ...action, requestIds: [1] }, 400);
    for (const requestIds of [['missing-id'], [randomUUID()], [api.knownRequestId], [candidate, candidate], api.candidateIds]) await act({ ...action, requestIds }, 409);
    await act({ ...action, reason: '   ' }, 409); await act({ ...action, voucher: '40' }, 409);
    status(await request('/api/admin/requests/' + api.candidateIds[2], { method: 'PATCH', actor: admin, data: { status: 'cancelled', internalNote: 'Synthetic cancelled candidate' } }), 200);
    await act({ ...action, requestIds: [api.candidateIds[2]] }, 409);
    assert.deepEqual((await inventory(api.voucher)), { stockCount: 6, reservedCount: 3 }); assert.equal((await auditCount(api.voucher)), 0);
    for (const id of api.candidateIds) assert.equal((await reservation(id)), null);
  });
  await check('quarantined payment and Admin confirmation retry without consuming ledgers or another order hold', async () => {
    status(await webhook({ totalAmount: 20000, transferCode }, { id: transactionId }), 500);
    for (const nextStatus of ['processing', 'completed']) status(await request('/api/admin/requests/' + candidate, { method: 'PATCH', actor: admin, data: { status: nextStatus, paymentStatus: 'confirmed', internalNote: 'Synthetic blocked confirmation' } }), 409);
    (await read(async (db) => { assert.equal((await db.prepare("SELECT payment_status FROM requests WHERE id=$1").get(candidate)).paymentStatus, 'pending'); assert.equal((await db.prepare("SELECT COUNT(*) AS count FROM payment_transaction_registry WHERE transaction_id=$1").get(String(transactionId))).count, 0); assert.equal((await db.prepare("SELECT COUNT(*) AS count FROM sepay_transactions WHERE transaction_id=$1").get(String(transactionId))).count, 0); }));
    const input = { type: 'order', quantity: 1, name: 'Synthetic Customer', phone: '0900000001', email: 'customer@example.test', address: 'Synthetic local fixture', productUrl: 'https://shopee.vn/synthetic-new-hold', voucher: api.voucher, warranty: false, privacyConsentVersion };
    newRequestId = status(await request('/api/requests', { method: 'POST', actor: customer, headers: { 'Idempotency-Key': randomUUID() }, data: input }), 201).id;
    assert.equal((await reservation(newRequestId)).state, 'reserved'); assert.equal((await reservation(api.knownRequestId)).state, 'reserved');
    assert.deepEqual((await inventory(api.voucher)), { stockCount: 6, reservedCount: 4 });
  });
  await check('legacy mapping releases only the audited orphan count and identical retries are idempotent', async () => {
    const result = (await act(action)).reconciliation; assert.deepEqual(result, { voucher: api.voucher, mappedCount: 1, releasedCount: 1 });
    assert.deepEqual((await act({ ...action, reason: '  ' + action.reason + '  ' })).reconciliation, result);
    await act({ ...action, requestIds: [] }, 409); await act({ ...action, reason: 'Different conclusion' }, 409);
    assert.equal((await auditCount(api.voucher)), 1); assert.deepEqual((await inventory(api.voucher)), { stockCount: 6, reservedCount: 3 });
    assert.ok(Date.parse((await reservation(candidate)).expiresAt) > Date.now() + 29 * 60000, 'Mapped unpaid order receives a fresh grace period');
    assert.equal((await reservation(api.knownRequestId)).state, 'reserved'); assert.equal((await reservation(newRequestId)).state, 'reserved');
  });
  await check('previously blocked SePay callback confirms once after mapping and fulfillment preserves all other holds', async () => {
    for (let count = 0; count < 2; count++) status(await webhook({ totalAmount: 20000, transferCode }, { id: transactionId }), 200);
    (await read(async (db) => { assert.equal((await db.prepare("SELECT payment_status FROM requests WHERE id=$1").get(candidate)).paymentStatus, 'confirmed'); assert.equal((await db.prepare("SELECT COUNT(*) AS count FROM sepay_transactions WHERE transaction_id=$1").get(String(transactionId))).count, 1); }));
    for (let count = 0; count < 2; count++) status(await request('/api/admin/requests/' + candidate, { method: 'PATCH', actor: admin, data: { status: 'completed', internalNote: 'Synthetic delivery after reconciliation' } }), 200);
    assert.deepEqual((await inventory(api.voucher)), { stockCount: 5, reservedCount: 2 }); assert.equal((await reservation(candidate)).state, 'consumed');
    assert.equal((await reservation(api.knownRequestId)).state, 'reserved'); assert.equal((await reservation(newRequestId)).state, 'reserved');
  });
  await check('explicit release-all is audited once and keeps the independent browser quarantine intact', async () => {
    const input = { ...action, voucher: fixtures.orphan.voucher, requestIds: [], reason: 'Synthetic review proved historical holds orphaned' };
    for (let count = 0; count < 2; count++) assert.deepEqual((await act(input)).reconciliation, { voucher: fixtures.orphan.voucher, mappedCount: 0, releasedCount: 2 });
    assert.deepEqual((await inventory(fixtures.orphan.voucher)), { stockCount: 4, reservedCount: 0 }); assert.equal((await auditCount(fixtures.orphan.voucher)), 1);
    const remaining = status(await request('/api/admin/commerce', { actor: admin }), 200).reconciliations;
    assert.equal(remaining.length, 1); assert.equal(remaining[0].voucher, fixtures.browser.voucher); assert.equal(remaining[0].heldCount, 2); assert.equal(remaining[0].candidates.length, 3);
  });
}
