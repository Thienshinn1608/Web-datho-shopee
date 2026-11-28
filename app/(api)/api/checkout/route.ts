import { NextRequest } from 'next/server';
import { customerApi, consent, idempotencyKey, payment } from '@/lib/commerce/api';
import { getPaymentDetails } from '@/lib/orders/payment';
export const runtime = 'nodejs';
export async function POST(request: NextRequest) { return customerApi(request, async (s, uid, d) => {
  // Fail before reserving stock when a live receiver has not been configured.
  getPaymentDetails('00000000-0000-0000-0000-000000000000', 1);
  const order = (await s.commerce.checkout(uid, idempotencyKey(request), consent(d), d.productIds,d.couponCode,d.walletAmount));
  return { order, payment: (await payment(order)) };
}, true); }
