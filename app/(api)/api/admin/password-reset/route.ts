import { NextRequest, NextResponse } from 'next/server';
import { sameOrigin } from '@/lib/auth/auth';
import { hashCustomerPassword, normalizeEmail } from '@/lib/auth/customer-auth';
import { validateStaffPassword } from '@/lib/admin/rbac';
import { CommerceError } from '@/lib/commerce/types';
import { allowStaffResetVerify, hashStaffPasswordResetOtp } from '@/lib/auth/staff-password-reset';
import { requestRateLimitKey } from '@/lib/shared/limit';
import { JsonBodyError, readJsonLimited } from '@/lib/shared/http';
import { reportServerError } from '@/lib/shared/log';
import { EmailVerificationError, getStore } from '@/lib/storage/runtime';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return NextResponse.json({ error: 'Yêu cầu không hợp lệ.' }, { status: 403 });
  if (!allowStaffResetVerify(requestRateLimitKey(request))) return NextResponse.json({ error: 'Vui lòng thử lại sau một phút.' }, { status: 429 });
  try {
    const data = await readJsonLimited(request, 1200) as Record<string, unknown>;
    const email = normalizeEmail(data?.email);
    const code = typeof data?.code === 'string' ? data.code.trim() : '';
    if (!/^\d{6}$/.test(code)) return NextResponse.json({ error: 'Mã OTP phải có 6 chữ số.' }, { status: 400 });
    const password = validateStaffPassword(data?.password);
    if (data.passwordConfirmation !== password) return NextResponse.json({ error: 'Mật khẩu nhập lại không khớp.' }, { status: 400 });
    await getStore().staffPasswordReset.complete(email, hashStaffPasswordResetOtp(email, code), hashCustomerPassword(password));
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof JsonBodyError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof EmailVerificationError) return NextResponse.json({ error: error.message }, { status: 400 });
    if (error instanceof CommerceError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof Error && error.message.startsWith('Email')) return NextResponse.json({ error: error.message }, { status: 400 });
    reportServerError('Staff password recovery failed:', error);
    return NextResponse.json({ error: 'Không thể đổi mật khẩu. Vui lòng thử lại.' }, { status: 500 });
  }
}
