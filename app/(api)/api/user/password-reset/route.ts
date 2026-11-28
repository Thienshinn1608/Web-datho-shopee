import { reportServerError } from '@/lib/shared/log';
import { NextRequest, NextResponse } from 'next/server';
import { sameOrigin } from '@/lib/auth/auth';
import { hashCustomerPassword, hashPasswordResetOtp, normalizeEmail, validateCustomerPassword } from '@/lib/auth/customer-auth';
import { EmailVerificationError, getStore } from '@/lib/storage/runtime';
import { allowCustomerAuth, requestRateLimitKey as rateLimitKey } from '@/lib/shared/limit';
import { JsonBodyError, readJsonLimited } from '@/lib/shared/http';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return NextResponse.json({ error: 'Yêu cầu không hợp lệ.' }, { status: 403 });
  if (!allowCustomerAuth(rateLimitKey(request))) return NextResponse.json({ error: 'Vui lòng thử lại sau một phút.' }, { status: 429 });
  try {
    const payload = await readJsonLimited(request, 1200) as Record<string, unknown>;
    const email = normalizeEmail(payload?.email);
    const code = typeof payload.code === 'string' ? payload.code.trim() : '';
    if (!/^\d{6}$/.test(code)) return NextResponse.json({ error: 'Mã OTP phải có 6 chữ số.' }, { status: 400 });
    const password = validateCustomerPassword(payload.password);
    if (payload.passwordConfirmation !== password) throw new Error('Mật khẩu nhập lại không khớp.');

    (await getStore().completePasswordReset(email, hashPasswordResetOtp(email, code), hashCustomerPassword(password)));
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof JsonBodyError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof EmailVerificationError) return NextResponse.json({ error: error.message }, { status: 400 });
    if (error instanceof Error && /^(Dữ liệu|Vui lòng|Email|Mật khẩu)/.test(error.message)) return NextResponse.json({ error: error.message }, { status: 400 });
    reportServerError('Password reset failed:', error);
    return NextResponse.json({ error: 'Không thể đổi mật khẩu. Vui lòng thử lại.' }, { status: 500 });
  }
}
