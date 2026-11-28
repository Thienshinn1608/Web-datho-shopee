import { NextRequest } from 'next/server';
import { customerApi } from '@/lib/commerce/api';
export const runtime = 'nodejs';
export async function GET(request: NextRequest) { return customerApi(request, async (s, uid) => ({ orders: (await s.commerce.listOrders(uid, Number(request.nextUrl.searchParams.get('page') || 1), 100)) })); }
