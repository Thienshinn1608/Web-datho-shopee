import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { seedPostgresLegacyFixtures } from '../../scripts/qa/legacy-fixtures.mjs';
import { seedPostgresLiveSalesFixtures } from '../../scripts/qa/live-sales-fixtures.mjs';
import { createPostgresCommerceStore } from '../../lib/storage/postgres-commerce.ts';
import { createPostgresLegacyStore } from '../../lib/storage/postgres-legacy.ts';
import { createPostgresReconciliationStore } from '../../lib/storage/postgres-reconciliation.ts';
import { createPostgresPool, migratePostgres, postgresIdentifier } from '../../lib/storage/postgres.ts';

const target=process.env.TEST_POSTGRES_URL;
test('real PostgreSQL QA fixtures exercise quarantine and live-sales guards without API fakes',{
  skip:target?false:'Set TEST_POSTGRES_URL to an isolated local test database.',timeout:60000,
},async t=>{
  let url;try{url=new URL(target);}catch{throw new Error('Invalid isolated PostgreSQL fixture target.');}
  assert.ok(['localhost','127.0.0.1','::1'].includes(url.hostname.replace(/^\[|\]$/g,'')));
  assert.match(url.pathname,/(^|_|\/)(test|fixture)(_|$)/i);
  const schema='thienstore_test_'+randomUUID().replaceAll('-','');
  const pool=createPostgresPool({DATABASE_URL:target,NODE_ENV:'test',POSTGRES_SCHEMA:schema,POSTGRES_POOL_MAX:'4'});
  const previousSecret=process.env.SESSION_SECRET;
  const sessionSecret='synthetic-postgres-fixture-only-secret-2026';
  process.env.SESSION_SECRET=sessionSecret;
  t.after(async()=>{try{await pool.query('DROP SCHEMA IF EXISTS '+postgresIdentifier(schema)+' CASCADE');}finally{await pool.end();if(previousSecret===undefined)delete process.env.SESSION_SECRET;else process.env.SESSION_SECRET=previousSecret;}});
  await migratePostgres(pool,{schema});
  const fixtures=await seedPostgresLegacyFixtures(pool,{sessionSecret});
  assert.equal(process.env.SESSION_SECRET,sessionSecret);
  assert.equal((await pool.query('SELECT COUNT(*) AS total FROM requests')).rows[0].total,'8');
  const reconciliation=createPostgresReconciliationStore(pool);
  const legacy=createPostgresLegacyStore(pool,{salesConfiguration:()=>({paymentSandbox:'true'})});
  const warnings=await reconciliation.getLegacyReconciliations();
  assert.equal(warnings.length,3);
  for(const fixture of [fixtures.api,fixtures.orphan,fixtures.browser]){
    const warning=warnings.find(item=>item.voucher===fixture.voucher);
    assert.equal(warning.heldCount,2);
    assert.deepEqual(new Set(warning.candidates.map(item=>item.id)),new Set(fixture.candidateIds));
  }
  const quarantine=await reconciliation.getLegacyCredentialQuarantines();
  assert.equal(quarantine.length,2);
  assert.deepEqual(new Set(quarantine.map(item=>item.sourceId)),new Set(fixtures.credentialQuarantine.sourceIds));
  assert.ok(quarantine.every(item=>item.reason==='duplicate_identity'));
  assert.equal(JSON.stringify([warnings,quarantine]).includes('SYNTHETIC-HISTORICAL-DUPLICATE-ONLY'),false);
  await assert.rejects(legacy.addAccountInventory('phone_only',[{email:'synthetic-historical-duplicate@example.test',password:'SYNTHETIC-HISTORICAL-DUPLICATE-ONLY'}]),/đã|trùng|cũ|khóa/);
  const candidate=fixtures.api.candidateIds[0];
  await assert.rejects(legacy.confirmSePayPayment('synthetic-quarantined',candidate,20000,'{"synthetic":true}'),/đối soát/);
  assert.equal((await pool.query('SELECT COUNT(*) AS total FROM payment_transaction_registry')).rows[0].total,'0');
  assert.deepEqual(await reconciliation.reconcileLegacyVoucher(fixtures.api.voucher,[candidate],'Synthetic source receipts checked'),{voucher:'80',mappedCount:1,releasedCount:1});
  assert.equal(await legacy.confirmSePayPayment('synthetic-quarantined',candidate,20000,'{"synthetic":true}'),'confirmed');
  assert.equal(await legacy.confirmSePayPayment('synthetic-quarantined',candidate,20000,'{"synthetic":true}'),'duplicate');
  await assert.rejects(seedPostgresLegacyFixtures(pool,{sessionSecret}),/fresh schema/);
  assert.equal(process.env.SESSION_SECRET,sessionSecret);

  const sales=await seedPostgresLiveSalesFixtures(pool,{sessionSecret});
  assert.equal(sales.customerEmail,'sales-review@example.test');
  const liveCommerce=createPostgresCommerceStore(pool,{salesConfiguration:()=>({})});
  const liveLegacy=createPostgresLegacyStore(pool,{salesConfiguration:()=>({})});
  assert.equal(await liveCommerce.isOrderSaleApproved(sales.order.id),false);
  assert.equal(await liveLegacy.isRequestSaleApproved(sales.legacyOrder.id),false);
  await assert.rejects(liveCommerce.confirmPayment('synthetic-unapproved-payment',sales.order.id,sales.order.totalAmount,'{"synthetic":true}'),error=>error?.status===409);
  await assert.rejects(liveLegacy.confirmSePayPayment('synthetic-unapproved-legacy',sales.legacyOrder.id,sales.legacyOrder.totalAmount,'{"synthetic":true}'),error=>error?.status===409);
  assert.equal((await liveCommerce.getOrder(sales.order.id,sales.userId)).status,'pending_payment');
  assert.equal((await liveLegacy.getRequest(sales.legacyOrder.id)).paymentStatus,'pending');
  assert.equal((await pool.query('SELECT COUNT(*) AS total FROM commerce_deliveries')).rows[0].total,'0');
  assert.equal((await pool.query('SELECT COUNT(*) AS total FROM delivered_accounts')).rows[0].total,'0');
});
