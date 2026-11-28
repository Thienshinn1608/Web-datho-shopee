import {NextRequest} from 'next/server';
import {adminApi} from '@/lib/commerce/api';
import {hasAdminPermission} from '@/lib/auth/admin-principal';
import type {PaymentSource} from '@/lib/admin/payments';
export const runtime='nodejs';
export async function GET(request:NextRequest){return adminApi(request,async(store,_data,principal)=>{
 const allowed:PaymentSource[]=[];if(hasAdminPermission(principal,'requests.read'))allowed.push('legacy');if(hasAdminPermission(principal,'commerce.read'))allowed.push('commerce');
 return store.payments.list(request.nextUrl.searchParams,allowed);
},false,['requests.read','commerce.read']);}
