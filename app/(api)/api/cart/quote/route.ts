import { NextRequest } from 'next/server';
import { customerApi } from '@/lib/commerce/api';
export const runtime = 'nodejs';
export async function POST(request: NextRequest) { return customerApi(request,async (store,userId,data) => ({ quote: await store.commerce.quoteCart(userId,data.productIds,data.couponCode,data.walletAmount) }),true); }
