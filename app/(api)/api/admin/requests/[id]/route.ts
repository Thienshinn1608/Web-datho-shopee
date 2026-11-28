import { NextRequest, NextResponse } from 'next/server';
import { sameOrigin } from '@/lib/auth/auth';
import { requestAdmin, failure } from '@/lib/commerce/api';
import { hasAdminPermission } from '@/lib/auth/admin-principal';
import { getStore } from '@/lib/storage/runtime';
import type { PaymentStatus, Status } from '@/lib/orders/requests';
import { parseDeliveredAccounts } from '@/lib/orders/account-delivery';
import { JsonBodyError, readJsonLimited } from '@/lib/shared/http';

export const runtime = 'nodejs';
const statuses: Status[] = ['new', 'processing', 'completed', 'cancelled'];
const paymentStatuses: PaymentStatus[] = ['not_required', 'pending', 'confirmed'];

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try { (await requestAdmin(request, 'requests.write')); } catch (error) { return failure(error); }
  if (!sameOrigin(request)) return NextResponse.json({ error: 'Yêu cầu không hợp lệ.' }, { status: 403 });
  let data: Record<string, unknown>;
  try {
    const parsed = await readJsonLimited(request, 12000);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return NextResponse.json({ error: 'Dữ liệu không hợp lệ.' }, { status: 400 });
    data = parsed as Record<string, unknown>;
  } catch (error) { return NextResponse.json({ error: error instanceof JsonBodyError ? error.message : 'Dữ liệu không hợp lệ.' }, { status: error instanceof JsonBodyError ? error.status : 400 }); }
  if (!statuses.includes(data.status as Status) || typeof data.internalNote !== 'string' || data.internalNote.length > 2000) return NextResponse.json({ error: 'Trạng thái hoặc ghi chú không hợp lệ.' }, { status: 400 });
  const paymentStatus = data.paymentStatus as PaymentStatus | undefined;
  if (paymentStatus !== undefined && !paymentStatuses.includes(paymentStatus)) return NextResponse.json({ error: 'Trạng thái thanh toán không hợp lệ.' }, { status: 400 });
  const id = (await params).id;
  const current = (await getStore().getRequest(id));
  if (!current) return NextResponse.json({ error: 'Không tìm thấy yêu cầu.' }, { status: 404 });
  if (current.type === 'order' && paymentStatus === 'not_required' && current.feeAmount > 0) return NextResponse.json({ error: 'Đơn đặt hộ phải có trạng thái thanh toán.' }, { status: 400 });
  if (current.feeAmount > 0 && data.status === 'completed' && (paymentStatus ?? current.paymentStatus) !== 'confirmed') return NextResponse.json({ error: 'Chỉ hoàn tất sau khi xác nhận thanh toán phí công.' }, { status: 400 });
  let accounts;
  if (current.type === 'account') {
    if (data.accountsText !== undefined && data.accountsText !== '' && !hasAdminPermission((await requestAdmin(request, 'requests.write')), 'inventory.write')) return NextResponse.json({ error: 'Cần quyền quản lý kho để bàn giao tài khoản.' }, { status: 403 });
    try {
      if (data.accountsText !== undefined && data.accountsText !== '') accounts = parseDeliveredAccounts(data.accountsText, current.quantity);
      if (current.status === 'completed' && accounts && JSON.stringify(accounts) === JSON.stringify((await getStore().getDeliveredAccounts(id)))) accounts = undefined;
      if (data.status === 'completed' && current.status !== 'completed' && !accounts && !(await getStore().getDeliveredAccounts(id))) return NextResponse.json({ error: 'Hãy nhập tài khoản trước khi đánh dấu hoàn tất.' }, { status: 400 });
    } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : 'Thông tin tài khoản không hợp lệ.' }, { status: 400 }); }
  }
  try {
    const saved = (await getStore().updateRequest(id, data.status as Status, data.internalNote.trim(), paymentStatus, accounts));
    return saved ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'Không tìm thấy yêu cầu.' }, { status: 404 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Không thể cập nhật yêu cầu.' }, { status: 409 });
  }
}
