import assert from 'node:assert/strict';
import test from 'node:test';
import type { CommerceOrder } from '../../lib/commerce/types.ts';
import type { RequestRecord } from '../../lib/orders/requests.ts';
import { matchesTrackingView, selectedTrackingItem, trackingBatch, trackingView } from '../../app/_components/commerce/tracking-state.ts';
import { customerTrackingPage } from '../../app/_components/commerce/tracking-data.ts';

type Store = Parameters<typeof customerTrackingPage>[0];

test('native order URL views group real ACC sources and only track real shipments', () => {
  assert.equal(trackingView(['acc', 'shopee']), 'acc');
  for (const raw of [undefined, '', 'digital', 'subscription', 'unknown', {}]) assert.equal(trackingView(raw), 'all');
  const digital = { source: 'digital' as const };
  const subscription = { source: 'subscription' as const };
  const unshipped = { source: 'shopee' as const, shipment: null };
  const shipped = { source: 'shopee' as const, shipment: { status: 'shipped' } };
  assert.equal(matchesTrackingView(digital, 'acc'), true);
  assert.equal(matchesTrackingView(subscription, 'acc'), true);
  assert.equal(matchesTrackingView(unshipped, 'acc'), false);
  assert.equal(matchesTrackingView(unshipped, 'shopee'), true);
  assert.equal(matchesTrackingView(unshipped, 'tracking'), false);
  assert.equal(matchesTrackingView(shipped, 'tracking'), true);
  assert.equal(matchesTrackingView(subscription, 'tracking'), false);
  for (const item of [digital, subscription, unshipped, shipped]) assert.equal(matchesTrackingView(item, 'warranty'), true);
});
const request = (id: string, userId = 'owner'): RequestRecord => ({ id, userId, type: 'order', productUrl: 'https://shopee.vn/example', productDetails: 'Size M', voucher: '40', warranty: false, quantity: 1, name: 'Private name', phone: 'Private phone', email: 'Private email', address: 'Private address', note: 'Private note', privacyConsentVersion: 'v1', privacyConsentedAt: '2026-11-01T00:00:00Z', salesReviewFingerprint: 'private', status: 'new', paymentStatus: 'pending', feeAmount: 10000, internalNote: 'INTERNAL SECRET', createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-01T00:00:00Z' });
const order = (id: string, userId = 'owner') => ({ id, userId, status: 'fulfilled', paymentStatus: 'confirmed', createdAt: '2026-11-02T00:00:00Z', updatedAt: '2026-11-02T00:00:00Z', totalAmount: 10000, items: [{ productId: 'product', productName: 'Purchased product', kind: 'digital', quantity: 1, unitPrice: 10000, totalAmount: 10000, deliveries: ['SECRET PAYLOAD'] }] }) as CommerceOrder;

test('explicit order selection never silently falls back to a different record', () => {
  const items = [{ id: 'newest' }, { id: 'older' }];
  assert.equal(selectedTrackingItem(items)?.id, 'newest');
  assert.equal(selectedTrackingItem(items, 'older')?.id, 'older');
  assert.equal(selectedTrackingItem(items, 'missing'), null);
  assert.equal(selectedTrackingItem(items.filter(item => item.id !== 'older'), 'older'), null);
  for (const raw of ['0', '-1', '1e3', '10000', {}, undefined]) assert.equal(trackingBatch(raw), 1);
  assert.equal(trackingBatch(['3']), 3);
});

test('an old exact owner-checked legacy deep link is included outside the current history batch', async () => {
  const old = request('old-direct-link');
  const store = { listCustomerRequestsPage: async () => ({ items: [request('newest')], page: 1, pageCount: 4 }), getShipment: async () => null, getRequest: async () => { throw new Error('Already checked request should be reused.'); }, commerce: { listOrders: async () => [], getOrder: async () => null } } as unknown as Store;
  const result = await customerTrackingPage(store, 'owner', undefined, old.id, old);
  assert.equal(result.items.some(item => item.id === old.id), true);
  assert.equal(selectedTrackingItem(result.items, old.id)?.id, old.id);
  assert.equal(result.history.selectedOutsideBatch, true);
  assert.equal(result.history.hasNext, true);
  assert.equal(JSON.stringify(result).includes('INTERNAL SECRET'), false);
  assert.equal(JSON.stringify(result).includes('Private address'), false);
});

test('history batches advance both source offsets beyond100 and do not repeat clamped legacy pages', async () => {
  const calls: unknown[][] = [];
  const store = { listCustomerRequestsPage: async (...args: unknown[]) => { calls.push(['requests', ...args]); return { items: [request('clamped-last')], page: 2, pageCount: 2 }; }, getShipment: async () => null, getRequest: async () => null, commerce: { listOrders: async (_user: string, page: number, size: number) => { calls.push(['orders', page, size]); return page === 3 ? [order('commerce-over-100')] : [order('next-record')]; }, getOrder: async () => null } } as unknown as Store;
  const result = await customerTrackingPage(store, 'owner', '3');
  assert.deepEqual(calls, [['requests', 'owner', 3, 50], ['orders', 3, 50], ['orders', 4, 50]]);
  assert.deepEqual(result.items.map(item => item.id), ['commerce-over-100']);
  assert.equal(result.history.hasNext, true);
  assert.equal(result.history.hasPrevious, true);
  assert.equal(JSON.stringify(result).includes('SECRET PAYLOAD'), false);
});

test('selected fetches remain owner checked for both legacy and commerce orders', async () => {
  let commerceOwner = '';
  const store = { listCustomerRequestsPage: async () => ({ items: [], page: 1, pageCount: 1 }), getShipment: async () => null, getRequest: async () => request('foreign', 'someone-else'), commerce: { listOrders: async () => [], getOrder: async (_id: string, owner: string) => { commerceOwner = owner; return null; } } } as unknown as Store;
  const result = await customerTrackingPage(store, 'owner', undefined, 'foreign');
  assert.deepEqual(result.items, []);
  assert.equal(commerceOwner, 'owner');
  assert.equal(result.history.hasNext, false);
  assert.equal(selectedTrackingItem(result.items, 'foreign'), null);
});

test('a directly selected old commerce order is appended with display fields only', async () => {
  const old = order('old-commerce');
  const store = { listCustomerRequestsPage: async () => ({ items: [], page: 1, pageCount: 1 }), getShipment: async () => null, getRequest: async () => null, commerce: { listOrders: async () => [], getOrder: async (id: string, user: string) => id === old.id && user === 'owner' ? old : null } } as unknown as Store;
  const result = await customerTrackingPage(store, 'owner', undefined, old.id);
  assert.equal(selectedTrackingItem(result.items, old.id)?.id, old.id);
  assert.equal(result.history.selectedOutsideBatch, true);
  assert.equal(JSON.stringify(result).includes('SECRET PAYLOAD'), false);
});
