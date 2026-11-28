import { NextRequest } from 'next/server';
import { adminApi } from '@/lib/commerce/api';
import { CommerceError } from '@/lib/commerce/types';

export const runtime = 'nodejs';

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return adminApi(request, async store => {
    if (!(await store.getRequest(id))) throw new CommerceError('Không tìm thấy yêu cầu.', 404);
    return { claims: (await store.legacySupport.listClaims(id)) };
  }, false, 'requests.read');
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return adminApi(request, async (store, data) => {
    if (!(await store.getRequest(id)) || typeof data.claimId !== 'string' || !(await store.legacySupport.listClaims(id)).some(claim => claim.id === data.claimId)) {
      throw new CommerceError('Không tìm thấy yêu cầu hỗ trợ.', 404);
    }
    if (data.action === 'record_refund') {
      return { claim: (await store.legacySupport.recordRefund(data.claimId, {
        reference: data.reference, amount: data.amount, expectedVersion: data.expectedVersion,
      } as Parameters<typeof store.legacySupport.recordRefund>[1])) };
    }
    if (data.action === 'resolve' || data.action === 'reject' || data.action === 'approve_refund') {
      return { claim: (await store.legacySupport.resolveClaim(data.claimId, {
        action: data.action, note: data.note, amount: data.amount, expectedVersion: data.expectedVersion,
      } as Parameters<typeof store.legacySupport.resolveClaim>[1])) };
    }
    throw new CommerceError('Thao tác hỗ trợ không hợp lệ.');
  }, true, 'claims.write');
}
