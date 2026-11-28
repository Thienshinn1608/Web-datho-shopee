import { NextRequest, NextResponse } from 'next/server';
import { sameOrigin } from '@/lib/auth/auth';
import { requestAdmin, failure,adminApi } from '@/lib/commerce/api';
import {CommerceError} from '@/lib/commerce/types';
import { getStore } from '@/lib/storage/runtime';
import { accountPlans, isVoucherCode, voucherWarrantyFee } from '@/lib/orders/requests';
import { parseDeliveredAccounts } from '@/lib/orders/account-delivery';
import { JsonBodyError, readJsonLimited } from '@/lib/shared/http';

export const runtime = 'nodejs';

export async function DELETE(request:NextRequest){return adminApi(request,async(store,data)=>{
  if(typeof data.voucher!=='string')throw new CommerceError('Mã voucher không hợp lệ.');
  return {vouchers:await store.deleteVoucherInventory(data.voucher,data.expectedStockCount,data.expectedVersion)};
},true,'inventory.write');}

export async function POST(request: NextRequest) {
  try { (await requestAdmin(request, 'inventory.write')); } catch (error) { return failure(error); }
  if (!sameOrigin(request)) return NextResponse.json({ error: 'Yêu cầu không hợp lệ.' }, { status: 403 });
  try {
    const data = await readJsonLimited(request, 20_000);
    if (!data || typeof data !== 'object' || Array.isArray(data)) return NextResponse.json({ error: 'Dữ liệu không hợp lệ.' }, { status: 400 });
    const value = data as Record<string, unknown>;
    const store = getStore();
    if (value.type === 'voucher') {
      const voucher = typeof value.voucher === 'string' ? value.voucher.trim().toUpperCase() : '';
      const stockCount = Number(value.stockCount);
      const serviceFee = value.serviceFee===undefined?undefined:Number(value.serviceFee);
      if (!isVoucherCode(voucher) || !Number.isSafeInteger(stockCount) || stockCount < 0 || stockCount > 100_000 || (serviceFee!==undefined&&(!Number.isSafeInteger(serviceFee)||serviceFee<1||serviceFee>1_000_000_000-voucherWarrantyFee))) return NextResponse.json({ error: 'Mã, số lượng hoặc phí dịch vụ không hợp lệ.' }, { status: 400 });
      return NextResponse.json({ vouchers: (await store.setVoucherInventory(voucher, stockCount,{serviceFee,expectedVersion:value.expectedVersion,create:value.create===true})) });
    }
    if (value.type === 'account') {
      const plan = typeof value.plan === 'string' ? value.plan : '';
      const accountsText = typeof value.accountsText === 'string' ? value.accountsText.trim() : '';
      const lines = accountsText ? accountsText.split(/\r?\n/).filter(Boolean) : [];
      if (!accountPlans.some(item => item.value === plan) || lines.length === 0 || lines.length > 100) return NextResponse.json({ error: 'Gói hoặc danh sách tài khoản không hợp lệ.' }, { status: 400 });
      const accounts = parseDeliveredAccounts(accountsText, lines.length);
      return NextResponse.json({ accounts: (await store.addAccountInventory(plan, accounts)) });
    }
    return NextResponse.json({ error: 'Loại kho không hợp lệ.' }, { status: 400 });
  } catch (error) {
    if (error instanceof JsonBodyError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof CommerceError) return failure(error);
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Không thể cập nhật kho.' }, { status: 400 });
  }
}
