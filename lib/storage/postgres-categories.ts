import {randomUUID} from 'node:crypto';
import type {Pool} from 'pg';
import type {ProductCategory} from '../commerce/categories.ts';
import {CommerceError} from '../commerce/types.ts';
import {currentAuditActor} from '../admin/audit-context.ts';
import {postgresUuid as uuid} from './postgres-values.ts';
import {withPostgresTransaction} from './postgres.ts';
type Row={id:string;slug:string;name:string;description:string;active:boolean;sort_order:number;version:number};
function dto(r:Row):ProductCategory{return {id:r.id,slug:r.slug,name:r.name,description:r.description,active:r.active,sortOrder:r.sort_order,version:r.version};}
function text(value:unknown,max:number,required=true){if(typeof value!=='string'||value.trim().length>max||(required&&!value.trim())||/[\u0000-\u001f\u007f]/.test(value))throw new CommerceError('Thông tin danh mục không hợp lệ.');return value.trim();}
export function createPostgresCategoryStore(pool:Pool){
  async function listCategories(){return (await pool.query('SELECT id,slug,name,description,active,sort_order,version FROM commerce_categories WHERE deleted_at IS NULL ORDER BY sort_order,name,id')).rows.map(dto);}
  async function saveCategory(input:unknown,id?:string){
    if(!input||typeof input!=='object'||Array.isArray(input))throw new CommerceError('Dữ liệu không hợp lệ.');const d=input as Record<string,unknown>;
    const name=text(d.name,100);const slug=text(d.slug,100);const description=text(d.description??'',2000,false);
    if(!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug))throw new CommerceError('Đường dẫn chỉ gồm chữ thường, số và dấu gạch nối.');
    if(typeof d.active!=='boolean'||!Number.isInteger(d.sortOrder??0)||Number(d.sortOrder??0)<0||Number(d.sortOrder??0)>10000)throw new CommerceError('Trạng thái hoặc thứ tự danh mục không hợp lệ.');
    if(id&&(!uuid.test(id)||!Number.isInteger(d.expectedVersion)||Number(d.expectedVersion)<1))throw new CommerceError('Phiên bản danh mục không hợp lệ.');
    try{return await withPostgresTransaction(pool,async c=>{
      const previous=id?(await c.query('SELECT version FROM commerce_categories WHERE id=$1 AND deleted_at IS NULL FOR UPDATE',[id])).rows[0]:null;
      if(id&&!previous)throw new CommerceError('Không tìm thấy danh mục.',404);
      if(previous&&Number(previous.version)!==d.expectedVersion)throw new CommerceError('Danh mục đã thay đổi. Vui lòng tải lại.',409);
      const key=id??randomUUID();const values=[slug,name,description,d.active,d.sortOrder??0,key];
      const result=previous?await c.query('UPDATE commerce_categories SET slug=$1,name=$2,description=$3,active=$4,sort_order=$5,version=version+1,updated_at=clock_timestamp() WHERE id=$6 RETURNING *',values):await c.query('INSERT INTO commerce_categories(slug,name,description,active,sort_order,id) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',values);
      await c.query('INSERT INTO commerce_audit(id,action,target_id,details) VALUES($1,$2,$3,$4)',[randomUUID(),previous?'category.updated':'category.created',key,JSON.stringify({actor:currentAuditActor()??'system',active:d.active})]);
      return dto(result.rows[0]);
    });}catch(error){if((error as {code?:string}).code==='23505')throw new CommerceError('Đường dẫn danh mục đã tồn tại.',409);throw error;}
  }
  async function deleteCategory(id:string,expectedVersion:unknown){
    if(!uuid.test(id)||!Number.isSafeInteger(expectedVersion)||Number(expectedVersion)<1)throw new CommerceError('Danh mục hoặc phiên bản không hợp lệ.');
    await withPostgresTransaction(pool,async client=>{
      const row=(await client.query('SELECT version FROM commerce_categories WHERE id=$1 AND deleted_at IS NULL FOR UPDATE',[id])).rows[0];
      if(!row)throw new CommerceError('Không tìm thấy danh mục.',404);
      if(Number(row.version)!==expectedVersion)throw new CommerceError('Danh mục đã thay đổi. Vui lòng tải lại.',409);
      if((await client.query('SELECT 1 FROM commerce_products WHERE category_id=$1 AND deleted_at IS NULL LIMIT 1',[id])).rowCount)throw new CommerceError('Danh mục còn sản phẩm. Hãy chuyển sản phẩm sang danh mục khác trước khi xóa.',409);
      await client.query('UPDATE commerce_categories SET active=false,deleted_at=clock_timestamp(),updated_at=clock_timestamp(),version=version+1 WHERE id=$1',[id]);
      await client.query('INSERT INTO commerce_audit(id,action,target_id,details) VALUES($1,$2,$3,$4)',[randomUUID(),'category.deleted',id,JSON.stringify({actor:currentAuditActor()??'system'})]);
    });
  }
  return {listCategories,saveCategory,deleteCategory};
}
export type PostgresCategoryStore=ReturnType<typeof createPostgresCategoryStore>;
