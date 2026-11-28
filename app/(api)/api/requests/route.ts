import { reportServerError } from '@/lib/shared/log';
import { NextRequest, NextResponse } from 'next/server';
import { getStore, IdempotencyConflictError, InventoryUnavailableError } from '@/lib/storage/runtime';
import { allowSubmission, requestRateLimitKey as rateLimitKey } from '@/lib/shared/limit';
import { isIdempotencyKey, parseRequest, ValidationError } from '@/lib/orders/requests';
import { getPaymentDetails, PaymentConfigurationError } from '@/lib/orders/payment';
import { customerCookie } from '@/lib/auth/customer-auth';
import { readAuthenticatedCustomerAsync as readAuthenticatedCustomer } from '@/lib/auth/customer-session';
import { JsonBodyError, readJsonLimited } from '@/lib/shared/http';
import { requirePrivacyConsent } from '@/lib/privacy/privacy';
import { sameOrigin } from '@/lib/auth/auth';
import { LegacySalesPolicyError, reviewLegacySales } from '@/lib/orders/sales-policy';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return NextResponse.json({ error: 'Yêu cầu không hợp lệ.' }, { status: 403 });
  const user = (await readAuthenticatedCustomer(request.cookies.get(customerCookie)?.value));
  if (!user) {
    return NextResponse.json({ error: 'Vui lòng đăng nhập trước khi gửi yêu cầu.', loginUrl: '/dang-nhap' }, { status: 401 });
  }
  if (!allowSubmission(rateLimitKey(request))) return NextResponse.json({ error: 'Hệ thống đang nhận nhiều yêu cầu. Vui lòng thử lại sau một phút.' }, { status: 429 });
  const idempotencyKey = request.headers.get('Idempotency-Key') || '';
  if (!isIdempotencyKey(idempotencyKey)) return NextResponse.json({ error: 'Yêu cầu thiếu mã gửi hợp lệ. Hãy tải lại trang rồi thử lại.' }, { status: 400 });
  try {
    const payload = await readJsonLimited(request, 5000);
    const consentVersion = requirePrivacyConsent(payload);
    const store=getStore();
    const catalog=await store.getVoucherCatalog();
    const input = parseRequest(payload,catalog);
    if (!reviewLegacySales({ paymentSandbox: process.env.PAYMENT_SANDBOX, approvedSalesFingerprint: process.env.LEGACY_APPROVED_SALES_FINGERPRINT,voucherCatalog:catalog.filter(item=>!item.deleted) }).allowed) throw new LegacySalesPolicyError();
    getPaymentDetails('00000000-0000-4000-8000-000000000000', 1);
    const saved = (await store.createRequest(input, user.id, consentVersion, idempotencyKey));
    const payment = saved.feeAmount > 0 ? getPaymentDetails(saved.id, saved.feeAmount) : null;
    return NextResponse.json({ id: saved.id, payment, paymentStatus: saved.paymentStatus }, { status: 201 });
  } catch (error) {
    if (error instanceof JsonBodyError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof LegacySalesPolicyError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof PaymentConfigurationError) return NextResponse.json({ error: error.message }, { status: 503 });
    if (error instanceof IdempotencyConflictError) return NextResponse.json({ error: error.message }, { status: 409 });
    if (error instanceof InventoryUnavailableError) return NextResponse.json({ error: error.message }, { status: 409 });
    if (error instanceof ValidationError || (error instanceof Error && /^(Vui lòng đọc|Số điện thoại không khớp)/.test(error.message))) return NextResponse.json({ error: error.message }, { status: 400 });
    reportServerError('Request failed', error);
    return NextResponse.json({ error: 'Không thể lưu yêu cầu. Vui lòng thử lại.' }, { status: 500 });
  }
}
