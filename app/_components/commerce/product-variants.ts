import type { CommerceProduct } from '@/lib/commerce/types';

/** Every selectable term is a real sellable product in the same authored group. */
export function productVariants(product: CommerceProduct, products: readonly CommerceProduct[]) {
  if (!product.variantGroup?.trim()) return [product];
  const candidates = [product, ...products.filter(item => item.id !== product.id)].filter(item => item.active && item.variantGroup === product.variantGroup && item.kind === product.kind && (item.categoryId ?? null) === (product.categoryId ?? null));
  const durations = new Set<number>();
  return candidates.filter(item => { if (durations.has(item.durationDays)) return false; durations.add(item.durationDays); return true; }).sort((a, b) => a.durationDays - b.durationDays);
}

export function productVariantLabel(product: CommerceProduct, t: (value: string) => string) {
  if (product.variantLabel?.trim()) return t(product.variantLabel.trim());
  const months: Record<number, string> = { 30: '1 tháng', 90: '3 tháng', 180: '6 tháng', 365: '12 tháng' };
  return months[product.durationDays] ? t(months[product.durationDays]) : product.durationDays > 0 ? t('{0} ngày').replace('{0}', String(product.durationDays)) : t('Gói sản phẩm hiện tại');
}
