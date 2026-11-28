import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createStore } from '../../lib/storage/db.ts';
import { privacyNoticeVersion } from '../../lib/privacy/privacy.ts';
import { commerceTermsVersion } from '../../lib/commerce/policies.ts';

process.env.SESSION_SECRET = 'admin-customer-fixture-secret-more-than-32-characters';
process.env.PAYMENT_SANDBOX = 'true';
function fixture(t: TestContext) {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  const store = createStore(db);
  return {db,store};
}
const input = {type:'order' as const,quantity:1,name:'Synthetic',phone:'0900000000',email:'',address:'Fixture',note:'PRIVATE-NOTE',productUrl:'https://shopee.vn/test',productDetails:'',voucher:'40',warranty:false};
const consent = JSON.stringify({privacy:privacyNoticeVersion,terms:commerceTermsVersion});

test('admin customer listing handles empty data and returns only the safe DTO', t => {
  const {store} = fixture(t);
  assert.deepEqual(store.listAdminCustomers({},1,12).summary,{customers:0,withOrders:0,activeSubscriptions:0,totalPaid:0});
  const customer = store.createCustomer('Synthetic','0900000000','PRIVATE-PASSWORD-HASH');
  const result = store.listAdminCustomers({},1,12);
  assert.equal(result.items[0].id,customer.id);
  assert.equal(result.items[0].orderCount,0);
  assert.equal(result.items[0].lastOrderAt,null);
  assert.deepEqual(Object.keys(result.items[0]).sort(),['id','name','email','phone','createdAt','orderCount','paidAmount','activeSubscriptionCount','lastOrderAt'].sort());
  assert.doesNotMatch(JSON.stringify(result),/PRIVATE-PASSWORD|privacyConsent|encrypted|deliveries/);
});

test('customer filters use literal bound search and bounded stable pagination', t => {
  const {db,store} = fixture(t);
  const first = store.createCustomer('Exact %_ fixture','0900000000','private');
  db.prepare('UPDATE users SET email=? WHERE id=?').run('owner@example.test',first.id);
  store.createRequest(input,first.id);
  for (let n=1;n<62;n++) store.createCustomer('Synthetic ' + n,'09' + String(n).padStart(8,'0'),'private');
  assert.equal(store.listAdminCustomers({query:'%_'}).total,1);
  assert.equal(store.listAdminCustomers({query: String.fromCharCode(39) + ' OR 1=1 --'}).total,0);
  assert.equal(store.listAdminCustomers({contact:'email'}).total,1);
  assert.equal(store.listAdminCustomers({orders:'with'}).items[0].id,first.id);
  assert.equal(store.listAdminCustomers({orders:'without'}).total,61);
  assert.equal(store.listAdminCustomers({id:first.id}).total,1);
  const firstPage = store.listAdminCustomers({},1,500);
  const lastPage = store.listAdminCustomers({},999,500);
  assert.equal(firstPage.items.length,50); assert.equal(lastPage.items.length,12);
  assert.equal(lastPage.page,2); assert.equal(lastPage.pageCount,2);
  assert.equal(new Set([...firstPage.items,...lastPage.items].map(item => item.id)).size,62);
  assert.equal(store.listAdminCustomers({id:'missing'}).total,0);
  // Summary is global, while the list honors the active filters.
  assert.equal(store.listAdminCustomers({query:'owner@example.test'}).summary.customers,62);
});

test('customer aggregates combine order domains without multiplying refunds or subscriptions', t => {
  const {db,store} = fixture(t);
  const a = store.createCustomer('Buyer A','0900000000','PRIVATE-HASH');
  const b = store.createCustomer('Buyer B','0900000001','PRIVATE-HASH');
  const paid = store.createRequest(input,a.id);
  store.updateRequest(paid.id,'processing','PRIVATE-INTERNAL-NOTE','confirmed');
  store.createRequest(input,a.id);
  const other = store.createRequest({...input,phone:b.phone!},b.id); store.updateRequest(other.id,'processing','','confirmed');
  let claim = store.legacySupport.createClaim(a.id,paid.id,{kind:'refund',reason:'Synthetic refund fixture'});
  claim = store.legacySupport.resolveClaim(claim.id,{action:'approve_refund',note:'Synthetic approval',amount:paid.feeAmount,expectedVersion:claim.version});
  claim = store.legacySupport.recordRefund(claim.id,{reference:'synthetic-refund-a',amount:3000,expectedVersion:claim.version});
  store.legacySupport.recordRefund(claim.id,{reference:'synthetic-refund-b',amount:2000,expectedVersion:claim.version});
  const product = store.commerce.saveProduct({slug:'customer-fixture',name:'Synthetic plan',description:'Test only',kind:'subscription',fulfillment:'instant',price:25000,durationDays:30,warrantyDays:14,active:true});
  store.commerce.addInventory(product.id,['synthetic-credential-one','synthetic-credential-two']);
  store.commerce.setCartItem(a.id,product.id,1);
  const order = store.commerce.checkout(a.id,'admin-customer-key',consent);
  assert.equal(store.commerce.confirmPayment('customer-fixture-payment',order.id,25000,'{}'),'confirmed');
  const active = store.commerce.listSubscriptions(a.id)[0];
  // Cancellation stops renewal; access remains active through its paid end date.
  store.commerce.cancelSubscription(active.id,a.id);
  const result = store.listAdminCustomers({id:a.id});
  assert.equal(result.items[0].orderCount,3);
  assert.equal(result.items[0].paidAmount,40000);
  assert.equal(result.items[0].activeSubscriptionCount,1);
  assert.equal(result.summary.withOrders,2); assert.equal(result.summary.totalPaid,60000);
  db.prepare('UPDATE commerce_subscriptions SET endsAt=? WHERE id=?').run('2000-01-01T00:00:00.000Z',active.id);
  assert.equal(store.listAdminCustomers({id:a.id}).items[0].activeSubscriptionCount,0);
  assert.doesNotMatch(JSON.stringify(result),/PRIVATE-|synthetic-credential/);
});
