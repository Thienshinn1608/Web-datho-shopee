import { NextRequest } from 'next/server';
import { adminApi } from '@/lib/commerce/api';
import { CommerceError } from '@/lib/commerce/types';
import {scheduleCatalogTranslations} from '@/lib/commerce/translation-jobs';
export const runtime = 'nodejs';
export async function GET(request: NextRequest) { return adminApi(request, async s => ({ products: (await s.commerce.listProducts(true)) }), false, 'commerce.read'); }
export async function POST(request: NextRequest) { return adminApi(request, async (s, d) => {
  if (d.id !== undefined && typeof d.id !== 'string') throw new CommerceError('Mã sản phẩm không hợp lệ.');
  const product=await s.commerce.saveProduct(d,d.id as string|undefined);
  scheduleCatalogTranslations(product.id);
  return {product};
}, true, 'products.write'); }
export async function DELETE(request:NextRequest){return adminApi(request,async(s,data)=>{
  if(typeof data.id!=='string')throw new CommerceError('Mã sản phẩm không hợp lệ.');
  await s.commerce.deleteProduct(data.id,data.expectedUpdatedAt);return {ok:true};
},true,'products.write');}
