import {NextRequest} from 'next/server';
import {adminApi} from '@/lib/commerce/api';
import {CommerceError} from '@/lib/commerce/types';
export const runtime='nodejs';
export async function GET(request:NextRequest){return adminApi(request,async s=>({categories:await s.categories.listCategories()}),false,'commerce.read');}
export async function POST(request:NextRequest){return adminApi(request,async(s,d)=>{
  if(d.id!==undefined&&typeof d.id!=='string')throw new CommerceError('Mã danh mục không hợp lệ.');
  const category=await s.categories.saveCategory(d,d.id as string|undefined);
  return {category};
},true,'products.write');}
export async function DELETE(request:NextRequest){return adminApi(request,async(s,data)=>{
  if(typeof data.id!=='string')throw new CommerceError('Mã danh mục không hợp lệ.');
  await s.categories.deleteCategory(data.id,data.expectedVersion);return {ok:true};
},true,'products.write');}
