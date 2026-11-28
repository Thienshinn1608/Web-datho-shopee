import { CommerceError, refundWindowDays } from '../commerce/types.ts';

export class ReferralError extends CommerceError { constructor(message: string,status = 400) { super(message,status); this.name='ReferralError'; } }
export type ReferralPolicyInput = { rateBps: number; holdDays: number; maxReward: number; productKind: 'all'|'digital'|'subscription'; includeRenewals: boolean; maxSpendBps: number; terms: string; acknowledgeReversalDebt: true; expectedVersion: number };
export type ReferralPolicy = Omit<ReferralPolicyInput,'expectedVersion'> & { id: string; version: number; createdAt: string };
export type ReferralProgram = { enabled: boolean; version: number; policy: ReferralPolicy|null; capabilities: { earn: boolean; spend: boolean; withdraw: false; adjust: false; campaigns: false } };
export type ReferralMember = { id: string; code: string; status: 'active'|'suspended'|'closed'; version: number; acceptedPolicyId: string; createdAt: string };
export type ReferralSummary = { referredCount: number; successfulCount: number; pendingEarned: number; netEarned: number; availableBalance: number; heldBalance: number; debtBalance: number };
export type CustomerReferral = { program: ReferralProgram; member: ReferralMember|null; summary: ReferralSummary|null };
export type ReferralPerson = { id: string; label: string; joinedAt: string; successfulOrders: number; commissionAmount: number };
export type ReferralLedgerEntry = { id: string; kind: 'pending'|'release'|'reverse_pending'|'reverse_available'|'spend'|'spend_refund'; pendingAmount: number; availableAmount: number; createdAt: string };
export type ReferralPage<T> = { items: T[]; total: number; page: number; pageSize: number; pageCount: number };
export type ReferralAdminMember = ReferralMember & { summary: ReferralSummary };
export type ReferralAdminPage = ReferralPage<ReferralAdminMember> & { program: ReferralProgram; summary: { members: number; activeMembers: number; pendingEarned: number; netEarned: number; availableBalance: number; debtBalance: number } };
export type ReferralAdminDetail = ReferralAdminMember & { referred: ReferralPage<ReferralPerson>; ledger: ReferralPage<ReferralLedgerEntry> };
export type WalletQuote = { walletAmount: number; externalAmount: number; availableWalletAmount: number; maxWalletAmount: number };
export function referralObject(value: unknown): Record<string,unknown> { if (!value || typeof value!=='object' || Array.isArray(value)) throw new ReferralError('Dữ liệu giới thiệu không hợp lệ.'); return value as Record<string,unknown>; }
export function referralInteger(value: unknown,label: string,min: number,max=1_000_000_000) { if (!Number.isSafeInteger(value) || Number(value)<min || Number(value)>max) throw new ReferralError(label+' không hợp lệ.'); return Number(value); }
export function referralText(value: unknown,label: string,max: number) { if (typeof value!=='string' || !value.trim() || value.length>max || /[\p{Cc}\p{Cf}]/u.test(value)) throw new ReferralError(label+' không hợp lệ.'); return value.trim(); }
export function referralCode(value: unknown): string { if (typeof value!=='string') return ''; const code=value.trim().toUpperCase(); return /^[A-Z0-9]{12}$/.test(code)?code:''; }
export function walletAmount(value: unknown=0) { return referralInteger(value,'Số dư sử dụng',0,1_000_000_000_000); }
export function rewardAmount(base: number,rate: number,cap: number) { return Math.min(cap,Number(BigInt(base)*BigInt(rate)/10000n)); }
export function validateReferralPolicy(value: unknown): ReferralPolicyInput {
  const d=referralObject(value); if (!['all','digital','subscription'].includes(String(d.productKind)) || typeof d.includeRenewals!=='boolean' || d.acknowledgeReversalDebt!==true) throw new ReferralError('Vui lòng cấu hình phạm vi và xác nhận chính sách đảo hoa hồng.');
  return { rateBps:referralInteger(d.rateBps,'Tỷ lệ hoa hồng',1,9999),holdDays:referralInteger(d.holdDays,'Số ngày chờ',refundWindowDays,365),maxReward:referralInteger(d.maxReward,'Hoa hồng tối đa mỗi sản phẩm',1),productKind:d.productKind as ReferralPolicyInput['productKind'],includeRenewals:d.includeRenewals,maxSpendBps:referralInteger(d.maxSpendBps,'Tỷ lệ dùng số dư tối đa',1,9999),terms:referralText(d.terms,'Điều kiện chương trình',10000),acknowledgeReversalDebt:true,expectedVersion:referralInteger(d.expectedVersion,'Phiên bản',0,2147483646) };
}

