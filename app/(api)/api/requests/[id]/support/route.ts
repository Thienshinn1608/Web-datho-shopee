import { NextRequest } from 'next/server';
import { customerApi } from '@/lib/commerce/api';
import { CommerceError } from '@/lib/commerce/types';

export const runtime = 'nodejs';

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return customerApi(request, async (store, userId) => {
    const item = (await store.getRequest(id));
    if (!item || item.userId !== userId) throw new CommerceError('Không tìm thấy yêu cầu.', 404);
    return { claims: (await store.legacySupport.listClaims(id, userId)) };
  });
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return customerApi(request, async (store, userId, data) => ({
    claim: (await store.legacySupport.createClaim(userId, id, data as Parameters<typeof store.legacySupport.createClaim>[2])),
  }), true);
}
