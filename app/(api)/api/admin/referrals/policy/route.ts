import { NextRequest } from 'next/server';
import { adminApi } from '@/lib/commerce/api';
import { ReferralError } from '@/lib/referrals/types';
export const runtime='nodejs';
export async function GET(request:NextRequest){return adminApi(request,async s=>({program:await s.referrals.getProgram()}),false,'referrals.read');}
export async function POST(request:NextRequest){return adminApi(request,async(s,d,a)=>{if(d.action==='publish')return {program:await s.referrals.savePolicy(d,a.id)};if(d.action==='disable')return {program:await s.referrals.disablePolicy(d.expectedVersion,a.id)};throw new ReferralError('Thao tác không được hỗ trợ.');},true,'referrals.write');}

