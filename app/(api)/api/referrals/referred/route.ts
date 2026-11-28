import { NextRequest } from 'next/server';
import { customerApi } from '@/lib/commerce/api';
import { referralPagination } from '@/lib/referrals/api';
export const runtime='nodejs';
export async function GET(request:NextRequest){return customerApi(request,(s,uid)=>{const p=referralPagination(request.nextUrl.searchParams);return s.referrals.listReferred(uid,p.page,p.pageSize);});}

