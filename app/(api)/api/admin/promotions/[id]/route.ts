import { NextRequest } from 'next/server';
import { adminApi } from '@/lib/commerce/api';
import { mutatePromotion } from '@/lib/promotions/api';
export const runtime = 'nodejs';
export async function GET(request: NextRequest,{params}:{params:Promise<{id:string}>}) { const {id}=await params; return adminApi(request,async store => ({ promotion: await store.promotions.getPromotion(id) }),false,'promotions.read'); }
export async function POST(request: NextRequest,{params}:{params:Promise<{id:string}>}) { const {id}=await params; return adminApi(request,async (store,data,principal) => ({ promotion: await mutatePromotion(store.promotions,id,data,principal.id) }),true,'promotions.write'); }
