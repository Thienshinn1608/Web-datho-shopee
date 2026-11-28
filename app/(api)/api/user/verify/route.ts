import { reportServerError } from '@/lib/shared/log';
import { NextRequest, NextResponse } from 'next/server';
import { sameOrigin } from '@/lib/auth/auth';
import { createCustomerSession, customerCookie, hashCustomerPassword, hashEmailOtp, validateRegistration } from '@/lib/auth/customer-auth';
import { EmailVerificationError, getStore } from '@/lib/storage/runtime';
import { allowCustomerAuth, requestRateLimitKey as rateLimitKey } from '@/lib/shared/limit';
import { JsonBodyError, readJsonLimited } from '@/lib/shared/http';
import { requirePrivacyConsent } from '@/lib/privacy/privacy';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return NextResponse.json({ error: 'Yêu cầu không hợp lệ.' }, { status: 403 });
  if (!allowCustomerAuth(rateLimitKey(request))) return NextResponse.json({ error: 'Vui lòng thử lại sau một phút.' }, { status: 429 });
  try {
    const payload = await readJsonLimited(request, 1500) as Record<string, unknown>;
    const { email, name, password } = validateRegistration(payload);
    if (payload.passwordConfirmation !== password) throw new Error('Mật khẩu nhập lại không khớp.');
    const privacyConsentVersion = requirePrivacyConsent(payload);
    const code = payload?.code;
    if (typeof code !== 'string' || !/^\d{6}$/.test(code)) return NextResponse.json({ error: 'Mã OTP phải có 6 chữ số.' }, { status: 400 });
    const store = getStore();
    const user = (await store.completeEmailRegistration(email, hashEmailOtp(email, code), Date.now(), { name, passwordHash: hashCustomerPassword(password), privacyConsentVersion }));
    const response = NextResponse.json({ ok: true }, { status: 201 });
    response.cookies.set(customerCookie, createCustomerSession(user.id, Date.now(), user.passwordHash), { httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 30 * 24 * 60 * 60 });
    return response;
  } catch (error) {
    if (error instanceof JsonBodyError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof EmailVerificationError) return NextResponse.json({ error: error.message }, { status: 400 });
    if (error instanceof Error && /^(Dữ liệu|Vui lòng|Email|Mật khẩu)/.test(error.message)) return NextResponse.json({ error: error.message }, { status: 400 });
    reportServerError('Email verification failed:', error);
    return NextResponse.json({ error: 'Không thể xác minh email.' }, { status: 500 });
  }
}
