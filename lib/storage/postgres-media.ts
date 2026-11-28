import { randomUUID } from 'node:crypto';
import type { Pool,PoolClient } from 'pg';
import { CommerceError,type ProductMedia,type ProductMediaSet } from '../commerce/types.ts';
import { withPostgresTransaction } from './postgres.ts';
import { postgresUuid as uuid } from './postgres-values.ts';
import { currentAuditActor } from '../admin/audit-context.ts';
type Queryable=Pick<PoolClient,'query'>;
type Row={id:string;product_id:string;storage_key:string;byte_size:number;width:number;height:number;alt:string;sort_order:number;is_main:boolean;is_cover:boolean};
const empty=():ProductMediaSet=>({mainImage:null,coverImage:null,gallery:[]});
function dto(row:Row):ProductMedia {return {id:row.id,url:'/api/media/products/'+row.id,width:row.width,height:row.height,alt:row.alt,sortOrder:row.sort_order};}
export async function productMediaFor(client:Queryable,ids:string[]):Promise<Map<string,ProductMediaSet>> {
  const output=new Map<string,ProductMediaSet>();if(!ids.length)return output;
  const rows=(await client.query('SELECT * FROM commerce_product_media WHERE product_id=ANY($1::uuid[]) ORDER BY sort_order,id',[ids])).rows as Row[];
  for(const row of rows){const set=output.get(row.product_id)??empty();const image=dto(row);set.gallery.push(image);if(row.is_main)set.mainImage=image;if(row.is_cover)set.coverImage=image;output.set(row.product_id,set);}
  return output;
}
function alt(value:unknown){if(typeof value!=='string'||value.length>250||/[\u0000-\u001f\u007f]/.test(value))throw new CommerceError('Mô tả ảnh không hợp lệ.');return value.trim();}
export function createPostgresMediaStore(pool:Pool) {
  async function locked<T>(id:string,action:(client:PoolClient,rows:Row[])=>Promise<T>):Promise<T>{
    if(!uuid.test(id))throw new CommerceError('Không tìm thấy sản phẩm.',404);
    return withPostgresTransaction(pool,async client=>{
      if(!(await client.query('SELECT id FROM commerce_products WHERE id=$1 FOR UPDATE',[id])).rowCount)throw new CommerceError('Không tìm thấy sản phẩm.',404);
      const rows=(await client.query('SELECT * FROM commerce_product_media WHERE product_id=$1 ORDER BY sort_order,id',[id])).rows as Row[];
      const result=await action(client,rows);
      await client.query('UPDATE commerce_products SET updated_at=clock_timestamp() WHERE id=$1',[id]);
      await client.query('INSERT INTO commerce_audit(id,action,target_id,details) VALUES($1,$2,$3,$4)',[randomUUID(),'product.media.updated',id,JSON.stringify({actor:currentAuditActor()??'system'})]);
      return result;
    });
  }
  return {
    async getFile(id:string){if(!uuid.test(id))return null;const row=(await pool.query('SELECT * FROM commerce_product_media WHERE id=$1',[id])).rows[0] as Row|undefined;return row?{productId:row.product_id,key:row.storage_key,size:row.byte_size}:null;},
    add(id:string,input:{key:string;size:number;width:number;height:number;alt:unknown;role:unknown}) {
      return locked(id,async(client,rows)=>{
        if(rows.length>=12)throw new CommerceError('Mỗi sản phẩm có tối đa 12 ảnh.',409);
        if(!['main','cover','gallery'].includes(String(input.role)))throw new CommerceError('Vai trò ảnh không hợp lệ.');
        const main=input.role==='main'||rows.length===0;const cover=input.role==='cover';
        if(main)await client.query('UPDATE commerce_product_media SET is_main=false WHERE product_id=$1',[id]);
        if(cover)await client.query('UPDATE commerce_product_media SET is_cover=false WHERE product_id=$1',[id]);
        const mediaId=randomUUID();
        await client.query('INSERT INTO commerce_product_media(id,product_id,storage_key,byte_size,width,height,alt,sort_order,is_main,is_cover) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[mediaId,id,input.key,input.size,input.width,input.height,alt(input.alt),rows.length,main,cover]);return mediaId;
      });
    },
    configure(id:string,input:Record<string,unknown>){return locked(id,async(client,rows)=>{
      const ids=rows.map(row=>row.id);
      for(const field of ['mainImageId','coverImageId'] as const){if(input[field]===undefined)continue;const value=input[field];if(value!==null&&(typeof value!=='string'||!ids.includes(value)))throw new CommerceError('Ảnh không thuộc sản phẩm.');}
      if(input.galleryIds!==undefined&&(!Array.isArray(input.galleryIds)||input.galleryIds.length!==ids.length||new Set(input.galleryIds).size!==ids.length||!input.galleryIds.every(value=>typeof value==='string'&&ids.includes(value))))throw new CommerceError('Thứ tự ảnh không hợp lệ.');
      if(input.altById!==undefined){if(!input.altById||typeof input.altById!=='object'||Array.isArray(input.altById))throw new CommerceError('Mô tả ảnh không hợp lệ.');for(const [key,value]of Object.entries(input.altById)){if(!ids.includes(key))throw new CommerceError('Ảnh không thuộc sản phẩm.');alt(value);}}
      for(const [field,column]of [['mainImageId','is_main'],['coverImageId','is_cover']] as const){if(input[field]===undefined)continue;await client.query('UPDATE commerce_product_media SET '+column+'=false WHERE product_id=$1',[id]);if(input[field])await client.query('UPDATE commerce_product_media SET '+column+'=true WHERE product_id=$1 AND id=$2',[id,input[field]]);}
      if(Array.isArray(input.galleryIds))for(const [index,key]of input.galleryIds.entries())await client.query('UPDATE commerce_product_media SET sort_order=$3 WHERE product_id=$1 AND id=$2',[id,key,index]);
      if(input.altById)for(const [key,value]of Object.entries(input.altById))await client.query('UPDATE commerce_product_media SET alt=$3 WHERE product_id=$1 AND id=$2',[id,key,alt(value)]);
      return {ok:true};
    });},
    remove(id:string,mediaId:string){return locked(id,async(client,rows)=>{const row=rows.find(value=>value.id===mediaId);if(!row)throw new CommerceError('Không tìm thấy ảnh.',404);await client.query('DELETE FROM commerce_product_media WHERE product_id=$1 AND id=$2',[id,mediaId]);const rest=rows.filter(value=>value.id!==mediaId);for(const[index,item]of rest.entries())await client.query('UPDATE commerce_product_media SET sort_order=$3 WHERE id=$1 AND product_id=$2',[item.id,id,index]);if(row.is_main&&rest.length)await client.query('UPDATE commerce_product_media SET is_main=true WHERE id=$1',[rest[0].id]);return {key:row.storage_key};});},
  };
}
export type PostgresMediaStore=ReturnType<typeof createPostgresMediaStore>;
