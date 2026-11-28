import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import test,{type TestContext} from 'node:test';
import {hashCustomerPassword} from '../../lib/auth/customer-auth.ts';
import {NotificationError,validateAnnouncement,type AnnouncementInput} from '../../lib/notifications/types.ts';
import {readAdminNotifications,readCustomerNotifications,mutateAdminNotifications,mutateCustomerNotifications} from '../../lib/notifications/api.ts';
import {notificationWorkerOptions} from '../../lib/notifications/worker.ts';
import {createPostgresNotificationStore} from '../../lib/storage/postgres-notifications.ts';
import {createPostgresAuthStore} from '../../lib/storage/postgres-auth.ts';
import {createPostgresStaffStore} from '../../lib/storage/postgres-operational.ts';
import {createPostgresTicketStore} from '../../lib/storage/postgres-tickets.ts';
import {createPostgresLegacyStore} from '../../lib/storage/postgres-legacy.ts';
import {createPostgresCommerceStore} from '../../lib/storage/postgres-commerce.ts';
import {commerceTermsVersion} from '../../lib/commerce/policies.ts';
import {privacyNoticeVersion} from '../../lib/privacy/privacy.ts';
import {createPostgresPool,migratePostgres,postgresIdentifier} from '../../lib/storage/postgres.ts';

const target=process.env.TEST_POSTGRES_URL;
const input=():AnnouncementInput=>({requestKey:randomUUID(),title:'Synthetic account notice',body:'Synthetic test notice only.',target:'notifications',audience:'all',targetUserId:null});
const code=(expected:number)=>(error:unknown)=>error instanceof NotificationError&&error.status===expected;
process.env.SESSION_SECRET='synthetic-notification-fixture-secret-2026';
async function fixture(t:TestContext){
  const url=new URL(target!);assert.ok(['localhost','127.0.0.1','[::1]'].includes(url.hostname));assert.match(url.pathname,/(test|fixture)/i);
  const schema='thienstore_test_'+randomUUID().replaceAll('-','');
  const pool=createPostgresPool({DATABASE_URL:target!,NODE_ENV:'test',POSTGRES_SCHEMA:schema,POSTGRES_POOL_MAX:'8'});
  t.after(async()=>{try{await pool.query('DROP SCHEMA IF EXISTS '+postgresIdentifier(schema)+' CASCADE');}finally{await pool.end();}});
  await migratePostgres(pool,{schema});const auth=createPostgresAuthStore(pool);
  const hash=hashCustomerPassword('Synthetic-notification-pass123!');
  const alice=await auth.createCustomer('Synthetic Alice','0900000000',hash);const bob=await auth.createCustomer('Synthetic Bob','0900000001',hash);
  const store=createPostgresNotificationStore(pool);
  async function queue(userId=alice.id,event=randomUUID()) {await pool.query("SELECT queue_customer_notification($1,'support',$2,$3,'support','Synthetic safe heading','Synthetic safe notification body.','support')",[userId,randomUUID(),event]);}
  return {pool,store,auth,alice,bob,queue,staff:createPostgresStaffStore(pool),tickets:createPostgresTicketStore(pool)};
}

test('notification validation bounds plaintext, targets and disabled worker configuration',()=>{
  const value=input();assert.deepEqual(validateAnnouncement(value),value);
  for(const invalid of [null,{...value,title:'tiny'},{...value,body:'x'.repeat(2001)},{...value,target:'https://evil.test'},{...value,audience:'everyone'},{...value,audience:'single',targetUserId:null},{...value,title:'bad'+String.fromCharCode(0)+'text'},{...value,title:'Hidden'+String.fromCharCode(0x202e)+'text'}])assert.throws(()=>validateAnnouncement(invalid),NotificationError);
  assert.deepEqual(notificationWorkerOptions({}),{enabled:false,batchSize:25,emailEnabled:false});
  assert.equal(notificationWorkerOptions({NOTIFICATION_WORKER_ENABLED:'true',NOTIFICATION_BATCH_SIZE:'100'}).batchSize,100);
  for(const invalid of [{NOTIFICATION_WORKER_ENABLED:'yes'},{NOTIFICATION_BATCH_SIZE:'0'},{NOTIFICATION_BATCH_SIZE:'101'}])assert.throws(()=>notificationWorkerOptions(invalid));
  const result=spawnSync(process.execPath,['--experimental-strip-types','scripts/notification-worker.mjs'],{cwd:process.cwd(),env:{...process.env,NOTIFICATION_WORKER_ENABLED:'false',DATABASE_URL:'invalid'},encoding:'utf8'});
  assert.equal(result.status,0);assert.deepEqual(JSON.parse(result.stdout.trim()),{enabled:false,emailEnabled:false});
});
test('real PostgreSQL persisted notifications and durable in-app delivery',{skip:!target?'Set TEST_POSTGRES_URL for isolated PostgreSQL tests.':false,timeout:180000},async t=>{
  await t.test('owner-only list/read, bounded filters and all-read snapshot exclude later arrivals',async t=>{
    const {store,pool,alice,bob,queue}=await fixture(t);await queue();await queue(bob.id);await store.processOutbox();
    const before=await readCustomerNotifications(store,alice.id,new URLSearchParams());assert.equal(before.total,1);assert.equal(before.unread,1);assert.equal((await store.listCustomerNotifications(bob.id)).total,1);
    const bobItem=(await store.listCustomerNotifications(bob.id)).items[0];
    await assert.rejects(store.markRead(alice.id,[before.items[0].id,bobItem.id]),code(404));assert.equal((await store.listCustomerNotifications(alice.id)).unread,1);
    await queue();await store.processOutbox();await mutateCustomerNotifications(store,alice.id,{action:'readAll',before:before.snapshotAt});
    const after=await store.listCustomerNotifications(alice.id);assert.equal(after.total,2);assert.equal(after.unread,1);assert.equal((await store.listCustomerNotifications(bob.id)).unread,1);
    await store.markRead(alice.id,after.items.filter(item=>!item.readAt).map(item=>item.id));assert.equal((await store.listCustomerNotifications(alice.id,{read:'read'})).total,2);
    assert.equal((await store.listCustomerNotifications(alice.id,{search:"' OR 1=1 --"})).total,0);assert.equal((await store.listCustomerNotifications(alice.id,{search:'%_'})).total,0);
    await assert.rejects(store.listCustomerNotifications(alice.id,{kind:'injected' as 'order'}),code(400));await assert.rejects(store.listCustomerNotifications(alice.id,{read:'injected' as 'all'}),code(400));
    await assert.rejects(store.markRead(alice.id,[before.items[0].id,before.items[0].id]),code(400));await assert.rejects(store.markAllRead(alice.id,'2999-01-01T00:00:00.000Z'),code(400));
    assert.throws(()=>readCustomerNotifications(store,alice.id,new URLSearchParams({page:'-1'})),NotificationError);assert.throws(()=>mutateCustomerNotifications(store,alice.id,{action:'delete'}),NotificationError);
    assert.ok(!JSON.stringify(after).includes('source_id'));assert.equal((await pool.query('SELECT count(*)::integer AS count FROM customer_notifications')).rows[0].count,3);
  });
  await t.test('concurrent workers deliver each source exactly once; no payload appears in delivery metadata',async t=>{
    const {store,pool,alice}=await fixture(t);const source=randomUUID();
    for(let index=0;index<45;index++)await pool.query("SELECT queue_customer_notification($1,'support',$2,$3,'support','Synthetic safe heading','Synthetic safe body.','support')",[alice.id,source,String(index)]);
    await pool.query("SELECT queue_customer_notification($1,'support',$2,'0','support','Synthetic safe heading','Duplicate source is ignored.','support')",[alice.id,source]);
    const results=await Promise.all([store.processOutbox(25),store.processOutbox(25),store.processOutbox(25)]);assert.equal(results.reduce((sum,row)=>sum+row.delivered,0),45);
    assert.equal((await pool.query('SELECT count(*)::integer AS count FROM customer_notifications')).rows[0].count,45);assert.equal((await store.processOutbox()).claimed,0);
    assert.equal((await store.listCustomerNotifications(alice.id,{},2,20)).items.length,20);assert.equal((await store.listCustomerNotifications(alice.id,{},99,20)).page,3);
    const rows=(await pool.query('SELECT state,attempts,lease_token,error_code FROM notification_outbox')).rows;assert.ok(rows.every(row=>row.state==='delivered'&&row.attempts===1&&!row.lease_token&&!row.error_code));
  });
  await t.test('failed delivery persists safe retries, capped attempts and lease recovery',async t=>{
    const {store,pool,queue}=await fixture(t);await queue();
    await pool.query("CREATE FUNCTION synthetic_notification_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'SYNTHETIC-SECRET-DO-NOT-LOG'; END $$; CREATE TRIGGER synthetic_notification_failure BEFORE INSERT ON customer_notifications FOR EACH ROW EXECUTE FUNCTION synthetic_notification_failure()");
    for(let attempt=1;attempt<=5;attempt++){const result=await store.processOutbox();assert.equal(result.failed,1);const row=(await pool.query('SELECT * FROM notification_outbox')).rows[0];assert.equal(row.attempts,attempt);assert.equal(row.error_code,'delivery_failed');assert.equal(row.lease_token,null);await pool.query("UPDATE notification_outbox SET next_attempt_at=clock_timestamp()-interval '1 second'");}
    assert.equal((await store.processOutbox()).claimed,0);assert.equal((await pool.query('SELECT count(*)::integer AS count FROM customer_notifications')).rows[0].count,0);
    await pool.query('DROP TRIGGER synthetic_notification_failure ON customer_notifications');await queue();
    await pool.query("UPDATE notification_outbox SET state='leased',attempts=1,lease_token=$1,leased_until=clock_timestamp()-interval '1 second' WHERE attempts=0",[randomUUID()]);
    assert.equal((await store.processOutbox()).delivered,1);
    await queue();await pool.query("UPDATE notification_outbox SET state='leased',attempts=5,lease_token=$1,leased_until=clock_timestamp()-interval '1 second' WHERE attempts=0",[randomUUID()]);
    assert.equal((await store.processOutbox()).claimed,0);assert.equal((await pool.query("SELECT count(*)::integer AS count FROM notification_outbox WHERE state='leased'")).rows[0].count,0);
  });
  await t.test('a stale worker token cannot deliver or overwrite a replacement lease',async t=>{
    const {store,pool,alice,queue}=await fixture(t);await queue();const blocker=await pool.connect();
    try{
      await blocker.query('BEGIN');await blocker.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[alice.id]);
      const job=store.processOutbox(1);let leased=false;
      for(let attempt=0;attempt<100;attempt++){const row=(await pool.query('SELECT state FROM notification_outbox')).rows[0];if(row?.state==='leased'){leased=true;break;}await new Promise(resolve=>setTimeout(resolve,5));}
      assert.equal(leased,true);const newer=randomUUID();await pool.query("UPDATE notification_outbox SET lease_token=$1,attempts=2,leased_until=clock_timestamp()+interval '60 seconds' WHERE state='leased'",[newer]);
      await blocker.query('COMMIT');const result=await job;assert.equal(result.delivered,0);assert.equal(result.cancelled,1);
      const row=(await pool.query('SELECT state,lease_token FROM notification_outbox')).rows[0];assert.equal(row.state,'leased');assert.equal(row.lease_token,newer);assert.equal((await store.listCustomerNotifications(alice.id)).total,0);
      await pool.query("UPDATE notification_outbox SET leased_until=clock_timestamp()-interval '1 second'");assert.equal((await store.processOutbox()).delivered,1);assert.equal((await store.listCustomerNotifications(alice.id)).total,1);
    }finally{await blocker.query('ROLLBACK').catch(()=>{});blocker.release();}
  });
  await t.test('announcements require explicit publish, preserve idempotency/version and archive only undelivered rows',async t=>{
    const {store,pool,alice,bob}=await fixture(t);const original=input();const first=await store.saveAnnouncement(original,'bootstrap');const retry=await store.saveAnnouncement(original,'bootstrap');assert.equal(first.id,retry.id);assert.equal((await store.listAnnouncements()).total,1);
    await assert.rejects(store.saveAnnouncement({...original,title:'Conflicting retry'},'bootstrap'),code(409));await assert.rejects(store.publishAnnouncement(first.id,1,'','bootstrap'),code(400));
    const edits=await Promise.allSettled(['First notice title','Second notice title'].map(title=>store.saveAnnouncement({...original,title},'bootstrap',first.id,1)));assert.equal(edits.filter(result=>result.status==='fulfilled').length,1);
    const current=await store.getAnnouncement(first.id);assert.equal(current.version,2);await assert.rejects(store.publishAnnouncement(first.id,1,'PUBLISH','bootstrap'),code(409));
    const published=await store.publishAnnouncement(first.id,2,'PUBLISH','bootstrap');assert.equal(published.recipientCount,2);assert.equal(published.pending,2);assert.equal((await store.listCustomerNotifications(alice.id)).total,0);
    await assert.rejects(store.publishAnnouncement(first.id,3,'PUBLISH','bootstrap'),code(409));await assert.rejects(store.saveAnnouncement(original,'bootstrap',first.id,3),code(409));
    assert.equal((await store.processOutbox(1)).delivered,1);const archived=await store.archiveAnnouncement(first.id,3,'bootstrap');assert.equal(archived.delivered,1);assert.equal(archived.cancelled,1);assert.equal(archived.status,'archived');assert.equal((await store.processOutbox()).claimed,0);
    assert.equal((await store.listCustomerNotifications(alice.id)).total+(await store.listCustomerNotifications(bob.id)).total,1);
    const listed=await readAdminNotifications(store,new URLSearchParams({status:'archived'}));assert.equal(listed.total,1);assert.equal(listed.audit.length,4);assert.equal(listed.emailEnabled,false);
    await assert.rejects(pool.query('UPDATE notification_audit SET actor=$1',['tamper']),/append-only/);await assert.rejects(pool.query('DELETE FROM notification_announcements WHERE id=$1',[first.id]));
  });
  await t.test('single-recipient notice is plaintext and customer erasure cascades all payload records',async t=>{
    const {store,pool,alice,bob}=await fixture(t);const value={...input(),audience:'single' as const,targetUserId:alice.id,body:'<img src=x onerror=alert(1)> Synthetic plaintext'};
    const draft=await store.saveAnnouncement(value,'bootstrap');await store.publishAnnouncement(draft.id,1,'PUBLISH','bootstrap');await store.processOutbox();
    assert.equal((await store.listCustomerNotifications(alice.id)).items[0].body,value.body);assert.equal((await store.listCustomerNotifications(bob.id)).total,0);
    await pool.query('DELETE FROM users WHERE id=$1',[alice.id]);assert.equal((await pool.query('SELECT count(*)::integer AS count FROM customer_notifications')).rows[0].count,0);assert.equal((await pool.query('SELECT count(*)::integer AS count FROM notification_outbox')).rows[0].count,0);
    assert.equal((await store.getAnnouncement(draft.id)).targetUserId,null);
    await assert.rejects(store.saveAnnouncement({...input(),audience:'single',targetUserId:alice.id},'bootstrap'),code(404));
  });
  await t.test('staff permission is rechecked and disabled roles cannot write or dispatch',async t=>{
    const {store,staff}=await fixture(t);let role=await staff.saveRole({name:'Synthetic notifications editor',description:'',permissions:['notifications.read','notifications.write']},undefined,'bootstrap');
    const person=await staff.saveStaff({username:'synthetic.notice',name:'Synthetic editor',email:'notice@example.test',roleId:role.id,status:'active',password:'Synthetic-Staff!123'},undefined,'bootstrap');
    const draft=await store.saveAnnouncement(input(),person.id);assert.equal(draft.createdBy,person.id);
    role=await staff.saveRole({name:role.name,description:'',permissions:['notifications.read'],expectedVersion:role.version},role.id,'bootstrap');
    await assert.rejects(store.publishAnnouncement(draft.id,1,'PUBLISH',person.id),code(403));await assert.rejects(store.archiveAnnouncement(draft.id,1,person.id),code(403));await assert.rejects(store.dispatchOutbox(person.id,'DISPATCH'),code(403));
    assert.throws(()=>mutateAdminNotifications(store,{action:'archive',id:draft.id,expectedVersion:1},'bootstrap'),NotificationError);assert.throws(()=>store.dispatchOutbox('bootstrap',''),NotificationError);
    await assert.rejects(store.listAnnouncements({status:'invalid' as 'draft'}),code(400));assert.throws(()=>readAdminNotifications(store,new URLSearchParams({pageSize:'-1'})),NotificationError);
  });
  await t.test('support events are transactional and never copy customer text or internal staff notes',async t=>{
    const {store,pool,tickets,alice}=await fixture(t);const ticket=await tickets.createTicket(alice.id,{subject:'SYNTHETIC-PRIVATE-SUBJECT',body:'SYNTHETIC-PRIVATE-CUSTOMER-TEXT'});
    await tickets.replyAsAdmin(ticket.id,{body:'SYNTHETIC-INTERNAL-STAFF-NOTE',internal:true,expectedVersion:1},'bootstrap');
    assert.equal((await pool.query('SELECT count(*)::integer AS count FROM notification_outbox')).rows[0].count,1);
    await tickets.replyAsAdmin(ticket.id,{body:'SYNTHETIC-PUBLIC-BUT-PRIVATE-THREAD',internal:false,expectedVersion:2},'bootstrap');
    const rows=(await pool.query('SELECT source_kind,title,body FROM notification_outbox')).rows;assert.ok(rows.some(row=>row.source_kind==='support_reply'));assert.ok(!JSON.stringify(rows).includes('SYNTHETIC-'));
    const count=rows.length;await pool.query("CREATE FUNCTION synthetic_notification_ticket_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Synthetic rollback'; END $$; CREATE TRIGGER synthetic_notification_ticket_failure BEFORE INSERT ON support_ticket_audit FOR EACH ROW EXECUTE FUNCTION synthetic_notification_ticket_failure()");
    await assert.rejects(tickets.createTicket(alice.id,{subject:'Synthetic rollback request',body:'Never persisted private body'}),/Synthetic rollback/);assert.equal((await pool.query('SELECT count(*)::integer AS count FROM notification_outbox')).rows[0].count,count);
    await store.processOutbox();assert.ok((await store.listCustomerNotifications(alice.id)).items.every(item=>item.kind==='support'));
  });
  await t.test('actual legacy payment and shipment changes produce distinct safe notifications',async t=>{
    const {store,pool,alice}=await fixture(t);const legacy=createPostgresLegacyStore(pool,{salesConfiguration:()=>({paymentSandbox:'true'})});
    const order=await legacy.createRequest({type:'order',productUrl:'https://shopee.vn/synthetic-i.123.456',productDetails:'SYNTHETIC-PRIVATE-PRODUCT',voucher:'40',warranty:false,quantity:1,name:'Synthetic customer',phone:'0900000000',email:'synthetic@example.test',address:'SYNTHETIC-PRIVATE-ADDRESS',note:''},alice.id);
    await legacy.updateRequest(order.id,'new','SYNTHETIC-PRIVATE-NOTE','confirmed');
    let rows=(await pool.query('SELECT kind,source_kind,title,body FROM notification_outbox')).rows;assert.equal(rows.filter(row=>row.kind==='payment').length,1);assert.equal(rows.filter(row=>row.source_kind==='shipment').length,0);
    await legacy.updateShipment(order.id,{status:'preparing',carrier:'',trackingNumber:'',expectedVersion:0});
    await legacy.updateShipment(order.id,{status:'shipped',carrier:'Synthetic carrier',trackingNumber:'SYNTHETIC-PRIVATE-TRACKING',expectedVersion:1});
    rows=(await pool.query('SELECT kind,source_kind,title,body FROM notification_outbox')).rows;assert.equal(rows.filter(row=>row.kind==='payment').length,1);assert.equal(rows.filter(row=>row.source_kind==='shipment').length,2);assert.ok(!JSON.stringify(rows).includes('SYNTHETIC-'));
    await store.processOutbox();assert.equal((await store.listCustomerNotifications(alice.id,{kind:'payment'})).total,1);
  });
  await t.test('commerce payment, subscription and claim changes queue from real lifecycle without credentials',async t=>{
    const {pool,alice}=await fixture(t);const commerce=createPostgresCommerceStore(pool,{salesConfiguration:()=>({paymentSandbox:'true'})});
    const product=await commerce.saveProduct({slug:'synthetic-subscription',name:'Synthetic subscription',description:'Synthetic fixture',kind:'subscription',fulfillment:'instant',price:25000,durationDays:30,warrantyDays:14,active:true});
    await commerce.addInventory(product.id,['SYNTHETIC-PRIVATE-CREDENTIAL']);await commerce.setCartItem(alice.id,product.id,1);
    const order=await commerce.checkout(alice.id,'synthetic-notification-order',JSON.stringify({privacy:privacyNoticeVersion,terms:commerceTermsVersion}));
    await commerce.confirmPayment('synthetic-notification-payment',order.id,order.totalAmount,'{}');
    const subscriptions=await commerce.listSubscriptions(alice.id);assert.equal(subscriptions.length,1);
    await commerce.cancelSubscription(subscriptions[0].id,alice.id);await commerce.createClaim(alice.id,order.id,{itemId:order.items[0].id,kind:'warranty',reason:'SYNTHETIC-PRIVATE-CLAIM-REASON'});
    const rows=(await pool.query('SELECT kind,title,body FROM notification_outbox')).rows;for(const kind of ['order','payment','subscription','claim'])assert.ok(rows.some(row=>row.kind===kind));assert.ok(!JSON.stringify(rows).includes('SYNTHETIC-'));
  });
});
