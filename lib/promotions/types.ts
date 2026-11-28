import { CommerceError } from '../commerce/types.ts';

export type PromotionStatus = 'active' | 'inactive' | 'archived';
export type PromotionInput = { code: string; name: string; discountType: 'fixed' | 'percentage'; discountValue: number; maxDiscount: number | null; minSubtotal: number; totalLimit: number | null; perUserLimit: number; startsAt: string; endsAt: string; productKind: 'all' | 'digital' | 'subscription'; productIds: string[]; status: 'active' | 'inactive'; expectedVersion?: number };
export type Promotion = Omit<PromotionInput,'status' | 'expectedVersion'> & { id: string; status: PromotionStatus; version: number; reservedCount: number; consumedCount: number; availableCount: number | null; createdAt: string; updatedAt: string };
export type PromotionAudit = { id: string; actor: string; action: string; version: number; details: Record<string,unknown>; createdAt: string };
export type PromotionDetail = Promotion & { audit: PromotionAudit[] };
export type PromotionPage = { items: Promotion[]; total: number; page: number; pageSize: number; pageCount: number; summary: { total: number; active: number; inactive: number; archived: number; reserved: number; consumed: number } };
export type PromotionFilters = { status?: PromotionStatus | 'all'; search?: string };
export type PromotionQuote = { items: { productId: string; quantity: number; subtotalAmount: number; discountAmount: number; totalAmount: number }[]; subtotalAmount: number; discountAmount: number; totalAmount: number; coupon: { id: string; code: string; name: string } | null };
export class PromotionError extends CommerceError { constructor(message: string,status = 400) { super(message,status); this.name = 'PromotionError'; } }

export function promotionObject(value: unknown): Record<string,unknown> { if (!value || typeof value !== 'object' || Array.isArray(value)) throw new PromotionError('Thông tin khuyến mãi không hợp lệ.'); return value as Record<string,unknown>; }
export function promotionText(value: unknown,label: string,maximum: number,required = true): string { if (typeof value !== 'string') throw new PromotionError(label + ' không hợp lệ.'); const result = value.trim(); if ((required && !result) || result.length > maximum || /[\p{Cc}\p{Cf}]/u.test(result)) throw new PromotionError(label + ' không hợp lệ.'); return result; }
export function couponCode(value: unknown = ''): string { const code = promotionText(value,'Mã giảm giá',40,false).normalize('NFKC').toUpperCase(); if (code && !/^[A-Z0-9][A-Z0-9_-]{2,39}$/.test(code)) throw new PromotionError('Mã giảm giá cần 3–40 chữ cái, chữ số, dấu gạch ngang hoặc gạch dưới.'); return code; }
export function promotionInteger(value: unknown,label: string,minimum: number,maximum = 1_000_000_000): number { if (!Number.isSafeInteger(value) || Number(value) < minimum || Number(value) > maximum) throw new PromotionError(label + ' không hợp lệ.'); return Number(value); }
export function promotionVersion(value: unknown): number { return promotionInteger(value,'Phiên bản khuyến mãi',1,2_147_483_646); }
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export function checkoutProducts(value?: unknown): string[] | null { if (value === undefined) return null; if (!Array.isArray(value) || value.length < 1 || value.length > 50 || value.some(id => typeof id !== 'string' || !uuid.test(id)) || new Set(value).size !== value.length) throw new PromotionError('Vui lòng chọn từ 1 đến 50 sản phẩm khác nhau trong giỏ.'); return [...value as string[]].sort(); }
function instant(value: unknown,label: string): string { const text = promotionText(value,label,40); if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(text)) throw new PromotionError(label + ' cần thời gian ISO có múi giờ.'); const date = new Date(text); const wall = new Date(text.replace(/(?:Z|[+-]\d{2}:\d{2})$/,'Z')); if (!Number.isFinite(date.getTime()) || !Number.isFinite(wall.getTime()) || wall.toISOString().slice(0,10)!==text.slice(0,10) || date.getUTCFullYear() < 2020 || date.getUTCFullYear() > 2100) throw new PromotionError(label + ' không hợp lệ.'); return date.toISOString(); }
export function validatePromotion(input: unknown,update = false): PromotionInput {
  const data = promotionObject(input); const code = couponCode(data.code); if (!code) throw new PromotionError('Vui lòng nhập mã giảm giá.');
  const name = promotionText(data.name,'Tên khuyến mãi',160);
  if (!['fixed','percentage'].includes(String(data.discountType))) throw new PromotionError('Loại giảm giá không hợp lệ.'); const discountType = data.discountType as PromotionInput['discountType'];
  const discountValue = promotionInteger(data.discountValue,'Mức giảm',1,discountType === 'percentage' ? 99 : 1_000_000_000);
  const maxDiscount = data.maxDiscount === null || data.maxDiscount === undefined ? null : promotionInteger(data.maxDiscount,'Giảm tối đa',1);
  if (discountType === 'fixed' && maxDiscount !== null) throw new PromotionError('Giảm cố định không sử dụng giới hạn phần trăm.');
  const minSubtotal = promotionInteger(data.minSubtotal,'Giá trị tối thiểu',0,1_000_000_000_000);
  const totalLimit = data.totalLimit === null || data.totalLimit === undefined ? null : promotionInteger(data.totalLimit,'Tổng lượt sử dụng',1);
  const perUserLimit = promotionInteger(data.perUserLimit,'Lượt mỗi khách hàng',1,1_000_000);
  if (totalLimit !== null && perUserLimit > totalLimit) throw new PromotionError('Lượt mỗi khách không được vượt tổng lượt.');
  const startsAt = instant(data.startsAt,'Thời gian bắt đầu'); const endsAt = instant(data.endsAt,'Thời gian kết thúc'); if (endsAt <= startsAt) throw new PromotionError('Thời gian kết thúc phải sau thời gian bắt đầu.');
  if (!['all','digital','subscription'].includes(String(data.productKind))) throw new PromotionError('Phạm vi sản phẩm không hợp lệ.');
  if (!Array.isArray(data.productIds) || data.productIds.length > 100 || data.productIds.some(id => typeof id !== 'string' || !uuid.test(id)) || new Set(data.productIds).size !== data.productIds.length) throw new PromotionError('Danh sách sản phẩm áp dụng không hợp lệ.');
  if (!['active','inactive'].includes(String(data.status))) throw new PromotionError('Trạng thái khuyến mãi không hợp lệ.');
  return { code,name,discountType,discountValue,maxDiscount,minSubtotal,totalLimit,perUserLimit,startsAt,endsAt,productKind: data.productKind as PromotionInput['productKind'],productIds: [...data.productIds as string[]].sort(),status: data.status as 'active' | 'inactive',...(update ? { expectedVersion: promotionVersion(data.expectedVersion) } : {}) };
}

/** Largest remainder allocation in integer VND; BigInt avoids money multiplication overflow. */
export function allocateDiscount(lines: { productId: string; subtotalAmount: number; eligible: boolean }[],amount: number): number[] {
  promotionInteger(amount,'Số tiền giảm',0,1_000_000_000_000);
  const eligible = lines.map((line,index) => ({ ...line,index }));
  for (const line of eligible) promotionInteger(line.subtotalAmount,'Giá trị dòng hàng',0,1_000_000_000_000);
  const total = eligible.filter(line => line.eligible).reduce((sum,line) => sum + BigInt(line.subtotalAmount),0n);
  if (BigInt(amount) > total) throw new PromotionError('Số tiền giảm vượt giá trị sản phẩm áp dụng.');
  const result = lines.map(() => 0); if (!amount) return result;
  const weighted = eligible.filter(line => line.eligible).map(line => { const value = BigInt(line.subtotalAmount) * BigInt(amount); const floor = value / total; result[line.index] = Number(floor); return { index: line.index,productId: line.productId,remainder: value % total }; });
  weighted.sort((a,b) => a.remainder === b.remainder ? a.productId.localeCompare(b.productId) || a.index - b.index : a.remainder > b.remainder ? -1 : 1);
  const missing = amount - result.reduce((sum,value) => sum + value,0); for (let index = 0; index < missing; index++) result[weighted[index].index]++;
  return result;
}
