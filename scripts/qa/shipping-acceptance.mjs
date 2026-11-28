import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { withQaPostgres } from './postgres-assertions.mjs';

// Receives only the isolated runner's loopback client, never a remote URL.
export async function checkShipping({ check, request, status, customer, other, admin, anonymous, webhook, privacyConsentVersion, sandbox }) {
  assert.equal(new URL(sandbox.baseUrl).hostname, '127.0.0.1');
  const body = { type: 'order', quantity: 1, name: 'Synthetic Customer', phone: '0900000001', email: 'customer@example.test', productUrl: 'https://shopee.vn/synthetic-shipping', productDetails: 'No merchant purchase or carrier booking', voucher: '40', address: 'Synthetic local delivery address', warranty: false, note: '', privacyConsentVersion };
  const path = id => '/api/admin/requests/' + id + '/shipment';
  const update = (id, data, actor = admin, extra = {}) => request(path(id), { method: 'PATCH', actor, data, ...extra });
  const preparing = { status: 'preparing', carrier: '', trackingNumber: '', expectedVersion: 0 };
  const read = callback => withQaPostgres(sandbox, callback);
  const inventory = async () => (await read(async db => (await db.prepare("SELECT stock_count,reserved_count FROM voucher_inventory WHERE voucher='40'").get())));
  let receipt;
  await check('shipping mutation requires Admin, same origin and bounded valid JSON', async () => {
    const missing = randomUUID();
    status(await update(missing, preparing, anonymous), 401);
    status(await update(missing, preparing, customer), 401);
    status(await update(missing, preparing, admin, { origin: 'https://untrusted.example.test' }), 403);
    status(await update(missing, { ...preparing, expectedVersion: '0' }), 400);
    status(await update(missing, { ...preparing, status: 'unknown' }), 400);
    status(await update(missing, { ...preparing, carrier: 'x'.repeat(3000) }), 413);
    status(await update(missing, preparing), 404);
  });
  const created = await check('shipping cannot start before payment or be created by a customer', async () => {
    status(await request('/api/admin/inventory', { method: 'POST', actor: admin, data: { type: 'voucher', voucher: '40', stockCount: 10 } }), 200);
    receipt = status(await request('/api/requests', { method: 'POST', actor: customer, headers: { 'Idempotency-Key': randomUUID() }, data: body }), 201);
    status(await update(receipt.id, preparing), 409);
    status(await update(receipt.id, preparing, other), 401);
    assert.equal((await read(async db => (await db.prepare("SELECT count(*) AS count FROM request_shipments WHERE request_id=$1").get(receipt.id)).count)), 0);
    status(await webhook({ totalAmount: receipt.payment.amount, transferCode: receipt.payment.transferCode }), 200);
    return true;
  });
  if (!created) return;
  const shipped = await check('shipping tracks forward states and rejects stale or bypassed updates', async () => {
    const first = status(await update(receipt.id, preparing), 200).shipment;
    assert.equal(first.version, 1); assert.equal(first.events.length, 1);
    const adminReceipt = status(await request('/admin/requests/' + receipt.id, { actor: admin }), 200);
    assert.ok(adminReceipt.includes(receipt.id), 'Admin SSR must serialize a populated shipment timeline');
    const retry = status(await update(receipt.id, preparing), 200).shipment;
    assert.equal(retry.version, 1); assert.equal(retry.events.length, 1);
    const shipping = { status: 'shipped', carrier: 'SYNTHETIC CARRIER', trackingNumber: 'SYNTHETIC-TRACK-001', expectedVersion: 1 };
    status(await update(receipt.id, { ...shipping, trackingNumber: '' }), 400);
    status(await update(receipt.id, { ...shipping, expectedVersion: 99 }), 409);
    const next = status(await update(receipt.id, shipping), 200).shipment;
    assert.equal(next.version, 2); assert.deepEqual(next.events.map(event => event.status), ['preparing', 'shipped']);
    status(await update(receipt.id, { ...preparing, expectedVersion: 2 }), 409);
    status(await request('/api/admin/requests/' + receipt.id, { method: 'PATCH', actor: admin, data: { status: 'completed', paymentStatus: 'confirmed', internalNote: 'Must use shipment timeline' } }), 409);
    assert.equal((await read(async db => (await db.prepare("SELECT status FROM requests WHERE id=$1").get(receipt.id)).status)), 'processing');
    const owner = status(await request('/khach-hang', { actor: customer }), 200);
    const outsider = status(await request('/khach-hang', { actor: other }), 200);
    assert.ok(owner.includes(shipping.trackingNumber), 'Owner SSR must display tracking');
    assert.ok(!outsider.includes(shipping.trackingNumber), 'Other customer must not see tracking');
    return true;
  });
  if (!shipped) return;
  await check('delivered and returned shipments complete once without restocking or sending refunds', async () => {
    const before = (await inventory());
    const delivered = { status: 'delivered', carrier: 'SYNTHETIC CARRIER', trackingNumber: 'SYNTHETIC-TRACK-001', expectedVersion: 2 };
    const response = await update(receipt.id, delivered);
    assert.match(response.headers.get('cache-control'), /no-store/);
    const done = status(response, 200).shipment;
    assert.equal(done.version, 3); assert.equal(done.events.length, 3);
    assert.equal(status(await update(receipt.id, delivered), 200).shipment.version, 3);
    const completed = (await read(async db => (await db.prepare("SELECT status,payment_status FROM requests WHERE id=$1").get(receipt.id))));
    assert.deepEqual({ ...completed }, { status: 'completed', paymentStatus: 'confirmed' });
    const after = (await inventory());
    assert.equal(after.stockCount, before.stockCount - 1); assert.equal(after.reservedCount, before.reservedCount - 1);
    const returned = status(await update(receipt.id, { ...delivered, status: 'returned', expectedVersion: 3 }), 200).shipment;
    assert.equal(returned.version, 4); assert.equal(returned.events.length, 4);
    assert.deepEqual({ ...(await inventory()) }, { ...after });
    assert.equal((await read(async db => (await db.prepare("SELECT payment_status FROM requests WHERE id=$1").get(receipt.id)).paymentStatus)), 'confirmed');
  });
}
