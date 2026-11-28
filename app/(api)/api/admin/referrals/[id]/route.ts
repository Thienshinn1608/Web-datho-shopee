import { NextRequest } from 'next/server';
import { adminApi } from '@/lib/commerce/api';
import { ReferralError } from '@/lib/referrals/types';
import { referralPagination } from '@/lib/referrals/api';
export const runtime='nodejs';
type Context={params:Promise<{id:string}>};
export async function GET(request:NextRequest,context:Context){const {id}=await context.params;return adminApi(request,s=>{const parse=(key:string)=>{const p=new URLSearchParams(request.nextUrl.searchParams);p.set('page',p.get(key)??'1');return referralPagination(p);};const a=parse('referredPage'),b=parse('ledgerPage');return s.referrals.getMember(id,a.page,b.page,a.pageSize);},false,'referrals.read');}
export async function POST(request:NextRequest,context:Context){const {id}=await context.params;return adminApi(request,async(s,d,a)=>{if(d.action!=='status')throw new ReferralError('Thao tác không được hỗ trợ.');return {member:await s.referrals.setMemberStatus(id,d.status,d.expectedVersion,d.reason,a.id)};},true,'referrals.write');}

