import { NextRequest, NextResponse } from 'next/server';
import { customerCookie } from '@/lib/auth/customer-auth';
import { readAuthenticatedCustomerAsync as readAuthenticatedCustomer } from '@/lib/auth/customer-session';
import { getStore } from '@/lib/storage/runtime';

export const runtime = 'nodejs';

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = (await readAuthenticatedCustomer(request.cookies.get(customerCookie)?.value));
  const item = (await getStore().getRequest((await params).id));
  if (!user || !item || item.userId !== user.id) return NextResponse.json({ error: 'Không tìm thấy yêu cầu.' }, { status: 404 });
  return NextResponse.json({ id: item.id, status: item.status, paymentStatus: item.paymentStatus }, { headers: { 'Cache-Control': 'no-store' } });
}
