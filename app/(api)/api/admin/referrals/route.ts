import { NextRequest } from 'next/server';
import { adminApi } from '@/lib/commerce/api';
import { referralPagination } from '@/lib/referrals/api';
import { ReferralError } from '@/lib/referrals/types';
export const runtime='nodejs';
export async function GET(request:NextRequest){return adminApi(request,s=>{const p=referralPagination(request.nextUrl.searchParams);return s.referrals.listMembers({search:request.nextUrl.searchParams.get('search')??'',status:request.nextUrl.searchParams.get('status')??'all'},p.page,p.pageSize);},false,'referrals.read');}
export async function POST(request:NextRequest){return adminApi(request,(s,d,a)=>{if(d.action!=='settle')throw new ReferralError('Thao tác không được hỗ trợ.');return s.referrals.settlePending(a.id,d.limit===undefined?100:d.limit as number);},true,'referrals.write');}

