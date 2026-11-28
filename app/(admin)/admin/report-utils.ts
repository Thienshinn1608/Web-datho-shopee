import type { ReportDay } from '@/lib/admin/reports';
export function reportBuckets(days: ReportDay[], limit = 14): { from: string; to: string; received: number; refunded: number }[] {
  const size = Math.max(1, Math.ceil(days.length / Math.max(1, limit)));
  const result: { from: string; to: string; received: number; refunded: number }[] = [];
  for (let offset = 0; offset < days.length; offset += size) {
    const group = days.slice(offset, offset + size);
    result.push({ from: group[0].date, to: group.at(-1)!.date, received: group.reduce((sum, day) => sum + day.externalReceived, 0), refunded: group.reduce((sum, day) => sum + day.externalRefunded, 0) });
  }
  return result;
}
export function csvCell(value: string | number): string { const text = String(value); return '"' + (typeof value === 'string' && /^[=+@\-\t\r]/.test(text) ? "'" + text : text).replaceAll('"', '""') + '"'; }
export function reportPresetRange(preset: '7' | '30' | 'month', now = new Date()) {
  const to = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const from = preset === 'month' ? to.slice(0, 8) + '01' : new Date(Date.parse(to + 'T00:00:00Z') - (preset === '30' ? 29 : 6) * 86400000).toISOString().slice(0, 10);
  return { from, to };
}
const statusGroups = [
  { key: 'completed', label: 'Hoàn tất', color: '#18b965', statuses: ['completed', 'fulfilled'] },
  { key: 'processing', label: 'Đang xử lý', color: '#f58a0a', statuses: ['processing', 'paid'] },
  { key: 'pending', label: 'Chờ xử lý', color: '#4289e8', statuses: ['new', 'pending_payment'] },
  { key: 'refunded', label: 'Đã hoàn tiền', color: '#ac52da', statuses: ['refunded'] },
  { key: 'cancelled', label: 'Đã hủy / hết hạn', color: '#eb464e', statuses: ['cancelled', 'expired'] },
  { key: 'other', label: 'Khác', color: '#89939e', statuses: [] as string[] },
];
export function reportStatusSegments(entries: readonly { status: string; count: number }[]) {
  const counts = new Map<string, number>();
  for (const entry of entries) {
    if (!Number.isFinite(entry.count) || entry.count <= 0) continue;
    const group = statusGroups.find(item => item.statuses.includes(entry.status)) || statusGroups[statusGroups.length - 1];
    counts.set(group.key, (counts.get(group.key) || 0) + entry.count);
  }
  return statusGroups.filter(group => counts.has(group.key)).map(group => ({ key: group.key, label: group.label, color: group.color, count: counts.get(group.key)! }));
}
