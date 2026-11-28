import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createPostgresPool,migratePostgres,postgresIdentifier} from '../../lib/storage/postgres.ts';
import {createPostgresAuthStore} from '../../lib/storage/postgres-auth.ts';
import {createPostgresMediaStore,productMediaFor} from '../../lib/storage/postgres-media.ts';
import {createPostgresCommerceStore} from '../../lib/storage/postgres-commerce.ts';
import {hashCustomerPassword,createCustomerSession,customerSessionMatchesPassword} from '../../lib/auth/customer-auth.ts';
import {readAuthenticatedCustomerAsync} from '../../lib/auth/customer-session.ts';
process.env.SESSION_SECRET='ui-v2-synthetic-test-session-secret-123';
test('PostgreSQL profile/password and product media preserve real ownership and concurrency',{skip:process.env.TEST_POSTGRES_URL?false:'Requires isolated PostgreSQL',timeout:90000},async t=>{
 const target=new URL(process.env.TEST_POSTGRES_URL!);assert.ok(['localhost','127.0.0.1'].includes(target.hostname));assert.match(target.pathname,/test|fixture/);
 const schema='thienstore_test_'+randomUUID().replaceAll('-','');
 const pool=createPostgresPool({DATABASE_URL:target.href,NODE_ENV:'test',POSTGRES_SCHEMA:schema,POSTGRES_POOL_MAX:'4'});
 t.after(async()=>{try{await pool.query('DROP SCHEMA '+postgresIdentifier(schema)+' CASCADE');}finally{await pool.end();}});
 await migratePostgres(pool,{schema});const auth=createPostgresAuthStore(pool);const media=createPostgresMediaStore(pool);
 const oldHash=hashCustomerPassword('Original-password-123!');const nextHash=hashCustomerPassword('Changed-password-456!');
 const user=await auth.createCustomer('Synthetic Profile','0900000099',oldHash);
 await t.test('profile only changes validated name and preserves verified identifiers',async()=>{
  const updated=await auth.updateCustomerProfile(user.id,'  Tên mới  ');assert.equal(updated.name,'Tên mới');assert.equal(updated.phone,user.phone);assert.equal(updated.passwordHash,oldHash);
  await assert.rejects(auth.updateCustomerProfile(user.id,'x'));await assert.rejects(auth.updateCustomerProfile(user.id,'bad\u0000name'));
 });
 await t.test('self-service phone edits preserve email/password, reject duplicates and revoke old sessions',async()=>{
  const self=await auth.createCustomer('Phone Profile','0900000077',oldHash);
  const duplicate=await auth.createCustomer('Other Phone','0900000088',oldHash);
  const session=createCustomerSession(self.id,Date.now()-1000,oldHash);
  await assert.rejects(auth.updateCustomerProfile(self.id,'Invalid phone','12345'));
  await assert.rejects(auth.updateCustomerProfile(self.id,'Duplicate phone',duplicate.phone),{status:409});
  assert.equal((await auth.getCustomer(self.id))?.name,'Phone Profile');
  await assert.rejects(auth.updateCustomerProfile(self.id,'No identifier',''));
  const updated=await auth.updateCustomerProfile(self.id,'Updated Phone',' 0900000066 ');
  assert.equal(updated.phone,'0900000066');assert.equal(updated.email,self.email);assert.equal(updated.passwordHash,oldHash);
  assert.equal(await readAuthenticatedCustomerAsync(session,auth),null);
  const now=Date.parse(updated.sessionsRevokedAt!)+1;
  assert.ok(await readAuthenticatedCustomerAsync(createCustomerSession(self.id,now,oldHash),auth,now));
  const unchanged=await auth.updateCustomerProfile(self.id,'Only Name');
  assert.equal(unchanged.phone,updated.phone);assert.equal(unchanged.sessionsRevokedAt,updated.sessionsRevokedAt);
  await pool.query('UPDATE users SET email=$2,email_verified_at=clock_timestamp() WHERE id=$1',[self.id,'phone-profile@example.test']);
  const cleared=await auth.updateCustomerProfile(self.id,'Email remains','');
  assert.equal(cleared.phone,null);assert.equal(cleared.email,'phone-profile@example.test');
  assert.ok((await pool.query('SELECT email_verified_at FROM users WHERE id=$1',[self.id])).rows[0].email_verified_at);
 });
 await t.test('password compare-and-swap wins once and invalidates old credential-bound sessions',async()=>{
  const session=createCustomerSession(user.id,Date.now(),oldHash);
  const attempts=await Promise.allSettled([auth.changeCustomerPassword(user.id,oldHash,nextHash),auth.changeCustomerPassword(user.id,oldHash,nextHash)]);
  assert.equal(attempts.filter(value=>value.status==='fulfilled').length,1);
  const updated=await auth.getCustomer(user.id);assert.ok(updated);assert.equal(customerSessionMatchesPassword(session,updated.passwordHash),false);
  assert.equal(customerSessionMatchesPassword(createCustomerSession(user.id,Date.now(),nextHash),nextHash),true);
 });
 const commerce=createPostgresCommerceStore(pool,{salesConfiguration:()=>({paymentSandbox:'true'})});
 await t.test('admin lock blocks sessions; unlocking does not revive the old cookie',async()=>{
  const old=createCustomerSession(user.id,Date.now()-1000,nextHash);assert.ok(await readAuthenticatedCustomerAsync(old,auth));
  await auth.updateCustomerAdmin(user.id,{status:'locked'});assert.equal(await readAuthenticatedCustomerAsync(old,auth),null);
  const unlocked=await auth.updateCustomerAdmin(user.id,{status:'active',name:'Verified edit'});assert.equal(await readAuthenticatedCustomerAsync(old,auth),null);
  const now=Date.parse(unlocked.sessionsRevokedAt!)+1;const fresh=createCustomerSession(user.id,now,nextHash);assert.ok(await readAuthenticatedCustomerAsync(fresh,auth,now));
  await assert.rejects(auth.updateCustomerAdmin(user.id,{status:'admin'}));assert.equal((await auth.getCustomer(user.id))?.phone,user.phone);
 });
 const product=await commerce.saveProduct({name:'Media fixture',slug:'media-fixture',description:'',kind:'digital',fulfillment:'instant',price:20000,durationDays:0,warrantyDays:0,active:true});
 const other=await commerce.saveProduct({name:'Other fixture',slug:'other-media-fixture',description:'',kind:'digital',fulfillment:'instant',price:20000,durationDays:0,warrantyDays:0,active:true});
 const image=()=>({key:randomUUID().replaceAll('-','')+'.webp',size:100,width:100,height:80,alt:'Ảnh sản phẩm',role:'gallery'});
 let first='';let second='';
 await t.test('media roles, ordered gallery and product reads share one metadata source',async()=>{
  first=await media.add(product.id,image());second=await media.add(product.id,{...image(),role:'cover'});
  await media.configure(product.id,{mainImageId:second,galleryIds:[second,first],altById:{[first]:'Mặt sau'}});
  const current=await commerce.getProduct(product.id,true);assert.equal(current?.media?.mainImage?.id,second);assert.equal(current?.media?.coverImage?.id,second);
  assert.deepEqual(current?.media?.gallery.map(value=>value.id),[second,first]);assert.equal(current?.media?.gallery[1].alt,'Mặt sau');assert.ok(!JSON.stringify(current?.media).includes('storage_key'));
  assert.equal((await commerce.listProducts(true)).find(value=>value.id===product.id)?.media?.mainImage?.id,second);
 });
 await t.test('cross-product ids, duplicate or partial reorder lists are rejected atomically',async()=>{
  const foreign=await media.add(other.id,image());
  await assert.rejects(media.configure(product.id,{mainImageId:foreign}));await assert.rejects(media.configure(product.id,{galleryIds:[first,first]}));await assert.rejects(media.configure(product.id,{galleryIds:[first]}));
  await assert.rejects(media.remove(product.id,foreign));assert.ok(await media.getFile(foreign));
  assert.equal((await productMediaFor(pool,[product.id])).get(product.id)?.mainImage?.id,second);
 });
 await t.test('concurrent uploads cannot exceed twelve; deletion retains a valid main image and contiguous order',async()=>{
  const results=await Promise.allSettled(Array.from({length:11},()=>media.add(product.id,image())));assert.equal(results.filter(value=>value.status==='fulfilled').length,10);
  const set=(await productMediaFor(pool,[product.id])).get(product.id)!;assert.equal(set.gallery.length,12);
  await media.remove(product.id,second);const remaining=(await productMediaFor(pool,[product.id])).get(product.id)!;assert.equal(remaining.gallery.length,11);assert.ok(remaining.mainImage);assert.equal(remaining.coverImage,null);assert.deepEqual(remaining.gallery.map(value=>value.sortOrder),Array.from({length:11},(_,i)=>i));
 });
});
