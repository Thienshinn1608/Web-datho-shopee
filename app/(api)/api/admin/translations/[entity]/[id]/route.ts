import {NextRequest} from 'next/server';
import {adminApi} from '@/lib/commerce/api';
import {CommerceError} from '@/lib/commerce/types';
import {catalogLanguages,type CatalogEntity} from '@/lib/commerce/translations';
import {translationOptions} from '@/lib/commerce/translation-provider';
import {scheduleCatalogTranslations} from '@/lib/commerce/translation-jobs';
export const runtime='nodejs';
type Context={params:Promise<{entity:string;id:string}>};
async function identifiers(context:Context){
  const {entity,id}=await context.params;
  if(entity!=='product')throw new CommerceError('Chỉ hỗ trợ dịch nội dung sản phẩm.');
  return {entity:entity as CatalogEntity,id};
}
export async function GET(request:NextRequest,context:Context){return adminApi(request,async store=>{
  const {entity,id}=await identifiers(context);const config=translationOptions();
  const data=await store.translations.list(entity,id);
  return {...data,languages:catalogLanguages,targets:config.targets,providerConfigured:config.configured};
},false,'commerce.read');}
export async function POST(request:NextRequest,context:Context){return adminApi(request,async(store,data)=>{
  const {entity,id}=await identifiers(context);
  if(data.action==='translate'){
    if(!translationOptions().configured)throw new CommerceError('Chưa kết nối dịch tự động. Bạn có thể nhập bản dịch thủ công.',503);
    await store.translations.queue(entity,id,data);scheduleCatalogTranslations(id);
  }else if(data.action==='save')await store.translations.saveManual(entity,id,data);
  else throw new CommerceError('Thao tác bản dịch không hợp lệ.');
  return {...await store.translations.list(entity,id),ok:true};
},true,'products.write',64_000);}
