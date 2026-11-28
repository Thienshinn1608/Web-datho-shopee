import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {allocatePostgresSandbox} from '../../scripts/qa/postgres-sandbox.mjs';
import {createPostgresLegacyStore} from '../../lib/storage/postgres-legacy.ts';
import {legacySalesFingerprint,LegacySalesPolicyError} from '../../lib/orders/sales-policy.ts';
import {defaultVoucherDefinitions,parseRequest,ValidationError} from '../../lib/orders/requests.ts';

const input={type:'order',accountPlan:'',productUrl:'https://shopee.vn/synthetic-fixture-i.123.456',productDetails:'Synthetic fixture',voucher:'120',warranty:false,quantity:1,name:'Synthetic buyer',phone:'0900000000',email:'buyer@example.test',address:'Synthetic address',note:''};
test('dynamic Shopee vouchers preserve pricing snapshots, stock, approvals and concurrent edits',{timeout:60000},async t=>{
  const sandbox=await allocatePostgresSandbox();const {pool}=sandbox;t.after(()=>sandbox.close());
  const previousSecret=process.env.SESSION_SECRET;process.env.SESSION_SECRET='dynamic-voucher-synthetic-test-secret-at-least-thirty-two-characters';t.after(()=>{if(previousSecret===undefined)delete process.env.SESSION_SECRET;else process.env.SESSION_SECRET=previousSecret;});
  const store=createPostgresLegacyStore(pool,{salesConfiguration:()=>({paymentSandbox:'true'})});
  await t.test('migration preserves the existing fee matrix and its approval fingerprint',async()=>{
    const catalog=await store.getVoucherInventory();assert.equal(catalog.length,5);
    assert.deepEqual(catalog.map(({voucher,serviceFee})=>({voucher,serviceFee})),defaultVoucherDefinitions);
    assert.equal(legacySalesFingerprint(undefined,catalog),legacySalesFingerprint());
    assert.ok(catalog.every(row=>row.version===1&&!row.deleted));
  });
  let first;
  await t.test('Admin adds a new code with its own price and quantity; duplicate create is rejected',async()=>{
    const rows=await store.setVoucherInventory('120',8,{serviceFee:31500,create:true});first=rows.find(row=>row.voucher==='120');
    assert.equal(first.serviceFee,31500);assert.equal(first.availableCount,8);assert.equal(first.version,1);
    await assert.rejects(store.setVoucherInventory('120',99,{serviceFee:1,create:true}),e=>e.status===409);
    await store.setVoucherInventory('SALE-X',3,{serviceFee:22000,create:true});
    assert.equal((await store.getVoucherInventory()).find(row=>row.voucher==='SALE-X').serviceFee,22000);
  });
  let order;const key=randomUUID();
  await t.test('new orders use database prices, fixed warranty and existing quantity rules',async()=>{
    const catalog=(await store.getVoucherInventory()).filter(row=>!row.deleted);
    assert.throws(()=>parseRequest(input),ValidationError);assert.equal(parseRequest(input,catalog).voucher,'120');
    order=await store.createRequest({...input,warranty:true,quantity:3,feeAmount:1},undefined,'fixture',key);
    assert.equal(order.feeAmount,36500);assert.equal(order.quantity,3);
    assert.equal(order.salesReviewFingerprint,legacySalesFingerprint(undefined,catalog));
    assert.equal((await store.getVoucherInventory()).find(row=>row.voucher==='120').reservedCount,1);
    const alphanumeric=await store.createRequest({...input,voucher:'SALE-X'});assert.equal(alphanumeric.feeAmount,22000);
  });
  await t.test('price changes affect new orders while history and retry keep the original amount',async()=>{
    const rows=await store.setVoucherInventory('120',10,{serviceFee:42000,expectedVersion:first.version});const changed=rows.find(row=>row.voucher==='120');
    assert.equal(changed.version,2);assert.equal(changed.reservedCount,1);assert.equal(changed.availableCount,9);
    assert.equal((await store.getRequest(order.id)).feeAmount,36500);
    const retry=await store.createRequest({...input,warranty:true,quantity:3,feeAmount:99},undefined,'fixture',key);
    assert.equal(retry.id,order.id);assert.equal(retry.feeAmount,36500);
    const next=await store.createRequest({...input,warranty:true});assert.equal(next.feeAmount,47000);
    await assert.rejects(store.setVoucherInventory('120',10,{serviceFee:40000,expectedVersion:first.version}),e=>e.status===409);
    await assert.rejects(store.setVoucherInventory('120',0,{serviceFee:42000}));
    await assert.rejects(store.deleteVoucherInventory('120',10,changed.version),e=>e.status===409);
  });
  await t.test('invalid code/price/stock and missing fees cannot create offers',async()=>{
    for(const code of ['bad code','lowercase','DROP;TABLE','<script>','X'.repeat(33),''])await assert.rejects(store.setVoucherInventory(code,1,{serviceFee:20000,create:true}));
    for(const fee of [0,-1,1.5,NaN,1e9])await assert.rejects(store.setVoucherInventory('BAD',1,{serviceFee:fee,create:true}));
    for(const quantity of [-1,1.5,100001])await assert.rejects(store.setVoucherInventory('BAD',quantity,{serviceFee:20000,create:true}));
    await assert.rejects(store.setVoucherInventory('NOFEE',1));
    await assert.rejects(store.createRequest({...input,voucher:'UNKNOWN'}),ValidationError);
  });
  await t.test('removal retains configuration/history, prevents new orders and supports explicit restoration',async()=>{
    let rows=await store.setVoucherInventory('180',4,{serviceFee:51000,create:true});const row=rows.find(item=>item.voucher==='180');
    await assert.rejects(store.deleteVoucherInventory('180',4,row.version+1),e=>e.status===409);
    rows=await store.deleteVoucherInventory('180',4,row.version);assert.ok(rows.find(item=>item.voucher==='180').deleted);
    await assert.rejects(store.createRequest({...input,voucher:'180'}),e=>e.message==='Mã voucher đã ngừng sử dụng. Vui lòng chọn mã khác.');
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM voucher_inventory WHERE voucher='180'")).rows[0].n,1);
    rows=await store.setVoucherInventory('180',6,{serviceFee:52000,create:true,expectedVersion:row.version+1});
    assert.equal(rows.find(item=>item.voucher==='180').availableCount,6);assert.equal((await store.createRequest({...input,voucher:'180'})).feeAmount,52000);
  });
  await t.test('concurrent creates and stale edits cannot overwrite another Admin configuration',async()=>{
    const creates=await Promise.allSettled([store.setVoucherInventory('240',2,{serviceFee:60000,create:true}),store.setVoucherInventory('240',9,{serviceFee:70000,create:true})]);
    assert.equal(creates.filter(result=>result.status==='fulfilled').length,1);
    const current=(await store.getVoucherInventory()).find(row=>row.voucher==='240');
    const edits=await Promise.allSettled([store.setVoucherInventory('240',5,{serviceFee:80000,expectedVersion:current.version}),store.setVoucherInventory('240',6,{serviceFee:90000,expectedVersion:current.version})]);
    assert.equal(edits.filter(result=>result.status==='fulfilled').length,1);
  });
  await t.test('live approval stays closed when the actual database fee matrix changes',async()=>{
    let approved=legacySalesFingerprint();const live=createPostgresLegacyStore(pool,{salesConfiguration:()=>({paymentSandbox:'false',approvedSalesFingerprint:approved})});
    await assert.rejects(live.createRequest({...input,voucher:'40'}),LegacySalesPolicyError);
    approved=legacySalesFingerprint(undefined,(await store.getVoucherInventory()).filter(row=>!row.deleted));
    const saved=await live.createRequest({...input,voucher:'40'});assert.equal(saved.feeAmount,20000);assert.equal(saved.salesReviewFingerprint,approved);
    const current=(await store.getVoucherInventory()).find(row=>row.voucher==='40');await store.setVoucherInventory('40',8,{serviceFee:23000,expectedVersion:current.version});
    await assert.rejects(live.createRequest({...input,voucher:'40'}),LegacySalesPolicyError);
    assert.equal((await live.getRequest(saved.id)).feeAmount,20000);
  });
});
