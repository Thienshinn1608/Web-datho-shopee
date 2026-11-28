import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createPostgresPool,migratePostgres,postgresIdentifier} from '../../lib/storage/postgres.ts';
import {createPostgresCommerceStore} from '../../lib/storage/postgres-commerce.ts';
import {createPostgresCategoryStore} from '../../lib/storage/postgres-categories.ts';
import {CommerceError} from '../../lib/commerce/types.ts';
test('PostgreSQL categories and purchasable variants retain integrity and optimistic edits',{skip:process.env.TEST_POSTGRES_URL?false:'Requires isolated PostgreSQL',timeout:60000},async t=>{
 const target=new URL(process.env.TEST_POSTGRES_URL!);assert.ok(['localhost','127.0.0.1'].includes(target.hostname));assert.match(target.pathname,/test|fixture/);
 const schema='thienstore_test_'+randomUUID().replaceAll('-','');const pool=createPostgresPool({DATABASE_URL:target.href,NODE_ENV:'test',POSTGRES_SCHEMA:schema,POSTGRES_POOL_MAX:'5'});
 t.after(async()=>{try{await pool.query('DROP SCHEMA '+postgresIdentifier(schema)+' CASCADE');}finally{await pool.end();}});
 await migratePostgres(pool,{schema});const categories=createPostgresCategoryStore(pool);const commerce=createPostgresCommerceStore(pool,{salesConfiguration:()=>({paymentSandbox:'true'})});
 const input={slug:'learning',name:'Học tập',description:'Danh mục',active:true,sortOrder:2};let category=await categories.saveCategory(input);
 const base={name:'Synthetic subscription',slug:'synthetic-one',description:'',kind:'subscription',fulfillment:'manual',price:30000,durationDays:30,warrantyDays:7,active:true,categoryId:category.id,variantGroup:'synthetic-learning',variantLabel:'1 tháng'};
 const first=await commerce.saveProduct(base);
 await t.test('category CRUD validates identifiers, retains products and rejects stale edits',async()=>{
  assert.equal((await categories.listCategories())[0].name,'Học tập');await assert.rejects(categories.saveCategory({...input,slug:'../unsafe'}));
  const edits=await Promise.allSettled(['Name one','Name two'].map(name=>categories.saveCategory({...input,name,expectedVersion:category.version},category.id)));
  assert.equal(edits.filter(x=>x.status==='fulfilled').length,1);category=(await categories.listCategories())[0];assert.equal(category.version,2);
  assert.equal((await commerce.getProduct(first.id))?.categoryName,category.name);
  await assert.rejects(pool.query('DELETE FROM commerce_categories WHERE id=$1',[category.id]),e=>(e as {code:string}).code==='23503');
 });
 await t.test('variants expose real independent prices and retain omitted metadata on existing edits',async()=>{
  const next=await commerce.saveProduct({...base,slug:'synthetic-three',durationDays:90,price:80000,variantLabel:'3 tháng'});
  assert.notEqual(next.id,first.id);assert.equal(next.price,80000);assert.equal(next.variantGroup,first.variantGroup);
  const {categoryId:_c,variantGroup:_g,variantLabel:_l,...legacy}=base;void _c;void _g;void _l;
  const updated=await commerce.saveProduct({...legacy,name:'Updated'},first.id);assert.equal(updated.categoryId,category.id);assert.equal(updated.variantGroup,base.variantGroup);
  assert.equal((await commerce.listProducts()).filter(x=>x.variantGroup===base.variantGroup).length,2);
 });
 await t.test('concurrent duplicate periods serialize to one product and mismatched groups roll back',async()=>{
  const attempts=await Promise.allSettled(['six-a','six-b'].map(slug=>commerce.saveProduct({...base,slug,durationDays:180})));
  assert.equal(attempts.filter(x=>x.status==='fulfilled').length,1);
  for(const value of attempts)if(value.status==='rejected')assert.ok(value.reason instanceof CommerceError&&value.reason.status===409);
  await assert.rejects(commerce.saveProduct({...base,slug:'wrong-category',durationDays:365,categoryId:null}),e=>e instanceof CommerceError&&e.status===409);
  await assert.rejects(commerce.saveProduct({...base,slug:'wrong-kind',kind:'digital',durationDays:0}),e=>e instanceof CommerceError&&e.status===409);
  assert.ok(!(await commerce.listProducts(true)).some(x=>x.slug==='wrong-category'));
 });
 await t.test('archival preserves historical classification but rejects newly assigned products',async()=>{
  category=await categories.saveCategory({...category,active:false,expectedVersion:category.version},category.id);
  await assert.rejects(commerce.saveProduct({...base,slug:'archived-new',durationDays:365}),e=>e instanceof CommerceError&&e.status===409);
  assert.equal((await commerce.saveProduct({...base,name:'Existing classified product'},first.id)).categoryId,category.id);
  assert.ok((await commerce.getProduct(first.id))?.active);
 });
});
