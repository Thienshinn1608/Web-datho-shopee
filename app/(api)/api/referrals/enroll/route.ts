import { NextRequest } from 'next/server';
import { customerApi } from '@/lib/commerce/api';
import { ReferralError } from '@/lib/referrals/types';
export const runtime='nodejs';
export async function POST(request:NextRequest){return customerApi(request,(s,uid,d)=>{if(d.acceptTerms!==true)throw new ReferralError('Vui lòng chấp nhận điều kiện chương trình.');return s.referrals.enroll(uid,d.policyVersion);},true);}

