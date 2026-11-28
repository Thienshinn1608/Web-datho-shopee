import { CommerceError } from '../commerce/types.ts';

export const notificationKinds = ['order','payment','claim','subscription','support','announcement'] as const;
export type NotificationKind = typeof notificationKinds[number];
export const notificationTargets = { notifications:'/thong-bao',orders:'/don-hang',subscriptions:'/thue-bao',support:'/ho-tro',products:'/san-pham',home:'/',profile:'/khach-hang#profile' } as const;
export type NotificationTarget = keyof typeof notificationTargets;
export type CustomerNotification = { id:string; kind:NotificationKind; title:string; body:string; target:NotificationTarget; createdAt:string; readAt:string|null };
export type NotificationFilters = { kind?:NotificationKind|'all'; read?:'all'|'read'|'unread'; search?:string };
export type NotificationPage = { items:CustomerNotification[]; total:number; unread:number; page:number; pageSize:number; pageCount:number; snapshotAt:string };
export type AnnouncementInput = { requestKey:string; title:string; body:string; target:NotificationTarget; audience:'all'|'single'; targetUserId:string|null };
export type Announcement = AnnouncementInput & { id:string; status:'draft'|'queued'|'archived'; version:number; createdBy:string; createdAt:string; updatedAt:string; publishedAt:string|null; recipientCount:number; delivered:number; pending:number; failed:number; cancelled:number };
export type AnnouncementAudit = { id:string; announcementId:string; actor:string; action:string; version:number; createdAt:string };
export type AnnouncementPage = { items:Announcement[]; total:number; page:number; pageSize:number; pageCount:number; audit:AnnouncementAudit[]; channel:'in_app'; emailEnabled:false };
export type AnnouncementFilters = { status?:'all'|'draft'|'queued'|'archived'; search?:string };
export type DispatchResult = { claimed:number; delivered:number; failed:number; cancelled:number };
export class NotificationError extends CommerceError { constructor(message:string,status=400) { super(message,status);this.name='NotificationError'; } }
export function notificationText(value:unknown,min:number,max:number,label:string) {
  if(typeof value!=='string')throw new NotificationError(label+' không hợp lệ.');
  const text=value.trim();
  if(text.length<min||text.length>max||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(text))throw new NotificationError(label+' không hợp lệ.');
  return text;
}
export function notificationVersion(value:unknown) { if(!Number.isSafeInteger(value)||Number(value)<1||Number(value)>=2_147_483_647)throw new NotificationError('Phiên bản không hợp lệ. Vui lòng làm mới.');return Number(value); }
export function notificationId(value:unknown):string { if(typeof value!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value))throw new NotificationError('Không tìm thấy thông báo.',404);return value; }
export function validateAnnouncement(value:unknown):AnnouncementInput {
  if(!value||typeof value!=='object'||Array.isArray(value))throw new NotificationError('Thông báo không hợp lệ.');
  const input=value as Record<string,unknown>;
  if(typeof input.target!=='string'||!Object.hasOwn(notificationTargets,input.target))throw new NotificationError('Liên kết thông báo không hợp lệ.');
  if(!['all','single'].includes(String(input.audience)))throw new NotificationError('Đối tượng nhận không hợp lệ.');
  const targetUserId=input.audience==='single'?notificationId(input.targetUserId):null;
  return {requestKey:notificationId(input.requestKey),title:notificationText(input.title,5,160,'Tiêu đề'),body:notificationText(input.body,5,2000,'Nội dung'),target:input.target as NotificationTarget,audience:input.audience as 'all'|'single',targetUserId};
}
