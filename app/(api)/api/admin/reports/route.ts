import { NextRequest } from 'next/server';
import { adminApi } from '@/lib/commerce/api';
export const runtime = 'nodejs';
export async function GET(request: NextRequest) { return adminApi(request, store => store.reports.getReport({ from: request.nextUrl.searchParams.get('from') ?? undefined, to: request.nextUrl.searchParams.get('to') ?? undefined }), false, 'dashboard.read'); }
