export function validateTicketDraft(subject: string, body: string) {
  const title = subject.trim();
  const content = body.trim();
  if (title.length < 5 || title.length > 160) return 'Tiêu đề cần từ 5 đến 160 ký tự.';
  if (content.length < 5 || content.length > 6000) return 'Nội dung cần từ 5 đến 6.000 ký tự.';
  return null;
}

export function validateTicketReply(body: string) {
  const content = body.trim();
  return content.length < 1 || content.length > 6000 ? 'Nội dung phản hồi cần từ 1 đến 6.000 ký tự.' : null;
}

/** Keep automatic selection derived from the latest list instead of persisting a stale first item. */
export function resolveTicketSelection(selectedId: string | null, items: readonly { id: string }[] | undefined) {
  return selectedId ?? items?.[0]?.id ?? null;
}

export function ticketListQuery(page: number, status: string, search: string) {
  const query = new URLSearchParams({ page: String(Math.max(1, Math.trunc(page) || 1)), pageSize: '20' });
  if (status) query.set('status', status);
  if (search.trim()) query.set('search', search.trim().slice(0, 120));
  return '/api/tickets?' + query.toString();
}
