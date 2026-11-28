import { createHash } from 'node:crypto';
import { commerceTermsVersion } from '../commerce/policies.ts';
import { privacyNoticeVersion } from '../privacy/privacy.ts';
import { accountPlans, orderFee, defaultVoucherDefinitions, type VoucherDefinition } from './requests.ts';
import { legacySupportPolicyVersion } from './support-policy.ts';

export type LegacySalesConfiguration = {
  paymentSandbox?: string;
  approvedSalesFingerprint?: string;
  termsVersion?: string;
  voucherCatalog?: readonly VoucherDefinition[];
};
export type LegacySalesReview = {
  allowed: boolean;
  salesReviewStatus: 'approved' | 'unverified' | 'sandbox';
  salesReviewFingerprint: string;
};

export class LegacySalesPolicyError extends Error {
  status: number;
  constructor(message = 'Dịch vụ chưa được xác minh để nhận đơn hoặc thanh toán.', status = 409) {
    super(message);
    this.status = status;
  }
}

/** One approval binds the complete legacy service/pricing matrix and policies. */
export function legacySalesFingerprint(termsVersion = commerceTermsVersion, catalog: readonly VoucherDefinition[] = defaultVoucherDefinitions): string {
  return createHash('sha256').update(JSON.stringify({
    schema: 2, termsVersion, privacyNoticeVersion, legacySupportPolicyVersion,
    accountPlans: accountPlans.map(plan => ({ value: plan.value, label: plan.label, unitFee: plan.fee })),
    orderFees: [...catalog].sort((a,b) => a.voucher.localeCompare(b.voucher,'en',{numeric:true})).map(({voucher}) => ({ voucher, withoutWarranty: orderFee(voucher, false, catalog), withWarranty: orderFee(voucher, true, catalog) })),
  })).digest('hex');
}

/** Callers supply trusted server configuration; request fields cannot approve sales. */
export function reviewLegacySales(configuration: LegacySalesConfiguration = {}): LegacySalesReview {
  const salesReviewFingerprint = legacySalesFingerprint(configuration.termsVersion ?? commerceTermsVersion, configuration.voucherCatalog);
  if (configuration.paymentSandbox === 'true') return { allowed: true, salesReviewStatus: 'sandbox', salesReviewFingerprint };
  const allowed = isLegacySalesFingerprintApproved(salesReviewFingerprint, configuration);
  return { allowed, salesReviewStatus: allowed ? 'approved' : 'unverified', salesReviewFingerprint };
}

/** Pending requests retain their original approved offer rather than inheriting edits. */
export function isLegacySalesFingerprintApproved(fingerprint: string, configuration: LegacySalesConfiguration = {}): boolean {
  if (configuration.paymentSandbox === 'true') return true;
  return /^[a-f0-9]{64}$/.test(fingerprint) && typeof configuration.approvedSalesFingerprint === 'string'
    && /^[a-f0-9]{64}$/.test(configuration.approvedSalesFingerprint) && fingerprint === configuration.approvedSalesFingerprint;
}
