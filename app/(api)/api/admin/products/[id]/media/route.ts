import { NextRequest } from 'next/server';
import { adminApi } from '@/lib/commerce/api';
import { sameOrigin } from '@/lib/auth/auth';
import { CommerceError } from '@/lib/commerce/types';
import { localProductImageStorage,normalizeProductImage } from '@/lib/media/storage';
import { productImageForm } from '@/lib/media/http';
export const runtime='nodejs';
type Context={params:Promise<{id:string}>};
export async function POST(request:NextRequest,context:Context){
  return adminApi(request,async store=>{
    if(!sameOrigin(request))throw new CommerceError('Yêu cầu không hợp lệ.',403);
    const{id}=await context.params;
    if(!await store.commerce.getProduct(id,true))throw new CommerceError('Không tìm thấy sản phẩm.',404);
    const form=await productImageForm(request);const file=form.get('file');
    if(!(file instanceof File))throw new CommerceError('Vui lòng chọn ảnh.');
    const role=form.get('role')??'gallery';const alt=form.get('alt')??'';
    if(typeof alt!=='string'||alt.length>250||!['main','cover','gallery'].includes(String(role)))throw new CommerceError('Thông tin ảnh không hợp lệ.');
    const image=await normalizeProductImage(new Uint8Array(await file.arrayBuffer()),file.type);
    const storage=localProductImageStorage();const key=await storage.put(image.bytes);
    try{await store.media.add(id,{key,size:image.bytes.length,width:image.width,height:image.height,alt,role});}
    catch(error){await storage.remove(key);throw error;}
    return{product:await store.commerce.getProduct(id,true)};
  },false,'products.write');
}
export async function PATCH(request:NextRequest,context:Context){
  return adminApi(request,async(store,data)=>{const{id}=await context.params;await store.media.configure(id,data);return{product:await store.commerce.getProduct(id,true)};},true,'products.write');
}
