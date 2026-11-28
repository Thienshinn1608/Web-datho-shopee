import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { withQaPostgres } from './postgres-assertions.mjs';

// Only the isolated loopback runner is accepted. Refund calls record synthetic
// reconciliation evidence; this module never calls a bank or sends money.
export async function checkLegacySupport({ check, request, status, customer, other, admin, anonymous, webhook, privacyConsentVersion, sandbox, client, register }) {
  assert.equal(new URL(sandbox.baseUrl).hostname, '127.0.0.1');
  const owner = client(); const erasedOwner = client();
  const read = callback => withQaPostgres(sandbox, callback);
  const customerPath = id => '/api/requests/' + id + '/support';
  const adminPath = id => '/api/admin/requests/' + id + '/support';
  const claim = (id, data, actor = owner, options = {}) => request(customerPath(id), { method: 'POST', actor, data, ...options });
  const decide = (id, data, actor = admin, options = {}) => request(adminPath(id), { method: 'PATCH', actor, data, ...options });
  const update = (id, data) => request('/api/admin/requests/' + id, { method: 'PATCH', actor: admin, data });
  const shipment = (id, data) => request('/api/admin/requests/' + id + '/shipment', { method: 'PATCH', actor: admin, data });
  const inventory = async () => (await read(async db => ({ ...(await db.prepare("SELECT stock_count,reserved_count FROM voucher_inventory WHERE voucher='40'").get()) })));
  const reservation = async id => (await read(async db => (await db.prepare("SELECT state FROM request_reservations WHERE request_id=$1").get(id))?.state));
  const create = async (input, actor = owner) => status(await request('/api/requests', { method: 'POST', actor, headers: { 'Idempotency-Key': randomUUID() }, data: { ...input, privacyConsentVersion } }), 201);
  const physical = warranty => ({ type: 'order', quantity: 1, name: 'Synthetic Support Customer', phone: '0900000001', email: 'support@example.test', productUrl: 'https://shopee.vn/synthetic-support', productDetails: 'Synthetic only; no merchant purchase', voucher: '40', address: 'Synthetic local address', warranty, note: '' });
  const pay = async receipt => status(await webhook({ totalAmount: receipt.payment.amount, transferCode: receipt.payment.transferCode }), 200);
  const refundInput = { kind: 'refund', reason: 'Synthetic request for manual refund review' };
  const prepared = { status: 'preparing', carrier: '', trackingNumber: '', expectedVersion: 0 };
  let unpaid; let cancelled; let warrantyOrder; let shippedOrder; let secretOrder; let refundedClaim; let activeClaim; let privacyId; let privacyScopeFixtures;

  const ready = await check('legacy support fixtures use synthetic OTP customers and isolated inventory', async () => {
    await register('support@example.test', owner); await register('support-erasure@example.test', erasedOwner);
    status(await request('/api/admin/inventory', { method: 'POST', actor: admin, data: { type: 'voucher', voucher: '40', stockCount: 50 } }), 200);
    unpaid = await create(physical(false));
    return true;
  });
  if (!ready) return;

  await check('legacy support APIs enforce role, owner, same origin, bounded JSON and valid input', async () => {
    status(await request(customerPath(unpaid.id), { actor: anonymous }), 401);
    status(await request(adminPath(unpaid.id), { actor: customer }), 401);
    status(await claim(unpaid.id, refundInput, anonymous), 401);
    status(await decide(unpaid.id, {}, customer), 401);
    status(await claim(unpaid.id, refundInput, owner, { origin: 'https://untrusted.example.test' }), 403);
    status(await decide(unpaid.id, {}, admin, { origin: 'https://untrusted.example.test' }), 403);
    status(await request(customerPath(unpaid.id), { method: 'POST', actor: owner, raw: '{' }), 400);
    status(await request(customerPath(unpaid.id), { method: 'POST', actor: owner, raw: JSON.stringify({ reason: 'x'.repeat(16001) }) }), 413);
    status(await request(adminPath(unpaid.id), { method: 'PATCH', actor: admin, raw: '{' }), 400);
    status(await claim(unpaid.id, { ...refundInput, reason: 'short' }), 400);
    status(await claim(unpaid.id, { ...refundInput, kind: 'unknown' }), 400);
    status(await request(customerPath(unpaid.id), { actor: other }), 404);
    status(await claim(unpaid.id, refundInput, other), 404);
    status(await claim(unpaid.id, refundInput), 409);
    status(await claim(unpaid.id, { kind: 'warranty', reason: 'Synthetic unpaid warranty request' }), 409);
    assert.equal((await read(async db => (await db.prepare("SELECT COUNT(*) AS count FROM legacy_support_claims WHERE request_id=$1").get(unpaid.id)).count)), 0);
    status(await update(unpaid.id, { status: 'cancelled', internalNote: 'Synthetic unpaid fixture closed' }), 200);
  });

  const approved = await check('legacy undelivered refunds require the full server fee and a current case version', async () => {
    cancelled = await create(physical(false)); await pay(cancelled);
    const created = status(await claim(cancelled.id, refundInput), 200).claim;
    assert.equal(created.status, 'open'); assert.equal(created.version, 1); assert.equal(created.approvedAmount, 0);
    status(await claim(cancelled.id, refundInput), 409);
    status(await decide(unpaid.id, { claimId: created.id, action: 'reject', note: '', expectedVersion: 1 }), 404);
    status(await decide(cancelled.id, { claimId: created.id, action: 'approve_refund', amount: cancelled.payment.amount, note: '', expectedVersion: '1' }), 400);
    status(await decide(cancelled.id, { claimId: created.id, action: 'approve_refund', amount: cancelled.payment.amount, note: '', expectedVersion: 99 }), 409);
    status(await decide(cancelled.id, { claimId: created.id, action: 'approve_refund', amount: cancelled.payment.amount - 1, note: '', expectedVersion: 1 }), 409);
    const result = status(await decide(cancelled.id, { claimId: created.id, action: 'approve_refund', amount: cancelled.payment.amount, note: 'Synthetic review only; no transfer', expectedVersion: 1 }), 200).claim;
    assert.equal(result.status, 'refund_approved'); assert.equal(result.version, 2); assert.equal(result.approvedAmount, cancelled.payment.amount);
    return result;
  });
  if (approved) {
    await check('legacy approved refunds hold fulfillment until recorded and release only their reservation once', async () => {
      const before = (await inventory()); assert.equal((await reservation(cancelled.id)), 'reserved');
      status(await update(cancelled.id, { status: 'completed', internalNote: 'Synthetic forbidden fulfillment' }), 409);
      status(await shipment(cancelled.id, prepared), 409);
      const first = { claimId: approved.id, action: 'record_refund', reference: 'SYNTHETIC-LEGACY-SUPPORT-FULL-A', amount: cancelled.payment.amount - 1, expectedVersion: 2 };
      const partial = status(await decide(cancelled.id, first), 200).claim;
      assert.equal(partial.status, 'refund_approved'); assert.equal(partial.version, 3); assert.equal((await reservation(cancelled.id)), 'reserved');
      status(await decide(cancelled.id, { ...first, reference: 'SYNTHETIC-LEGACY-SUPPORT-OVER', amount: 2, expectedVersion: 3 }), 409);
      status(await decide(cancelled.id, { ...first, reference: 'SYNTHETIC-LEGACY-SUPPORT-STALE', amount: 1 }), 409);
      const final = status(await decide(cancelled.id, { ...first, reference: 'SYNTHETIC-LEGACY-SUPPORT-FULL-B', amount: 1, expectedVersion: 3 }), 200).claim;
      assert.equal(final.status, 'refunded'); assert.equal(final.version, 4); assert.equal(final.refundedAmount, cancelled.payment.amount);
      assert.equal(status(await decide(cancelled.id, first), 200).claim.version, 4);
      status(await decide(cancelled.id, { ...first, amount: 1 }), 409);
      status(await claim(cancelled.id, refundInput), 409);
      const current = status(await request('/api/requests/' + cancelled.id, { actor: owner }), 200);
      assert.equal(current.status, 'cancelled'); assert.equal(current.paymentStatus, 'confirmed');
      assert.equal((await reservation(cancelled.id)), 'released');
      assert.deepEqual((await inventory()), { stockCount: before.stockCount, reservedCount: before.reservedCount - 1 });
      (await read(async db => {
        const totals = (await db.prepare("SELECT COUNT(*) AS count,SUM(amount) AS amount FROM legacy_support_refunds WHERE request_id=$1").get(cancelled.id));
        assert.equal(totals.count, 2); assert.equal(totals.amount, cancelled.payment.amount);
      }));
    });
  }

  const warrantyReady = await check('legacy purchased warranty requires completion and resolves through a versioned case', async () => {
    warrantyOrder = await create(physical(true)); await pay(warrantyOrder);
    status(await claim(warrantyOrder.id, { kind: 'warranty', reason: 'Synthetic warranty review before delivery' }), 409);
    status(await update(warrantyOrder.id, { status: 'completed', internalNote: 'SYNTHETIC-PRIVATE-ADMIN-NOTE' }), 200);
    const opened = status(await claim(warrantyOrder.id, { kind: 'warranty', reason: 'Synthetic purchased warranty review' }), 200).claim;
    status(await decide(warrantyOrder.id, { claimId: opened.id, action: 'approve_refund', amount: 1, note: '', expectedVersion: 1 }), 409);
    const resolved = status(await decide(warrantyOrder.id, { claimId: opened.id, action: 'resolve', note: 'Synthetic manual entitlement review completed', expectedVersion: 1 }), 200).claim;
    assert.equal(resolved.status, 'resolved'); assert.equal(resolved.version, 2);
    status(await decide(warrantyOrder.id, { claimId: opened.id, action: 'resolve', note: '', expectedVersion: 1 }), 409);
    const response = await request(customerPath(warrantyOrder.id), { actor: owner });
    const data = status(response, 200); assert.match(response.headers.get('cache-control'), /no-store/);
    assert.equal(data.claims[0].id, opened.id); assert.ok(!JSON.stringify(data).includes('SYNTHETIC-PRIVATE-ADMIN-NOTE'));
    const adminResponse = await request(adminPath(warrantyOrder.id), { actor: admin }); status(adminResponse, 200); assert.match(adminResponse.headers.get('cache-control'), /no-store/);
    assert.ok(status(await request('/khach-hang', { actor: owner }), 200).includes(opened.reason));
    assert.ok(status(await request('/admin/requests/' + warrantyOrder.id, { actor: admin }), 200).includes(opened.reason));
    return true;
  });

  await check('legacy refund after dispatch preserves shipment facts and permits terminal reconciliation without restocking', async () => {
    shippedOrder = await create(physical(false)); await pay(shippedOrder);
    status(await shipment(shippedOrder.id, prepared), 200);
    const dispatched = { status: 'shipped', carrier: 'SYNTHETIC SUPPORT CARRIER', trackingNumber: 'SYNTHETIC-SUPPORT-TRACK', expectedVersion: 1 };
    status(await shipment(shippedOrder.id, dispatched), 200);
    const opened = status(await claim(shippedOrder.id, refundInput), 200).claim;
    status(await decide(shippedOrder.id, { claimId: opened.id, action: 'approve_refund', amount: shippedOrder.payment.amount, note: 'Synthetic in-flight review', expectedVersion: 1 }), 200);
    const before = (await inventory());
    status(await decide(shippedOrder.id, { claimId: opened.id, action: 'record_refund', reference: 'SYNTHETIC-LEGACY-SUPPORT-SHIPPED', amount: shippedOrder.payment.amount, expectedVersion: 2 }), 200);
    (await read(async db => {
      assert.equal((await db.prepare("SELECT status FROM requests WHERE id=$1").get(shippedOrder.id)).status, 'processing');
      assert.equal((await db.prepare("SELECT status FROM request_shipments WHERE request_id=$1").get(shippedOrder.id)).status, 'shipped');
    }));
    assert.equal((await reservation(shippedOrder.id)), 'reserved'); assert.deepEqual((await inventory()), before);
    status(await shipment(shippedOrder.id, { ...dispatched, status: 'delivered', expectedVersion: 2 }), 200);
    const consumed = (await inventory());
    assert.deepEqual(consumed, { stockCount: before.stockCount - 1, reservedCount: before.reservedCount - 1 });
    status(await shipment(shippedOrder.id, { ...dispatched, status: 'returned', expectedVersion: 3 }), 200);
    assert.equal((await reservation(shippedOrder.id)), 'consumed'); assert.deepEqual((await inventory()), consumed);
  });

  const secretReady = await check('legacy support discloses no delivered credentials and permits bounded completed-order refunds', async () => {
    const plan = await read(async db => {
      for (const value of ['phone_only', 'email_phone_voucher']) if ((await db.prepare("SELECT COUNT(*) AS count FROM account_inventory WHERE plan=$1 AND status='available'").get(value)).count === 0) return value;
      return undefined;
    });
    assert.ok(plan, 'A synthetic manual-delivery plan must have no available inventory');
    secretOrder = await create({ type: 'account', accountPlan: plan, quantity: 1, name: 'Synthetic Erasure Customer', phone: '0900000002', email: '', note: '' }, erasedOwner);
    await pay(secretOrder);
    const secret = 'SYNTHETIC-SUPPORT-DELIVERY-SECRET';
    status(await update(secretOrder.id, { status: 'completed', internalNote: 'SYNTHETIC-SUPPORT-PRIVATE-NOTE', accountsText: 'support-delivery@example.test | ' + secret }), 200);
    const lookup = status(await request('/api/accounts/lookup', { method: 'POST', actor: erasedOwner, data: { id: secretOrder.id, phone: '' } }), 200);
    assert.equal(lookup.accounts[0].password, secret);
    status(await claim(secretOrder.id, { kind: 'warranty', reason: 'Synthetic unsupported account warranty' }, erasedOwner), 409);
    const opened = status(await claim(secretOrder.id, { kind: 'refund', reason: 'SYNTHETIC-ERASURE-REFUND-REASON' }, erasedOwner), 200).claim;
    status(await decide(secretOrder.id, { claimId: opened.id, action: 'approve_refund', amount: secretOrder.payment.amount + 1, note: '', expectedVersion: 1 }), 409);
    status(await decide(secretOrder.id, { claimId: opened.id, action: 'approve_refund', amount: 1000, note: 'SYNTHETIC-ERASURE-REFUND-NOTE', expectedVersion: 1 }), 200);
    status(await decide(secretOrder.id, { claimId: opened.id, action: 'record_refund', reference: 'SYNTHETIC-LEGACY-SUPPORT-FULL-A', amount: 1000, expectedVersion: 2 }), 409);
    refundedClaim = status(await decide(secretOrder.id, { claimId: opened.id, action: 'record_refund', reference: 'SYNTHETIC-LEGACY-SUPPORT-PARTIAL', amount: 1000, expectedVersion: 2 }), 200).claim;
    assert.equal(refundedClaim.status, 'refunded'); assert.equal(refundedClaim.refundedAmount, 1000);
    status(await request('/api/accounts/lookup', { method: 'POST', actor: erasedOwner, data: { id: secretOrder.id, phone: '' } }), 404);
    for (const response of [await request(customerPath(secretOrder.id), { actor: erasedOwner }), await request(adminPath(secretOrder.id), { actor: admin })]) {
      const serialized = JSON.stringify(status(response, 200));
      assert.ok(!serialized.includes(secret)); assert.ok(!serialized.includes('SYNTHETIC-SUPPORT-PRIVATE-NOTE')); assert.ok(!serialized.includes('support-delivery@example.test'));
    }
    status(await request(customerPath(secretOrder.id), { actor: owner }), 404);
    assert.ok(!status(await request('/khach-hang', { actor: other }), 200).includes(secret));
    return true;
  });

  if (secretReady) {
    const blocked = await check('legacy active support blocks erasure without changing customer, delivery or refund evidence', async () => {
      activeClaim = status(await claim(secretOrder.id, { kind: 'refund', reason: 'SYNTHETIC-ACTIVE-ERASURE-REASON' }, erasedOwner), 200).claim;
      privacyId = status(await request('/api/privacy/requests', { method: 'POST', actor: erasedOwner, data: { type: 'deletion', message: 'Synthetic erase review only' } }), 201).id;
      status(await request('/api/admin/privacy/' + privacyId, { method: 'PATCH', actor: admin, data: { status: 'completed', internalNote: '', erase: true } }), 400);
      (await read(async db => {
        assert.equal((await db.prepare("SELECT COUNT(*) AS count FROM users WHERE id=$1").get(activeClaim.userId)).count, 1);
        assert.equal((await db.prepare("SELECT COUNT(*) AS count FROM delivered_accounts WHERE request_id=$1").get(secretOrder.id)).count, 1);
        assert.equal((await db.prepare("SELECT COUNT(*) AS count FROM legacy_support_refunds WHERE request_id=$1").get(secretOrder.id)).count, 1);
      }));
      return true;
    });
    const erased = blocked && await check('legacy closed support erases customer text and credentials while retaining financial reconciliation', async () => {
      status(await decide(secretOrder.id, { claimId: activeClaim.id, action: 'reject', note: 'SYNTHETIC-ACTIVE-ERASURE-NOTE', expectedVersion: 1 }), 200);
      const linkedId = status(await request('/api/privacy/requests', { method: 'POST', actor: client(), data: { type: 'access', requestId: secretOrder.id, phone: '0900000002', message: 'SYNTHETIC-MIXED-SCOPE-ERASURE-MESSAGE' } }), 201).id;
      const unrelatedRequestId = status(await request('/api/privacy/requests', { method: 'POST', actor: client(), data: { type: 'correction', requestId: unpaid.id, phone: '0900000001', message: 'SYNTHETIC-UNRELATED-REQUEST-PRIVACY-MESSAGE' } }), 201).id;
      const unrelatedOwnerId = status(await request('/api/privacy/requests', { method: 'POST', actor: owner, data: { type: 'access', message: 'SYNTHETIC-OTHER-OWNER-PRIVACY-MESSAGE' } }), 201).id;
      privacyScopeFixtures = (await read(async db => {
        const ticket = async id => ({ ...(await db.prepare("SELECT * FROM privacy_requests WHERE id=$1").get(id)) });
        return { linked: (await ticket(linkedId)), controls: [(await ticket(unrelatedRequestId)), (await ticket(unrelatedOwnerId))] };
      }));
      assert.equal(privacyScopeFixtures.linked.userId, null);
      assert.equal(privacyScopeFixtures.linked.requestId, secretOrder.id);
      assert.equal(privacyScopeFixtures.linked.phone, '0900000002');
      assert.equal(privacyScopeFixtures.linked.message, 'SYNTHETIC-MIXED-SCOPE-ERASURE-MESSAGE');
      status(await request('/api/admin/privacy/' + privacyId, { method: 'PATCH', actor: admin, data: { status: 'completed', internalNote: 'Synthetic verified erasure', erase: true } }), 200);
      (await read(async db => {
        assert.equal((await db.prepare("SELECT COUNT(*) AS count FROM users WHERE id=$1").get(activeClaim.userId)).count, 0);
        assert.equal((await db.prepare("SELECT COUNT(*) AS count FROM delivered_accounts WHERE request_id=$1").get(secretOrder.id)).count, 0);
        const record = (await db.prepare("SELECT user_id,name,phone,email FROM requests WHERE id=$1").get(secretOrder.id));
        assert.deepEqual({ ...record }, { userId: null, name: '', phone: '', email: '' });
        const claims = (await db.prepare("SELECT user_id,reason,note FROM legacy_support_claims WHERE request_id=$1").all(secretOrder.id));
        assert.equal(claims.length, 2); for (const item of claims) assert.deepEqual({ ...item }, { userId: null, reason: '', note: '' });
        const refund = (await db.prepare("SELECT reference,amount FROM legacy_support_refunds WHERE claim_id=$1").get(refundedClaim.id));
        assert.deepEqual({ ...refund }, { reference: 'SYNTHETIC-LEGACY-SUPPORT-PARTIAL', amount: 1000 });
        const audit = JSON.stringify((await db.prepare("SELECT details FROM legacy_support_audit WHERE request_id=$1").all(secretOrder.id)));
        assert.ok(!audit.includes('ERASURE-REASON')); assert.ok(!audit.includes('ERASURE-NOTE')); assert.ok(!audit.includes('DELIVERY-SECRET'));
        assert.deepEqual(await db.prepare("SELECT conname FROM pg_constraint WHERE connamespace=current_schema()::regnamespace AND contype='f' AND NOT convalidated").all(), []);
      }));
      status(await request(customerPath(secretOrder.id), { actor: erasedOwner }), 401);
      return true;
    });
    if (erased) await check('legacy account erasure scrubs guest request privacy tickets and preserves unrelated scopes', async () => {
      (await read(async db => {
        const ticket = async id => ({ ...(await db.prepare("SELECT * FROM privacy_requests WHERE id=$1").get(id)) });
        assert.deepEqual((await ticket(privacyScopeFixtures.linked.id)), { ...privacyScopeFixtures.linked, userId: null, requestId: null, phone: '', message: '' });
        for (const control of privacyScopeFixtures.controls) assert.deepEqual((await ticket(control.id)), control);
      }));
    });
  }
  // A failed prerequisite is already recorded by check(); keep independent
  // workflows running rather than concealing failures with cascade assertions.
  void warrantyReady;
}
