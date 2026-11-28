import { NextRequest } from 'next/server';
import { readSession, sessionCookie } from '@/lib/auth/auth';
import { adminApi, json } from '@/lib/commerce/api';
import { mutateAdminStaffAsync as mutateAdminStaff, readAdminStaffAsync as readAdminStaff } from '@/lib/admin/rbac';

export const runtime = 'nodejs';
function bootstrap(request: NextRequest) { return readSession(request.cookies.get(sessionCookie)?.value); }
export async function GET(request: NextRequest) {
  if (!bootstrap(request)) return json({ error: 'Chỉ tài khoản quản trị gốc được quản lý nhân sự.' },403);
  return adminApi(request, store => readAdminStaff(store.staff,request.nextUrl.searchParams));
}
export async function POST(request: NextRequest) {
  if (!bootstrap(request)) return json({ error: 'Chỉ tài khoản quản trị gốc được quản lý nhân sự.' },403);
  return adminApi(request,(store,data) => mutateAdminStaff(store.staff,data,process.env.ADMIN_USERNAME || 'admin'),true);
}
