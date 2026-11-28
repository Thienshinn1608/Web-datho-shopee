import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { withQaPostgres } from './postgres-assertions.mjs';

export async function checkAccountLookup({ check, request, status, admin, customer, other, anonymous, sandbox, privacyConsentVersion, webhook }) {
  const credentials = [{ email: 'delivered-lookup@example.test', password: 'SYNTHETIC-LOOKUP-ONLY-SECRET' }];
  let linked;
  const database = callback => withQaPostgres(sandbox, callback);
  const lookup = (id, phone = '', actor = anonymous) => request('/api/accounts/lookup', { method: 'POST', actor, data: { id, phone } });
  await check('delivered legacy account lookup requires the authenticated owner for linked email-only requests', async () => {
    const input = { type: 'account', accountPlan: 'phone_only', quantity: 1, name: 'Synthetic Customer', phone: '', email: '', note: '', privacyConsentVersion };
    linked = status(await request('/api/requests', { method: 'POST', actor: customer, headers: { 'Idempotency-Key': randomUUID() }, data: input }), 201);
    status(await lookup(linked.id, '', customer), 404);
    status(await webhook({ totalAmount: linked.payment.amount, transferCode: linked.payment.transferCode }), 200);
    status(await request('/api/admin/requests/' + linked.id, { method: 'PATCH', actor: admin, data: { status: 'completed', internalNote: 'Synthetic lookup fixture', accountsText: credentials.map(account => account.email + ' | ' + account.password).join('\n') } }), 200);
    status(await lookup(linked.id), 401); status(await lookup(linked.id, '', other), 404);
    assert.deepEqual(status(await lookup(linked.id, '', customer), 200).accounts, credentials);
    (await database(async db => (await db.prepare("UPDATE requests SET phone=$1 WHERE id=$2").run('0900000000', linked.id))));
    try { status(await lookup(linked.id, '0900000000'), 401); status(await lookup(linked.id, '0900000000', other), 404); }
    finally { (await database(async db => (await db.prepare("UPDATE requests SET phone='' WHERE id=$1").run(linked.id)))); }
  });
  await check('historical unpaid or incomplete credentials cannot leak through lookup or the SSR customer dashboard', async () => {
    assert.ok(linked?.id);
    (await database(async db => (await db.prepare("UPDATE requests SET payment_status='pending' WHERE id=$1").run(linked.id))));
    try {
      status(await lookup(linked.id, '', customer), 404);
      const dashboard = await request('/khach-hang', { actor: customer }); status(dashboard, 200);
      assert.ok(!String(dashboard.body).includes(credentials[0].password));
    } finally { (await database(async db => (await db.prepare("UPDATE requests SET payment_status='confirmed' WHERE id=$1").run(linked.id)))); }
    (await database(async db => (await db.prepare("UPDATE requests SET status='processing' WHERE id=$1").run(linked.id))));
    try { status(await lookup(linked.id, '', customer), 404); }
    finally { (await database(async db => (await db.prepare("UPDATE requests SET status='completed' WHERE id=$1").run(linked.id)))); }
  });
  await check('historical unlinked delivery denies guests and nonowners even with correct phone; empty-phone claiming is denied', async () => {
    assert.ok(linked?.id);
    const clone = async (phone, paymentStatus = 'confirmed') => (await database(async db => {
      const id = randomUUID(); (await db.exec("BEGIN"));
      try {
        (await db.prepare("INSERT INTO requests (id,type,account_plan,product_url,product_details,voucher,warranty,quantity,name,phone,email,address,note,status,internal_note,fee_amount,payment_status,user_id,created_at,updated_at)\n          SELECT $1,type,account_plan,product_url,product_details,voucher,warranty,quantity,name,$2,email,address,note,status,internal_note,fee_amount,$3,NULL,created_at,updated_at FROM requests WHERE id=$4").run(id, phone, paymentStatus, linked.id));
        (await db.prepare("INSERT INTO delivered_accounts (request_id,encrypted) SELECT $1,encrypted FROM delivered_accounts WHERE request_id=$2").run(id, linked.id));
        if (paymentStatus === 'not_required') (await db.prepare("UPDATE requests SET fee_amount=0 WHERE id=$1").run(id));
        (await db.exec("COMMIT")); return id;
      } catch (error) { (await db.exec("ROLLBACK")); throw error; }
    }));
    const guest = (await clone('0900000000')); const empty = (await clone('')); const free = (await clone('0900000000', 'not_required'));
    status(await lookup(guest, '0900000000'), 401);
    status(await lookup(guest, '0911111111'), 401); status(await lookup(guest), 401);
    status(await lookup(guest, '0900000000', customer), 404); status(await lookup(guest, '0900000000', other), 404);
    status(await lookup(empty), 401); status(await lookup(empty, '', customer), 404);
    status(await lookup(free, '0900000000'), 401); status(await lookup(free, '0900000000', customer), 404);
    status(await request('/api/user/claim', { method: 'POST', actor: customer, data: { id: empty } }), 404);
    (await database(async db => assert.equal((await db.prepare("SELECT user_id FROM requests WHERE id=$1").get(empty)).userId, null)));
  });
}
