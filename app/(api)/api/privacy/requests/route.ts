import { NextRequest, NextResponse } from 'next/server';
import { sameOrigin } from '@/lib/auth/auth';
import { customerCookie } from '@/lib/auth/customer-auth';
import { readAuthenticatedCustomerAsync as readAuthenticatedCustomer } from '@/lib/auth/customer-session';
import { getStore } from '@/lib/storage/runtime';
import { JsonBodyError, readJsonLimited } from '@/lib/shared/http';
import { allowPrivacyRequests, requestRateLimitKey as rateLimitKey } from '@/lib/shared/limit';
import { parsePrivacyRequest } from '@/lib/privacy/privacy';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return NextResponse.json({ error: 'Yêu cầu không hợp lệ.' }, { status: 403 });
  if (!allowPrivacyRequests(rateLimitKey(request))) return NextResponse.json({ error: 'Bạn thử lại sau một phút.' }, { status: 429 });
  let input: ReturnType<typeof parsePrivacyRequest>;
  try { input = parsePrivacyRequest(await readJsonLimited(request, 1500)); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : 'Dữ liệu không hợp lệ.' }, { status: error instanceof JsonBodyError ? error.status : 400 }); }

  const store = getStore();
  const user = (await readAuthenticatedCustomer(request.cookies.get(customerCookie)?.value, store));
  if (user) {
    const privacyRequest = (await store.createPrivacyRequest({ type: input.type, userId: user.id, phone: user.phone ?? '', message: input.message }));
    return NextResponse.json({ id: privacyRequest.id }, { status: 201 });
  }
  if (!input.requestId || !input.phone) return NextResponse.json({ error: 'Nhập mã yêu cầu và số điện thoại đã dùng.' }, { status: 400 });
  const target = (await store.getRequest(input.requestId));
  if (!target || target.phone !== input.phone) return NextResponse.json({ error: 'Không tìm thấy yêu cầu khớp với thông tin đã nhập.' }, { status: 404 });
  const privacyRequest = (await store.createPrivacyRequest({ type: input.type, requestId: target.id, phone: target.phone, message: input.message }));
  return NextResponse.json({ id: privacyRequest.id }, { status: 201 });
}
