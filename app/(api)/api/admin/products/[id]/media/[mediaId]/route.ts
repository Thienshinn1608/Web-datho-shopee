import { NextRequest } from 'next/server';
import { adminApi } from '@/lib/commerce/api';
import { sameOrigin } from '@/lib/auth/auth';
import { CommerceError } from '@/lib/commerce/types';
import { localProductImageStorage } from '@/lib/media/storage';
export const runtime='nodejs';
export async function DELETE(request:NextRequest,context:{params:Promise<{id:string;mediaId:string}>}){
  return adminApi(request,async store=>{
    if(!sameOrigin(request))throw new CommerceError('Yêu cầu không hợp lệ.',403);
    const{id,mediaId}=await context.params;const removed=await store.media.remove(id,mediaId);
    await localProductImageStorage().remove(removed.key);
    return{product:await store.commerce.getProduct(id,true)};
  },false,'products.write');
}
