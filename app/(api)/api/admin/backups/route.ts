import { NextRequest } from 'next/server';
import { adminApi } from '@/lib/commerce/api';
import { mutateAdminBackups, readAdminBackups } from '@/lib/admin/backups';

export const runtime = 'nodejs';
// No named permission means bootstrap-only in adminApi. A staff session never
// grants backup access, even when it holds every regular admin permission.
export async function GET(request: NextRequest) {
  return adminApi(request,store => readAdminBackups(store.backups,request.nextUrl.searchParams));
}
export async function POST(request: NextRequest) {
  return adminApi(request,(store,data,principal) => mutateAdminBackups(store.backups,data,principal.username),true);
}
