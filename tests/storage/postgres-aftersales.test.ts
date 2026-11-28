import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test, { type TestContext } from 'node:test';
import { hashCustomerPassword } from '../../lib/auth/customer-auth.ts';
import type { RequestInput } from '../../lib/orders/requests.ts';
import { LegacySupportError } from '../../lib/orders/support.ts';
import { InventoryUnavailableError } from '../../lib/storage/errors.ts';
import { createPostgresAuthStore } from '../../lib/storage/postgres-auth.ts';
import { createPostgresLegacyStore } from '../../lib/storage/postgres-legacy.ts';
import { createPostgresPrivacyStore } from '../../lib/storage/postgres-privacy.ts';
import { createPostgresReconciliationStore } from '../../lib/storage/postgres-reconciliation.ts';
import { createPostgresLegacySupportStore } from '../../lib/storage/postgres-support.ts';
import { createPostgresPool, migratePostgres, postgresIdentifier, readPostgresMigrations } from '../../lib/storage/postgres.ts';

const target = process.env.TEST_POSTGRES_URL;
process.env.SESSION_SECRET = 'postgres-aftersales-synthetic-fixture-secret-2026';
const input: RequestInput = { type: 'order',productUrl: 'https://shopee.vn/synthetic-fixture',productDetails: 'Synthetic detail',voucher: '40',warranty: true,quantity: 1,name: 'Synthetic',phone: '0900000000',email: 'synthetic@example.test',address: 'Synthetic address',note: 'Synthetic private note' };
async function fixture(t: TestContext, throughFive = false) {
  let url: URL;
  try { url = new URL(target!); } catch { throw new Error('Invalid isolated PostgreSQL test target.'); }
  assert.ok(['localhost','127.0.0.1','::1'].includes(url.hostname.replace(/^\[|\]$/g,'')),'Test database must use loopback.');
  assert.match(url.pathname,/(^|_|\/)(test|fixture)(_|$)/i,'Database must explicitly be named test/fixture.');
  const schema = 'thienstore_test_' + randomUUID().replaceAll('-','');
  const pool = createPostgresPool({ DATABASE_URL: target!,NODE_ENV: 'test',POSTGRES_SCHEMA: schema,POSTGRES_POOL_MAX: '8' });
  t.after(async () => { try { await pool.query('DROP SCHEMA IF EXISTS ' + postgresIdentifier(schema) + ' CASCADE'); } finally { await pool.end(); } });
  await migratePostgres(pool,{ schema,...(throughFive ? { migrations: (await readPostgresMigrations()).slice(0,5) } : {}) });
  const at = Date.parse('2026-11-19T00:00:00Z'); const clock = () => at;
  const legacy = createPostgresLegacyStore(pool,{ clock,salesConfiguration: () => ({ paymentSandbox: 'true' }) });
  const auth = createPostgresAuthStore(pool); const support = createPostgresLegacySupportStore(pool,{ clock });
  const privacy = createPostgresPrivacyStore(pool,{ clock }); const reconciliation = createPostgresReconciliationStore(pool,{ clock });
  const hash = hashCustomerPassword('Synthetic-test-pass123!');
  const owner = await auth.createCustomer('Synthetic Owner','0900000000',hash);
  const other = await auth.createCustomer('Synthetic Other','0900000001',hash);
  return { pool,schema,legacy,auth,support,privacy,reconciliation,owner,other,at };
}
async function commerceClaim(pool: ReturnType<typeof createPostgresPool>, userId: string) {
  const product = randomUUID(); const order = randomUUID(); const item = randomUUID(); const claim = randomUUID();
  await pool.query("INSERT INTO commerce_products(id,slug,name,description,kind,fulfillment,price,duration_days,warranty_days) VALUES($1::uuid,$1::uuid::text,'Synthetic','','digital','manual',25000,0,7)",[product]);
  await pool.query("INSERT INTO commerce_orders(id,user_id,total_amount,transfer_code,status,payment_status,idempotency_key,fingerprint,consent_version,expires_at) VALUES($1::uuid,$2,25000,$1::uuid::text,'fulfilled','confirmed',$1::uuid::text,'fixture','fixture',clock_timestamp())",[order,userId]);
  await pool.query("INSERT INTO commerce_order_items(id,order_id,product_id,product_name,kind,fulfillment,quantity,unit_price,total_amount,duration_days,warranty_days) VALUES($1,$2,$3,'Synthetic','digital','manual',1,25000,25000,0,7)",[item,order,product]);
  await pool.query("INSERT INTO commerce_claims(id,user_id,order_id,item_id,kind,reason,status,approved_amount) VALUES($1,$2,$3,$4,'refund','Synthetic reason','refund_approved',25000)",[claim,userId,order,item]);
  return { claim,order,item,product };
}

test('real PostgreSQL aftersales, privacy and historical reconciliation', {
  skip: target ? false : 'Set TEST_POSTGRES_URL to an isolated local test database for real aftersales tests.',timeout: 60_000,
}, async t => {
  await t.test('support checks owner, paid warranty eligibility and one active claim under concurrency', async t => {
    const { legacy,support,owner,other } = await fixture(t);
    const request = await legacy.createRequest(input,owner.id);
    await assert.rejects(support.createClaim(other.id,request.id,{ kind: 'refund',reason: 'Synthetic reason' }),error => error instanceof LegacySupportError && error.status === 404);
    await assert.rejects(support.createClaim(owner.id,request.id,{ kind: 'refund',reason: 'Synthetic reason' }),LegacySupportError);
    await legacy.updateRequest(request.id,'processing','','confirmed');
    await assert.rejects(support.createClaim(owner.id,request.id,{ kind: 'warranty',reason: 'Synthetic reason' }),LegacySupportError);
    await legacy.updateRequest(request.id,'completed','');
    const results = await Promise.allSettled([support.createClaim(owner.id,request.id,{ kind: 'warranty',reason: 'Synthetic warranty issue' }),support.createClaim(owner.id,request.id,{ kind: 'warranty',reason: 'Synthetic warranty issue' })]);
    assert.equal(results.filter(result => result.status === 'fulfilled').length,1);
    assert.equal((await support.listClaims(undefined,other.id)).length,0);
    const claim = (await support.listClaims(request.id))[0];
    await assert.rejects(support.resolveClaim(claim.id,{ action: 'approve_refund',amount: 5000,note: '',expectedVersion: 1 }),LegacySupportError);
    assert.equal((await support.resolveClaim(claim.id,{ action: 'resolve',note: 'Reviewed manually',expectedVersion: 1 })).status,'resolved');
    assert.equal(await support.hasActiveClaims(request.id),false);
  });

  await t.test('refund approval, concurrent replay and cumulative limits preserve one ledger amount', async t => {
    const { legacy,support,owner,pool } = await fixture(t);
    const request = await legacy.createRequest(input,owner.id); await legacy.updateRequest(request.id,'completed','','confirmed');
    const claim = await support.createClaim(owner.id,request.id,{ kind: 'refund',reason: 'Synthetic partial refund' });
    await assert.rejects(support.resolveClaim(claim.id,{ action: 'approve_refund',amount: request.feeAmount + 1,note: '',expectedVersion: 1 }),LegacySupportError);
    const approved = await support.resolveClaim(claim.id,{ action: 'approve_refund',amount: 5000,note: '',expectedVersion: 1 });
    await assert.rejects(support.resolveClaim(claim.id,{ action: 'reject',note: '',expectedVersion: 1 }),LegacySupportError);
    const refund = { reference: 'synthetic-one-refund',amount: 5000,expectedVersion: approved.version };
    const results = await Promise.all([support.recordRefund(claim.id,refund),support.recordRefund(claim.id,refund)]);
    assert.equal(results[0].refundedAmount,5000); assert.equal(results[1].refundedAmount,5000);
    assert.equal((await pool.query('SELECT count(*)::integer AS count FROM legacy_support_refunds')).rows[0].count,1);
    const next = await support.createClaim(owner.id,request.id,{ kind: 'refund',reason: 'Synthetic remaining refund' });
    await assert.rejects(support.resolveClaim(next.id,{ action: 'approve_refund',amount: request.feeAmount,note: '',expectedVersion: 1 }),LegacySupportError);
    await support.resolveClaim(next.id,{ action: 'approve_refund',amount: request.feeAmount - 5000,note: '',expectedVersion: 1 });
    await assert.rejects(support.recordRefund(next.id,{ ...refund,expectedVersion: 2 }),LegacySupportError);
    const modern = await commerceClaim(pool,owner.id);
    await assert.rejects(pool.query("INSERT INTO refund_reference_registry(reference,domain,commerce_claim_id) VALUES($1,'commerce',$2)",[refund.reference,modern.claim]),error => (error as { code?: string }).code === '23505');
    await assert.rejects(pool.query('INSERT INTO commerce_refunds(id,claim_id,reference,amount) VALUES($1,$2,$3,5000)',[randomUUID(),modern.claim,refund.reference]),error => (error as { code?: string }).code === '23503');
    assert.ok(await support.hasFulfillmentHold(request.id)); assert.ok(await support.hasRecordedRefund(request.id));
  });

  await t.test('full undelivered refund cancels order and releases only its voucher hold once', async t => {
    const { legacy,support,owner } = await fixture(t); await legacy.setVoucherInventory('40',2);
    const request = await legacy.createRequest(input,owner.id); await legacy.updateRequest(request.id,'processing','','confirmed');
    const sibling = await legacy.createRequest(input,owner.id);
    const claim = await support.createClaim(owner.id,request.id,{ kind: 'refund',reason: 'Synthetic undelivered refund' });
    await assert.rejects(support.resolveClaim(claim.id,{ action: 'approve_refund',amount: 5000,note: '',expectedVersion: 1 }),LegacySupportError);
    await support.resolveClaim(claim.id,{ action: 'approve_refund',amount: request.feeAmount,note: '',expectedVersion: 1 });
    await assert.rejects(legacy.updateRequest(request.id,'completed',''),/hoàn/);
    const refund = { reference: 'synthetic-full-refund',amount: request.feeAmount,expectedVersion: 2 };
    await support.recordRefund(claim.id,refund); await support.recordRefund(claim.id,refund);
    assert.equal((await legacy.getRequest(request.id))?.status,'cancelled');
    assert.equal((await legacy.getRequest(request.id))?.paymentStatus,'confirmed');
    assert.equal((await legacy.getRequest(sibling.id))?.status,'new');
    const stock = (await legacy.getVoucherInventory()).find(row => row.voucher === '40')!;
    assert.equal(stock.stockCount,2); assert.equal(stock.reservedCount,1);
    await assert.rejects(support.createClaim(owner.id,request.id,{ kind: 'refund',reason: 'Synthetic repeated full refund' }),LegacySupportError);
  });

  await t.test('manual credential exposure is retired on full refund and never recycled', async t => {
    const { legacy,support,owner,pool } = await fixture(t);
    const credential = { email: 'refund-stock@example.test',password: 'Synthetic-credential' };
    await legacy.addAccountInventory('phone_only',[credential]);
    const request = await legacy.createRequest({ ...input,type: 'account',accountPlan: 'phone_only',voucher: '',address: '' },owner.id);
    await legacy.updateRequest(request.id,'processing','','confirmed'); await legacy.saveDeliveredAccounts(request.id,[credential]);
    const claim = await support.createClaim(owner.id,request.id,{ kind: 'refund',reason: 'Synthetic exposed refund' });
    await support.resolveClaim(claim.id,{ action: 'approve_refund',amount: request.feeAmount,note: '',expectedVersion: 1 });
    await support.recordRefund(claim.id,{ reference: 'synthetic-exposed-refund',amount: request.feeAmount,expectedVersion: 2 });
    assert.equal((await pool.query('SELECT status FROM account_inventory')).rows[0].status,'retired');
    assert.equal(await legacy.getDeliveredAccounts(request.id),null);
    await assert.rejects(legacy.addAccountInventory('phone_only',[credential]),InventoryUnavailableError);
  });

  await t.test('account erasure removes sold secrets and mixed scopes, retains ledger and other customers', async t => {
    const { legacy,privacy,auth,owner,other,pool } = await fixture(t);
    const credential = { email: 'erase-stock@example.test',password: 'Synthetic-private-credential' };
    await legacy.addAccountInventory('phone_only',[credential]);
    const request = await legacy.createRequest({ ...input,type: 'account',accountPlan: 'phone_only',voucher: '',address: '' },owner.id,'synthetic-v1',randomUUID());
    await legacy.confirmSePayPayment('synthetic-erased-payment',request.id,request.feeAmount,JSON.stringify({ private: 'SYNTHETIC-CUSTOMER' }));
    const unrelated = await legacy.createRequest({ ...input,phone: other.phone! },other.id); await legacy.updateRequest(unrelated.id,'completed','','confirmed');
    const guest = await legacy.createRequest(input); await legacy.updateRequest(guest.id,'completed','','confirmed');
    const scoped = await privacy.createPrivacyRequest({ type: 'access',requestId: request.id,phone: owner.phone!,message: 'SYNTHETIC-SCOPED-TEXT' });
    const otherScoped = await privacy.createPrivacyRequest({ type: 'access',requestId: unrelated.id,phone: other.phone!,message: 'SYNTHETIC-KEEP-TEXT' });
    const deletion = await privacy.createPrivacyRequest({ type: 'deletion',userId: owner.id,phone: owner.phone!,message: 'Synthetic deletion request' });
    const ledger = (await pool.query('SELECT transaction_id,request_id,amount,created_at FROM sepay_transactions')).rows;
    await privacy.updatePrivacyRequest(deletion.id,'completed','Reviewed erasure',true);
    assert.equal(await auth.getCustomer(owner.id),null); assert.ok(await auth.getCustomer(other.id));
    for (const id of [scoped.id,deletion.id]) {
      const row = (await privacy.getPrivacyRequest(id))!;
      assert.equal(row.userId,null); assert.equal(row.requestId,null); assert.equal(row.phone,''); assert.equal(row.message,'');
    }
    assert.deepEqual(await privacy.getPrivacyRequest(otherScoped.id),otherScoped);
    assert.equal((await legacy.getRequest(request.id))?.phone,''); assert.equal((await legacy.getRequest(guest.id))?.phone,guest.phone);
    const unit = (await pool.query('SELECT status,encrypted,payload_digest FROM account_inventory')).rows[0];
    assert.equal(unit.status,'retired'); assert.equal(unit.encrypted,''); assert.match(unit.payload_digest,/^[a-f0-9]{64}$/);
    assert.equal(await legacy.getDeliveredAccounts(request.id),null);
    assert.deepEqual((await pool.query('SELECT transaction_id,request_id,amount,created_at FROM sepay_transactions')).rows,ledger);
    assert.deepEqual((await pool.query('SELECT payload FROM sepay_transactions')).rows[0].payload,{});
    await assert.rejects(legacy.addAccountInventory('phone_only',[credential]),InventoryUnavailableError);
  });

  await t.test('privacy erasure rejects active obligations, enforces scope proof and rolls back a late failure', async t => {
    const { legacy,privacy,owner,other,pool,auth } = await fixture(t);
    const request = await legacy.createRequest(input,owner.id);
    await assert.rejects(privacy.createPrivacyRequest({ type: 'deletion',userId: other.id,requestId: request.id,phone: owner.phone!,message: '' }));
    await assert.rejects(privacy.createPrivacyRequest({ type: 'deletion',requestId: request.id,phone: '0900000009',message: '' }));
    const deletion = await privacy.createPrivacyRequest({ type: 'deletion',userId: owner.id,phone: owner.phone!,message: 'Synthetic erase' });
    await assert.rejects(privacy.updatePrivacyRequest(deletion.id,'completed','',true),/đang xử lý/);
    await assert.rejects(privacy.updatePrivacyRequest(deletion.id,'completed','',false),/ẩn danh/);
    await legacy.updateRequest(request.id,'cancelled','');
    const before = await legacy.getRequest(request.id);
    await pool.query("CREATE FUNCTION synthetic_deny_erase() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Synthetic erase failure'; END $$; CREATE TRIGGER synthetic_erase_failure BEFORE DELETE ON users FOR EACH ROW EXECUTE FUNCTION synthetic_deny_erase()");
    await assert.rejects(privacy.updatePrivacyRequest(deletion.id,'completed','',true),/Synthetic erase failure/);
    assert.deepEqual(await legacy.getRequest(request.id),before); assert.deepEqual(await privacy.getPrivacyRequest(deletion.id),deletion);
    assert.ok(await auth.getCustomer(owner.id));
  });

  await t.test('request-only erasure preserves siblings and account scopes', async t => {
    const { legacy,privacy,owner,auth } = await fixture(t);
    const first = await legacy.createRequest(input,owner.id); const sibling = await legacy.createRequest(input,owner.id);
    await legacy.updateRequest(first.id,'cancelled',''); await legacy.updateRequest(sibling.id,'cancelled','');
    const account = await privacy.createPrivacyRequest({ type: 'access',userId: owner.id,phone: owner.phone!,message: 'Keep account request' });
    const scoped = await privacy.createPrivacyRequest({ type: 'correction',requestId: first.id,phone: owner.phone!,message: 'Remove scoped text' });
    const deletion = await privacy.createPrivacyRequest({ type: 'deletion',requestId: first.id,phone: owner.phone!,message: '' });
    await privacy.updatePrivacyRequest(deletion.id,'completed','',true);
    assert.equal((await legacy.getRequest(first.id))?.name,''); assert.equal((await legacy.getRequest(sibling.id))?.name,sibling.name);
    assert.equal((await privacy.getPrivacyRequest(scoped.id))?.message,''); assert.deepEqual(await privacy.getPrivacyRequest(account.id),account);
    assert.ok(await auth.getCustomer(owner.id));
  });

  await t.test('reconciliation maps explicit owners, preserves exact holds and is idempotent under concurrency', async t => {
    const { legacy,reconciliation,pool,at } = await fixture(t);
    const candidates = await Promise.all([legacy.createRequest(input),legacy.createRequest(input)]);
    await pool.query("UPDATE voucher_inventory SET tracked=true,stock_count=4,reserved_count=3 WHERE voucher='40'");
    await pool.query("INSERT INTO legacy_voucher_quarantines(voucher,held_count) VALUES('40',3)");
    for (const candidate of candidates) await pool.query("INSERT INTO legacy_voucher_candidates(request_id,voucher) VALUES($1,'40')",[candidate.id]);
    const exact = await legacy.createRequest(input);
    assert.equal((await reconciliation.getLegacyReconciliations())[0].candidates.length,2);
    await assert.rejects(legacy.confirmSePayPayment('quarantined-payment',candidates[0].id,candidates[0].feeAmount,'{}'),InventoryUnavailableError);
    await assert.rejects(reconciliation.reconcileLegacyVoucher('40',[exact.id],'Synthetic review'),InventoryUnavailableError);
    const results = await Promise.all([reconciliation.reconcileLegacyVoucher('40',[candidates[0].id],'Synthetic reviewed proof'),reconciliation.reconcileLegacyVoucher('40',[candidates[0].id],'Synthetic reviewed proof')]);
    assert.deepEqual(results[0],{ voucher: '40',mappedCount: 1,releasedCount: 2 }); assert.deepEqual(results[0],results[1]);
    assert.deepEqual(await reconciliation.getLegacyReconciliations(),[]);
    assert.equal((await legacy.getVoucherInventory())[0].reservedCount,2);
    assert.equal((await pool.query('SELECT expires_at FROM request_reservations WHERE request_id=$1',[candidates[0].id])).rows[0].expires_at.getTime(),at + 30 * 60_000);
    assert.equal((await pool.query('SELECT count(*)::integer AS count FROM legacy_voucher_reconciliation_audit')).rows[0].count,1);
    await assert.rejects(reconciliation.reconcileLegacyVoucher('40',[],'Synthetic changed proof'),InventoryUnavailableError);
    await assert.rejects(pool.query("UPDATE legacy_voucher_reconciliation_audit SET reason='tampered'"),error => (error as { code?: string }).code === '55000');
  });

  await t.test('reconciliation audit failure rolls back every mapped hold and stock release', async t => {
    const { legacy,reconciliation,pool } = await fixture(t);
    const request = await legacy.createRequest(input);
    await pool.query("UPDATE voucher_inventory SET tracked=true,stock_count=2,reserved_count=2 WHERE voucher='40'");
    await pool.query("INSERT INTO legacy_voucher_quarantines(voucher,held_count) VALUES('40',2)");
    await pool.query("INSERT INTO legacy_voucher_candidates(request_id,voucher) VALUES($1,'40')",[request.id]);
    await pool.query("CREATE FUNCTION synthetic_deny_reconcile() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Synthetic reconcile failure'; END $$; CREATE TRIGGER synthetic_reconcile_failure BEFORE INSERT ON legacy_voucher_reconciliation_audit FOR EACH ROW EXECUTE FUNCTION synthetic_deny_reconcile()");
    await assert.rejects(reconciliation.reconcileLegacyVoucher('40',[request.id],'Synthetic reviewed proof'),/Synthetic reconcile failure/);
    assert.equal((await reconciliation.getLegacyReconciliations()).length,1);
    assert.equal((await legacy.getVoucherInventory())[0].reservedCount,2);
    assert.equal((await pool.query('SELECT count(*)::integer AS count FROM request_reservations')).rows[0].count,0);
  });

  await t.test('support creation racing account erasure preserves one valid outcome without lock inversion', async t => {
    const { legacy,support,auth,privacy } = await fixture(t);
    const hash = hashCustomerPassword('Synthetic-test-pass123!');
    for (let index = 0; index < 8; index++) {
      const user = await auth.createCustomer('Synthetic Privacy Race','090000001' + index,hash);
      const request = await legacy.createRequest({ ...input,phone: user.phone! },user.id); await legacy.updateRequest(request.id,'completed','','confirmed');
      const ticket = await privacy.createPrivacyRequest({ type: 'deletion',userId: user.id,phone: user.phone!,message: 'Synthetic concurrent erase' });
      const [claim,erasure] = await Promise.allSettled([support.createClaim(user.id,request.id,{ kind: 'refund',reason: 'Synthetic concurrent support' }),privacy.updatePrivacyRequest(ticket.id,'completed','',true)]);
      assert.equal([claim,erasure].filter(result => result.status === 'fulfilled').length,1);
      if (claim.status === 'fulfilled') {
        assert.equal(erasure.status,'rejected');
        if (erasure.status === 'rejected') assert.match(String(erasure.reason),/Chưa thể xóa/);
        assert.ok(await auth.getCustomer(user.id)); assert.equal((await support.listClaims(request.id)).length,1);
      } else {
        assert.ok(claim.reason instanceof LegacySupportError && claim.reason.status === 404);
        assert.equal(await auth.getCustomer(user.id),null); assert.equal((await legacy.getRequest(request.id))?.userId,null);
        assert.deepEqual(await support.listClaims(request.id),[]);
      }
    }
  });

  await t.test('refund registry migration rejects ambiguous historical cross-domain references atomically', async t => {
    const { legacy,support,owner,pool,schema } = await fixture(t,true);
    // Historical rows predate the current repository's payment-code registry.
    const request = { id: randomUUID() };
    await pool.query("INSERT INTO requests(id,type,voucher,quantity,name,phone,status,user_id,fee_amount,payment_status) VALUES($1,'order','40',1,'Synthetic','0900000000','completed',$2,20000,'confirmed')",[request.id,owner.id]);
    const claim = await support.createClaim(owner.id,request.id,{ kind: 'refund',reason: 'Synthetic historical refund' });
    const modern = await commerceClaim(pool,owner.id); const reference = 'synthetic-historical-conflict';
    await pool.query('INSERT INTO legacy_support_refunds(id,claim_id,request_id,reference,amount) VALUES($1,$2,$3,$4,5000)',[randomUUID(),claim.id,request.id,reference]);
    await pool.query('INSERT INTO commerce_refunds(id,claim_id,reference,amount) VALUES($1,$2,$3,5000)',[randomUUID(),modern.claim,reference]);
    await assert.rejects(migratePostgres(pool,{ schema }),/reconcile the conflicting references/);
    assert.equal((await pool.query('SELECT max(version) AS version FROM schema_migrations')).rows[0].version,5);
    assert.equal((await pool.query("SELECT to_regclass('refund_reference_registry') AS registry")).rows[0].registry,null);
    assert.equal((await pool.query('SELECT count(*)::integer AS count FROM legacy_support_refunds')).rows[0].count,1);
  });
});
