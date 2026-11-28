import { NextRequest } from 'next/server';
import { failure,json } from '@/lib/commerce/api';
import { getStore } from '@/lib/storage/runtime';
export const runtime = 'nodejs';
export async function GET(_request: NextRequest,{ params }: { params: Promise<{slug:string}> }) {
  try { const { slug } = await params; const document = await getStore().content.getPublished(slug); return document ? json({document}) : json({error:'Không tìm thấy nội dung.'},404); }
  catch (error) { return failure(error); }
}
