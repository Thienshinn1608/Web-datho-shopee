import { NextRequest, NextResponse } from 'next/server';
import { createSession, sameOrigin, sessionCookie, verifyAdminCredentials } from '@/lib/auth/auth';
import { allowLogin, allowAdminLoginIdentifier, identifierRateLimitKey, requestRateLimitKey as rateLimitKey } from '@/lib/shared/limit';
import { JsonBodyError, readJsonLimited } from '@/lib/shared/http';
import { getStore } from '@/lib/storage/runtime';
import { createStaffSession, staffSessionCookie, staffSessionMaxAge } from '@/lib/auth/admin-principal';
import { adminLandingPath } from '@/lib/auth/admin-access';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return NextResponse.json({ error: 'Yêu cầu không hợp lệ.' }, { status: 403 });
  if (!allowLogin(rateLimitKey(request))) return NextResponse.json({ error: 'Thử lại sau một phút.' }, { status: 429 });
  let data: Record<string, unknown>;
  try {
    const parsed = await readJsonLimited(request, 1024);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return NextResponse.json({ error: 'Dữ liệu không hợp lệ.' }, { status: 400 });
    data = parsed as Record<string, unknown>;
  } catch (error) { return NextResponse.json({ error: error instanceof JsonBodyError ? error.message : 'Dữ liệu không hợp lệ.' }, { status: error instanceof JsonBodyError ? error.status : 400 }); }
  const { username, password } = data;
  if (typeof username === 'string' && !allowAdminLoginIdentifier(identifierRateLimitKey(username))) return NextResponse.json({ error: 'Thử lại sau một phút.' }, { status: 429 });
  if (typeof username !== 'string' || typeof password !== 'string' || !username || !password || username.length > 100 || password.length > 200) return NextResponse.json({ error: 'Tên đăng nhập hoặc mật khẩu không đúng.' }, { status: 401 });
  const options = { httpOnly: true, sameSite: 'strict' as const, secure: process.env.NODE_ENV === 'production', path: '/', maxAge: staffSessionMaxAge };
  if (verifyAdminCredentials(username, password)) {
    const response = NextResponse.json({ ok: true, redirectTo: '/admin' });
    response.cookies.set(sessionCookie, createSession(), options);
    response.cookies.delete(staffSessionCookie);
    return response;
  }
  try {
    const identity = (await getStore().staff.authenticate(username, password));
    if (!identity) return NextResponse.json({ error: 'Tên đăng nhập hoặc mật khẩu không đúng.' }, { status: 401 });
    const redirectTo = adminLandingPath({ id: identity.id, username: identity.username, name: identity.name, source: 'staff', isBootstrap: false, permissions: identity.permissions });
    const response = NextResponse.json({ ok: true, redirectTo });
    response.cookies.set(staffSessionCookie, createStaffSession(identity), options);
    response.cookies.delete(sessionCookie);
    return response;
  } catch {
    return NextResponse.json({ error: 'Không thể đăng nhập quản trị. Vui lòng thử lại.' }, { status: 503 });
  }
}
