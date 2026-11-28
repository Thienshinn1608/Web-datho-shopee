import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test,{type TestContext} from 'node:test';
import { hashCustomerPassword } from '../../lib/auth/customer-auth.ts';
import { commerceTermsVersion } from '../../lib/commerce/policies.ts';
import { CommerceError } from '../../lib/commerce/types.ts';
import { privacyNoticeVersion } from '../../lib/privacy/privacy.ts';
import { mutatePromotion,readPromotions } from '../../lib/promotions/api.ts';
import { type PromotionInput } from '../../lib/promotions/types.ts';
import { createPostgresAuthStore } from '../../lib/storage/postgres-auth.ts';
import { createPostgresCommerceStore } from '../../lib/storage/postgres-commerce.ts';
import { createPostgresPromotionStore } from '../../lib/storage/postgres-promotions.ts';
import { createPostgresStaffStore } from '../../lib/storage/postgres-operational.ts';
import { createPostgresPrivacyStore } from '../../lib/storage/postgres-privacy.ts';
import { createPostgresPool,migratePostgres,postgresIdentifier,readPostgresMigrations } from '../../lib/storage/postgres.ts';
const target=process.env.TEST_POSTGRES_URL;
process.env.SESSION_SECRET='postgres-promotions-synthetic-fixture-secret';
const consent=JSON.stringify({privacy:privacyNoticeVersion,terms:commerceTermsVersion});
const status=(expected:number)=>(error:unknown)=>error instanceof CommerceError && error.status===expected;
const base:PromotionInput={code:'SYNTHETIC',name:'Synthetic discount',discountType:'fixed',discountValue:5000,maxDiscount:null,minSubtotal:0,totalLimit:10,perUserLimit:1,startsAt:'2026-11-18T00:00:00Z',endsAt:'2026-11-21T00:00:00Z',productKind:'all',productIds:[],status:'active'};
async function fixture(t:TestContext,throughVersion?:number){
  const url=new URL(target!);assert.ok(['localhost','127.0.0.1','::1'].includes(url.hostname.replace(/^\[|\]$/g,'')));assert.match(url.pathname,/(^|_|\/)(test|fixture)(_|$)/i);
  const schema='thienstore_test_'+randomUUID().replaceAll('-','');const pool=createPostgresPool({DATABASE_URL:target!,NODE_ENV:'test',POSTGRES_SCHEMA:schema,POSTGRES_POOL_MAX:'10'});
  t.after(async()=>{try{await pool.query('DROP SCHEMA IF EXISTS '+postgresIdentifier(schema)+' CASCADE');}finally{await pool.end();}});
  await migratePostgres(pool,{schema,...(throughVersion ? {migrations:(await readPostgresMigrations()).slice(0,throughVersion)} : {})});let at=Date.parse('2026-11-19T00:00:00.123Z');const clock=()=>at;
  const commerce=createPostgresCommerceStore(pool,{clock,salesConfiguration:()=>({paymentSandbox:'true'})});const promotions=createPostgresPromotionStore(pool,{clock});const auth=createPostgresAuthStore(pool);const staff=createPostgresStaffStore(pool);
  const hash=hashCustomerPassword('Synthetic-promo-pass!123');const alice=await auth.createCustomer('Synthetic Alice','0900000000',hash);const bob=await auth.createCustomer('Synthetic Bob','0900000001',hash);
  async function product(slug='synthetic-promotion-product',price=25000,kind:'digital'|'subscription'='digital'){const p=await commerce.saveProduct({slug,name:'Synthetic '+slug,description:'Synthetic fixture',kind,fulfillment:'instant',price,durationDays:kind==='subscription'?30:0,warrantyDays:14,active:true});await commerce.addInventory(p.id,Array.from({length:20},(_,index)=>slug+'-private-'+index));return p;}
  return {pool,schema,commerce,promotions,auth,staff,alice,bob,product,advance:(ms:number)=>{at+=ms;}};
}
test('real PostgreSQL promotions preserve money, quotas, ownership and immutable accounting',{skip:target?false:'Set TEST_POSTGRES_URL to an isolated local test database.',timeout:120000},async t=>{
  await t.test('admin CRUD validates permission, versions, literal search and archive history',async t=>{
    const {promotions,staff,pool}=await fixture(t);const role=await staff.saveRole({name:'Synthetic promo reader',description:'',permissions:['promotions.read']},undefined,'bootstrap');const reader=await staff.saveStaff({username:'promo.reader',name:'Synthetic reader',email:'promo.reader@example.test',roleId:role.id,status:'active',password:'Synthetic-reader!123'},undefined,'bootstrap');
    await assert.rejects(promotions.savePromotion(base,undefined,reader.id),status(403));
    let created=await promotions.savePromotion({...base,code:' synthetic ',name:'Synthetic literal %_'},undefined,'bootstrap');assert.equal(created.code,'SYNTHETIC');assert.equal(created.audit[0].action,'created');
    await assert.rejects(promotions.savePromotion(base,undefined,'bootstrap'),status(409));
    assert.equal((await readPromotions(promotions,new URLSearchParams({search:'%_'}))).total,1);assert.equal((await promotions.listPromotions({search:"' OR 1=1 --"})).total,0);
    const edits=await Promise.allSettled(['one','two'].map(name=>promotions.savePromotion({...base,name,expectedVersion:1},created.id,'bootstrap')));assert.equal(edits.filter(row=>row.status==='fulfilled').length,1);for(const row of edits)if(row.status==='rejected')assert.ok(status(409)(row.reason));
    created=await promotions.getPromotion(created.id);const archived=await mutatePromotion(promotions,created.id,{action:'archive',expectedVersion:created.version},'bootstrap');assert.equal(archived.status,'archived');
    await assert.rejects(promotions.savePromotion({...base,expectedVersion:archived.version},created.id,'bootstrap'),status(409));await assert.rejects(pool.query('DELETE FROM promotion_audit'),error=>(error as {code?:string}).code==='55000');
  });
  await t.test('quote recomputes selected eligible products, percentage caps and integer allocation without reserving',async t=>{
    const {commerce,promotions,alice,bob,product,pool}=await fixture(t);const a=await product('quote-a',20000);const b=await product('quote-b',30001);await commerce.setCartItem(alice.id,a.id,1);await commerce.setCartItem(alice.id,b.id,1);
    const coupon=await promotions.savePromotion({...base,discountType:'percentage',discountValue:33,maxDiscount:15000},undefined,'bootstrap');const quoted=await commerce.quoteCart(alice.id,undefined,' synthetic ');assert.equal(quoted.subtotalAmount,50001);assert.equal(quoted.discountAmount,15000);assert.equal(quoted.totalAmount,35001);assert.deepEqual(quoted.items.map(row=>row.discountAmount).sort((a,b)=>a-b),[6000,9000]);
    assert.equal((await pool.query('SELECT count(*)::integer AS count FROM promotion_redemptions')).rows[0].count,0);assert.equal((await commerce.quoteCart(alice.id,undefined,'')).discountAmount,0);await assert.rejects(commerce.quoteCart(bob.id,[a.id],'SYNTHETIC'),status(409));
    await promotions.savePromotion({...coupon,productIds:[b.id],minSubtotal:30001,expectedVersion:coupon.version},coupon.id,'bootstrap');await assert.rejects(commerce.quoteCart(alice.id,[a.id],'SYNTHETIC'),status(400));
    assert.equal((await commerce.quoteCart(alice.id,[b.id],'SYNTHETIC')).discountAmount,9900);
    for(const code of [null,['SYNTHETIC'],"' OR 1=1 --"])await assert.rejects(commerce.quoteCart(alice.id,undefined,code),status(400));
  });
  await t.test('selected checkout snapshots current net prices and binds coupon to durable idempotency',async t=>{
    const {commerce,promotions,alice,product}=await fixture(t);const a=await product('selected-a');const b=await product('selected-b');await promotions.savePromotion(base,undefined,'bootstrap');await commerce.setCartItem(alice.id,a.id,1);await commerce.setCartItem(alice.id,b.id,1);
    await commerce.quoteCart(alice.id,[a.id],'SYNTHETIC');await commerce.saveProduct({...a,price:30000},a.id);
    const order=await commerce.checkout(alice.id,'selected-discount',consent,[a.id],'SYNTHETIC');assert.equal(order.subtotalAmount,30000);assert.equal(order.discountAmount,5000);assert.equal(order.totalAmount,25000);assert.equal(order.items[0].unitPrice,30000);assert.equal(order.items[0].totalAmount,25000);assert.equal((await commerce.getCart(alice.id)).items[0].productId,b.id);
    assert.equal((await commerce.checkout(alice.id,'selected-discount',consent,[a.id],'synthetic')).id,order.id);await assert.rejects(commerce.checkout(alice.id,'selected-discount',consent,[a.id],''),status(409));
  });
  await t.test('concurrent global quota reservation has one winner and cancellation releases exactly once',async t=>{
    const {commerce,promotions,alice,bob,product,pool}=await fixture(t);const p=await product();const coupon=await promotions.savePromotion({...base,totalLimit:1},undefined,'bootstrap');for(const user of [alice,bob])await commerce.setCartItem(user.id,p.id,1);
    const attempts=await Promise.allSettled([alice,bob].map(user=>commerce.checkout(user.id,'quota-key',consent,undefined,'SYNTHETIC')));assert.equal(attempts.filter(row=>row.status==='fulfilled').length,1);for(const row of attempts)if(row.status==='rejected')assert.ok(status(409)(row.reason));
    const winner=(attempts.find(row=>row.status==='fulfilled') as PromiseFulfilledResult<Awaited<ReturnType<typeof commerce.checkout>>>).value;const loser=winner.userId===alice.id?bob:alice;assert.equal((await promotions.getPromotion(coupon.id)).reservedCount,1);
    assert.equal((await commerce.checkout(winner.userId!,'quota-key',consent,undefined,'SYNTHETIC')).id,winner.id);await Promise.all([commerce.cancelOrder(winner.id,winner.userId!),commerce.cancelOrder(winner.id,winner.userId!)]);
    assert.equal((await promotions.getPromotion(coupon.id)).reservedCount,0);const replacement=await commerce.checkout(loser.id,'quota-replacement',consent,undefined,'SYNTHETIC');assert.equal(replacement.discountAmount,5000);assert.equal((await pool.query("SELECT count(*)::integer AS count FROM promotion_audit WHERE action='released'")).rows[0].count,1);
  });
  await t.test('exact net payment consumes once and refunds never exceed paid net or restore coupon quota',async t=>{
    const {commerce,promotions,alice,product,pool}=await fixture(t);const p=await product();const coupon=await promotions.savePromotion(base,undefined,'bootstrap');await commerce.setCartItem(alice.id,p.id,1);const order=await commerce.checkout(alice.id,'net-refund',consent,undefined,'SYNTHETIC');
    assert.equal(await commerce.confirmPayment('wrong-gross',order.id,25000,'{}'),'ignored');const payments=await Promise.all([commerce.confirmPayment('net-payment',order.id,20000,'{}'),commerce.confirmPayment('net-payment',order.id,20000,'{}')]);assert.deepEqual(payments.sort(),['confirmed','duplicate']);
    assert.equal((await promotions.getPromotion(coupon.id)).consumedCount,1);const claim=await commerce.createClaim(alice.id,order.id,{itemId:order.items[0].id,kind:'refund',reason:'Synthetic refund'});const approved=await commerce.resolveClaim(claim.id,{action:'approve_refund',note:'Synthetic reviewed'});assert.equal(approved.approvedAmount,20000);
    await assert.rejects(commerce.recordRefund(claim.id,{reference:'gross-refund',amount:25000}),status(409));await commerce.recordRefund(claim.id,{reference:'net-refund-reference',amount:20000});await commerce.recordRefund(claim.id,{reference:'net-refund-reference',amount:20000});
    assert.equal((await commerce.getOrder(order.id,alice.id))?.paymentStatus,'refunded');assert.equal((await promotions.getPromotion(coupon.id)).consumedCount,1);await commerce.setCartItem(alice.id,p.id,1);await assert.rejects(commerce.checkout(alice.id,'no-reuse-after-refund',consent,undefined,'SYNTHETIC'),status(409));
    await assert.rejects(pool.query("UPDATE promotion_redemptions SET status='released',consumed_at=NULL,released_at=clock_timestamp() WHERE order_id=$1",[order.id]),error=>(error as {code?:string}).code==='55000');
  });
  await t.test('expiry frees quota at the exact boundary and late payment cannot consume a reused slot',async t=>{
    const {commerce,promotions,alice,bob,product,advance,pool}=await fixture(t);const p=await product();const coupon=await promotions.savePromotion({...base,totalLimit:1},undefined,'bootstrap');for(const user of [alice,bob])await commerce.setCartItem(user.id,p.id,1);const expired=await commerce.checkout(alice.id,'expiry-first',consent,undefined,'SYNTHETIC');advance(30*60000);
    const next=await commerce.checkout(bob.id,'expiry-next',consent,undefined,'SYNTHETIC');assert.equal(await commerce.confirmPayment('expired-payment',expired.id,expired.totalAmount,'{}'),'ignored');assert.equal(await commerce.confirmPayment('current-payment',next.id,next.totalAmount,'{}'),'confirmed');
    const current=await promotions.getPromotion(coupon.id);assert.equal(current.reservedCount,0);assert.equal(current.consumedCount,1);assert.deepEqual((await pool.query('SELECT status FROM promotion_redemptions ORDER BY created_at,order_id')).rows.map(row=>row.status).sort(),['consumed','released']);
  });
  await t.test('archived and edited promotions honor existing immutable reservations but reject new use',async t=>{
    const {commerce,promotions,alice,bob,product}=await fixture(t);const p=await product();let coupon=await promotions.savePromotion(base,undefined,'bootstrap');await commerce.setCartItem(alice.id,p.id,1);const held=await commerce.checkout(alice.id,'held-terms',consent,undefined,'SYNTHETIC');
    await assert.rejects(promotions.savePromotion({...coupon,code:'RENAMED',expectedVersion:coupon.version},coupon.id,'bootstrap'),status(409));coupon=await promotions.savePromotion({...coupon,discountValue:1000,expectedVersion:coupon.version},coupon.id,'bootstrap');await promotions.archivePromotion(coupon.id,coupon.version,'bootstrap');await commerce.setCartItem(bob.id,p.id,1);await assert.rejects(commerce.quoteCart(bob.id,undefined,'SYNTHETIC'),status(400));
    assert.equal(await commerce.confirmPayment('archived-valid-held',held.id,20000,'{}'),'confirmed');assert.equal((await commerce.getOrder(held.id,alice.id))?.discountAmount,5000);
  });
  await t.test('admin cannot reduce quota below active reservations or consumed history',async t=>{
    const {commerce,promotions,alice,product}=await fixture(t);const p=await product();let coupon=await promotions.savePromotion({...base,totalLimit:2,perUserLimit:2},undefined,'bootstrap');const held=[];
    for(let index=0;index<2;index++){await commerce.setCartItem(alice.id,p.id,1);held.push(await commerce.checkout(alice.id,'reduce-'+index,consent,undefined,'SYNTHETIC'));}
    await assert.rejects(promotions.savePromotion({...coupon,totalLimit:1,perUserLimit:1,expectedVersion:coupon.version},coupon.id,'bootstrap'),status(409));
    await commerce.cancelOrder(held[1].id,alice.id);coupon=await promotions.savePromotion({...coupon,totalLimit:1,perUserLimit:1,expectedVersion:coupon.version},coupon.id,'bootstrap');
    assert.equal(await commerce.confirmPayment('reduce-consume',held[0].id,held[0].totalAmount,'{}'),'confirmed');assert.equal((await promotions.getPromotion(coupon.id)).availableCount,0);
    await commerce.setCartItem(alice.id,p.id,1);await assert.rejects(commerce.checkout(alice.id,'reduce-exhausted',consent,undefined,'SYNTHETIC'),status(409));
  });
  await t.test('time boundaries, kind intersections and free-line rejection fail closed',async t=>{
    const {commerce,promotions,alice,product,advance}=await fixture(t);const digital=await product('time-digital');const subscription=await product('time-subscription',25000,'subscription');await commerce.setCartItem(alice.id,digital.id,1);await commerce.setCartItem(alice.id,subscription.id,1);
    let coupon=await promotions.savePromotion({...base,startsAt:'2026-11-19T00:00:00.124Z',endsAt:'2026-11-19T00:00:00.125Z',productKind:'subscription',productIds:[digital.id]},undefined,'bootstrap');
    await assert.rejects(commerce.quoteCart(alice.id,undefined,'SYNTHETIC'),status(400));advance(1);await assert.rejects(commerce.quoteCart(alice.id,undefined,'SYNTHETIC'),status(400));
    coupon=await promotions.savePromotion({...coupon,productIds:[subscription.id],expectedVersion:coupon.version},coupon.id,'bootstrap');assert.equal((await commerce.quoteCart(alice.id,undefined,'SYNTHETIC')).discountAmount,5000);advance(1);await assert.rejects(commerce.quoteCart(alice.id,undefined,'SYNTHETIC'),status(400));
    await commerce.clearCart(alice.id);const a=await product('free-line-a',1);const b=await product('free-line-b',1);for(const p of [a,b])await commerce.setCartItem(alice.id,p.id,1);
    await promotions.savePromotion({...base,code:'FREEEDGE',discountValue:1},undefined,'bootstrap');await assert.rejects(commerce.quoteCart(alice.id,undefined,'FREEEDGE'),status(400));await assert.rejects(commerce.checkout(alice.id,'free-edge',consent,undefined,'FREEEDGE'),status(400));assert.equal((await commerce.listOrders(alice.id)).length,0);
  });
  await t.test('a payment waiting for the coupon lock rechecks expiry before consuming quota',async t=>{
    const {commerce,promotions,alice,bob,product,pool,advance}=await fixture(t);const p=await product();const coupon=await promotions.savePromotion({...base,totalLimit:1},undefined,'bootstrap');for(const user of [alice,bob])await commerce.setCartItem(user.id,p.id,1);const held=await commerce.checkout(alice.id,'blocked-payment',consent,undefined,'SYNTHETIC');const blocker=await pool.connect();let begun=false;
    try{
      await blocker.query('BEGIN');begun=true;const pid=Number((await blocker.query('SELECT pg_backend_pid() AS pid')).rows[0].pid);await blocker.query('SELECT id FROM promotions WHERE id=$1 FOR NO KEY UPDATE',[coupon.id]);
      const payment=commerce.confirmPayment('wait-past-expiry',held.id,held.totalAmount,'{}');
      try{
        let waiting=false;for(let attempt=0;attempt<100;attempt++){waiting=Boolean((await pool.query('SELECT EXISTS(SELECT 1 FROM pg_catalog.pg_stat_activity WHERE $1=ANY(pg_catalog.pg_blocking_pids(pid))) AS waiting',[pid])).rows[0].waiting);if(waiting)break;await new Promise(resolve=>setTimeout(resolve,10));}assert.ok(waiting,'Payment must actually be blocked before advancing its clock.');
        advance(30*60000);await blocker.query('COMMIT');begun=false;assert.equal(await payment,'ignored');
      }catch(error){if(begun){await blocker.query('ROLLBACK');begun=false;}await payment.catch(()=>{});throw error;}
      const next=await commerce.checkout(bob.id,'post-wait-quota',consent,undefined,'SYNTHETIC');assert.equal(next.discountAmount,5000);assert.equal((await promotions.getPromotion(coupon.id)).reservedCount,1);assert.equal((await pool.query("SELECT count(*)::integer AS count FROM commerce_payments WHERE transaction_id='wait-past-expiry'")).rows[0].count,0);
    }finally{if(begun)await blocker.query('ROLLBACK');blocker.release();}
  });
  await t.test('multi-line partial refunds serialize and equal the net amount actually paid',async t=>{
    const {commerce,promotions,alice,product,pool}=await fixture(t);const a=await product('refund-a',20000);const b=await product('refund-b',30001);const coupon=await promotions.savePromotion({...base,discountValue:15000},undefined,'bootstrap');for(const p of [a,b])await commerce.setCartItem(alice.id,p.id,1);const order=await commerce.checkout(alice.id,'multiline-refund',consent,undefined,'SYNTHETIC');assert.equal(order.totalAmount,35001);await commerce.confirmPayment('multiline-pay',order.id,35001,'{}');
    const claims=await Promise.all(order.items.map(item=>commerce.createClaim(alice.id,order.id,{itemId:item.id,kind:'refund',reason:'Synthetic multiline refund'})));const approved=await Promise.all(claims.map(claim=>commerce.resolveClaim(claim.id,{action:'approve_refund',note:'Synthetic approval'})));assert.equal(approved.reduce((sum,row)=>sum+row.approvedAmount,0),35001);
    await Promise.all(approved.map((claim,index)=>commerce.recordRefund(claim.id,{reference:'partial-first-'+index,amount:1})));assert.equal((await commerce.getOrder(order.id,alice.id))?.paymentStatus,'partially_refunded');
    await Promise.all(approved.map((claim,index)=>commerce.recordRefund(claim.id,{reference:'partial-rest-'+index,amount:claim.approvedAmount-1})));assert.equal((await commerce.getOrder(order.id,alice.id))?.paymentStatus,'refunded');assert.equal(Number((await pool.query('SELECT sum(amount) AS amount FROM commerce_refunds')).rows[0].amount),35001);assert.equal((await promotions.getPromotion(coupon.id)).consumedCount,1);
    await assert.rejects(commerce.recordRefund(approved[0].id,{reference:'extra-refund',amount:1}),status(409));
  });
  await t.test('concurrent scope edits and checkout serialize against one complete promotion revision',async t=>{
    const {commerce,promotions,alice,product}=await fixture(t);const a=await product('scope-race-a');const b=await product('scope-race-b');let coupon=await promotions.savePromotion({...base,productIds:[a.id]},undefined,'bootstrap');
    for(let round=0;round<5;round++){
      await commerce.setCartItem(alice.id,a.id,1);const [edit,purchase]=await Promise.allSettled([promotions.savePromotion({...coupon,productIds:[b.id],expectedVersion:coupon.version},coupon.id,'bootstrap'),commerce.checkout(alice.id,'scope-race-'+round,consent,undefined,'SYNTHETIC')]);
      assert.equal(edit.status,'fulfilled');if(purchase.status==='fulfilled'){assert.equal(purchase.value.discountAmount,5000);assert.equal(purchase.value.items[0].productId,a.id);await commerce.cancelOrder(purchase.value.id,alice.id);}else assert.ok(status(400)(purchase.reason));
      coupon=await promotions.getPromotion(coupon.id);await assert.rejects(commerce.quoteCart(alice.id,[a.id],'SYNTHETIC'),error=>status(400)(error)||status(409)(error));coupon=await promotions.savePromotion({...coupon,productIds:[a.id],expectedVersion:coupon.version},coupon.id,'bootstrap');
    }
  });
  await t.test('discounted order, item and redemption snapshots must remain consistent at commit',async t=>{
    const {commerce,promotions,alice,product,pool}=await fixture(t);const p=await product();const coupon=await promotions.savePromotion(base,undefined,'bootstrap');await commerce.setCartItem(alice.id,p.id,1);const order=await commerce.checkout(alice.id,'accounting-constraints',consent,undefined,'SYNTHETIC');const check=(error:unknown)=>(error as {code?:string}).code==='23514';
    await assert.rejects(pool.query('UPDATE commerce_order_items SET discount_amount=4000,total_amount=subtotal_amount-4000 WHERE id=$1',[order.items[0].id]),check);
    await assert.rejects(pool.query('UPDATE commerce_orders SET discount_amount=4000,total_amount=subtotal_amount-4000 WHERE id=$1',[order.id]),check);
    await assert.rejects(pool.query("UPDATE promotion_redemptions SET status='consumed',consumed_at=clock_timestamp() WHERE order_id=$1",[order.id]),check);
    await assert.rejects(pool.query('DELETE FROM commerce_order_items WHERE id=$1',[order.items[0].id]),error=>['23503','23514'].includes((error as {code:string}).code));
    await assert.rejects(pool.query('UPDATE promotion_redemptions SET user_id=NULL WHERE order_id=$1',[order.id]),check);assert.equal((await promotions.getPromotion(coupon.id)).reservedCount,1);
  });
  await t.test('migration backfills historical financial snapshots without changing paid amounts',async t=>{
    const {pool,schema,alice}=await fixture(t,11);const p={id:randomUUID()};const orderId=randomUUID();const itemId=randomUUID();
    // Seed the historical schema directly: the current product repository also
    // reads media, which deliberately does not exist before migration 0017.
    await pool.query("INSERT INTO commerce_products(id,slug,name,description,kind,fulfillment,price,duration_days,warranty_days,active) VALUES($1,'pre-promotion','Historical synthetic','Historical fixture','digital','instant',25000,0,14,true)",[p.id]);
    await pool.query("INSERT INTO commerce_orders(id,user_id,total_amount,transfer_code,status,payment_status,idempotency_key,fingerprint,consent_version,expires_at) VALUES($1,$2,50000,$3,'fulfilled','confirmed','historical-key','historical-fingerprint','historical-consent',clock_timestamp()+interval '30 minutes')",[orderId,alice.id,'TEST'+orderId]);
    await pool.query("INSERT INTO commerce_order_items(id,order_id,product_id,product_name,kind,fulfillment,quantity,unit_price,total_amount,duration_days,warranty_days) VALUES($1,$2,$3,'Historical synthetic','digital','instant',2,25000,50000,0,7)",[itemId,orderId,p.id]);
    const before=(await pool.query('SELECT total_amount,status,payment_status,fingerprint,consent_version FROM commerce_orders WHERE id=$1',[orderId])).rows[0];const migrated=await migratePostgres(pool,{schema});assert.ok(migrated.applied.includes(12));assert.deepEqual((await pool.query('SELECT total_amount,status,payment_status,fingerprint,consent_version FROM commerce_orders WHERE id=$1',[orderId])).rows[0],before);
    assert.deepEqual((await pool.query('SELECT subtotal_amount,discount_amount,coupon_code,promotion_id FROM commerce_orders WHERE id=$1',[orderId])).rows[0],{subtotal_amount:'50000',discount_amount:'0',coupon_code:'',promotion_id:null});assert.deepEqual((await pool.query('SELECT subtotal_amount,discount_amount,total_amount FROM commerce_order_items WHERE id=$1',[itemId])).rows[0],{subtotal_amount:'50000',discount_amount:'0',total_amount:'50000'});assert.deepEqual((await migratePostgres(pool,{schema})).applied,[]);
  });
  await t.test('audit failures roll back discount, stock, cart, quota and payment registry together',async t=>{
    const {commerce,promotions,alice,product,pool}=await fixture(t);const p=await product();await promotions.savePromotion(base,undefined,'bootstrap');await commerce.setCartItem(alice.id,p.id,1);
    const fail=async(action:string)=>{await pool.query('DROP TRIGGER IF EXISTS synthetic_promo_failure ON promotion_audit');await pool.query("CREATE OR REPLACE FUNCTION synthetic_promo_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='"+action+"' THEN RAISE EXCEPTION 'Synthetic promotion audit failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER synthetic_promo_failure BEFORE INSERT ON promotion_audit FOR EACH ROW EXECUTE FUNCTION synthetic_promo_failure()");};
    await fail('reserved');await assert.rejects(commerce.checkout(alice.id,'rollback-reserve',consent,undefined,'SYNTHETIC'),/Synthetic promotion audit failure/);assert.equal((await commerce.getCart(alice.id)).items.length,1);assert.equal((await commerce.getProduct(p.id))?.reservedCount,0);assert.equal((await pool.query('SELECT count(*)::integer AS count FROM commerce_orders')).rows[0].count,0);
    await pool.query('DROP TRIGGER synthetic_promo_failure ON promotion_audit');const order=await commerce.checkout(alice.id,'rollback-consume',consent,undefined,'SYNTHETIC');await fail('consumed');await assert.rejects(commerce.confirmPayment('rollback-provider',order.id,order.totalAmount,'{}'),/Synthetic promotion audit failure/);assert.equal((await commerce.getOrder(order.id,alice.id))?.paymentStatus,'pending');assert.equal((await pool.query("SELECT count(*)::integer AS count FROM payment_transaction_registry WHERE transaction_id='rollback-provider'")).rows[0].count,0);
    await fail('released');await assert.rejects(commerce.cancelOrder(order.id,alice.id),/Synthetic promotion audit failure/);assert.equal((await commerce.getOrder(order.id,alice.id))?.status,'pending_payment');
  });
  await t.test('cross-coupon expiry and fresh checkout never invert promotion locks',async t=>{
    const {commerce,promotions,alice,bob,product,advance}=await fixture(t);const p=await product();for(const code of ['SYNTHETICA','SYNTHETICB'])await promotions.savePromotion({...base,code,perUserLimit:10,totalLimit:100},undefined,'bootstrap');
    for(let round=0;round<5;round++){for(const user of [alice,bob])await commerce.setCartItem(user.id,p.id,1);await Promise.all([commerce.checkout(alice.id,'cross-old-a-'+round,consent,undefined,'SYNTHETICA'),commerce.checkout(bob.id,'cross-old-b-'+round,consent,undefined,'SYNTHETICB')]);advance(30*60000);for(const user of [alice,bob])await commerce.setCartItem(user.id,p.id,1);const next=await Promise.all([commerce.checkout(alice.id,'cross-new-b-'+round,consent,undefined,'SYNTHETICB'),commerce.checkout(bob.id,'cross-new-a-'+round,consent,undefined,'SYNTHETICA')]);await Promise.all(next.map(order=>commerce.cancelOrder(order.id,order.userId!)));}
  });
  await t.test('consumed promotion history survives customer erasure without leaving customer identifiers',async t=>{
    const {commerce,promotions,alice,product,pool,auth}=await fixture(t);const p=await product();const coupon=await promotions.savePromotion(base,undefined,'bootstrap');await commerce.setCartItem(alice.id,p.id,1);const order=await commerce.checkout(alice.id,'promo-privacy',consent,undefined,'SYNTHETIC');await commerce.confirmPayment('promo-privacy-pay',order.id,order.totalAmount,'{}');
    const privacy=createPostgresPrivacyStore(pool);const request=await privacy.createPrivacyRequest({type:'deletion',userId:alice.id,phone:alice.phone!,message:'Synthetic erase'});await privacy.updatePrivacyRequest(request.id,'completed','',true);assert.equal(await auth.getCustomer(alice.id),null);assert.equal((await pool.query('SELECT user_id FROM promotion_redemptions WHERE order_id=$1',[order.id])).rows[0].user_id,null);assert.equal((await promotions.getPromotion(coupon.id)).consumedCount,1);assert.ok(!JSON.stringify((await pool.query('SELECT actor,details FROM promotion_audit')).rows).includes(alice.id));
  });
});
