import type { PostgresContentStore } from '../storage/postgres-content.ts';
import { ContentError,type ContentFilter } from './types.ts';

export function contentPageNumber(params: URLSearchParams,key: string,fallback: number,maximum: number) {
  const raw = params.get(key); if (raw === null || raw === '') return fallback;
  if (!/^[0-9]{1,7}$/.test(raw) || Number(raw) < 1) throw new ContentError('Phân trang không hợp lệ.');
  return Math.min(Number(raw),maximum);
}
export function readAdminContent(store: PostgresContentStore,params: URLSearchParams) {
  return store.listDocuments({ kind: (params.get('kind') || 'all') as ContentFilter['kind'],status: (params.get('status') || 'all') as ContentFilter['status'],search: params.get('search') || '' },contentPageNumber(params,'page',1,1_000_000),contentPageNumber(params,'pageSize',15,50));
}
export async function mutateContent(store: PostgresContentStore,data: Record<string,unknown>,actor: string) {
  if (data.action === 'archive') return store.archiveDocuments(data.items as {id:string;expectedVersion:number}[],actor);
  if (data.action === 'save') {
    if (data.id !== undefined && typeof data.id !== 'string') throw new ContentError('Mã nội dung không hợp lệ.');
    return store.saveDocument(data,actor,data.id,data.expectedVersion);
  }
  throw new ContentError('Thao tác nội dung không hợp lệ.');
}
