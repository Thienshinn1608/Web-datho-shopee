import { NextRequest } from 'next/server';
import { customerApi } from '@/lib/commerce/api';
export const runtime='nodejs';
export async function GET(request:NextRequest){return customerApi(request,(s,uid)=>s.referrals.getCustomer(uid));}

