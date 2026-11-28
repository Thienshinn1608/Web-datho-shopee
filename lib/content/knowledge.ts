import { randomUUID } from 'node:crypto';
import type { PostgresContentStore } from '../storage/postgres-content.ts';
import { ContentError } from './types.ts';

export async function mutateKnowledge(store: PostgresContentStore, data: Record<string, unknown>, actor: string) {
  if (data.action === 'archive') return store.archiveDocuments(data.items as { id: string; expectedVersion: number }[], actor);
  if (data.action !== 'save') throw new ContentError('Thao tác kho tri thức không hợp lệ.');
  if (data.id !== undefined && typeof data.id !== 'string') throw new ContentError('Mã tài liệu không hợp lệ.');
  const previous = data.id ? (await store.getDocument(data.id)).document : null;
  return store.saveDocument({
    slug: previous?.slug ?? 'knowledge-' + randomUUID(), kind: 'page',
    title: data.title, summary: data.summary ?? '', body: data.body, status: data.status,
    target: '', linkLabel: '', position: 0,
  }, actor, data.id as string | undefined, data.expectedVersion);
}
