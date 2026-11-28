import { reportServerError } from '@/lib/shared/log';
import { NextRequest, NextResponse } from 'next/server';
import { sameOrigin } from '@/lib/auth/auth';
import { generateEmailOtp, hashEmailOtp, normalizeEmail } from '@/lib/auth/customer-auth';
import { EmailDeliveryError, requireEmailDelivery, sendVerificationEmail } from '@/lib/auth/email';
import { getStore, RegistrationCooldownError } from '@/lib/storage/runtime';
import { allowCustomerAuth, requestRateLimitKey as rateLimitKey } from '@/lib/shared/limit';
import { JsonBodyError, readJsonLimited } from '@/lib/shared/http';
import { referralCode } from '@/lib/referrals/types';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return NextResponse.json({ error: 'Yêu cầu không hợp lệ.' }, { status: 403 });
  if (!allowCustomerAuth(rateLimitKey(request))) return NextResponse.json({ error: 'Vui lòng thử lại sau một phút.' }, { status: 429 });
  try {
    const payload = await readJsonLimited(request, 400) as Record<string, unknown>;
    const email = normalizeEmail(payload?.email);
    const store = getStore();
    if ((await store.getCustomerByEmail(email))) return NextResponse.json({ error: 'Email đã được đăng ký.' }, { status: 409 });
    requireEmailDelivery();
    const code = generateEmailOtp();
    const otpHash = hashEmailOtp(email, code);
    (await store.startEmailOtp({ email, otpHash,referralCode:referralCode(payload.referralCode) }));
    try { await sendVerificationEmail(email, code); }
    catch (error) { (await store.cancelEmailRegistration(email, otpHash)); throw error; }
    return NextResponse.json({ ok: true, expiresInSeconds: 600 });
  } catch (error) {
    if (error instanceof JsonBodyError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof RegistrationCooldownError) return NextResponse.json({ error: error.message }, { status: 429 });
    if (error instanceof EmailDeliveryError) return NextResponse.json({ error: error.message }, { status: 503 });
    if (error instanceof Error && error.message.startsWith('Email')) return NextResponse.json({ error: error.message }, { status: 400 });
    reportServerError('OTP request failed:', error);
    return NextResponse.json({ error: 'Không thể gửi mã OTP. Vui lòng thử lại.' }, { status: 500 });
  }
}
