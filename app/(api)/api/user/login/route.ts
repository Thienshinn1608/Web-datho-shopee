import { reportServerError } from '@/lib/shared/log';
import { NextRequest, NextResponse } from 'next/server';
import { sameOrigin } from '@/lib/auth/auth';
import { createCustomerSession, customerCookie, validateLogin, verifyCustomerPassword } from '@/lib/auth/customer-auth';
import { getStore } from '@/lib/storage/runtime';
import { allowCustomerAuth, allowCustomerLoginIdentifier, identifierRateLimitKey, requestRateLimitKey as rateLimitKey } from '@/lib/shared/limit';
import { JsonBodyError, readJsonLimited } from '@/lib/shared/http';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return NextResponse.json({ error: 'Yêu cầu không hợp lệ.' }, { status: 403 });
  if (!allowCustomerAuth(rateLimitKey(request))) return NextResponse.json({ error: 'Vui lòng thử lại sau một phút.' }, { status: 429 });
  try {
    const { identifier, password } = validateLogin(await readJsonLimited(request, 1000));
    if (!allowCustomerLoginIdentifier(identifierRateLimitKey(identifier))) return NextResponse.json({ error: 'Vui lòng thử lại sau một phút.' }, { status: 429 });
    const store = getStore();
    const user = identifier.includes('@') ? (await store.getCustomerByEmail(identifier)) : (await store.getCustomerByPhone(identifier));
    if (!user || ('status' in user && user.status==='locked') || !verifyCustomerPassword(password, user.passwordHash)) return NextResponse.json({ error: 'Email, số điện thoại hoặc mật khẩu không đúng.' }, { status: 401 });
    const response = NextResponse.json({ ok: true });
    response.cookies.set(customerCookie, createCustomerSession(user.id, Date.now(), user.passwordHash), { httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 30 * 24 * 60 * 60 });
    return response;
  } catch (error) {
    if (error instanceof JsonBodyError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof Error && /^(Dữ liệu|Vui lòng|Email|Mật khẩu)/.test(error.message)) return NextResponse.json({ error: error.message }, { status: 400 });
    reportServerError('Customer login failed:', error);
    return NextResponse.json({ error: 'Không thể đăng nhập. Vui lòng thử lại.' }, { status: 500 });
  }
}
