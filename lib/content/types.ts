import { CommerceError } from '../commerce/types.ts';
import { knowledgeFileBytes } from './knowledge-limits.ts';

export const contentKinds = ['page','faq','banner','notice','policy'] as const;
export const contentStatuses = ['draft','published','archived'] as const;
export type ContentKind = typeof contentKinds[number];
export type ContentStatus = typeof contentStatuses[number];
export const contentTargets = { '': '', products: '/san-pham', shopee: '/dat-ho', support: '/ho-tro', policy: '/chinh-sach', account: '/tai-khoan-moi' } as const;
export type ContentTarget = keyof typeof contentTargets;
export type ContentInput = { slug: string; kind: ContentKind; title: string; summary: string; body: string; status: ContentStatus; target: ContentTarget; linkLabel: string; position: number };
export type ContentDocument = ContentInput & { id: string; version: number; createdAt: string; updatedAt: string; publishedAt: string | null };
export type ContentSummary = Omit<ContentDocument,'body'>;
export type ContentAudit = { id: string; documentId: string; actor: string; action: string; version: number; createdAt: string };
export type ContentDetail = { document: ContentDocument; audit: ContentAudit[] };
export type ContentPage = { items: ContentSummary[]; page: number; pageSize: number; pageCount: number; total: number };
export type ContentFilter = { kind?: ContentKind | 'all'; status?: ContentStatus | 'all'; search?: string };
export class ContentError extends CommerceError { constructor(message: string,status = 400) { super(message,status); this.name = 'ContentError'; } }
export function contentText(value: unknown,min: number,max: number,label: string): string {
  if (typeof value !== 'string') throw new ContentError(label + ' không hợp lệ.');
  const text = value.trim();
  let forbidden = false;
  for (const character of text) {
    const code = character.codePointAt(0)!;
    if ((code < 32 && ![9,10,13].includes(code)) || code === 127 || (code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069)) { forbidden = true; break; }
  }
  if (text.length < min || text.length > max || forbidden) throw new ContentError(label + ' không hợp lệ.');
  return text;
}
export function contentVersion(value: unknown): number {
  if (!Number.isSafeInteger(value) || Number(value) < 1 || Number(value) >= 2_147_483_647) throw new ContentError('Phiên bản nội dung không hợp lệ. Vui lòng tải lại.');
  return Number(value);
}
export function validateContent(value: unknown, namespace: 'content' | 'knowledge' = 'content'): ContentInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ContentError('Nội dung không hợp lệ.');
  const input = value as Record<string,unknown>;
  const slug = contentText(input.slug,3,100,'Đường dẫn');
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) throw new ContentError('Đường dẫn chỉ gồm chữ thường không dấu, số và gạch ngang.');
  if (!contentKinds.includes(input.kind as ContentKind) || !contentStatuses.includes(input.status as ContentStatus)) throw new ContentError('Loại hoặc trạng thái nội dung không hợp lệ.');
  const target = input.target ?? '';
  if (typeof target !== 'string' || !Object.hasOwn(contentTargets,target)) throw new ContentError('Liên kết nội bộ không hợp lệ.');
  const linkLabel = contentText(input.linkLabel ?? '',0,60,'Nhãn liên kết');
  if (Boolean(target) !== Boolean(linkLabel)) throw new ContentError('Vui lòng chọn cả nhãn và đích liên kết.');
  if (!Number.isSafeInteger(input.position) || Number(input.position) < 0 || Number(input.position) > 10_000) throw new ContentError('Thứ tự từ 0 đến 10.000.');
  if (slug === 'homepage-hero' && input.kind !== 'banner') throw new ContentError('Vị trí homepage-hero dành cho banner trang chủ.');
  if (namespace === 'knowledge' && typeof input.body === 'string' && input.body.length > knowledgeFileBytes) throw new ContentError('Tài liệu vượt quá giới hạn 5 MB.',413);
  const body = contentText(input.body,5,namespace === 'knowledge' ? knowledgeFileBytes : input.kind === 'banner' ? 1000 : 50_000,'Nội dung');
  if (namespace === 'knowledge' && new TextEncoder().encode(body).byteLength > knowledgeFileBytes) throw new ContentError('Tài liệu vượt quá giới hạn 5 MB.',413);
  return { slug,kind: input.kind as ContentKind,status: input.status as ContentStatus,title: contentText(input.title,5,160,'Tiêu đề'),summary: contentText(input.summary ?? '',0,500,'Mô tả ngắn'),body,target: target as ContentTarget,linkLabel,position: Number(input.position) };
}
