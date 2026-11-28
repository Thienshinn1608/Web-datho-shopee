import { NextRequest } from 'next/server';
import { customerApi } from '@/lib/commerce/api';
export const runtime = 'nodejs';
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) { const { id } = await params; return customerApi(request, async (s, uid) => ({ subscription: (await s.commerce.cancelSubscription(id, uid)) }), true); }
