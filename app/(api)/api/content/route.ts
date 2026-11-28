import { NextRequest } from 'next/server';
import { failure,json } from '@/lib/commerce/api';
import { contentPageNumber } from '@/lib/content/api';
import type { ContentKind } from '@/lib/content/types';
import { getStore } from '@/lib/storage/runtime';
export const runtime = 'nodejs';
export async function GET(request: NextRequest) {
  try { const params = request.nextUrl.searchParams; return json(await getStore().content.listPublished((params.get('kind') || undefined) as ContentKind | undefined,contentPageNumber(params,'page',1,1_000_000),contentPageNumber(params,'pageSize',20,50))); }
  catch (error) { return failure(error); }
}
