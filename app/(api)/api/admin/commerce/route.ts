import { NextRequest } from 'next/server';
import { adminApi } from '@/lib/commerce/api';
import { CommerceError } from '@/lib/commerce/types';
import { InventoryUnavailableError } from '@/lib/storage/runtime';
import { hasAdminPermission } from '@/lib/auth/admin-principal';
import { requireAdminPermission } from '@/lib/auth/admin-access';
export const runtime = 'nodejs';
export async function GET(request: NextRequest) { return adminApi(request, async (s, _data, principal) => ({
  dashboard: (await s.commerce.dashboard()), products: (await s.commerce.listProducts(true)), orders: (await s.commerce.listOrders(undefined, Number(request.nextUrl.searchParams.get('page') || 1), 100)), claims: (await s.commerce.listClaims()), subscriptions: (await s.commerce.listSubscriptions()), audit: hasAdminPermission(principal, 'audit.read') ? (await s.commerce.listAudit()) : [], reconciliations: hasAdminPermission(principal, 'inventory.write') ? (await s.getLegacyReconciliations()) : [],
}), false, 'commerce.read'); }
export async function POST(request: NextRequest) { return adminApi(request, async (s, d, principal) => {
  if (d.action === 'reconcile_legacy_voucher') {
    requireAdminPermission(principal, 'inventory.write');
    if (typeof d.voucher !== 'string' || !Array.isArray(d.requestIds) || !d.requestIds.every(id => typeof id === 'string') || typeof d.reason !== 'string') throw new CommerceError('Thông tin đối soát không hợp lệ.');
    try { return { reconciliation: (await s.reconcileLegacyVoucher(d.voucher, d.requestIds as string[], d.reason)) }; }
    catch (error) { if (error instanceof InventoryUnavailableError) throw new CommerceError(error.message, 409); throw error; }
  }
  if (d.action === 'fulfill' && typeof d.orderId === 'string') { requireAdminPermission(principal, 'orders.write'); return { order: (await s.commerce.fulfillOrder(d.orderId, d.deliveries as Parameters<typeof s.commerce.fulfillOrder>[1])) }; }
  if (d.action === 'resolve_claim' && typeof d.claimId === 'string') { requireAdminPermission(principal, 'claims.write'); return { claim: (await s.commerce.resolveClaim(d.claimId, d.resolution as Parameters<typeof s.commerce.resolveClaim>[1])) }; }
  if (d.action === 'quote_refund' && typeof d.claimId === 'string') { requireAdminPermission(principal,'claims.write');return {quote:await s.commerce.quoteRefund(d.claimId,d.amount)}; }
  if (d.action === 'record_refund' && typeof d.claimId === 'string') { requireAdminPermission(principal, 'claims.write'); return { claim: (await s.commerce.recordRefund(d.claimId, { reference: d.reference, amount: d.amount,walletAmount:d.walletAmount,externalAmount:d.externalAmount } as Parameters<typeof s.commerce.recordRefund>[1])) }; }
  throw new CommerceError('Thao tác quản trị không hợp lệ.');
}, true, ['inventory.write', 'orders.write', 'claims.write']); }
