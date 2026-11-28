import { NextRequest } from 'next/server';
import { adminApi } from '@/lib/commerce/api';
import { mutateContent,readAdminContent } from '@/lib/content/api';
export const runtime = 'nodejs';
export async function GET(request: NextRequest) { return adminApi(request,store => readAdminContent(store.content,request.nextUrl.searchParams),false,'content.read'); }
export async function POST(request: NextRequest) { return adminApi(request,(store,data,principal) => mutateContent(store.content,data,principal.id),true,'content.write'); }
