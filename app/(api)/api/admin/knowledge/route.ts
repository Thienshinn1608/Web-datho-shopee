import { NextRequest } from 'next/server';
import { adminApi } from '@/lib/commerce/api';
import { readAdminContent } from '@/lib/content/api';
import { mutateKnowledge } from '@/lib/content/knowledge';
import { knowledgeRequestBytes } from '@/lib/content/knowledge-limits';

export const runtime = 'nodejs';
export async function GET(request: NextRequest) {
  return adminApi(request, store => readAdminContent(store.knowledge, request.nextUrl.searchParams), false, 'content.read');
}
export async function POST(request: NextRequest) {
  return adminApi(request, (store, data, principal) => mutateKnowledge(store.knowledge, data, principal.id), true, 'content.write', knowledgeRequestBytes);
}
