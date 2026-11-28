import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createStore } from '../../lib/storage/db.ts';
import { ShippingError, shipmentStatuses, type ShipmentStatus, type ShipmentUpdateInput } from '../../lib/orders/shipping.ts';

process.env.SESSION_SECRET = 'synthetic-shipping-fixture-secret-at-least-32-characters';
process.env.PAYMENT_SANDBOX = 'true';
const orderInput = { type: 'order' as const, quantity: 1, name: 'Synthetic fixture', phone: '0900000000', email: '', address: 'Fixture only', note: '', productUrl: 'https://shopee.vn/fixture', productDetails: '', voucher: '40', warranty: false };
type Store = ReturnType<typeof createStore>;
function fixture() { const db = new DatabaseSync(':memory:'); return { db, store: createStore(db) }; }
function paidOrder(store: Store) {
  const request = store.createRequest(orderInput);
  store.confirmSePayPayment('synthetic-' + request.id, request.id, request.feeAmount, '{}');
  return request;
}
function update(status: ShipmentStatus = 'preparing', expectedVersion = 0, carrier = '', trackingNumber = ''): ShipmentUpdateInput { return { status, expectedVersion, carrier, trackingNumber }; }
function move(store: Store, id: string, status: ShipmentStatus) {
  const current = store.getShipment(id);
  return store.updateShipment(id, update(status, current?.version ?? 0, status === 'preparing' ? '' : 'Synthetic Carrier', status === 'preparing' ? '' : 'SYNTHETIC_001'))!;
}
function count(db: DatabaseSync, table: string) { return Number(db.prepare('SELECT count(*) AS n FROM ' + table).get()!.n); }
function stock(store: Store) { return store.getVoucherInventory().find(item => item.voucher === '40')!; }
function shippingError(status: number) { return (error: unknown) => error instanceof ShippingError && error.status === status; }

test('shipping migration is additive, STRICT, rerunnable and foreign-key checked', t => {
  const { db, store } = fixture(); t.after(() => db.close());
  const request = paidOrder(store);
  const historical = store.getRequest(request.id);
  db.exec('DROP TABLE request_shipment_events; DROP TABLE request_shipments');
  const migrated = createStore(db);
  assert.deepEqual(migrated.getRequest(request.id), historical);
  const initial = move(migrated, request.id, 'preparing');
  const reopened = createStore(db); createStore(db);
  assert.deepEqual(reopened.getShipment(request.id), initial);
  for (const table of ['request_shipments', 'request_shipment_events']) {
    assert.equal(db.prepare('SELECT strict FROM pragma_table_list WHERE name=?').get(table)!.strict, 1);
  }
  assert.throws(() => db.prepare("INSERT INTO request_shipments VALUES (?,'preparing','','',1,?)").run('missing-request', new Date().toISOString()), /FOREIGN KEY/);
  assert.throws(() => db.prepare("INSERT INTO request_shipment_events VALUES (?,1,'preparing','','',?)").run('missing-shipment', new Date().toISOString()), /FOREIGN KEY/);
  assert.throws(() => db.prepare('UPDATE request_shipments SET version=?').run('not-an-integer'), /INTEGER/);
  assert.throws(() => db.prepare("UPDATE request_shipments SET status='invalid'").run(), /CHECK/);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(db.prepare('PRAGMA integrity_check').get()!.integrity_check, 'ok');
});

test('shipment history is plain serializable data across the server to client component boundary', t => {
  const { db, store } = fixture(); t.after(() => db.close()); const request = paidOrder(store);
  move(store, request.id, 'preparing'); move(store, request.id, 'shipped');
  const shipment = store.getShipment(request.id)!;
  assert.equal(Object.getPrototypeOf(shipment), Object.prototype);
  assert.equal(shipment.events.length, 2);
  for (const event of shipment.events) assert.equal(Object.getPrototypeOf(event), Object.prototype);
  assert.deepEqual(JSON.parse(JSON.stringify(shipment)), shipment);
});

test('shipping rejects malformed runtime payloads and URL tracking without creating data', t => {
  const { db, store } = fixture(); t.after(() => db.close()); const request = paidOrder(store);
  const badInputs: unknown[] = [null, [], {}, { ...update(), status: 'invalid' }, { ...update(), expectedVersion: -1 }, { ...update(), expectedVersion: 1.1 }, { ...update(), expectedVersion: Number.MAX_SAFE_INTEGER }, { ...update(), expectedVersion: '0' }, { ...update(), carrier: null }, { ...update(), trackingNumber: 10 }, update('preparing', 0, 'a'.repeat(81)), update('preparing', 0, '', 'a'.repeat(121)), update('preparing', 0, 'Carrier\n'), update('preparing', 0, 'Carrier\u202e'), update('preparing', 0, '', 'https://example.test/track'), update('preparing', 0, '', 'www.example.test'), update('preparing', 0, '', '//example'), update('shipped'), update('delivered'), update('returned')];
  for (const bad of badInputs) assert.throws(() => store.updateShipment(request.id, bad as ShipmentUpdateInput), shippingError(400));
  assert.equal(count(db, 'request_shipments'), 0); assert.equal(count(db, 'request_shipment_events'), 0);
  assert.equal(store.getRequest(request.id)!.status, 'new');
  assert.deepEqual(shipmentStatuses, ['preparing', 'shipped', 'delivered', 'returned']);
});

test('only paid physical requests with positive fees can start shipping', t => {
  const { db, store } = fixture(); t.after(() => db.close());
  assert.equal(store.getShipment('missing'), null); assert.equal(store.updateShipment('missing', update()), null);
  const unpaid = store.createRequest(orderInput);
  assert.throws(() => move(store, unpaid.id, 'preparing'), shippingError(409));
  const account = store.createRequest({ ...orderInput, type: 'account', accountPlan: 'phone_only' });
  store.confirmSePayPayment('synthetic-account', account.id, account.feeAmount, '{}');
  assert.throws(() => move(store, account.id, 'preparing'), shippingError(409));
  const zeroFee = paidOrder(store); db.prepare('UPDATE requests SET feeAmount=0 WHERE id=?').run(zeroFee.id);
  assert.throws(() => move(store, zeroFee.id, 'preparing'), shippingError(409));
  assert.equal(count(db, 'request_shipments'), 0);
});

test('cancelled, erased, completed and quarantined requests cannot start shipping', t => {
  const { db, store } = fixture(); t.after(() => db.close());
  const cancelled = store.createRequest(orderInput); store.updateRequest(cancelled.id, 'cancelled', '');
  db.prepare("UPDATE requests SET paymentStatus='confirmed' WHERE id=?").run(cancelled.id);
  assert.throws(() => move(store, cancelled.id, 'preparing'), shippingError(409));
  const erased = paidOrder(store); db.prepare("UPDATE requests SET name='' WHERE id=?").run(erased.id);
  assert.throws(() => move(store, erased.id, 'preparing'), shippingError(409));
  const completed = paidOrder(store); store.updateRequest(completed.id, 'completed', '');
  assert.throws(() => move(store, completed.id, 'preparing'), shippingError(409));
  const quarantined = paidOrder(store);
  db.prepare('INSERT INTO legacy_voucher_quarantines VALUES (?,1,?,NULL)').run('40', new Date().toISOString());
  db.prepare('INSERT INTO legacy_voucher_candidates VALUES (?,?)').run(quarantined.id, '40');
  assert.throws(() => move(store, quarantined.id, 'preparing'), shippingError(409));
  assert.equal(count(db, 'request_shipments'), 0);
});

test('guest shipping does not require a customer account, email or a second contact guard', t => {
  const { db, store } = fixture(); t.after(() => db.close());
  const guest = paidOrder(store);
  db.prepare("UPDATE requests SET phone='',email='',userId=NULL WHERE id=?").run(guest.id);
  assert.equal(move(store, guest.id, 'preparing').status, 'preparing');
});

test('shipping starts preparing and enforces each allowed forward transition', t => {
  const { db, store } = fixture(); t.after(() => db.close()); const request = paidOrder(store);
  for (const status of ['shipped', 'delivered', 'returned'] as const) assert.throws(() => move(store, request.id, status), shippingError(409));
  const preparing = move(store, request.id, 'preparing'); assert.equal(preparing.version, 1);
  assert.equal(store.getRequest(request.id)!.status, 'processing');
  for (const status of ['delivered', 'returned'] as const) assert.throws(() => move(store, request.id, status), shippingError(409));
  const shipped = move(store, request.id, 'shipped'); assert.equal(shipped.version, 2);
  assert.equal(store.getRequest(request.id)!.status, 'processing');
  assert.throws(() => move(store, request.id, 'preparing'), shippingError(409));
  const delivered = move(store, request.id, 'delivered'); assert.equal(delivered.version, 3);
  assert.equal(store.getRequest(request.id)!.status, 'completed');
  for (const status of ['preparing', 'shipped'] as const) assert.throws(() => move(store, request.id, status), shippingError(409));
  const returned = move(store, request.id, 'returned'); assert.equal(returned.version, 4);
  for (const status of ['preparing', 'shipped', 'delivered'] as const) assert.throws(() => move(store, request.id, status), shippingError(409));
  assert.deepEqual(returned.events.map(event => event.status), ['preparing', 'shipped', 'delivered', 'returned']);
  assert.ok(returned.events.every(event => Number.isFinite(Date.parse(event.createdAt))));
});

test('same-status metadata corrections are audited and exact retries are no-ops', t => {
  const { db, store } = fixture(); t.after(() => db.close()); const request = paidOrder(store);
  const initial = store.updateShipment(request.id, update())!;
  assert.deepEqual(store.updateShipment(request.id, update()), initial);
  const shipped = store.updateShipment(request.id, update('shipped', 1, ' Carrier ', ' TRACK_1 '))!;
  assert.equal(shipped.carrier, 'Carrier'); assert.equal(shipped.trackingNumber, 'TRACK_1');
  assert.deepEqual(store.updateShipment(request.id, update('shipped', 1, 'Carrier', 'TRACK_1')), shipped);
  assert.deepEqual(store.updateShipment(request.id, update('shipped', 2, 'Carrier', 'TRACK_1')), shipped);
  assert.throws(() => store.updateShipment(request.id, update('shipped', 0, 'Carrier', 'TRACK_1')), shippingError(409));
  assert.throws(() => store.updateShipment(request.id, update('shipped', 1, 'Carrier', 'TRACK_2')), shippingError(409));
  const corrected = store.updateShipment(request.id, update('shipped', 2, 'Carrier', 'TRACK_2'))!;
  assert.equal(corrected.version, 3); assert.equal(corrected.events.length, 3);
  const history = db.prepare('SELECT trackingNumber FROM request_shipment_events WHERE requestId=? ORDER BY version').all(request.id);
  assert.deepEqual(history.map(row => row.trackingNumber), ['', 'TRACK_1', 'TRACK_2']);
  assert.deepEqual(store.updateShipment(request.id, update('shipped', 2, 'Carrier', 'TRACK_2')), corrected);
  assert.equal(count(db, 'request_shipment_events'), 3);
});

test('independent admin snapshots cannot overwrite a newer shipment version', t => {
  const { db, store } = fixture(); t.after(() => db.close()); const request = paidOrder(store);
  const first = move(store, request.id, 'preparing'); const otherAdmin = createStore(db);
  const second = move(otherAdmin, request.id, 'shipped');
  assert.throws(() => store.updateShipment(request.id, update('shipped', first.version, 'Other Carrier', 'OTHER_001')), shippingError(409));
  assert.deepEqual(store.getShipment(request.id), second);
  assert.equal(count(db, 'request_shipment_events'), 2);
});

test('delivery consumes only the owned voucher once and return never refunds or recycles stock', t => {
  const { db, store } = fixture(); t.after(() => db.close()); store.setVoucherInventory('40', 3);
  const request = paidOrder(store); const other = paidOrder(store);
  move(store, request.id, 'preparing'); move(store, request.id, 'shipped');
  assert.equal(stock(store).stockCount, 3); assert.equal(stock(store).reservedCount, 2);
  const delivered = move(store, request.id, 'delivered');
  assert.equal(stock(store).stockCount, 2); assert.equal(stock(store).reservedCount, 1);
  assert.equal(db.prepare('SELECT state FROM request_reservations WHERE requestId=?').get(request.id)!.state, 'consumed');
  assert.equal(db.prepare('SELECT state FROM request_reservations WHERE requestId=?').get(other.id)!.state, 'reserved');
  assert.deepEqual(store.updateShipment(request.id, update('delivered', delivered.version - 1, delivered.carrier, delivered.trackingNumber)), delivered);
  move(store, request.id, 'returned');
  store.updateShipment(request.id, update('returned', 4, 'Corrected Carrier', 'RETURN_001'));
  store.updateRequest(request.id, 'completed', 'Same terminal status');
  assert.equal(stock(store).stockCount, 2); assert.equal(stock(store).reservedCount, 1);
  assert.equal(store.getRequest(request.id)!.paymentStatus, 'confirmed');
  assert.equal(count(db, 'sepay_transactions'), 2); assert.equal(count(db, 'commerce_refunds'), 0);
});

test('a shipment returned directly after dispatch completes and consumes once', t => {
  const { db, store } = fixture(); t.after(() => db.close()); store.setVoucherInventory('40', 1); const request = paidOrder(store);
  move(store, request.id, 'preparing'); move(store, request.id, 'shipped'); move(store, request.id, 'returned');
  assert.equal(store.getRequest(request.id)!.status, 'completed');
  assert.equal(stock(store).stockCount, 0); assert.equal(stock(store).reservedCount, 0);
  assert.equal(count(db, 'commerce_refunds'), 0);
});

test('generic status changes cannot bypass an active shipping workflow', t => {
  const { db, store } = fixture(); t.after(() => db.close()); const request = paidOrder(store);
  for (const shippingStatus of ['preparing', 'shipped'] as const) {
    const current = move(store, request.id, shippingStatus);
    for (const status of ['new', 'completed', 'cancelled'] as const) assert.throws(() => store.updateRequest(request.id, status, 'bypass'), shippingError(409));
    assert.equal(store.getRequest(request.id)!.status, 'processing'); assert.equal(store.getRequest(request.id)!.internalNote.includes('bypass'), false);
    assert.deepEqual(store.getShipment(request.id), current);
    assert.equal(store.updateRequest(request.id, 'processing', 'Allowed metadata correction')!.internalNote, 'Allowed metadata correction');
  }
  move(store, request.id, 'delivered');
  assert.throws(() => store.updateRequest(request.id, 'processing', 'bypass'), shippingError(409));
  assert.equal(store.updateRequest(request.id, 'completed', 'Allowed terminal note')!.internalNote, 'Allowed terminal note');
  const historical = paidOrder(store);
  assert.equal(store.updateRequest(historical.id, 'completed', '')!.status, 'completed');
  assert.equal(store.getShipment(historical.id), null);
});

test('payment confirmation keeps an expired paid shipping hold reserved', t => {
  const { db, store } = fixture(); t.after(() => db.close()); store.setVoucherInventory('40', 1); const request = paidOrder(store);
  move(store, request.id, 'preparing');
  db.prepare("UPDATE request_reservations SET expiresAt='2000-01-01' WHERE requestId=?").run(request.id);
  assert.equal(store.expireReservations(), 0);
  move(store, request.id, 'shipped'); move(store, request.id, 'delivered');
  assert.equal(stock(store).stockCount, 0); assert.equal(store.getRequest(request.id)!.paymentStatus, 'confirmed');
});

test('failed shipping writes roll back shipment, events, request and consumed stock together', t => {
  const { db, store } = fixture(); t.after(() => db.close()); store.setVoucherInventory('40', 1); const request = paidOrder(store);
  db.exec("CREATE TRIGGER fail_initial_shipping BEFORE INSERT ON request_shipment_events BEGIN SELECT RAISE(ABORT,'synthetic shipping failure'); END");
  assert.throws(() => move(store, request.id, 'preparing'), /synthetic shipping failure/);
  assert.equal(store.getShipment(request.id), null); assert.equal(store.getRequest(request.id)!.status, 'new');
  db.exec('DROP TRIGGER fail_initial_shipping');
  move(store, request.id, 'preparing'); const shipped = move(store, request.id, 'shipped');
  db.exec("CREATE TRIGGER fail_shipping BEFORE UPDATE OF status ON requests WHEN NEW.status='completed' BEGIN SELECT RAISE(ABORT,'synthetic shipping failure'); END");
  assert.throws(() => move(store, request.id, 'delivered'), /synthetic shipping failure/);
  assert.deepEqual(store.getShipment(request.id), shipped); assert.equal(count(db, 'request_shipment_events'), 2);
  assert.equal(store.getRequest(request.id)!.status, 'processing');
  assert.equal(stock(store).stockCount, 1); assert.equal(stock(store).reservedCount, 1);
  assert.equal(db.prepare('SELECT state FROM request_reservations WHERE requestId=?').get(request.id)!.state, 'reserved');
  db.exec('DROP TRIGGER fail_shipping'); move(store, request.id, 'delivered');
  assert.equal(stock(store).stockCount, 0);
});

test('inconsistent owned stock rejects terminal shipping atomically as a conflict', t => {
  const { db, store } = fixture(); t.after(() => db.close()); store.setVoucherInventory('40', 1); const request = paidOrder(store);
  move(store, request.id, 'preparing'); const shipped = move(store, request.id, 'shipped');
  db.prepare("UPDATE voucher_inventory SET stockCount=0 WHERE voucher='40'").run();
  assert.throws(() => move(store, request.id, 'delivered'), shippingError(409));
  assert.deepEqual(store.getShipment(request.id), shipped);
  assert.equal(store.getRequest(request.id)!.status, 'processing');
  assert.equal(db.prepare('SELECT state FROM request_reservations WHERE requestId=?').get(request.id)!.state, 'reserved');
  db.prepare("UPDATE voucher_inventory SET stockCount=1 WHERE voucher='40'").run();
  assert.equal(move(store, request.id, 'delivered').status, 'delivered');
});

test('privacy blocks active shipping and erases completed shipment metadata and history atomically', t => {
  const { db, store } = fixture(); t.after(() => db.close()); const request = paidOrder(store);
  move(store, request.id, 'preparing'); const shipped = move(store, request.id, 'shipped');
  const privacy = store.createPrivacyRequest({ type: 'deletion', requestId: request.id, phone: request.phone, message: 'Synthetic erasure request' });
  assert.throws(() => store.updatePrivacyRequest(privacy.id, 'completed', '', true), /đang xử lý/);
  assert.deepEqual(store.getShipment(request.id), shipped);
  const delivered = move(store, request.id, 'delivered');
  db.exec("CREATE TRIGGER fail_shipping_erasure BEFORE UPDATE OF name ON requests WHEN NEW.name='' BEGIN SELECT RAISE(ABORT,'synthetic erasure failure'); END");
  assert.throws(() => store.updatePrivacyRequest(privacy.id, 'completed', '', true), /synthetic erasure failure/);
  assert.deepEqual(store.getShipment(request.id), delivered); assert.equal(store.getPrivacyRequest(privacy.id)!.status, 'new');
  db.exec('DROP TRIGGER fail_shipping_erasure');
  store.updatePrivacyRequest(privacy.id, 'completed', '', true);
  const erased = store.getShipment(request.id)!;
  assert.equal(erased.status, 'delivered'); assert.equal(erased.carrier, ''); assert.equal(erased.trackingNumber, ''); assert.deepEqual(erased.events, []);
  assert.equal(store.getRequest(request.id)!.name, ''); assert.equal(count(db, 'request_shipment_events'), 0);
  assert.throws(() => store.updateShipment(request.id, update('returned', erased.version, 'Carrier', 'TRACK_1')), shippingError(409));
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('account privacy erasure clears all completed shipping histories while preserving reconciliation totals', t => {
  const { db, store } = fixture(); t.after(() => db.close());
  const customer = store.createCustomer('Synthetic fixture', '0900000000', 'synthetic-hash');
  const requests = Array.from({ length: 2 }, () => {
    const request = store.createRequest(orderInput, customer.id);
    store.confirmSePayPayment('synthetic-account-' + request.id, request.id, request.feeAmount, '{}');
    move(store, request.id, 'preparing'); move(store, request.id, 'shipped'); move(store, request.id, 'delivered');
    return request;
  });
  move(store, requests[1].id, 'returned');
  const privacy = store.createPrivacyRequest({ type: 'deletion', userId: customer.id, phone: orderInput.phone, message: 'Synthetic erasure request' });
  store.updatePrivacyRequest(privacy.id, 'completed', '', true);
  assert.equal(store.getCustomer(customer.id), null);
  for (const request of requests) {
    const shipment = store.getShipment(request.id)!;
    assert.equal(shipment.carrier, ''); assert.equal(shipment.trackingNumber, ''); assert.deepEqual(shipment.events, []);
    assert.equal(store.getRequest(request.id)!.userId, null);
    assert.equal(store.getRequest(request.id)!.feeAmount, request.feeAmount);
    assert.equal(store.getRequest(request.id)!.paymentStatus, 'confirmed');
  }
  assert.equal(count(db, 'request_shipment_events'), 0); assert.equal(count(db, 'sepay_transactions'), 2);
});
