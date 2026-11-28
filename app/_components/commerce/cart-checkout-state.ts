export type CheckoutAttempt = {
  version: 1;
  key: string;
  /** null preserves retries created by the earlier whole-cart checkout UI. */
  productIds: string[] | null;
  totalAmount: number | null;
  couponCode?: string;
  discountAmount?: number;
  walletAmount?: number;
  externalAmount?: number;
};

type CartLine = { productId: string; lineTotal: number };
type StoredAttempt = { status: 'empty' } | { status: 'invalid' } | { status: 'valid'; attempt: CheckoutAttempt };
export type CheckoutFailure = { key: string; status: number | null; message: string };

// These exact failures occur after the owner lock and existing-key lookup in
// postgres-commerce checkout. They leave no order when its transaction rolls
// back. Validation before that lookup, existing-order conflicts, unknown errors
// and failed/uncertain commits must retain the original attempt for safe retry.
const rejectedCheckoutMessages: Readonly<Record<number, ReadonlySet<string>>> = {
  400: new Set([
    'Giỏ hàng không hợp lệ.',
    'Mỗi thuê bao được mua riêng để quản lý thời hạn.',
    'Vui lòng chọn sản phẩm trước khi áp dụng mã giảm giá.',
    'Mã giảm giá không khả dụng hoặc đã hết hạn.',
    'Sản phẩm áp dụng chưa đạt giá trị tối thiểu của mã giảm giá.',
    'Mức giảm không phù hợp với giỏ hàng; đơn hàng cần còn ít nhất 1đ để thanh toán.',
    'Mỗi dòng hàng sau giảm cần còn ít nhất 1đ; mã này chưa phù hợp với sản phẩm đã chọn.',
  ]),
  409: new Set([
    'Sản phẩm hiện không còn bán hoặc chưa được xác minh mở bán.',
    'Sản phẩm vừa thay đổi. Vui lòng kiểm tra lại giỏ hàng.',
    'Sản phẩm không đủ tồn kho.',
    'Sản phẩm được chọn không còn trong giỏ hàng của bạn.',
    'Mã giảm giá đã hết lượt sử dụng cho đơn hàng này.',
    'Số dư khả dụng hoặc hạn mức sử dụng không đủ. Vui lòng tải lại tổng tiền.',
    'Số dư chưa khả dụng.',
  ]),
};

export function canResetCheckoutAttempt(attempt: CheckoutAttempt, failure: CheckoutFailure | null) {
  return failure?.key === attempt.key && failure.status !== null
    && rejectedCheckoutMessages[failure.status]?.has(failure.message) === true;
}

function validIds(value: unknown): value is string[] {
  return Array.isArray(value) && value.length > 0 && value.length <= 50
    && value.every(id => typeof id === 'string' && id.length > 0 && id.length <= 200 && id.trim() === id)
    && new Set(value).size === value.length;
}

function validWallet(walletAmount: unknown, externalAmount: unknown, totalAmount: unknown) {
  return Number.isSafeInteger(walletAmount) && Number(walletAmount) > 0
    && Number.isSafeInteger(externalAmount) && Number(externalAmount) > 0
    && Number(walletAmount) + Number(externalAmount) === totalAmount;
}

export function readCheckoutWalletAmount(value: string) {
  if (!/^(0|[1-9][0-9]{0,12})$/.test(value.trim())) throw new Error('Số dư sử dụng phải là số nguyên VND không âm.');
  const amount = Number(value.trim());
  if (!Number.isSafeInteger(amount) || amount > 1_000_000_000_000) throw new Error('Số dư sử dụng vượt giới hạn cho phép.');
  return amount;
}

export function restoreCheckoutAttempt(raw: string | null): StoredAttempt {
  if (raw === null) return { status: 'empty' };
  // The original UI stored a UUID by itself. Keep its all-cart semantics so
  // reloading after a lost response cannot accidentally create another order.
  if (/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(raw)) {
    return { status: 'valid', attempt: { version: 1, key: raw, productIds: null, totalAmount: null } };
  }
  try {
    const value = JSON.parse(raw) as Partial<CheckoutAttempt> | null;
    if (!value || value.version !== 1 || typeof value.key !== 'string' || value.key.length < 1 || value.key.length > 128
      || !validIds(value.productIds) || !Number.isSafeInteger(value.totalAmount) || Number(value.totalAmount) < 1) {
      return { status: 'invalid' };
    }
    if (value.couponCode !== undefined && (typeof value.couponCode !== 'string' || !/^[A-Z0-9][A-Z0-9_-]{2,39}$/.test(value.couponCode) || !Number.isSafeInteger(value.discountAmount) || Number(value.discountAmount) < 1 || !Number.isSafeInteger(Number(value.totalAmount) + Number(value.discountAmount)))) return { status: 'invalid' };
    if (value.couponCode === undefined && value.discountAmount !== undefined) return { status: 'invalid' };
    if ((value.walletAmount !== undefined || value.externalAmount !== undefined) && !validWallet(value.walletAmount, value.externalAmount, value.totalAmount)) return { status: 'invalid' };
    return { status: 'valid', attempt: { version: 1, key: value.key, productIds: [...value.productIds].sort(), totalAmount: value.totalAmount!, ...(value.couponCode ? { couponCode: value.couponCode, discountAmount: value.discountAmount } : {}), ...(value.walletAmount ? { walletAmount: value.walletAmount, externalAmount: value.externalAmount } : {}) } };
  } catch {
    return { status: 'invalid' };
  }
}

export function createCheckoutAttempt(key: string, lines: readonly CartLine[], coupon?: { code: string; discountAmount: number; totalAmount: number }, wallet?: { walletAmount: number; externalAmount: number }): CheckoutAttempt {
  const productIds = lines.map(line => line.productId);
  const totalAmount = lines.reduce((total, line) => total + line.lineTotal, 0);
  if (!key || key.length > 128 || !validIds(productIds) || !lines.every(line => Number.isSafeInteger(line.lineTotal) && line.lineTotal > 0)
    || !Number.isSafeInteger(totalAmount) || totalAmount < 1) throw new Error('Vui lòng chọn sản phẩm hợp lệ để thanh toán.');
  if (coupon && (!/^[A-Z0-9][A-Z0-9_-]{2,39}$/.test(coupon.code) || !Number.isSafeInteger(coupon.discountAmount) || coupon.discountAmount < 1 || !Number.isSafeInteger(coupon.totalAmount) || coupon.totalAmount < 1 || coupon.totalAmount + coupon.discountAmount !== totalAmount)) throw new Error('Vui lòng áp dụng lại mã giảm giá cho lựa chọn hiện tại.');
  const netTotal = coupon?.totalAmount ?? totalAmount;
  if (wallet && !validWallet(wallet.walletAmount, wallet.externalAmount, netTotal)) throw new Error('Vui lòng kiểm tra lại số dư sử dụng và số tiền chuyển khoản từ máy chủ.');
  return { version: 1, key, productIds: productIds.sort(), totalAmount: netTotal, ...(coupon ? { couponCode: coupon.code, discountAmount: coupon.discountAmount } : {}), ...(wallet ? { walletAmount: wallet.walletAmount, externalAmount: wallet.externalAmount } : {}) };
}

export function checkoutAttemptBody(attempt: CheckoutAttempt, privacyConsentVersion: string, termsVersion: string) {
  return { privacyConsentVersion, termsVersion, ...(attempt.productIds === null ? {} : { productIds: [...attempt.productIds] }), ...(attempt.couponCode ? { couponCode: attempt.couponCode } : {}), ...(attempt.walletAmount ? { walletAmount: attempt.walletAmount } : {}) };
}
