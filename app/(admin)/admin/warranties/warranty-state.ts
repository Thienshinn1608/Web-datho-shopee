import type { CommerceClaim } from '@/lib/commerce/types';

export function claimResolution(kind: CommerceClaim['kind'], action: string, note: string, replacement: string) {
  const normalized = note.trim();
  if (normalized.length < 3 || normalized.length > 2000) throw new Error('Phản hồi cần từ 3 đến 2.000 ký tự.');
  if (action !== 'reject' && !(kind === 'warranty' && action === 'replace') && !(kind === 'refund' && action === 'approve_refund')) throw new Error('Kết quả xử lý không phù hợp loại yêu cầu.');
  const payloads = replacement.split(/\r?\n/).map(value => value.trim()).filter(Boolean);
  return { action: action as 'reject' | 'replace' | 'approve_refund', note: normalized, ...(action === 'replace' && payloads.length ? { payloads } : {}) };
}

export function claimMatches(claim: { id: string; orderId: string; userId: string | null; kind: string; status: string }, filters: { query: string; kind: string; status: string; customer: string }) {
  const query = filters.query.trim().toLocaleLowerCase('vi-VN');
  return (!query || (claim.id + ' ' + claim.orderId + ' ' + (claim.userId || '')).toLocaleLowerCase('vi-VN').includes(query)) && (filters.kind === 'all' || claim.kind === filters.kind) && (filters.status === 'all' || claim.status === filters.status) && (!filters.customer || claim.userId === filters.customer);
}
