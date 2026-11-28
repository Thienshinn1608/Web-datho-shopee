import type { ReferralPolicy, ReferralPolicyInput } from '@/lib/referrals/types';
import { refundWindowDays } from '../../../lib/commerce/types.ts';

export type ReferralPolicyDraft = { rate: string; holdDays: string; maxReward: string; productKind: ReferralPolicyInput['productKind']; includeRenewals: boolean; maxSpendRate: string; terms: string; acknowledgeReversalDebt: boolean };
export function referralPolicyDraft(policy: ReferralPolicy | null): ReferralPolicyDraft {
  return policy ? { rate: String(policy.rateBps / 100), holdDays: String(policy.holdDays), maxReward: String(policy.maxReward), productKind: policy.productKind, includeRenewals: policy.includeRenewals, maxSpendRate: String(policy.maxSpendBps / 100), terms: policy.terms, acknowledgeReversalDebt: false } : { rate: '', holdDays: '', maxReward: '', productKind: 'all', includeRenewals: false, maxSpendRate: '', terms: '', acknowledgeReversalDebt: false };
}
export function percentToBasisPoints(value: string): number | null {
  if (!/^(?:[1-9]\d?|0)(?:\.\d{1,2})?$/.test(value.trim())) return null;
  const [whole, fraction = ''] = value.trim().split('.');
  const result = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return result > 0 && result < 10000 ? result : null;
}
export function readReferralPolicyDraft(draft: ReferralPolicyDraft, expectedVersion: number): ReferralPolicyInput {
  const rateBps = percentToBasisPoints(draft.rate), maxSpendBps = percentToBasisPoints(draft.maxSpendRate);
  if (rateBps === null || maxSpendBps === null) throw new Error('Tỷ lệ phải lớn hơn 0 và nhỏ hơn 100%, tối đa 2 chữ số thập phân.');
  if (!/^\d+$/.test(draft.holdDays) || Number(draft.holdDays) < refundWindowDays || Number(draft.holdDays) > 365) throw new Error('Thời gian chờ phải từ ' + refundWindowDays + ' đến 365 ngày.');
  if (!/^\d+$/.test(draft.maxReward) || !Number.isSafeInteger(Number(draft.maxReward)) || Number(draft.maxReward) < 1 || Number(draft.maxReward) > 1000000000) throw new Error('Hoa hồng tối đa phải từ 1 đến 1.000.000.000đ.');
  if (!draft.terms.trim() || draft.terms.length > 10000) throw new Error('Nhập điều kiện chương trình, tối đa 10.000 ký tự.');
  if (!draft.acknowledgeReversalDebt) throw new Error('Vui lòng xác nhận quy tắc đảo hoa hồng và bù trừ dư nợ.');
  return { rateBps, maxSpendBps, holdDays: Number(draft.holdDays), maxReward: Number(draft.maxReward), productKind: draft.productKind, includeRenewals: draft.includeRenewals, terms: draft.terms.trim(), acknowledgeReversalDebt: true, expectedVersion };
}
