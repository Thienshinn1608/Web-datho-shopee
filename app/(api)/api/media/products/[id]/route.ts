import { NextRequest,NextResponse } from 'next/server';
import { requestAdmin } from '@/lib/commerce/api';
import { getStore } from '@/lib/storage/runtime';
import { localProductImageStorage } from '@/lib/media/storage';
export const runtime='nodejs';
export async function GET(request:NextRequest,context:{params:Promise<{id:string}>}){
  const missing=()=>NextResponse.json({error:'Không tìm thấy ảnh.'},{status:404,headers:{'Cache-Control':'no-store'}});
  try{
    const{id}=await context.params;const store=getStore();const file=await store.media.getFile(id);if(!file)return missing();
    const product=await store.commerce.getProduct(file.productId);
    if(!product)try{await requestAdmin(request,'commerce.read');}catch{return missing();}
    const bytes=await localProductImageStorage().read(file.key);
    return new NextResponse(new Uint8Array(bytes),{headers:{'Content-Type':'image/webp','Content-Length':String(bytes.length),'X-Content-Type-Options':'nosniff','Content-Disposition':'inline','Cache-Control':product?'public,max-age=3600':'private,no-store'}});
  }catch{return missing();}
}
