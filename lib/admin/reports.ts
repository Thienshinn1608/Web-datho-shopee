import { CommerceError } from '../commerce/types.ts';

export const reportTimeZone = 'Asia/Ho_Chi_Minh' as const;
export type ReportRange = { from: string; to: string; timeZone: typeof reportTimeZone };
export type ReportDay = { date: string; externalReceived: number; externalRefunded: number; netExternalReceived: number; orderCount: number; paidOrderCount: number };
export type AdminReport = {
  range: ReportRange; generatedAt: string;
  summary: { externalReceived: number; externalRefunded: number; netExternalReceived: number; walletApplied: number; walletRefunded: number; orderCount: number; paidOrderCount: number; customerCount: number; deliveredUnits: number; openClaims: number; activeSubscriptions: number };
  daily: ReportDay[];
  orderStatuses: { domain: 'request' | 'commerce'; status: string; count: number }[];
  recentOrders: { id: string; domain: 'request' | 'commerce'; type: string; createdAt: string; totalAmount: number; status: string; paymentStatus: string; href: string }[];
  topProducts: { id: string; name: string; quantity: number; totalAmount: number }[];
};
function day(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new CommerceError('Ngày báo cáo phải có định dạng YYYY-MM-DD.');
  const date = new Date(value + 'T00:00:00.000Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value || Number(value.slice(0, 4)) < 2000) throw new CommerceError('Ngày báo cáo không hợp lệ.');
  return value;
}
export function reportRange(input: { from?: unknown; to?: unknown } = {}, now = new Date()): ReportRange {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: reportTimeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const to = day(input.to ?? today);
  const from = day(input.from ?? new Date(Date.parse(to + 'T00:00:00Z') - 6 * 86400000).toISOString().slice(0, 10));
  const span = (Date.parse(to) - Date.parse(from)) / 86400000;
  if (span < 0 || span > 365) throw new CommerceError('Khoảng báo cáo cần từ 1 đến 366 ngày.');
  return { from, to, timeZone: reportTimeZone };
}
