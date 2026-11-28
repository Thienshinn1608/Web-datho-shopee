import { NextRequest } from 'next/server';
import { customerApi, consent, idempotencyKey, payment } from '@/lib/commerce/api';
import { getPaymentDetails } from '@/lib/orders/payment';
export const runtime = 'nodejs';
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) { const { id } = await params; return customerApi(request, async (s, uid, d) => {
  getPaymentDetails('00000000-0000-0000-0000-000000000000', 1);
  const order = (await s.commerce.renewSubscription(id, uid, idempotencyKey(request), consent(d))); return { order, payment: (await payment(order)) };
}, true); }
