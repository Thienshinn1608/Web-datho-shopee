import { CommerceError } from '../commerce/types.ts';

export const ticketStatuses = ['open','in_progress','waiting_customer','resolved','closed'] as const;
export const ticketPriorities = ['low','normal','high','urgent'] as const;
export type TicketStatus = typeof ticketStatuses[number];
export type TicketPriority = typeof ticketPriorities[number];
export type TicketPage<T> = { items: T[]; total: number; page: number; pageSize: number; pageCount: number };
export type TicketSummary = { id: string; subject: string; status: TicketStatus; priority: TicketPriority; version: number; createdAt: string; updatedAt: string; lastMessageAt: string; messageCount: number; assigneeName: string | null };
export type TicketMessage = { id: string; body: string; authorType: 'customer' | 'staff'; authorName: string; createdAt: string };
export type TicketDetail = TicketSummary & { messages: TicketPage<TicketMessage> };
export type TicketAdminSummary = TicketSummary & { userId: string | null; customerName: string; assigneeId: string | null };
export type TicketAdminMessage = TicketMessage & { internal: boolean };
export type TicketAudit = { id: string; actor: string; action: string; version: number; createdAt: string; details: Record<string,unknown> };
export type TicketAdminDetail = TicketAdminSummary & { messages: TicketPage<TicketAdminMessage>; audit: TicketAudit[] };
export type TicketAssignee = { id: string; name: string };
export type TicketAdminPage = TicketPage<TicketAdminSummary> & { assignees: TicketAssignee[]; summary: { total: number; open: number; inProgress: number; resolved: number; unassigned: number } };
export type TicketFilters = { status?: TicketStatus | 'all'; priority?: TicketPriority | 'all'; search?: string; assigneeId?: string | null; userId?:string };
export type TicketCreateInput = { subject: string; body: string };
export type TicketReplyInput = { body: string; expectedVersion: number };
export type TicketAdminReplyInput = TicketReplyInput & { internal?: boolean };
export type TicketUpdateInput = { expectedVersion: number; status?: TicketStatus; priority?: TicketPriority; assigneeId?: string | null };
export class TicketError extends CommerceError {
  constructor(message: string,status = 400) { super(message,status); this.name = 'TicketError'; }
}

export function ticketObject(value: unknown): Record<string,unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TicketError('Thông tin hỗ trợ không hợp lệ.');
  return value as Record<string,unknown>;
}
export function ticketText(value: unknown,minimum: number,maximum: number,label: string): string {
  if (typeof value !== 'string') throw new TicketError(label + ' không hợp lệ.');
  const result = value.trim().replace(/\r\n?/g,'\n');
  if (result.length < minimum || result.length > maximum || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(result)) throw new TicketError(label + ' không hợp lệ.');
  return result;
}
export function ticketVersion(value: unknown): number {
  if (!Number.isSafeInteger(value) || Number(value) < 1 || Number(value) >= 2_147_483_647) throw new TicketError('Phiên bản yêu cầu không hợp lệ. Vui lòng tải lại.');
  return Number(value);
}
