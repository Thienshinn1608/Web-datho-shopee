import {NextRequest} from 'next/server';
import {adminApi} from '@/lib/commerce/api';
export const runtime='nodejs';
export async function PATCH(request:NextRequest,context:{params:Promise<{id:string}>}) {
 return adminApi(request,async(store,data)=>{const{id}=await context.params;const user=await store.updateCustomerAdmin(id,data);return{customer:{id:user.id,name:user.name,email:user.email,phone:user.phone,createdAt:user.createdAt,status:user.status}};},true,'customers.write');
}
