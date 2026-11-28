import { NextRequest } from 'next/server';
import { customerApi } from '@/lib/commerce/api';
export const runtime = 'nodejs';
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) { const { id } = await params; return customerApi(request, async (s, uid, d) => ({ claim: (await s.commerce.createClaim(uid, id, d as Parameters<typeof s.commerce.createClaim>[2])) }), true); }
