import { NextRequest } from 'next/server';
import { customerApi, payment } from '@/lib/commerce/api';
import { CommerceError } from '@/lib/commerce/types';
export const runtime = 'nodejs';
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return customerApi(request, async (s, uid) => {
    const order = (await s.commerce.getOrder(id, uid)); if (!order) throw new CommerceError('Không tìm thấy đơn hàng.', 404);
    return { order, payment: (await payment(order)), claims: (await s.commerce.listClaims(uid)).filter(c => c.orderId === id) };
  });
}
