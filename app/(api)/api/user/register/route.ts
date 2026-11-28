import { reportServerError } from '@/lib/shared/log';
import { NextRequest, NextResponse } from 'next/server';
import { sameOrigin } from '@/lib/auth/auth';
import { generateEmailOtp, hashCustomerPassword, hashEmailOtp, validateRegistration } from '@/lib/auth/customer-auth';
import { getStore, RegistrationCooldownError } from '@/lib/storage/runtime';
import { requireEmailDelivery, sendVerificationEmail, EmailDeliveryError } from '@/lib/auth/email';
import { allowCustomerAuth, requestRateLimitKey as rateLimitKey } from '@/lib/shared/limit';
import { JsonBodyError, readJsonLimited } from '@/lib/shared/http';
import { requirePrivacyConsent } from '@/lib/privacy/privacy';
import { referralCode } from '@/lib/referrals/types';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return NextResponse.json({ error: 'Yêu cầu không hợp lệ.' }, { status: 403 });
  if (!allowCustomerAuth(rateLimitKey(request))) return NextResponse.json({ error: 'Vui lòng thử lại sau một phút.' }, { status: 429 });
  try {
    const payload = await readJsonLimited(request, 1500);
    const privacyConsentVersion = requirePrivacyConsent(payload);
    const { name, email, password } = validateRegistration(payload);
    const store = getStore();
    if ((await store.getCustomerByEmail(email))) return NextResponse.json({ error: 'Email đã được đăng ký.' }, { status: 409 });
    requireEmailDelivery();
    const code = generateEmailOtp();
    const otpHash = hashEmailOtp(email, code);
    (await store.startEmailRegistration({ name, email, passwordHash: hashCustomerPassword(password), privacyConsentVersion, otpHash,referralCode:referralCode((payload as Record<string,unknown>).referralCode) }));
    try { await sendVerificationEmail(email, code); }
    catch (error) { (await store.cancelEmailRegistration(email, otpHash)); throw error; }
    return NextResponse.json({ ok: true, expiresInSeconds: 600 });
  } catch (error) {
    if (error instanceof JsonBodyError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof RegistrationCooldownError) return NextResponse.json({ error: error.message }, { status: 429 });
    if (error instanceof EmailDeliveryError) return NextResponse.json({ error: error.message }, { status: 503 });
    if (error instanceof Error && /^(Dữ liệu|Vui lòng|Email|Mật khẩu)/.test(error.message)) return NextResponse.json({ error: error.message }, { status: 400 });
    reportServerError('Registration failed:', error);
    return NextResponse.json({ error: 'Không thể đăng ký. Vui lòng thử lại.' }, { status: 500 });
  }
}
