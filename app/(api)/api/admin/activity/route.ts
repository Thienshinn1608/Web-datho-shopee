import {NextRequest} from 'next/server';
import {adminApi} from '@/lib/commerce/api';
export const runtime='nodejs';
export async function GET(request:NextRequest){return adminApi(request,store=>store.activity.listActivity(request.nextUrl.searchParams),false,'audit.read');}
