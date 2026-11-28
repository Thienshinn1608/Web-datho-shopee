import { createHash } from 'node:crypto';
import { commerceTermsVersion } from './policies.ts';
import type { CommerceProduct } from './types.ts';

export type ProductSalesIdentity = Pick<CommerceProduct, 'slug' | 'name' | 'description' | 'kind' | 'fulfillment' | 'price' | 'durationDays' | 'warrantyDays'>;
export type ProductSalesReview = {
  allowed: boolean;
  salesReviewStatus: 'approved' | 'unverified' | 'sandbox';
  salesReviewFingerprint: string;
};
export type SalesReviewConfiguration = {
  paymentSandbox?: string;
  approvedProductHashes?: string;
  termsVersion?: string;
};

/** Approval covers the complete offer and policy version, never a mutable ID. */
export function productSalesFingerprint(product: ProductSalesIdentity, termsVersion = commerceTermsVersion): string {
  return createHash('sha256').update(JSON.stringify({
    schema: 1, termsVersion, slug: product.slug, name: product.name, description: product.description,
    kind: product.kind, fulfillment: product.fulfillment, price: product.price,
    durationDays: product.durationDays, warrantyDays: product.warrantyDays,
  })).digest('hex');
}

/** Pure policy: callers supply trusted server configuration, never request data. */
export function reviewProductSales(product: ProductSalesIdentity, configuration: SalesReviewConfiguration = {}): ProductSalesReview {
  const salesReviewFingerprint = productSalesFingerprint(product, configuration.termsVersion ?? commerceTermsVersion);
  if (configuration.paymentSandbox === 'true') return { allowed: true, salesReviewStatus: 'sandbox', salesReviewFingerprint };
  const approved = isSalesFingerprintApproved(salesReviewFingerprint, configuration);
  return { allowed: approved, salesReviewStatus: approved ? 'approved' : 'unverified', salesReviewFingerprint };
}

/** Also checks immutable pending-order snapshots without consulting edited offers. */
export function isSalesFingerprintApproved(fingerprint: string, configuration: SalesReviewConfiguration = {}): boolean {
  if (configuration.paymentSandbox === 'true') return true;
  if (!/^[a-f0-9]{64}$/.test(fingerprint)) return false;
  const configured = configuration.approvedProductHashes;
  if (typeof configured !== 'string' || !configured.trim() || configured.length > 100_000) return false;
  const hashes = configured.split(',').map(value => value.trim());
  // One malformed token invalidates the configuration rather than partially
  // approving an accidental, truncated or placeholder deployment setting.
  return hashes.length <= 1000 && hashes.every(value => /^[a-f0-9]{64}$/.test(value)) && hashes.includes(fingerprint);
}
