import type { PostgresTicketStore } from '../storage/postgres-tickets.ts';
import { TicketError, type TicketAdminReplyInput, type TicketCreateInput, type TicketFilters, type TicketReplyInput, type TicketUpdateInput } from './types.ts';

function page(params: URLSearchParams,key: string,fallback: number,maximum: number) {
  const value = params.get(key); if (value === null || value === '') return fallback;
  if (!/^\d{1,7}$/.test(value) || Number(value) < 1) throw new TicketError('Phân trang không hợp lệ.');
  return Math.min(Number(value),maximum);
}
function filter(params: URLSearchParams,admin: boolean): TicketFilters {
  return { ...(params.has('status') ? { status: params.get('status') as TicketFilters['status'] } : {}),...(params.has('priority') ? { priority: params.get('priority') as TicketFilters['priority'] } : {}),...(params.has('search') ? { search: params.get('search')! } : {}),...(admin && params.get('assigneeId') ? { assigneeId: params.get('assigneeId')! } : {}),...(admin&&params.has('userId')?{userId:params.get('userId')!}:{}) };
}
export function readCustomerTickets(repository: PostgresTicketStore,userId: string,params: URLSearchParams) { return repository.listCustomerTickets(userId,filter(params,false),page(params,'page',1,1_000_000),page(params,'pageSize',20,100)); }
export function readAdminTickets(repository: PostgresTicketStore,params: URLSearchParams) { return repository.listAdminTickets(filter(params,true),page(params,'page',1,1_000_000),page(params,'pageSize',20,100)); }
export function readCustomerTicket(repository: PostgresTicketStore,id: string,userId: string,params: URLSearchParams) { return repository.getCustomerTicket(id,userId,page(params,'messagePage',1,1_000_000),page(params,'messagePageSize',25,100)); }
export function readAdminTicket(repository: PostgresTicketStore,id: string,params: URLSearchParams) { return repository.getAdminTicket(id,page(params,'messagePage',1,1_000_000),page(params,'messagePageSize',25,100)); }
export function createCustomerTicket(repository: PostgresTicketStore,userId: string,input: Record<string,unknown>) { return repository.createTicket(userId,input as TicketCreateInput); }
export function mutateCustomerTicket(repository: PostgresTicketStore,id: string,userId: string,input: Record<string,unknown>) {
  if (input.action === 'reply') return repository.replyAsCustomer(id,userId,input as TicketReplyInput);
  if (input.action === 'reopen') return repository.reopenTicket(id,userId,input as TicketReplyInput);
  throw new TicketError('Thao tác hỗ trợ không hợp lệ.');
}
export function mutateAdminTicket(repository: PostgresTicketStore,id: string,input: Record<string,unknown>,actorId: string) {
  if (input.action === 'update') return repository.updateTicket(id,input as TicketUpdateInput,actorId);
  if (input.action === 'reply') return repository.replyAsAdmin(id,input as TicketAdminReplyInput,actorId);
  throw new TicketError('Thao tác hỗ trợ không hợp lệ.');
}
