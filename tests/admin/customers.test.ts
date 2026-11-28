import assert from 'node:assert/strict';
import test from 'node:test';
import { parseCustomerQuery, readAdminCustomers, type AdminCustomerItem, type AdminCustomerStore } from '../../lib/admin/customers.ts';
import type { CommerceOrder } from '../../lib/commerce/types.ts';
import type { RequestRecord } from '../../lib/orders/requests.ts';

const customer: AdminCustomerItem = { id: 'customer-1', name: 'Khách hàng thật', email: 'customer@example.test', phone: '0900000000', createdAt: '2026-11-01T10:00:00.000Z', orderCount: 2, paidAmount: 45_000, activeSubscriptionCount: 0, lastOrderAt: '2026-11-19T09:00:00.000Z' };
function request(id = 'request-1', userId = customer.id): RequestRecord {
  return { id, userId, type: 'order', productUrl: 'https://shopee.vn/product', productDetails: 'Sản phẩm', voucher: '40', warranty: false, quantity: 1, name: customer.name, phone: customer.phone!, email: customer.email, address: 'Địa chỉ riêng', note: 'Ghi chú khách hàng', status: 'completed', internalNote: 'PRIVATE-INTERNAL-NOTE', feeAmount: 20_000, paymentStatus: 'confirmed', privacyConsentVersion: 'privacy', privacyConsentedAt: '2026-11-18T10:00:00.000Z', salesReviewFingerprint: 'PRIVATE-REVIEW', createdAt: '2026-11-18T10:00:00.000Z', updatedAt: '2026-11-19T09:00:00.000Z' };
}
function order(id = 'order-1', userId = customer.id): CommerceOrder {
  return { id, userId, totalAmount: 25_000, transferCode: 'PRIVATE-TRANSFER-CODE', status: 'fulfilled', paymentStatus: 'confirmed', consentVersion: 'terms', expiresAt: '2026-11-19T09:30:00.000Z', createdAt: '2026-11-19T09:00:00.000Z', updatedAt: '2026-11-19T09:00:00.000Z', items: [{ id: 'item-1', productId: 'product-1', productName: 'Sản phẩm số', kind: 'digital', fulfillment: 'instant', quantity: 1, unitPrice: 25_000, totalAmount: 25_000, durationDays: 0, warrantyDays: 7, deliveredAt: '2026-11-19T09:00:00.000Z', deliveries: ['PRIVATE-DELIVERED-PASSWORD'] }] };
}
function store(): AdminCustomerStore {
  return {
    listAdminCustomers: () => ({ items: [Object.assign({}, customer, { passwordHash: 'PRIVATE-HASH' })], total: 1, page: 1, pageSize: 8, pageCount: 1, summary: { customers: 1, withOrders: 1, activeSubscriptions: 0, totalPaid: 45_000 } }),
    getCustomer: () => Object.assign({}, customer, { passwordHash: 'PRIVATE-HASH' }),
    listCustomerRequestsPage: () => ({ items: [request()], total: 1 }),
    commerce: { listOrders: () => [order()] },
  };
}

test('customer query has bounded defaults and validates all filter values', () => {
  assert.deepEqual(parseCustomerQuery(new URLSearchParams()), { filters: { query: '', contact: 'all', orders: 'all' }, page: 1, pageSize: 8, selectedId: '' });
  assert.equal(parseCustomerQuery(new URLSearchParams('page=9999999&pageSize=999')).page, 1_000_000);
  assert.equal(parseCustomerQuery(new URLSearchParams('page=9999999&pageSize=999')).pageSize, 50);
  assert.equal(parseCustomerQuery(new URLSearchParams('page=-1&pageSize=abc')).pageSize, 8);
  assert.throws(() => parseCustomerQuery(new URLSearchParams('contact=blocked')), /Bộ lọc/);
  assert.throws(() => parseCustomerQuery(new URLSearchParams('orders=paid')), /Bộ lọc/);
  assert.throws(() => parseCustomerQuery(new URLSearchParams({ q: 'x'.repeat(101) })), /100 ký tự/);
  assert.throws(() => parseCustomerQuery(new URLSearchParams('customer=..%2Fanother')), /Mã khách hàng/);
});

test('customer search passes literal text and bounded pagination to the store', () => {
  const source = store();
  const calls: unknown[][] = [];
  const original = source.listAdminCustomers;
  source.listAdminCustomers = (...args) => { calls.push(args); return original(...args); };
  readAdminCustomers(source, new URLSearchParams({ q: "  ' OR 1=1 --  ", contact: 'email', orders: 'with', page: '2', pageSize: '12' }));
  assert.deepEqual(calls[0], [{ query: "' OR 1=1 --", contact: 'email', orders: 'with' }, 2, 12]);
});

test('customer DTO whitelists fields and excludes credentials, notes and delivery payloads', () => {
  const result = readAdminCustomers(store(), new URLSearchParams());
  assert.equal(result.items[0].email, customer.email);
  assert.equal(result.selected?.orders.length, 2);
  assert.equal(result.selected?.orders[0].id, 'order-1');
  assert.equal(result.selected?.orders[1].href, '/admin/requests/request-1');
  const serialized = JSON.stringify(result);
  for (const secret of ['PRIVATE-', 'passwordHash', 'deliveries', 'internalNote', 'transferCode', 'salesReviewFingerprint', 'address']) assert.equal(serialized.includes(secret), false, secret);
});

test('customer detail never exposes accidentally returned orders owned by someone else', () => {
  const source = store();
  source.listCustomerRequestsPage = () => ({ items: [request('other-request', 'someone-else')], total: 1 });
  source.commerce.listOrders = () => [order('other-order', 'someone-else')];
  const result = readAdminCustomers(source, new URLSearchParams());
  assert.deepEqual(result.selected?.orders, []);
  assert.equal(result.selected?.recentOrdersLimited, true);
});

test('empty customer list does not fetch customer details', () => {
  const source = store();
  source.listAdminCustomers = () => ({ items: [], total: 0, page: 1, pageSize: 8, pageCount: 1, summary: { customers: 0, withOrders: 0, activeSubscriptions: 0, totalPaid: 0 } });
  source.getCustomer = () => { throw new Error('Unexpected detail read'); };
  assert.equal(readAdminCustomers(source, new URLSearchParams()).selected, null);
});

test('missing selected customer returns a clear not-found error', () => {
  const source = store();
  source.getCustomer = () => null;
  assert.throws(() => readAdminCustomers(source, new URLSearchParams('customer=not-found')), error => error instanceof Error && 'status' in error && error.status === 404);
});

test('customer history is sorted and limited to the ten most recent orders', () => {
  const source = store();
  source.listAdminCustomers = () => ({ items: [{ ...customer, orderCount: 20 }], total: 1, page: 1, pageSize: 8, pageCount: 1, summary: { customers: 1, withOrders: 1, activeSubscriptions: 0, totalPaid: 45_000 } });
  source.listCustomerRequestsPage = () => ({ items: Array.from({ length: 10 }, (_, index) => ({ ...request('request-' + index), createdAt: new Date(Date.UTC(2026, 10, index + 1)).toISOString() })), total: 10 });
  source.commerce.listOrders = () => Array.from({ length: 10 }, (_, index) => ({ ...order('order-' + index), createdAt: new Date(Date.UTC(2026, 10, index + 11)).toISOString() }));
  const result = readAdminCustomers(source, new URLSearchParams());
  assert.equal(result.selected?.orders.length, 10);
  assert.equal(result.selected?.orders[0].id, 'order-9');
  assert.equal(result.selected?.orders[9].id, 'order-0');
  assert.equal(result.selected?.recentOrdersLimited, true);
});
