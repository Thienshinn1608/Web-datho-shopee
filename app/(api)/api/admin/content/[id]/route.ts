import { NextRequest } from 'next/server';
import { adminApi } from '@/lib/commerce/api';
export const runtime = 'nodejs';
export async function GET(request: NextRequest,{ params }: { params: Promise<{id:string}> }) { const { id } = await params; return adminApi(request,store => store.content.getDocument(id),false,'content.read'); }
