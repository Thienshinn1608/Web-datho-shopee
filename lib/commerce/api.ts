import { NextRequest, NextResponse } from 'next/server';
import { sameOrigin, sessionCookie } from '../auth/auth.ts';
import { staffSessionCookie, type AdminPrincipal } from '../auth/admin-principal.ts';
import { AdminAccessError, authorizeAdminAsync, type AdminRequirement } from '../auth/admin-access.ts';
import { customerCookie } from '../auth/customer-auth.ts';
import { readAuthenticatedCustomerAsync as readAuthenticatedCustomer } from '../auth/customer-session.ts';
import { getStore } from '../storage/runtime.ts';
import { JsonBodyError, readJsonLimited } from '../shared/http.ts';
import { createConfiguredLimiter } from '../shared/limit.ts';
import { getPaymentDetails, PaymentConfigurationError } from '../orders/payment.ts';
import { privacyNoticeVersion } from '../privacy/privacy.ts';
import { commerceTermsVersion } from './policies.ts';
import { CommerceError,isCommerceError } from './types.ts';
import { LegacySupportError } from '../orders/support.ts';
import { runWithAuditActor } from '../admin/audit-context.ts';

const allow = createConfiguredLimiter(100, 60_000);
type Store = ReturnType<typeof getStore>;
type Body = Record<string, unknown>;
export function json(value: unknown, status = 200) {
  return NextResponse.json(value, { status, headers: { 'Cache-Control': 'no-store, private', 'Pragma': 'no-cache' } });
}
export function failure(error: unknown) {
  if (isCommerceError(error) || error instanceof JsonBodyError || error instanceof LegacySupportError || error instanceof AdminAccessError) return json({ error: error.message }, error.status);
  if (error instanceof PaymentConfigurationError) return json({ error: error.message }, 503);
  console.error('Commerce request failed', error instanceof Error ? error.name : 'UnknownError');
  return json({ error: 'Không thể xử lý yêu cầu. Vui lòng thử lại.' }, 500);
}
async function body(request: NextRequest, max: number): Promise<Body> {
  const parsed = await readJsonLimited(request, max);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new CommerceError('Dữ liệu không hợp lệ.');
  return parsed as Body;
}
export async function customerApi(request: NextRequest, handler: (store: Store, userId: string, data: Body) => unknown, mutation = false) {
  try {
    const store = getStore();
    const user = (await readAuthenticatedCustomer(request.cookies.get(customerCookie)?.value, store));
    if (!user) return json({ error: 'Cần đăng nhập.' }, 401);
    if (mutation && !sameOrigin(request)) return json({ error: 'Yêu cầu không hợp lệ.' }, 403);
    if (!allow('customer:' + user.id)) return json({ error: 'Vui lòng thử lại sau.' }, 429);
    const data = mutation && request.method !== 'DELETE' ? await body(request, 16_000) : {};
    return json(await handler(store, user.id, data));
  } catch (error) { return failure(error); }
}
export async function requestAdmin(request: NextRequest, requirement?: AdminRequirement) {
  return authorizeAdminAsync(request.cookies.get(sessionCookie)?.value, request.cookies.get(staffSessionCookie)?.value, getStore().staff, requirement);
}
export async function adminApi(request: NextRequest, handler: (store: Store, data: Body, principal: AdminPrincipal) => unknown, mutation = false, requirement?: AdminRequirement, maxBodyBytes = 256_000) {
  try {
    const principal = (await requestAdmin(request, requirement));
    if (mutation && !sameOrigin(request)) return json({ error: 'Yêu cầu không hợp lệ.' }, 403);
    if (!allow('admin:' + principal.id)) return json({ error: 'Vui lòng thử lại sau.' }, 429);
    const data = mutation ? await body(request, maxBodyBytes) : {};
    return json(await runWithAuditActor(principal, () => handler(getStore(), data, principal)));
  } catch (error) { return failure(error); }
}
export function consent(data: Body): string {
  if (data.privacyConsentVersion !== privacyNoticeVersion || data.termsVersion !== commerceTermsVersion) throw new CommerceError('Vui lòng đồng ý chính sách và điều khoản hiện hành.');
  return JSON.stringify({ privacy: privacyNoticeVersion, terms: commerceTermsVersion });
}
export function idempotencyKey(request: NextRequest) {
  const key = request.headers.get('Idempotency-Key') ?? '';
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(key)) throw new CommerceError('Khóa chống tạo lặp không hợp lệ.');
  return key;
}
export async function payment(order: { id: string; totalAmount: number; externalAmount?: number; status: string }) {
  if (order.status !== 'pending_payment' || !(await getStore().commerce.isOrderSaleApproved(order.id))) return null;
  return getPaymentDetails(order.id, order.externalAmount??order.totalAmount);
}
