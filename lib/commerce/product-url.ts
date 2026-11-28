type ProductAddress = {id: string; slug?: string | null};

/** Use the public slug when available; older records remain reachable by ID. */
export function productDetailHref(product: ProductAddress): string {
  return '/san-pham/' + encodeURIComponent(product.slug?.trim() || product.id);
}
