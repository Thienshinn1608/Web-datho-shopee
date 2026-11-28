import { NextRequest, NextResponse } from 'next/server';
import { sameOrigin } from '@/lib/auth/auth';
import { generateEmailOtp, normalizeEmail } from '@/lib/auth/customer-auth';
import { requireEmailDelivery, sendVerificationEmail, EmailDeliveryError } from '@/lib/auth/email';
import { allowStaffResetEmail, allowStaffResetSend, hashStaffPasswordResetOtp } from '@/lib/auth/staff-password-reset';
import { identifierRateLimitKey, requestRateLimitKey } from '@/lib/shared/limit';
import { JsonBodyError, readJsonLimited } from '@/lib/shared/http';
import { reportServerError } from '@/lib/shared/log';
import { getStore, RegistrationCooldownError } from '@/lib/storage/runtime';

export const runtime = 'nodejs';
const accepted = () => NextResponse.json({ ok: true, expiresInSeconds: 600 });

export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return NextResponse.json({ error: 'Yêu cầu không hợp lệ.' }, { status: 403 });
  if (!allowStaffResetSend(requestRateLimitKey(request))) return NextResponse.json({ error: 'Vui lòng thử lại sau một phút.' }, { status: 429 });
  try {
    const data = await readJsonLimited(request, 600) as Record<string, unknown>;
    const email = normalizeEmail(data?.email);
    if (!allowStaffResetEmail(identifierRateLimitKey(email))) return NextResponse.json({ error: 'Vui lòng thử lại sau một phút.' }, { status: 429 });
    requireEmailDelivery();
    const code = generateEmailOtp();
    const otpHash = hashStaffPasswordResetOtp(email, code);
    const store = getStore().staffPasswordReset;
    if (!await store.start({ email, otpHash })) return accepted();
    try { await sendVerificationEmail(email, code, 'staff-reset'); }
    catch (error) { await store.cancel(email, otpHash); throw error; }
    return accepted();
  } catch (error) {
    // Return the same response for unknown/locked accounts and resend cooldowns.
    if (error instanceof RegistrationCooldownError) return accepted();
    if (error instanceof JsonBodyError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof EmailDeliveryError) return NextResponse.json({ error: error.message }, { status: 503 });
    if (error instanceof Error && error.message.startsWith('Email')) return NextResponse.json({ error: error.message }, { status: 400 });
    reportServerError('Staff password recovery email failed:', error);
    return NextResponse.json({ error: 'Không thể gửi mã OTP. Vui lòng thử lại.' }, { status: 500 });
  }
}
