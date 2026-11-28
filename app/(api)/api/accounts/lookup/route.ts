import { NextRequest, NextResponse } from 'next/server';
import { sameOrigin } from '@/lib/auth/auth';
import { customerCookie } from '@/lib/auth/customer-auth';
import { readAuthenticatedCustomerAsync as readAuthenticatedCustomer } from '@/lib/auth/customer-session';
import { getStore } from '@/lib/storage/runtime';
import { allowAccountLookup, requestRateLimitKey as rateLimitKey } from '@/lib/shared/limit';
import { JsonBodyError, readJsonLimited } from '@/lib/shared/http';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  const headers = { 'Cache-Control': 'no-store' };
  if (!sameOrigin(request)) return NextResponse.json({ error: 'Yêu cầu không hợp lệ.' }, { status: 403, headers });
  if (!allowAccountLookup(rateLimitKey(request))) return NextResponse.json({ error: 'Bạn thử lại sau một phút.' }, { status: 429, headers });
  try {
    const store = getStore();
    const user = await readAuthenticatedCustomer(request.cookies.get(customerCookie)?.value, store);
    if (!user) return NextResponse.json({ error: 'Vui lòng đăng nhập để xem tài khoản được bàn giao.' }, { status: 401, headers });
    const data = await readJsonLimited(request, 500) as { id?: unknown; phone?: unknown };
    const id = typeof data.id === 'string' ? data.id.trim() : '';
    const phone = typeof data.phone === 'string' ? data.phone.trim() : '';
    if (!/^[a-f0-9-]{36}$/i.test(id) || phone.length > 30) return NextResponse.json({ error: 'Mã yêu cầu hoặc số điện thoại không hợp lệ.' }, { status: 400, headers });
    const accounts = await store.lookupDeliveredAccounts(id, phone, user.id);
    if (!accounts) return NextResponse.json({ error: 'Chưa có tài khoản để nhận. Kiểm tra mã, số điện thoại hoặc thử lại sau khi admin hoàn tất yêu cầu.' }, { status: 404, headers });
    return NextResponse.json({ accounts }, { headers });
  } catch (error) { return NextResponse.json({ error: error instanceof JsonBodyError ? error.message : 'Dữ liệu không hợp lệ.' }, { status: error instanceof JsonBodyError ? error.status : 400, headers }); }
}
