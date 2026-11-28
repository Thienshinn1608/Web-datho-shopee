type PurchasableProduct = { active: boolean; availableCount: number; kind: 'digital' | 'subscription' };

export function productQuantityLimit(product: PurchasableProduct) {
  if (!product.active || !Number.isSafeInteger(product.availableCount) || product.availableCount < 1) return 0;
  return Math.min(product.kind === 'subscription' ? 1 : 20, product.availableCount);
}

/** Validate a finished quantity draft; do not submit partial number input. */
export function readProductQuantity(value: string, maximum: number) {
  const draft = value.trim();
  if (!/^[1-9][0-9]*$/.test(draft)) return null;
  const quantity = Number(draft);
  return Number.isSafeInteger(quantity) && quantity <= maximum ? quantity : null;
}

export function cartQuantityAfterAdd(product: PurchasableProduct, requested: number, existing = 0) {
  const limit = productQuantityLimit(product);
  if (!limit) throw new Error('Sản phẩm hiện không còn hàng để đặt mua.');
  if (!Number.isSafeInteger(requested) || requested < 1 || requested > limit || !Number.isSafeInteger(existing) || existing < 0) {
    throw new Error('Vui lòng chọn số lượng hợp lệ theo tồn kho.');
  }
  // A subscription is a single cart line, including when it is already present.
  const quantity = product.kind === 'subscription' ? 1 : existing + requested;
  if (quantity > limit) throw new Error('Số lượng trong giỏ đã gần giới hạn. Vui lòng kiểm tra giỏ hàng trước khi thêm.');
  return quantity;
}

/** A buy-now link selects a real cart item; it never creates or pays an order. */
export function productSelectionFromQuery(search: string) {
  const ids = new URLSearchParams(search).getAll('productId');
  if (ids.length !== 1 || !ids[0] || ids[0].length > 200 || ids[0].trim() !== ids[0]) return null;
  return [ids[0]];
}
