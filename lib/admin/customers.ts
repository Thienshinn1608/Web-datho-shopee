import { CommerceError } from '../commerce/types.ts';
import type { CommerceOrder } from '../commerce/types.ts';
import type { RequestRecord } from '../orders/requests.ts';
import type { AsyncRepository } from '../storage/contract.ts';

export type CustomerFilters = { query?: string; contact?: 'all' | 'email' | 'phone'; orders?: 'all' | 'with' | 'without'; id?: string };
export type AdminCustomerItem = {
  status?:'active'|'locked';
  id: string; name: string; email: string; phone: string | null; createdAt: string;
  orderCount: number; paidAmount: number; activeSubscriptionCount: number; lastOrderAt: string | null;
};
export type AdminCustomersPage = {
  items: AdminCustomerItem[]; total: number; page: number; pageSize: number; pageCount: number;
  summary: { customers: number; withOrders: number; activeSubscriptions: number; totalPaid: number };
};
export type CustomerOrderSummary = { id: string; type: 'shopee' | 'account' | 'digital'; label: string; amount: number; status: string; paymentStatus: string; createdAt: string; href: string };
export type CustomerDetail = { customer: AdminCustomerItem; orders: CustomerOrderSummary[]; recentOrdersLimited: boolean };
export type AdminCustomersResponse = AdminCustomersPage & { selected: CustomerDetail | null };

type Customer = { id: string; name: string; email: string; phone: string | null; createdAt: string };
export type AdminCustomerStore = {
  listAdminCustomers(filters: CustomerFilters, page?: number, pageSize?: number): AdminCustomersPage;
  getCustomer(id: string): Customer | null;
  listCustomerRequestsPage(userId: string, page?: number, pageSize?: number): { items: RequestRecord[]; total: number };
  commerce: { listOrders(userId?: string, page?: number, pageSize?: number): CommerceOrder[] };
};

function positiveInteger(value: string | null, fallback: number, max: number) {
  if (!value || !/^\d{1,7}$/.test(value)) return fallback;
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? Math.min(number, max) : fallback;
}

export function parseCustomerQuery(params: URLSearchParams) {
  const query = (params.get('q') || '').trim();
  if (query.length > 100) throw new CommerceError('Từ khóa tìm kiếm tối đa 100 ký tự.');
  const contact = params.get('contact') || 'all';
  const orders = params.get('orders') || 'all';
  if (!['all', 'email', 'phone'].includes(contact) || !['all', 'with', 'without'].includes(orders)) throw new CommerceError('Bộ lọc khách hàng không hợp lệ.');
  const selectedId = params.get('customer') || '';
  if (selectedId && !/^[A-Za-z0-9_-]{1,128}$/.test(selectedId)) throw new CommerceError('Mã khách hàng không hợp lệ.');
  return { filters: { query, contact, orders } as CustomerFilters, page: positiveInteger(params.get('page'), 1, 1_000_000), pageSize: positiveInteger(params.get('pageSize'), 8, 50), selectedId };
}

function safeCustomer(customer: AdminCustomerItem): AdminCustomerItem {
  return { id: customer.id, name: customer.name, email: customer.email, phone: customer.phone, createdAt: customer.createdAt, orderCount: customer.orderCount, paidAmount: customer.paidAmount, activeSubscriptionCount: customer.activeSubscriptionCount, lastOrderAt: customer.lastOrderAt,...(customer.status?{status:customer.status}:{}) };
}

function detail(row: AdminCustomerItem, requests: RequestRecord[], digital: CommerceOrder[]): CustomerDetail {
  const selectedId = row.id;
  const legacyOrders: CustomerOrderSummary[] = requests.filter(order => order.userId === selectedId).map(order => ({
    id: order.id, type: order.type === 'order' ? 'shopee' : 'account', label: order.type === 'order' ? 'Đặt hộ Shopee' : 'Tài khoản có sẵn',
    amount: order.feeAmount, status: order.status, paymentStatus: order.paymentStatus, createdAt: order.createdAt, href: '/admin/requests/' + encodeURIComponent(order.id),
  }));
  const digitalOrders: CustomerOrderSummary[] = digital.filter(order => order.userId === selectedId).map(order => ({
    id: order.id, type: 'digital', label: order.items.map(item => item.productName).join(', ') || 'Đơn sản phẩm số',
    amount: order.totalAmount, status: order.status, paymentStatus: order.paymentStatus, createdAt: order.createdAt, href: '/admin/commerce#xu-ly-don',
  }));
  const orders = [...legacyOrders, ...digitalOrders].sort((a,b) => b.createdAt.localeCompare(a.createdAt)).slice(0,10);
  return { customer: safeCustomer(row), orders, recentOrdersLimited: row.orderCount > orders.length };
}

function response(result: AdminCustomersPage, selected: CustomerDetail | null): AdminCustomersResponse {
  return { items: result.items.map(safeCustomer), total: result.total, page: result.page, pageSize: result.pageSize, pageCount: result.pageCount, summary: { customers: result.summary.customers, withOrders: result.summary.withOrders, activeSubscriptions: result.summary.activeSubscriptions, totalPaid: result.summary.totalPaid }, selected };
}

/** Explicit DTOs keep credentials and internal operational notes out of this read-only API. */
export function readAdminCustomers(store: AdminCustomerStore, params: URLSearchParams): AdminCustomersResponse {
  const query = parseCustomerQuery(params);
  const result = store.listAdminCustomers(query.filters, query.page, query.pageSize);
  const items = result.items.map(safeCustomer);
  const selectedId = query.selectedId || items[0]?.id;
  let selected: CustomerDetail | null = null;
  if (selectedId) {
    if (!store.getCustomer(selectedId)) throw new CommerceError('Không tìm thấy khách hàng.', 404);
    const row = items.find(item => item.id === selectedId) || store.listAdminCustomers({ id: selectedId }, 1, 1).items.find(item => item.id === selectedId);
    if (!row) throw new CommerceError('Không tìm thấy khách hàng.', 404);
    const requests = store.listCustomerRequestsPage(selectedId, 1, 10);
    selected = detail(row, requests.items, store.commerce.listOrders(selectedId,1,10));
  }
  return response(result, selected);
}

export async function readAdminCustomersAsync(store: AsyncRepository<AdminCustomerStore>, params: URLSearchParams): Promise<AdminCustomersResponse> {
  const query = parseCustomerQuery(params);
  const result = await store.listAdminCustomers(query.filters,query.page,query.pageSize);
  const selectedId = query.selectedId || result.items[0]?.id;
  let selected: CustomerDetail | null = null;
  if (selectedId) {
    if (!await store.getCustomer(selectedId)) throw new CommerceError('Không tìm thấy khách hàng.',404);
    const row = result.items.find(item => item.id === selectedId) || (await store.listAdminCustomers({id:selectedId},1,1)).items.find(item => item.id === selectedId);
    if (!row) throw new CommerceError('Không tìm thấy khách hàng.',404);
    const [requests,orders] = await Promise.all([store.listCustomerRequestsPage(selectedId,1,10),store.commerce.listOrders(selectedId,1,10)]);
    selected = detail(row,requests.items,orders);
  }
  return response(result,selected);
}
