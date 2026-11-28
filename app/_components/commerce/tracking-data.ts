import type { TrackingCommerceOrder, TrackingItem, TrackingRequest } from './CustomerOrders';
import type { CommerceOrder } from '@/lib/commerce/types';
import type { RequestRecord } from '@/lib/orders/requests';
import { trackingBatch, type TrackingHistory } from './tracking-state.ts';

type Store = ReturnType<typeof import('@/lib/storage/runtime').getStore>;
const batchSize = 50;

function customerProductUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && (url.hostname === 'shopee.vn' || url.hostname.endsWith('.shopee.vn') || url.hostname === 'vn.shp.ee') ? url.toString() : '';
  } catch { return ''; }
}

async function trackingRequest(store: Store, item: RequestRecord): Promise<TrackingRequest> {
    const request: TrackingRequest = {
      id: item.id,
      kind: 'request',
      requestType: item.type,
      source: item.type === 'order' ? 'shopee' : 'digital',
      status: item.status,
      paymentStatus: item.paymentStatus,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
      feeAmount: item.feeAmount,
      title: item.type === 'order' ? 'Đặt hộ Shopee' : item.accountPlan === 'email_phone_voucher' ? 'Mua tài khoản · Email + SĐT' : 'Mua tài khoản · SĐT',
      description: item.productDetails,
      productUrl: customerProductUrl(item.productUrl),
      voucher: item.voucher,
      warranty: item.warranty,
      quantity: item.quantity,
      shipment: item.type === 'order' ? (await store.getShipment(item.id)) : null,
      // Claim details are fetched from the owner-checked support endpoint by LegacySupport.
      // Avoid serializing internal claim ownership/version fields into this client list payload.
      claims: [],
    };
  return request;
}

function trackingOrder(order: CommerceOrder): TrackingCommerceOrder {
  return {
    id: order.id,
    kind: 'commerce',
    source: order.items.length > 0 && order.items.every(item => item.kind === 'subscription') ? 'subscription' : 'digital',
    status: order.status,
    paymentStatus: order.paymentStatus,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    totalAmount: order.totalAmount,
    items: order.items.map(item => ({
      productId: item.productId,
      productName: item.productName,
      kind: item.kind,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      totalAmount: item.totalAmount,
    })),
  };
}

/** Return only owner-checked display fields; never serialize delivery payloads or internal notes. */
export async function customerTrackingPage(store: Store, userId: string, rawBatch?: unknown, selectedId?: string, ownedRequest?: RequestRecord): Promise<{ items: TrackingItem[]; history: TrackingHistory }> {
  const batch = trackingBatch(rawBatch);
  const [requestPage, orders, nextOrder] = await Promise.all([
    store.listCustomerRequestsPage(userId, batch, batchSize),
    store.commerce.listOrders(userId, batch, batchSize),
    // The repository has no commerce count endpoint. One next-batch lookahead
    // proves whether older records exist without claiming a global page total.
    store.commerce.listOrders(userId, batch + 1, batchSize),
  ]);
  // The legacy repository clamps an out-of-range page to its final page. Do not
  // repeat those last requests while the commerce source advances further.
  const requests = await Promise.all((requestPage.page === batch ? requestPage.items : []).map(item => trackingRequest(store, item)));
  const items: TrackingItem[] = [...requests, ...orders.map(trackingOrder)];
  let selectedOutsideBatch = false;
  if (selectedId && selectedId.length <= 128 && !items.some(item => item.id === selectedId)) {
    const request = ownedRequest?.id === selectedId ? ownedRequest : await store.getRequest(selectedId);
    if (request?.id === selectedId && request.userId === userId) { items.push(await trackingRequest(store, request)); selectedOutsideBatch = true; }
    else {
      const order = await store.commerce.getOrder(selectedId, userId);
      if (order?.id === selectedId && order.userId === userId) { items.push(trackingOrder(order)); selectedOutsideBatch = true; }
    }
  }
  items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return { items, history: { batch, batchSize, hasPrevious: batch > 1, hasNext: requestPage.pageCount > batch || nextOrder.length > 0, selectedOutsideBatch } };
}

export async function customerTrackingItems(store: Store, userId: string): Promise<TrackingItem[]> {
  return (await customerTrackingPage(store, userId)).items;
}
