export const vouchers = ['40', '50', '60', '80', '100'] as const;
export const voucherWarrantyFee = 5_000;
export type VoucherDefinition = { voucher: string; serviceFee: number };
export type VoucherStock = VoucherDefinition & { tracked: boolean; stockCount: number; reservedCount: number; availableCount: number | null; deleted: boolean; version: number };
export const defaultVoucherDefinitions: readonly VoucherDefinition[] = vouchers.map(voucher => ({voucher, serviceFee: voucher === '100' ? 25_000 : 20_000}));
export function isVoucherCode(value: string): boolean { return /^[A-Z0-9][A-Z0-9_-]{0,31}$/.test(value); }
export function voucherDisplayName(voucher: string, locale = 'vi-VN'): string {
  return /^[1-9][0-9]{0,5}$/.test(voucher) ? 'Voucher ' + (Number(voucher) * 1_000).toLocaleString(locale) + 'đ' : 'Voucher ' + voucher;
}
export const accountPlans = [
  { value: 'email_phone_voucher', label: 'Email + số điện thoại · Voucher 100.000đ', fee: 20_000 },
  { value: 'phone_only', label: 'Chỉ có số điện thoại', fee: 8_000 },
] as const;
export type AccountPlan = typeof accountPlans[number]['value'];
export type Status = 'new' | 'processing' | 'completed' | 'cancelled';
export type PaymentStatus = 'not_required' | 'pending' | 'confirmed';
export type RequestInput = {
  type: 'order' | 'account';
  accountPlan?: string;
  productUrl: string;
  productDetails: string;
  voucher: string;
  warranty: boolean;
  quantity: number;
  name: string;
  phone: string;
  email: string;
  address: string;
  note: string;
};
export type RequestRecord = RequestInput & {
  id: string;
  userId?: string | null;
  privacyConsentVersion: string;
  privacyConsentedAt: string;
  salesReviewFingerprint: string;
  status: Status;
  feeAmount: number;
  paymentStatus: PaymentStatus;
  internalNote: string;
  createdAt: string;
  updatedAt: string;
};

export class ValidationError extends Error {}

export function isIdempotencyKey(value: string | null): value is string {
  return typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value);
}

export function orderFee(voucher: string, warranty: boolean, catalog: readonly VoucherDefinition[] = defaultVoucherDefinitions): number | null {
  const offer = catalog.find(item => item.voucher === voucher);
  if (!offer || !Number.isSafeInteger(offer.serviceFee) || offer.serviceFee < 1 || offer.serviceFee > 1_000_000_000 - voucherWarrantyFee) return null;
  return offer.serviceFee + (warranty ? voucherWarrantyFee : 0);
}

export function accountFee(accountPlan: string | undefined, quantity: number): number | null {
  const plan = accountPlans.find(item => item.value === accountPlan);
  if (!plan || !Number.isInteger(quantity) || quantity < 1) return null;
  return plan.fee * quantity;
}

export function parseRequest(input: unknown, voucherCatalog: readonly VoucherDefinition[] = defaultVoucherDefinitions): RequestInput {
  if (!input || typeof input !== 'object') throw new ValidationError('Dữ liệu không hợp lệ.');
  const value = input as Record<string, unknown>;
  const field = (key: string, max: number) => {
    if (value[key] == null) return '';
    if (typeof value[key] !== 'string') throw new ValidationError(`${key} không hợp lệ.`);
    const result = (value[key] as string).trim();
    if (result.length > max) throw new ValidationError(`${key} quá dài.`);
    return result;
  };
  const type = value.type;
  if (type !== 'order' && type !== 'account') throw new ValidationError('Loại yêu cầu không hợp lệ.');
  const quantity = Number(value.quantity);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 20) throw new ValidationError('Số lượng phải từ 1 đến 20.');
  const name = field('name', 100);
  const phone = field('phone', 30);
  const address = type === 'order' ? field('address', 300) : '';
  const note = field('note', 1000);
  const accountPlan = type === 'account' ? field('accountPlan', 32) || accountPlans[0].value : '';
  if (type === 'order' && !name) throw new ValidationError('Vui lòng nhập tên.');
  if (type === 'order' && !phone) throw new ValidationError('Vui lòng nhập số điện thoại.');
  if (phone && !/^[+\d][\d\s().-]{5,29}$/.test(phone)) throw new ValidationError('Số điện thoại không hợp lệ.');
  if (type === 'order' && !address) throw new ValidationError('Vui lòng nhập địa chỉ nhận hàng.');
  let productUrl = '';
  let productDetails = '';
  let voucher = '';
  let warranty = false;
  if (type === 'order') {
    productUrl = field('productUrl', 2000);
    productDetails = field('productDetails', 500);
    voucher = field('voucher', 32);
    try {
      const url = new URL(productUrl);
      const isShopeeLink = url.hostname === 'shopee.vn' || url.hostname.endsWith('.shopee.vn') || url.hostname === 'vn.shp.ee';
      if (url.protocol !== 'https:' || !isShopeeLink) throw new Error();
    } catch { throw new ValidationError('Vui lòng nhập link sản phẩm Shopee hợp lệ.'); }
    if (!isVoucherCode(voucher) || !voucherCatalog.some(item => item.voucher === voucher)) throw new ValidationError('Voucher không hợp lệ.');
    if (value.warranty != null && typeof value.warranty !== 'boolean') throw new ValidationError('Lựa chọn bảo hành không hợp lệ.');
    warranty = value.warranty === true;
  } else if (!accountPlans.some(plan => plan.value === accountPlan)) {
    throw new ValidationError('Vui lòng chọn gói tài khoản.');
  }
  const email = field('email', 254);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ValidationError('Email không hợp lệ.');
  return { type, accountPlan, productUrl, productDetails, voucher, warranty, quantity, name, phone, email, address, note };
}
