import {createHash,randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {CommerceError,type CommerceProduct} from '../commerce/types.ts';
import {productText,productTextFields,isProductTextField,type CatalogEntity,type CatalogTranslation,type ProductTextField,type ProductTranslationData,type TranslationFields,type TranslationSource} from '../commerce/translations.ts';
import {translateProductSegment,splitTranslationText,containsSensitiveTranslationText,translationOptions,TranslationProviderError} from '../commerce/translation-provider.ts';
import {currentAuditActor} from '../admin/audit-context.ts';
import {withPostgresTransaction} from './postgres.ts';
import {postgresIso,postgresUuid} from './postgres-values.ts';

type Queryable=Pick<PoolClient,'query'>;type Row=Record<string,unknown>;
const table='commerce_product_translation_fields';
export function translationTextHash(text:string){return createHash('sha256').update(text).digest('hex');}
export function catalogSourceHash(fields:TranslationFields){return translationTextHash(JSON.stringify(productTextFields.map(item=>fields[item.key])));}
function requireProduct(entity:CatalogEntity){if(entity!=='product')throw new CommerceError('Chỉ hỗ trợ dịch nội dung sản phẩm.');}
async function sourceFor(client:Queryable,id:string,lock=false):Promise<TranslationSource>{
  if(!postgresUuid.test(id))throw new CommerceError('Mã sản phẩm không hợp lệ.');
  const row=(await client.query('SELECT id,name,description FROM commerce_products WHERE id=$1'+(lock?' FOR UPDATE':''),[id])).rows[0];
  if(!row)throw new CommerceError('Không tìm thấy sản phẩm.',404);
  const fields=productText({name:String(row.name),description:String(row.description)});
  const hashes=Object.fromEntries(productTextFields.map(({key})=>[key,translationTextHash(fields[key])])) as Record<ProductTextField,string>;
  return {id:String(row.id),fields,hashes,hash:catalogSourceHash(fields)};
}
function dto(row:Row,source:TranslationSource):CatalogTranslation{return {field:row.field as ProductTextField,locale:'en',text:String(row.translated_text),origin:row.origin as CatalogTranslation['origin'],status:row.status as CatalogTranslation['status'],sourceHash:String(row.source_hash),stale:row.source_hash!==source.hashes[row.field as ProductTextField],version:Number(row.version),attempts:Number(row.attempts),errorCode:String(row.error_code),updatedAt:postgresIso(row.updated_at)};}
/** Local queue writes only: saving Vietnamese never waits for the translation provider. */
export async function enqueueCatalogTranslations(client:Queryable,entity:CatalogEntity,id:string,_locales:readonly string[]=['en'],options:{retry?:boolean;replaceManual?:boolean;fields?:readonly ProductTextField[]}={}){
  requireProduct(entity);const source=await sourceFor(client,id);
  for(const {key} of productTextFields){
    if(options.fields&&!options.fields.includes(key))continue;
    const empty=!source.fields[key].trim();
    await client.query('INSERT INTO '+table+" AS existing(product_id,locale,field,source_hash,status) VALUES($1,'en',$2,$3,$4) ON CONFLICT(product_id,locale,field) DO UPDATE SET source_hash=EXCLUDED.source_hash,status=EXCLUDED.status,origin='auto',translated_text=CASE WHEN EXCLUDED.status='ready' THEN '' ELSE existing.translated_text END,attempts=0,error_code='',lock_token=NULL,locked_at=NULL,available_at=clock_timestamp(),updated_at=clock_timestamp(),version=existing.version+1 WHERE existing.source_hash<>EXCLUDED.source_hash OR ($5 AND existing.status NOT IN('queued','processing') AND (existing.origin='auto' OR $6))",[id,key,source.hashes[key],empty?'ready':'queued',Boolean(options.retry),Boolean(options.replaceManual)]);
  }
  return source;
}
export function createPostgresTranslationStore(pool:Pool){
  async function list(entity:CatalogEntity,id:string):Promise<ProductTranslationData>{
    requireProduct(entity);
    return withPostgresTransaction(pool,async client=>{
      const source=await sourceFor(client,id);const rows=(await client.query('SELECT * FROM '+table+" WHERE product_id=$1 AND field IN('name','description') ORDER BY field",[id])).rows.map(row=>dto(row,source));
      const required=productTextFields.filter(({key})=>source.fields[key].trim()).map(({key})=>rows.find(row=>row.field===key));
      const status=required.some(row=>row?.status==='processing')?'processing':required.some(row=>row?.status==='failed')?'failed':required.some(row=>row?.status==='queued')?'queued':required.every(row=>row?.status==='ready'&&!row.stale)?'ready':'missing';
      return {source,translations:rows,status};
    },{isolation:'repeatable read',readOnly:true});
  }
  async function saveManual(entity:CatalogEntity,id:string,input:unknown){
    requireProduct(entity);if(!input||typeof input!=='object'||Array.isArray(input))throw new CommerceError('Dữ liệu bản dịch không hợp lệ.');
    const data=input as Record<string,unknown>;
    if(data.locale!=='en'||!data.fields||typeof data.fields!=='object'||Array.isArray(data.fields))throw new CommerceError('Dữ liệu bản dịch không hợp lệ.');
    const entries=Object.entries(data.fields);if(!entries.length||entries.length>productTextFields.length)throw new CommerceError('Chọn nội dung bản dịch cần lưu.');
    return withPostgresTransaction(pool,async client=>{
      const source=await sourceFor(client,id,true);
      for(const [field,value] of entries.sort(([a],[b])=>a.localeCompare(b))){
        if(!isProductTextField(field)||!value||typeof value!=='object')throw new CommerceError('Nội dung bản dịch không hợp lệ.');
        const item=value as Record<string,unknown>;const spec=productTextFields.find(item=>item.key===field)!;
        if(typeof item.text!=='string'||item.text.length>spec.limit||item.text.includes(String.fromCharCode(0))||(field==='name'&&!item.text.trim())||!Number.isSafeInteger(item.expectedVersion)||Number(item.expectedVersion)<0)throw new CommerceError('Nội dung bản dịch không hợp lệ.');
        if(item.sourceHash!==source.hashes[field])throw new CommerceError('Nội dung gốc đã thay đổi. Vui lòng tải lại bản dịch.',409);
        const previous=(await client.query('SELECT version FROM '+table+" WHERE product_id=$1 AND locale='en' AND field=$2 FOR UPDATE",[id,field])).rows[0];
        if(Number(previous?.version??0)!==item.expectedVersion)throw new CommerceError('Bản dịch đã thay đổi. Vui lòng tải lại.',409);
        await client.query('INSERT INTO '+table+" AS existing(product_id,locale,field,source_hash,translated_text,origin,status) VALUES($1,'en',$2,$3,$4,'manual','ready') ON CONFLICT(product_id,locale,field) DO UPDATE SET source_hash=$3,translated_text=$4,origin='manual',status='ready',attempts=0,error_code='',lock_token=NULL,locked_at=NULL,version=existing.version+1,updated_at=clock_timestamp()",[id,field,source.hashes[field],item.text.trim()]);
      }
      await client.query('INSERT INTO commerce_audit(id,action,target_id,details) VALUES($1,$2,$3,$4)',[randomUUID(),'translation.updated',id,JSON.stringify({locale:'en',fields:entries.map(([key])=>key),actor:currentAuditActor()??'system'})]);
    });
  }
  async function queue(entity:CatalogEntity,id:string,input:unknown){
    requireProduct(entity);if(!input||typeof input!=='object'||Array.isArray(input))throw new CommerceError('Dữ liệu bản dịch không hợp lệ.');
    const data=input as Record<string,unknown>;if(data.locale!=='en')throw new CommerceError('Chỉ hỗ trợ bản dịch English.');
    return withPostgresTransaction(pool,async client=>{
      const source=await sourceFor(client,id,true);
      if(data.sourceHash!==source.hash)throw new CommerceError('Nội dung gốc đã thay đổi. Vui lòng tải lại bản dịch.',409);
      await enqueueCatalogTranslations(client,entity,id,['en'],{retry:true,replaceManual:data.replaceManual===true});
      await client.query('INSERT INTO commerce_audit(id,action,target_id,details) VALUES($1,$2,$3,$4)',[randomUUID(),'translation.queued',id,JSON.stringify({locale:'en',actor:currentAuditActor()??'system'})]);
    });
  }
  async function localizeProducts(products:CommerceProduct[],locale:string):Promise<CommerceProduct[]>{
    if(!products.length||locale!=='en')return products;
    const rows=(await pool.query("SELECT product_id,field,translated_text,source_hash FROM "+table+" WHERE product_id=ANY($1::uuid[]) AND locale='en' AND status='ready'",[products.map(item=>item.id)])).rows;
    const byId=new Map<string,Row[]>();for(const row of rows){const id=String(row.product_id);byId.set(id,[...(byId.get(id)??[]),row]);}
    return products.map(product=>{
      const fields=productText(product);const result={...product};
      for(const row of byId.get(product.id)??[]){const field=String(row.field);if(!isProductTextField(field)||row.source_hash!==translationTextHash(fields[field]))continue;
        result[field]=String(row.translated_text);
      }
      return result;
    });
  }
  async function reserveRequest(characters:number){
    const config=translationOptions();
    const decision=await withPostgresTransaction(pool,async client=>{
      const row=(await client.query("SELECT *,usage_day::text AS usage_date,clock_timestamp() AS now,(clock_timestamp() AT TIME ZONE 'UTC')::date::text AS today FROM commerce_translation_limits WHERE id=true FOR UPDATE")).rows[0];
      const now=new Date(row.now).getTime();const sameDay=String(row.usage_date)===String(row.today);
      const used=sameDay?Number(row.used_characters):0;
      if(row.blocked_until&&new Date(row.blocked_until).getTime()>now||used+characters>config.dailyLimit)return {allowed:false,wait:0};
      const wait=Math.max(0,new Date(row.next_request_at).getTime()-now);
      await client.query("UPDATE commerce_translation_limits SET usage_day=(clock_timestamp() AT TIME ZONE 'UTC')::date,used_characters=$1,next_request_at=greatest(clock_timestamp(),next_request_at)+$2::integer*interval '1 millisecond',blocked_until=NULL WHERE id=true",[used+characters,config.intervalMs]);
      return {allowed:true,wait};
    });
    if(!decision.allowed)throw new TranslationProviderError('quota_exceeded');
    if(decision.wait>0)await new Promise(resolve=>setTimeout(resolve,Math.min(60000,decision.wait)));
  }
  async function processQueue(limit=6,translate:(text:string)=>Promise<string>=translateProductSegment,options:{productId?:string;enforceLimits?:boolean}={}){
    const result={processed:0,succeeded:0,failed:0,discarded:0};const maximum=Number.isFinite(limit)?Math.min(36,Math.max(1,Math.trunc(limit))):6;
    const enforceLimits=options.enforceLimits??translate===translateProductSegment;
    const worker=await pool.connect();let acquired=false;
    try{
      acquired=Boolean((await worker.query('SELECT pg_try_advisory_lock(1414022222,hashtext(current_schema()::text)) AS locked')).rows[0].locked);
      if(!acquired)return result;
      await worker.query("UPDATE "+table+" SET status='failed',error_code='worker_interrupted',lock_token=NULL,locked_at=NULL,version=version+1 WHERE status='processing' AND attempts>=3 AND locked_at<clock_timestamp()-interval '3 minutes'");
      for(let i=0;i<maximum;i++){
        const token=randomUUID();const scope=options.productId?' AND product_id=$2':'';
        const claimed=(await worker.query('WITH candidate AS (SELECT product_id,locale,field FROM '+table+" WHERE field IN('name','description') AND attempts<3 AND ((status='queued' AND available_at<=clock_timestamp()) OR (status='processing' AND locked_at<clock_timestamp()-interval '3 minutes'))"+scope+" ORDER BY available_at,product_id,field LIMIT 1 FOR UPDATE SKIP LOCKED) UPDATE "+table+" t SET status='processing',lock_token=$1,locked_at=clock_timestamp(),attempts=t.attempts+1,version=t.version+1,updated_at=clock_timestamp() FROM candidate c WHERE t.product_id=c.product_id AND t.locale=c.locale AND t.field=c.field RETURNING t.*",[token,...(options.productId?[options.productId]:[])])).rows[0];
        if(!claimed)break;result.processed++;
        const id=String(claimed.product_id),field=String(claimed.field) as ProductTextField;
        try{
          const source=await sourceFor(worker,id);if(source.hashes[field]!==claimed.source_hash){await enqueueCatalogTranslations(worker,'product',id);result.discarded++;continue;}
          if(containsSensitiveTranslationText(source.fields[field]))throw new TranslationProviderError('sensitive_content');
          let output='';
          for(const segment of splitTranslationText(source.fields[field])){
            if(!segment.translate){output+=segment.text;continue;}
            const hash=translationTextHash('mymemory:vi:en:'+segment.text);
            const cached=(await worker.query('SELECT translated_text FROM commerce_translation_segments WHERE source_hash=$1',[hash])).rows[0];
            if(cached){output+=String(cached.translated_text);continue;}
            let text='';
            for(let attempt=0;attempt<2;attempt++){
              try{if(enforceLimits)await reserveRequest(Array.from(segment.text).length);text=await translate(segment.text);break;}
              catch(error){if(attempt===0&&error instanceof TranslationProviderError&&error.retryable){await new Promise(resolve=>setTimeout(resolve,1000));continue;}throw error;}
            }
            if(!text.trim()||text.length>4000)throw new TranslationProviderError('invalid_response');
            await worker.query('INSERT INTO commerce_translation_segments(source_hash,translated_text) VALUES($1,$2) ON CONFLICT(source_hash) DO NOTHING',[hash,text]);output+=text;
          }
          const spec=productTextFields.find(item=>item.key===field)!;if(output.length>spec.limit)throw new TranslationProviderError('invalid_response');
          const saved=await worker.query('UPDATE '+table+" SET translated_text=$1,status='ready',error_code='',lock_token=NULL,locked_at=NULL,version=version+1,updated_at=clock_timestamp() WHERE product_id=$2 AND locale='en' AND field=$3 AND lock_token=$4 AND source_hash=$5 AND origin='auto'",[output,id,field,token,claimed.source_hash]);
          if(saved.rowCount)result.succeeded++;else result.discarded++;
        }catch(error){
          const code=error instanceof TranslationProviderError?error.code:'translation_failed';
          await worker.query('UPDATE '+table+" SET status='failed',error_code=$1,lock_token=NULL,locked_at=NULL,version=version+1,updated_at=clock_timestamp() WHERE product_id=$2 AND field=$3 AND lock_token=$4",[code,id,field,token]);result.failed++;
          if(code==='quota_exceeded'){
            if(enforceLimits)await worker.query("UPDATE commerce_translation_limits SET blocked_until=((clock_timestamp() AT TIME ZONE 'UTC')::date+1)::timestamp AT TIME ZONE 'UTC' WHERE id=true");
            await worker.query('UPDATE '+table+" SET status='failed',error_code='quota_exceeded',version=version+1,updated_at=clock_timestamp() WHERE product_id=$1 AND status='queued'",[id]);break;
          }
        }
      }
      return result;
    }finally{try{if(acquired)await worker.query('SELECT pg_advisory_unlock(1414022222,hashtext(current_schema()::text))');}finally{worker.release();}}
  }
  return {list,saveManual,queue,localizeProducts,processQueue};
}
export type PostgresTranslationStore=ReturnType<typeof createPostgresTranslationStore>;
