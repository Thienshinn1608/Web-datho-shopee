import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { basename, join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { createStore } from '../../lib/storage/db.ts';
import { hashCustomerPassword, hashEmailOtp } from '../../lib/auth/customer-auth.ts';
import { privacyNoticeVersion } from '../../lib/privacy/privacy.ts';
import { commerceTermsVersion } from '../../lib/commerce/policies.ts';
import { createTransferCode } from '../../lib/orders/payment.ts';
import { createPostgresAuthStore } from '../../lib/storage/postgres-auth.ts';
import { createPostgresCommerceStore } from '../../lib/storage/postgres-commerce.ts';
import { createPostgresLegacyStore } from '../../lib/storage/postgres-legacy.ts';

// Fixed synthetic data only, called by the loopback runner before Next starts.
// Values set here live solely in this QA process, never in a user env file.
export function seedLiveSalesFixtures(directory, { sessionSecret }) {
  const location = resolve(directory);
  assert.ok(location.startsWith(resolve(tmpdir()) + sep) && basename(location).startsWith('webshopee-http-acceptance-'));
  assert.ok(typeof sessionSecret === 'string' && sessionSecret.length >= 32);
  process.env.SESSION_SECRET = sessionSecret;
  process.env.PAYMENT_SANDBOX = 'true';
  process.env.COMMERCE_APPROVED_PRODUCT_HASHES = '';
  process.env.LEGACY_APPROVED_SALES_FINGERPRINT = '';
  const db = new DatabaseSync(join(location, 'requests.sqlite'));
  try {
    const store = createStore(db);
    const customerEmail = 'sales-review@example.test';
    const otpHash = hashEmailOtp(customerEmail, '123456');
    store.startEmailRegistration({ email: customerEmail, name: 'Synthetic Sales Review', passwordHash: hashCustomerPassword('Sandbox-password-123!'), privacyConsentVersion: privacyNoticeVersion, otpHash });
    const user = store.completeEmailRegistration(customerEmail, otpHash);
    const product = store.commerce.saveProduct({ slug: 'synthetic-historical-pending', name: 'Synthetic historical pending offer', description: 'Unverified historical test data only', kind: 'digital', fulfillment: 'instant', price: 17000, durationDays: 0, warrantyDays: 7, active: true });
    store.commerce.addInventory(product.id, ['SYNTHETIC-UNAPPROVED-PENDING-SECRET']);
    store.commerce.setCartItem(user.id, product.id, 1);
    const created = store.commerce.checkout(user.id, randomUUID(), JSON.stringify({ privacy: privacyNoticeVersion, terms: commerceTermsVersion }));
    const legacy = store.createRequest({ type: 'account', accountPlan: 'phone_only', quantity: 1, name: 'Synthetic historical legacy offer', phone: '', email: '', address: '', note: 'Synthetic pending fixture only', productUrl: '', productDetails: '', voucher: '', warranty: false }, user.id, privacyNoticeVersion, randomUUID());
    db.prepare("UPDATE requests SET salesReviewFingerprint='' WHERE id=?").run(legacy.id);
    return { customerEmail, userId: user.id, productId: product.id, order: { id: created.id, totalAmount: created.totalAmount, transferCode: created.transferCode }, legacyOrder: { id: legacy.id, totalAmount: legacy.feeAmount, transferCode: createTransferCode(legacy.id) } };
  } finally { db.close(); }
}

/** Repository-backed pending sales fixtures in an isolated PostgreSQL schema. */
export async function seedPostgresLiveSalesFixtures(pool, { sessionSecret }) {
  assert.ok(typeof sessionSecret === 'string' && sessionSecret.length >= 32);
  const context = (await pool.query('SELECT current_database() AS database,current_schema() AS schema,inet_server_addr()::text AS host')).rows[0];
  assert.ok(/(^|_)(test|fixture)(_|$)/i.test(context.database),'Fixture database must be explicitly named test/fixture.');
  assert.match(context.schema,/^thienstore_(qa|test)_[a-f0-9]{32}$/,'Fixture schema must be an owned isolated QA schema.');
  assert.ok(['127.0.0.1','::1'].includes(String(context.host).split('/')[0]),'Fixtures require loopback PostgreSQL.');
  const previousSecret = process.env.SESSION_SECRET;
  process.env.SESSION_SECRET = sessionSecret;
  try {
    const auth = createPostgresAuthStore(pool);
    const commerce = createPostgresCommerceStore(pool,{salesConfiguration:()=>({paymentSandbox:'true'})});
    const legacy = createPostgresLegacyStore(pool,{salesConfiguration:()=>({paymentSandbox:'true'})});
    const customerEmail = 'sales-review@example.test';
    assert.equal(await auth.getCustomerByEmail(customerEmail),null,'Sales fixtures require an unused synthetic customer.');
    const otpHash = hashEmailOtp(customerEmail,'123456');
    await auth.startEmailRegistration({email:customerEmail,name:'Synthetic Sales Review',passwordHash:hashCustomerPassword('Sandbox-password-123!'),privacyConsentVersion:privacyNoticeVersion,otpHash});
    const user = await auth.completeEmailRegistration(customerEmail,otpHash);
    const product = await commerce.saveProduct({slug:'synthetic-historical-pending',name:'Synthetic historical pending offer',description:'Unverified historical test data only',kind:'digital',fulfillment:'instant',price:17000,durationDays:0,warrantyDays:7,active:true});
    await commerce.addInventory(product.id,['SYNTHETIC-UNAPPROVED-PENDING-SECRET']);
    await commerce.setCartItem(user.id,product.id,1);
    const created = await commerce.checkout(user.id,randomUUID(),JSON.stringify({privacy:privacyNoticeVersion,terms:commerceTermsVersion}));
    const request = await legacy.createRequest({type:'account',accountPlan:'phone_only',quantity:1,name:'Synthetic historical legacy offer',phone:'',email:'',address:'',note:'Synthetic pending fixture only',productUrl:'',productDetails:'',voucher:'',warranty:false},user.id,privacyNoticeVersion,randomUUID());
    // Historical unreviewed pending offer: live policy must not silently approve
    // it from current settings. No fake API or payment result is introduced.
    await pool.query("UPDATE requests SET sales_review_fingerprint='' WHERE id=$1",[request.id]);
    return {customerEmail,userId:user.id,productId:product.id,order:{id:created.id,totalAmount:created.totalAmount,transferCode:created.transferCode},legacyOrder:{id:request.id,totalAmount:request.feeAmount,transferCode:createTransferCode(request.id)}};
  } finally {
    if (previousSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = previousSecret;
  }
}
