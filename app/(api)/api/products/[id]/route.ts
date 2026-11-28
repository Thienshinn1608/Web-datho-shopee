import { getStore } from '@/lib/storage/runtime';
import { json, failure } from '@/lib/commerce/api';
import type {NextRequest} from 'next/server';
import {requestCatalogLocale} from '@/lib/commerce/translation-jobs';
export const runtime = 'nodejs';
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try { const store=getStore();const product=await store.commerce.getProduct((await params).id);return product?json({product:(await store.translations.localizeProducts([product],requestCatalogLocale(request)))[0]}):json({error:'Không tìm thấy sản phẩm.'},404); } catch (error) { return failure(error); }
}
