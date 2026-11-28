import { NextRequest } from 'next/server';
import { adminApi } from '@/lib/commerce/api';
import { readPromotions } from '@/lib/promotions/api';
export const runtime = 'nodejs';
export async function GET(request: NextRequest) { return adminApi(request,store => readPromotions(store.promotions,request.nextUrl.searchParams),false,'promotions.read'); }
export async function POST(request: NextRequest) { return adminApi(request,async (store,data,principal) => ({ promotion: await store.promotions.savePromotion(data,undefined,principal.id) }),true,'promotions.write'); }
