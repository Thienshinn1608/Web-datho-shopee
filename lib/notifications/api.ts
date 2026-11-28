import type { PostgresNotificationStore } from '../storage/postgres-notifications.ts';
import { NotificationError,type AnnouncementFilters,type NotificationFilters } from './types.ts';
function page(params: URLSearchParams,key: string,fallback: number,max: number) {const value=params.get(key);if(!value)return fallback;if(!/^[0-9]{1,7}$/.test(value)||Number(value)<1)throw new NotificationError('Phân trang không hợp lệ.');return Math.min(Number(value),max);}
export function readCustomerNotifications(store: PostgresNotificationStore,userId: string,params: URLSearchParams) {return store.listCustomerNotifications(userId,{kind:(params.get('kind')||'all') as NotificationFilters['kind'],read:(params.get('read')||'all') as NotificationFilters['read'],search:params.get('search')||''},page(params,'page',1,1000000),page(params,'pageSize',15,50));}
export function mutateCustomerNotifications(store: PostgresNotificationStore,userId: string,data: Record<string,unknown>) {if(data.action==='read')return store.markRead(userId,data.ids);if(data.action==='readAll')return store.markAllRead(userId,data.before);throw new NotificationError('Thao tác thông báo không hợp lệ.');}
export function readAdminNotifications(store: PostgresNotificationStore,params: URLSearchParams) {return store.listAnnouncements({status:(params.get('status')||'all') as AnnouncementFilters['status'],search:params.get('search')||''},page(params,'page',1,1000000),page(params,'pageSize',12,50));}
export function mutateAdminNotifications(store: PostgresNotificationStore,data: Record<string,unknown>,actor: string) {
  if(data.action==='save'){if(data.id!==undefined&&typeof data.id!=='string')throw new NotificationError('Mã thông báo không hợp lệ.');return store.saveAnnouncement(data,actor,data.id,data.expectedVersion);}
  if(data.action==='publish')return store.publishAnnouncement(String(data.id??''),data.expectedVersion,data.confirmation,actor);
  if(data.action==='archive'){if(data.confirmation!=='ARCHIVE')throw new NotificationError('Cần xác nhận lưu trữ thông báo.');return store.archiveAnnouncement(String(data.id??''),data.expectedVersion,actor);}
  if(data.action==='dispatch')return store.dispatchOutbox(actor,data.confirmation,data.limit===undefined?25:Number(data.limit));
  throw new NotificationError('Thao tác quản trị thông báo không hợp lệ.');
}
