import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import {
  createCustomerSession, customerSessionMatchesPassword, hashCustomerPassword,
  hashEmailOtp, hashPasswordResetOtp,
} from '../../lib/auth/customer-auth.ts';
import { EmailVerificationError, RegistrationCooldownError } from '../../lib/storage/errors.ts';
import { createPostgresAuthStore } from '../../lib/storage/postgres-auth.ts';
import { createPostgresPool, migratePostgres, postgresIdentifier } from '../../lib/storage/postgres.ts';

const target = process.env.TEST_POSTGRES_URL;
process.env.SESSION_SECRET = 'postgres-auth-synthetic-fixture-session-secret';

test('real PostgreSQL customer/auth domain preserves OTP and session security', {
  skip: target ? false : 'Set TEST_POSTGRES_URL to an isolated local test database for real auth tests.',
  timeout: 60_000,
}, async t => {
  let url: URL;
  try { url = new URL(target!); } catch { throw new Error('Invalid isolated PostgreSQL test target.'); }
  assert.ok(['localhost','127.0.0.1','::1'].includes(url.hostname.replace(/^\[|\]$/g,'')),'Test database must use loopback.');
  assert.match(url.pathname,/(^|_|\/)(test|fixture)(_|$)/i,'Database must explicitly be named test/fixture.');
  const schema = 'thienstore_test_' + randomUUID().replaceAll('-','');
  const pool = createPostgresPool({ DATABASE_URL: target!,NODE_ENV: 'test',POSTGRES_SCHEMA: schema,POSTGRES_POOL_MAX: '6' });
  t.after(async () => {
    try { await pool.query('DROP SCHEMA IF EXISTS ' + postgresIdentifier(schema) + ' CASCADE'); }
    finally { await pool.end(); }
  });
  await migratePostgres(pool,{ schema });
  const store = createPostgresAuthStore(pool);
  const now = Date.parse('2026-11-19T00:00:00Z');
  const originalHash = hashCustomerPassword('Fixture-original-123!');
  const nextHash = hashCustomerPassword('Fixture-new-456!');
  const registration = { name: 'Synthetic Customer',passwordHash: originalHash,privacyConsentVersion: 'synthetic-v1' };
  async function registered(email: string) {
    const otpHash = hashEmailOtp(email,'123456');
    await store.startEmailRegistration({ email,otpHash,...registration },now);
    return store.completeEmailRegistration(email,otpHash,now + 1000);
  }

  await t.test('phone customer create/read validates identifiers and retains compatibility shape', async () => {
    const user = await store.createCustomer('Synthetic Phone','0900000000',originalHash,'synthetic-v1');
    assert.equal(user.email,''); assert.equal(user.phone,'0900000000');
    assert.equal((await store.getCustomer(user.id))?.id,user.id);
    assert.equal((await store.getCustomerByPhone(user.phone!))?.id,user.id);
    assert.equal(await store.getCustomer('invalid-uuid'),null);
    assert.equal(await store.getCustomerByPhone("' OR 1=1 --"),null);
    assert.ok(user.createdAt.endsWith('Z')); assert.ok(user.privacyConsentedAt.endsWith('Z'));
    await assert.rejects(store.createCustomer('Duplicate','0900000000',originalHash),error => (error as { code?: string }).code === '23505');
  });

  for (const kind of ['registration','reset'] as const) await t.test(kind + ' first-send and resend cooldowns are atomic across connections', async () => {
    const email = kind + '-resend@example.test';
    const otpHash = kind === 'registration' ? hashEmailOtp(email,'123456') : hashPasswordResetOtp(email,'123456');
    const send = () => kind === 'registration' ? store.startEmailOtp({ email,otpHash },now) : store.startPasswordReset({ email,otpHash },now);
    const attempts = await Promise.allSettled([send(),send()]);
    assert.equal(attempts.filter(result => result.status === 'fulfilled').length,1);
    const rejected = attempts.find(result => result.status === 'rejected') as PromiseRejectedResult;
    assert.ok(rejected.reason instanceof RegistrationCooldownError);
    const table = kind === 'registration' ? 'pending_registrations' : 'password_resets';
    const row = (await pool.query('SELECT expires_at,last_sent_at,attempts FROM ' + table + ' WHERE email=$1',[email])).rows[0];
    assert.equal(row.expires_at.getTime() - row.last_sent_at.getTime(),10 * 60_000);
    assert.equal(row.attempts,0);
  });

  await t.test('registration OTP is consumed once by concurrent verification requests', async () => {
    const email = 'registration-race@example.test'; const otpHash = hashEmailOtp(email,'123456');
    await store.startEmailOtp({ email,otpHash },now);
    const results = await Promise.allSettled([
      store.completeEmailRegistration(email,otpHash,now + 1000,registration),
      store.completeEmailRegistration(email,otpHash,now + 1000,registration),
    ]);
    assert.equal(results.filter(result => result.status === 'fulfilled').length,1);
    assert.ok((results.find(result => result.status === 'rejected') as PromiseRejectedResult).reason instanceof EmailVerificationError);
    assert.equal((await pool.query('SELECT count(*)::integer AS count FROM users WHERE email=$1',[email])).rows[0].count,1);
    assert.equal((await pool.query('SELECT count(*)::integer AS count FROM pending_registrations WHERE email=$1',[email])).rows[0].count,0);
    assert.equal((await store.getCustomerByEmail('  REGISTRATION-RACE@example.test  '))?.email,email);
  });

  for (const kind of ['registration','reset'] as const) await t.test(kind + ' invalid attempt counts commit and five wrong attempts revoke the code', async () => {
    const email = kind + '-attempts@example.test';
    if (kind === 'reset') await registered(email);
    const correct = kind === 'registration' ? hashEmailOtp(email,'123456') : hashPasswordResetOtp(email,'123456');
    const wrong = kind === 'registration' ? hashEmailOtp(email,'000000') : hashPasswordResetOtp(email,'000000');
    if (kind === 'registration') await store.startEmailOtp({ email,otpHash: correct },now + 2000);
    else await store.startPasswordReset({ email,otpHash: correct },now + 2000);
    const complete = (hash: string) => kind === 'registration' ? store.completeEmailRegistration(email,hash,now + 3000,registration) : store.completePasswordReset(email,hash,nextHash,now + 3000);
    const attempts = await Promise.allSettled(Array.from({ length: 4 },() => complete(wrong)));
    assert.equal(attempts.filter(result => result.status === 'rejected').length,4);
    const table = kind === 'registration' ? 'pending_registrations' : 'password_resets';
    assert.equal((await pool.query('SELECT attempts FROM ' + table + ' WHERE email=$1',[email])).rows[0].attempts,4);
    await assert.rejects(complete('malformed-not-a-digest'),EmailVerificationError);
    assert.equal((await pool.query('SELECT count(*)::integer AS count FROM ' + table + ' WHERE email=$1',[email])).rows[0].count,0);
    await assert.rejects(complete(correct),EmailVerificationError);
  });

  await t.test('OTP expires exactly at ten minutes and cannot be replayed afterwards', async () => {
    const email = 'expired@example.test'; const otpHash = hashEmailOtp(email,'123456');
    await store.startEmailOtp({ email,otpHash },now);
    await assert.rejects(store.completeEmailRegistration(email,otpHash,now + 600_000,registration),EmailVerificationError);
    assert.equal((await pool.query('SELECT count(*)::integer AS count FROM pending_registrations WHERE email=$1',[email])).rows[0].count,0);
  });

  await t.test('unverified details cannot replace the details accompanying OTP proof', async () => {
    const email = 'details@example.test'; const otpHash = hashEmailOtp(email,'123456');
    await store.startEmailOtp({ email,otpHash },now);
    const attacker = { name: 'Unverified Synthetic Details',passwordHash: nextHash,privacyConsentVersion: 'synthetic-v1' };
    await assert.rejects(store.completeEmailRegistration(email,hashEmailOtp(email,'000000'),now + 1000,attacker),EmailVerificationError);
    assert.equal((await pool.query('SELECT password_hash FROM pending_registrations WHERE email=$1',[email])).rows[0].password_hash,'');
    await store.updatePendingEmailRegistration({ email,...attacker });
    const user = await store.completeEmailRegistration(email,otpHash,now + 2000,registration);
    assert.equal(user.name,registration.name); assert.equal(user.passwordHash,originalHash);
  });

  await t.test('delayed delivery cancellation cannot delete a newly resent OTP', async () => {
    const email = 'cancel@example.test'; const first = hashEmailOtp(email,'123456'); const second = hashEmailOtp(email,'654321');
    await store.startEmailOtp({ email,otpHash: first },now);
    await store.startEmailOtp({ email,otpHash: second },now + 60_000);
    await store.cancelEmailRegistration(email,first);
    assert.equal((await pool.query('SELECT otp_hash FROM pending_registrations WHERE email=$1',[email])).rows[0].otp_hash,second);
    await store.completeEmailRegistration(email,second,now + 61_000,registration);
  });

  await t.test('password reset races consume one code and revoke old credential-bound sessions', async () => {
    const email = 'reset-race@example.test'; const user = await registered(email);
    const oldToken = createCustomerSession(user.id,now + 1000,user.passwordHash);
    const otpHash = hashPasswordResetOtp(email,'654321');
    await store.startPasswordReset({ email,otpHash },now + 2000);
    const results = await Promise.allSettled([
      store.completePasswordReset(email,otpHash,nextHash,now + 3000),
      store.completePasswordReset(email,otpHash,nextHash,now + 3000),
    ]);
    assert.equal(results.filter(result => result.status === 'fulfilled').length,1);
    const current = (await store.getCustomer(user.id))!;
    assert.equal(current.passwordHash,nextHash);
    assert.equal(customerSessionMatchesPassword(oldToken,current.passwordHash,now + 4000),false);
    assert.equal(customerSessionMatchesPassword(createCustomerSession(user.id,now + 4000,current.passwordHash),current.passwordHash,now + 4001),true);
    await assert.rejects(store.completePasswordReset(email,otpHash,originalHash,now + 5000),EmailVerificationError);
  });

  await t.test('Admin projection aggregates orders/refunds and never exposes password or fulfillment secrets', async () => {
    const user = await registered('admin-projection@example.test');
    const legacy = randomUUID(); const legacyClaim = randomUUID();
    await pool.query("INSERT INTO requests(id,type,voucher,quantity,name,phone,status,user_id,fee_amount,payment_status) VALUES($1,'order','40',1,'Synthetic','0900000000','completed',$2,25000,'confirmed')",[legacy,user.id]);
    await pool.query("INSERT INTO legacy_support_claims(id,request_id,user_id,kind,status,reason,approved_amount,refunded_amount,version) VALUES($1,$2,$3,'refund','refunded','fixture',5000,5000,1)",[legacyClaim,legacy,user.id]);
    await pool.query("INSERT INTO refund_reference_registry(reference,domain,legacy_claim_id) VALUES($1,'legacy',$2)",['legacy-' + legacyClaim,legacyClaim]);
    await pool.query('INSERT INTO legacy_support_refunds(id,claim_id,request_id,reference,amount) VALUES($1,$2,$3,$4,5000)',[randomUUID(),legacyClaim,legacy,'legacy-' + legacyClaim]);
    const product = randomUUID(); const order = randomUUID(); const item = randomUUID(); const claim = randomUUID();
    await pool.query("INSERT INTO commerce_products(id,slug,name,description,kind,fulfillment,price,duration_days,warranty_days) VALUES($1,$2,'Synthetic subscription','','subscription','instant',60000,30,7)",[product,'fixture-' + product]);
    await pool.query("INSERT INTO commerce_orders(id,user_id,total_amount,transfer_code,status,payment_status,idempotency_key,fingerprint,consent_version,expires_at) VALUES($1,$2,60000,$3,'fulfilled','partially_refunded',$4,'fixture','fixture',clock_timestamp()+interval '30 minutes')",[order,user.id,'TRANSFER-' + order,order]);
    await pool.query("INSERT INTO commerce_order_items(id,order_id,product_id,product_name,kind,fulfillment,quantity,unit_price,total_amount,duration_days,warranty_days) VALUES($1,$2,$3,'Synthetic subscription','subscription','instant',1,60000,60000,30,7)",[item,order,product]);
    await pool.query("INSERT INTO commerce_claims(id,user_id,order_id,item_id,kind,reason,status,approved_amount,refunded_amount) VALUES($1,$2,$3,$4,'refund','fixture','refunded',10000,10000)",[claim,user.id,order,item]);
    await pool.query("INSERT INTO refund_reference_registry(reference,domain,commerce_claim_id) VALUES($1,'commerce',$2)",['refund-' + claim,claim]);
    await pool.query('INSERT INTO commerce_refunds(id,claim_id,reference,amount) VALUES($1,$2,$3,10000)',[randomUUID(),claim,'refund-' + claim]);
    await pool.query("INSERT INTO commerce_subscriptions(id,user_id,order_id,item_id,product_id,product_name,status,starts_at,ends_at) VALUES($1,$2,$3,$4,$5,'Synthetic subscription','active',clock_timestamp(),clock_timestamp()+interval '30 days')",[randomUUID(),user.id,order,item,product]);
    const result = await store.listAdminCustomers({ id: user.id });
    assert.equal(result.total,1); assert.equal(result.items[0].orderCount,2);
    assert.equal(result.items[0].paidAmount,70_000); assert.equal(result.items[0].activeSubscriptionCount,1);
    assert.equal(result.summary.totalPaid,70_000);
    assert.ok(!('passwordHash' in result.items[0])); assert.ok(!JSON.stringify(result).includes(originalHash));
    assert.equal((await store.listAdminCustomers({ query: "' OR 1=1 --" })).total,0);
    assert.equal((await store.listAdminCustomers({ query: '%' })).total,0);
    assert.equal((await store.listAdminCustomers({ id: 'invalid-id' })).total,0);
    assert.equal((await store.listAdminCustomers({},999999,100)).pageSize,50);
  });
});
