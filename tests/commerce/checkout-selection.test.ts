import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createStore } from '../../lib/storage/db.ts';
import { privacyNoticeVersion } from '../../lib/privacy/privacy.ts';
import { commerceTermsVersion } from '../../lib/commerce/policies.ts';
import { CommerceError } from '../../lib/commerce/types.ts';
import { Worker } from 'node:worker_threads';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.PAYMENT_SANDBOX = 'true';
process.env.SESSION_SECRET = 'checkout-selection-fixture-secret-more-than-32-characters';
const consent = JSON.stringify({privacy:privacyNoticeVersion,terms:commerceTermsVersion});
function fixture(t: TestContext) {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close()); const store = createStore(db);
  const a = store.createCustomer('Synthetic A','0900000000','synthetic-hash');
  const b = store.createCustomer('Synthetic B','0900000001','synthetic-hash');
  const product = (slug:string) => {
    const p = store.commerce.saveProduct({slug,name:'Synthetic ' + slug,description:'Test only',kind:'digital',fulfillment:'instant',price:25000,durationDays:0,warrantyDays:7,active:true});
    store.commerce.addInventory(p.id,[slug+'-one',slug+'-two',slug+'-three']); return p;
  };
  const first = product('selection-first'); const second = product('selection-second');
  store.commerce.setCartItem(a.id,first.id,2); store.commerce.setCartItem(a.id,second.id,1);
  return {db,store,a,b,first,second};
}
function rejects(callback:()=>unknown,status:number) { assert.throws(callback,error => error instanceof CommerceError && error.status===status); }

test('partial checkout recomputes prices and leaves unselected cart and stock intact', t => {
  const {db,store,a,first,second} = fixture(t);
  store.commerce.saveProduct({...first,price:27000},first.id);
  const order = store.commerce.checkout(a.id,'selection-key',consent,[first.id]);
  assert.equal(order.totalAmount,54000); assert.equal(order.items.length,1);
  assert.equal(order.items[0].unitPrice,27000); assert.equal(order.items[0].quantity,2);
  assert.deepEqual(store.commerce.getCart(a.id).items.map(item => item.productId),[second.id]);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM commerce_inventory WHERE productId=? AND status='reserved'").get(first.id)!.n,2);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM commerce_inventory WHERE productId=? AND status='available'").get(second.id)!.n,3);
  // Retry succeeds even though the selected lines were removed and other lines remain.
  assert.equal(store.commerce.checkout(a.id,'selection-key',consent,[first.id]).id,order.id);
  assert.equal(store.commerce.listOrders(a.id).length,1);
});

test('checkout validates selection membership and cannot use another customer cart', t => {
  const {db,store,a,b,first,second} = fixture(t);
  for (const invalid of [null,[],[first.id,first.id],'all',Array(51).fill(first.id),[1],[first.id,'unknown']]) {
    assert.throws(() => store.commerce.checkout(a.id,'invalid-selection-key',consent,invalid),CommerceError);
  }
  rejects(() => store.commerce.checkout(b.id,'other-owner-key',consent,[first.id]),409);
  rejects(() => store.commerce.checkout(a.id,'sql-payload-key',consent,[String.fromCharCode(39)+' OR 1=1 --']),409);
  assert.equal(store.commerce.getCart(a.id).items.length,2);
  assert.equal(store.commerce.getCart(b.id).items.length,0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM commerce_orders').get()!.n,0);
  assert.equal(store.commerce.getProduct(first.id)!.availableCount,3);
  assert.equal(store.commerce.getProduct(second.id)!.availableCount,3);
});

test('idempotency binds canonical selection and rejects changed mode, lines or quantities', t => {
  const {store,a,first,second} = fixture(t);
  const order = store.commerce.checkout(a.id,'stable-selection-key',consent,[second.id,first.id]);
  assert.equal(store.commerce.checkout(a.id,'stable-selection-key',consent,[first.id,second.id]).id,order.id);
  rejects(() => store.commerce.checkout(a.id,'stable-selection-key',consent,[first.id]),409);
  rejects(() => store.commerce.checkout(a.id,'stable-selection-key',consent),409);
  store.commerce.setCartItem(a.id,first.id,1);
  rejects(() => store.commerce.checkout(a.id,'stable-selection-key',consent,[first.id,second.id]),409);
  assert.equal(store.commerce.getCart(a.id).items[0].quantity,1);
  assert.equal(store.commerce.listOrders(a.id).length,1);
});

test('partial checkout rollback preserves all lines and reservations on stock failure', t => {
  const {db,store,a,b,first,second} = fixture(t);
  store.commerce.setCartItem(b.id,second.id,3);
  store.commerce.checkout(b.id,'other-buyer-key',consent);
  rejects(() => store.commerce.checkout(a.id,'failed-selection-key',consent,[first.id,second.id]),409);
  assert.equal(store.commerce.getCart(a.id).items.length,2);
  assert.equal(store.commerce.listOrders(a.id).length,0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM commerce_inventory WHERE productId=? AND status='reserved'").get(first.id)!.n,0);
  // An unavailable unselected product must not block purchasing another line.
  const order = store.commerce.checkout(a.id,'valid-selection-key',consent,[first.id]);
  assert.equal(order.items.length,1); assert.equal(store.commerce.getCart(a.id).items[0].productId,second.id);
});

test('version4 selection migration preserves historical full-cart idempotency', t => {
  const {db,store,a} = fixture(t);
  const old = store.commerce.checkout(a.id,'historical-full-key',consent);
  db.exec('ALTER TABLE commerce_orders DROP COLUMN checkoutSelection; DELETE FROM commerce_schema_migrations WHERE version=4');
  const reopened = createStore(db);
  assert.equal(reopened.commerce.checkout(a.id,'historical-full-key',consent).id,old.id);
  assert.equal(db.prepare('SELECT checkoutSelection FROM commerce_orders WHERE id=?').get(old.id)!.checkoutSelection,'all');
  assert.equal(db.prepare('SELECT MAX(version) AS version FROM commerce_schema_migrations').get()!.version,4);
});

test('two concurrent selected checkouts cannot reserve the same inventory', async () => {
  const directory = mkdtempSync(join(tmpdir(),'thienstore-selection-race-'));
  const path = join(directory,'fixture.sqlite');
  const db = new DatabaseSync(path);
  try {
    const store = createStore(db);
    const a = store.createCustomer('Synthetic A','0900000000','synthetic');
    const b = store.createCustomer('Synthetic B','0900000001','synthetic');
    const p = store.commerce.saveProduct({slug:'selection-race',name:'Synthetic race',description:'Test',kind:'digital',fulfillment:'instant',price:25000,durationDays:0,warrantyDays:7,active:true});
    store.commerce.addInventory(p.id,['synthetic-race-unit']);
    store.commerce.setCartItem(a.id,p.id,1); store.commerce.setCartItem(b.id,p.id,1);
    const runWorker = (userId:string) => new Promise<{ok:boolean;status?:number}>((yes,no) => {
      const worker = new Worker(new URL('./checkout-worker.ts',import.meta.url),{workerData:{path,userId,consent,secret:process.env.SESSION_SECRET,productIds:[p.id],now:Date.now()}});
      let result:{ok:boolean;status?:number}|undefined;
      worker.once('message',value => {result=value;}); worker.once('error',no);
      worker.once('exit',code => code===0 && result ? yes(result) : no(new Error('Checkout worker failed')));
    });
    const results = await Promise.all([runWorker(a.id),runWorker(b.id)]);
    assert.equal(results.filter(result => result.ok).length,1);
    assert.equal(results.find(result => !result.ok)?.status,409);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM commerce_orders').get()!.n,1);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM commerce_inventory WHERE status='reserved'").get()!.n,1);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM commerce_cart_items').get()!.n,1);
  } finally {db.close();rmSync(directory,{recursive:true,force:true});}
});
