import { NextRequest } from 'next/server';
import { adminApi } from '@/lib/commerce/api';
import { readAdminTickets } from '@/lib/support/api';
export const runtime = 'nodejs';
export async function GET(request: NextRequest) { return adminApi(request,store => readAdminTickets(store.tickets,request.nextUrl.searchParams),false,'support.read'); }
