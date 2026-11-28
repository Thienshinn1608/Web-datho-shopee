import { NextRequest } from 'next/server';
import { adminApi } from '@/lib/commerce/api';
import { mutateAdminCarrierAsync as mutateAdminCarrier, readAdminCarriersAsync as readAdminCarriers } from '@/lib/admin/carriers';

export const runtime = 'nodejs';
export async function GET(request: NextRequest) { return adminApi(request, store => readAdminCarriers(store.carriers, request.nextUrl.searchParams), false, 'carriers.read'); }
export async function POST(request: NextRequest) { return adminApi(request, (store, data, principal) => mutateAdminCarrier(store.carriers, data, principal.id), true, 'carriers.write'); }
