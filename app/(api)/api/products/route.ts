import { getStore } from '@/lib/storage/runtime';
import { json, failure } from '@/lib/commerce/api';
import type {NextRequest} from 'next/server';
import {requestCatalogLocale} from '@/lib/commerce/translation-jobs';
export const runtime = 'nodejs';
export async function GET(request:NextRequest) {
  try { const store=getStore();return json({products:await store.translations.localizeProducts(await store.commerce.listProducts(),requestCatalogLocale(request))}); } catch (error) { return failure(error); }
}
