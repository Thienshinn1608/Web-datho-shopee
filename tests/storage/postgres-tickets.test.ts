import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test, { type TestContext } from 'node:test';
import { hashCustomerPassword } from '../../lib/auth/customer-auth.ts';
import { readAdminTicket, readAdminTickets, readCustomerTicket, readCustomerTickets, mutateAdminTicket, mutateCustomerTicket } from '../../lib/support/api.ts';
import { TicketError } from '../../lib/support/types.ts';
import { createPostgresAuthStore } from '../../lib/storage/postgres-auth.ts';
import { createPostgresStaffStore } from '../../lib/storage/postgres-operational.ts';
import { createPostgresPrivacyStore } from '../../lib/storage/postgres-privacy.ts';
import { createPostgresTicketStore } from '../../lib/storage/postgres-tickets.ts';
import { createPostgresPool, migratePostgres, postgresIdentifier } from '../../lib/storage/postgres.ts';

const target = process.env.TEST_POSTGRES_URL;
const status = (expected: number) => (error: unknown) => error instanceof TicketError && error.status === expected;
const input = { subject: 'Synthetic help request',body: 'Synthetic support message only' };
async function fixture(t: TestContext) {
  let url: URL; try { url = new URL(target!); } catch { throw new Error('Invalid isolated PostgreSQL test target.'); }
  assert.ok(['localhost','127.0.0.1','::1'].includes(url.hostname.replace(/^\[|\]$/g,'')),'Test database must use loopback.');
  assert.match(url.pathname,/(^|_|\/)(test|fixture)(_|$)/i,'Database must explicitly be named test/fixture.');
  const schema = 'thienstore_test_' + randomUUID().replaceAll('-','');
  const pool = createPostgresPool({ DATABASE_URL: target!,NODE_ENV: 'test',POSTGRES_SCHEMA: schema,POSTGRES_POOL_MAX: '8' });
  t.after(async () => { try { await pool.query('DROP SCHEMA IF EXISTS ' + postgresIdentifier(schema) + ' CASCADE'); } finally { await pool.end(); } });
  await migratePostgres(pool,{ schema });
  const auth = createPostgresAuthStore(pool); const hash = hashCustomerPassword('Synthetic-test-pass123!');
  const alice = await auth.createCustomer('Synthetic Alice','0900000000',hash); const bob = await auth.createCustomer('Synthetic Bob','0900000001',hash);
  const store = createPostgresTicketStore(pool); const staff = createPostgresStaffStore(pool);
  async function employee(name: string,write = true) {
    const role = await staff.saveRole({ name: 'Synthetic ' + name,description: '',permissions: write ? ['support.read','support.write'] : ['support.read'] },undefined,'bootstrap');
    return staff.saveStaff({ username: name,name: 'Synthetic ' + name,email: name + '@example.test',roleId: role.id,status: 'active',password: 'Synthetic-Staff!123' },undefined,'bootstrap');
  }
  return { pool,store,auth,alice,bob,employee,staff };
}

test('real PostgreSQL general support tickets preserve ownership, threads, permissions and privacy', {
  skip: target ? false : 'Set TEST_POSTGRES_URL to an isolated local test database.',timeout: 120_000,
}, async t => {
  await t.test('customer create/read and API filters use real owner-bound data and reject invalid inputs', async t => {
    const { store,alice,bob } = await fixture(t);
    const ticket = await store.createTicket(alice.id,{ ...input,priority: 'urgent',userId: bob.id } as typeof input);
    assert.equal(ticket.status,'open'); assert.equal(ticket.priority,'normal'); assert.equal(ticket.version,1); assert.equal(ticket.messageCount,1);
    assert.equal(ticket.messages.items[0].body,input.body); assert.equal(ticket.messages.items[0].authorName,alice.name);
    assert.equal((await readCustomerTickets(store,alice.id,new URLSearchParams())).total,1);
    assert.equal((await readCustomerTickets(store,bob.id,new URLSearchParams())).total,0);
    assert.equal((await readCustomerTicket(store,ticket.id,alice.id,new URLSearchParams())).id,ticket.id);
    await assert.rejects(store.getCustomerTicket(ticket.id,bob.id),status(404));
    await assert.rejects(store.replyAsCustomer(ticket.id,bob.id,{ body: 'Synthetic forbidden',expectedVersion: 1 }),status(404));
    await assert.rejects(store.createTicket('invalid',input),status(401));
    await assert.rejects(store.createTicket(alice.id,{ subject: 'bad',body: 'fine content' }),status(400));
    await assert.rejects(store.createTicket(alice.id,{ subject: input.subject,body: 'x'.repeat(6001) }),status(400));
    await assert.rejects(readCustomerTickets(store,alice.id,new URLSearchParams({ status: 'injected',pageSize: '20' })),status(400));
    assert.throws(() => readCustomerTickets(store,alice.id,new URLSearchParams({ page: '-1' })),status(400));
  });

  await t.test('admin customer filters bind exact owner and customer-supplied owner cannot escape own scope',async t=>{
    const {store,alice,bob}=await fixture(t);await store.createTicket(alice.id,input);await store.createTicket(bob.id,input);
    const result=await readAdminTickets(store,new URLSearchParams({userId:alice.id}));assert.equal(result.total,1);assert.equal(result.summary.total,1);assert.ok(result.items.every(row=>row.userId===alice.id));
    const own=await readCustomerTickets(store,alice.id,new URLSearchParams({userId:bob.id}));assert.equal(own.total,1);
    await assert.rejects(readAdminTickets(store,new URLSearchParams({userId:"' OR 1=1 --"})),status(400));
    assert.equal((await readAdminTickets(store,new URLSearchParams({userId:randomUUID()}))).summary.total,0);
  });

  await t.test('concurrent replies have one version winner and latest message pages stay chronological', async t => {
    const { store,alice,pool } = await fixture(t); const ticket = await store.createTicket(alice.id,input);
    const attempts = await Promise.allSettled(['one','two'].map(body => store.replyAsCustomer(ticket.id,alice.id,{ body,expectedVersion: 1 })));
    assert.equal(attempts.filter(result => result.status === 'fulfilled').length,1);
    for (const result of attempts) if (result.status === 'rejected') assert.ok(status(409)(result.reason));
    let current = await store.getCustomerTicket(ticket.id,alice.id);
    for (let index = 0; index < 5; index++) current = await store.replyAsCustomer(ticket.id,alice.id,{ body: 'message-' + index,expectedVersion: current.version });
    const latest = await store.getCustomerTicket(ticket.id,alice.id,1,3); assert.deepEqual(latest.messages.items.map(row => row.body),['message-2','message-3','message-4']);
    assert.equal(latest.messages.total,7); assert.equal(latest.messages.pageCount,3);
    const older = await store.getCustomerTicket(ticket.id,alice.id,2,3); assert.equal(older.messages.items.at(-1)?.body,'message-1');
    assert.equal((await pool.query('SELECT count(*)::integer AS count FROM support_ticket_audit')).rows[0].count,7);
  });

  await t.test('staff assignment validates active permissions and internal notes never leak into customer DTOs', async t => {
    const { store,alice,employee,pool } = await fixture(t); const writer = await employee('ticket.writer'); const reader = await employee('ticket.reader',false);
    const ticket = await store.createTicket(alice.id,input);
    await assert.rejects(store.updateTicket(ticket.id,{ priority: 'high',expectedVersion: 1 },reader.id),status(403));
    await assert.rejects(store.updateTicket(ticket.id,{ assigneeId: reader.id,expectedVersion: 1 },'bootstrap'),status(403));
    const assigned = await store.updateTicket(ticket.id,{ assigneeId: writer.id,priority: 'high',status: 'in_progress',expectedVersion: 1 },'bootstrap');
    assert.equal(assigned.assigneeId,writer.id); assert.equal(assigned.priority,'high');
    const noted = await store.replyAsAdmin(ticket.id,{ body: 'SYNTHETIC-INTERNAL-SECRET',internal: true,expectedVersion: 2 },writer.id);
    assert.equal(noted.messages.items.at(-1)?.internal,true); assert.equal(noted.status,'in_progress'); assert.equal(noted.messageCount,2);
    const customer = await store.getCustomerTicket(ticket.id,alice.id); assert.equal(customer.messageCount,1); assert.equal(customer.messages.total,1);
    assert.ok(!JSON.stringify(customer).includes('SYNTHETIC-INTERNAL-SECRET')); assert.ok(!('audit' in customer)); assert.ok(!('userId' in customer));
    const listed = await readAdminTickets(store,new URLSearchParams({ priority: 'high',assigneeId: writer.id }));
    assert.equal(listed.total,1); assert.deepEqual(listed.assignees.map(row => row.id),[writer.id]); assert.equal(listed.summary.inProgress,1);
    assert.equal((await store.listAdminTickets({ assigneeId: null })).total,0);
    await pool.query("UPDATE staff_users SET status='locked' WHERE id=$1",[writer.id]);
    await assert.rejects(store.replyAsAdmin(ticket.id,{ body: 'Blocked writer',expectedVersion: 3 },writer.id),status(403));
    assert.equal((await store.listAdminTickets()).assignees.length,0);
  });

  await t.test('public replies and customer reopen follow explicit statuses and closed tickets stay read-only', async t => {
    const { store,alice } = await fixture(t); const ticket = await store.createTicket(alice.id,input);
    let current = await mutateAdminTicket(store,ticket.id,{ action: 'reply',body: 'Synthetic public response',expectedVersion: 1 },'bootstrap');
    assert.equal(current.status,'waiting_customer');
    let customer = await mutateCustomerTicket(store,ticket.id,alice.id,{ action: 'reply',body: 'Synthetic customer follow-up',expectedVersion: 2 }); assert.equal(customer.status,'open');
    current = await store.updateTicket(ticket.id,{ status: 'resolved',expectedVersion: 3 },'bootstrap');
    await assert.rejects(store.replyAsCustomer(ticket.id,alice.id,{ body: 'Must reopen',expectedVersion: 4 }),status(409));
    customer = await store.reopenTicket(ticket.id,alice.id,{ body: 'Synthetic valid reopen',expectedVersion: 4 }); assert.equal(customer.status,'open');
    current = await store.updateTicket(ticket.id,{ status: 'closed',expectedVersion: 5 },'bootstrap');
    await assert.rejects(store.reopenTicket(ticket.id,alice.id,{ body: 'Closed cannot reopen',expectedVersion: 6 }),status(409));
    await assert.rejects(store.replyAsAdmin(ticket.id,{ body: 'Must reopen',expectedVersion: 6 },'bootstrap'),status(409));
    await assert.rejects(store.updateTicket(ticket.id,{ status: 'in_progress',expectedVersion: 6 },'bootstrap'),status(409));
    current = await store.updateTicket(ticket.id,{ status: 'open',expectedVersion: 6 },'bootstrap'); assert.equal(current.status,'open');
    assert.equal((await readAdminTicket(store,ticket.id,new URLSearchParams())).version,7);
    assert.throws(() => mutateAdminTicket(store,ticket.id,{ action: 'delete',expectedVersion: 7 },'bootstrap'),status(400));
    assert.throws(() => mutateCustomerTicket(store,ticket.id,alice.id,{ action: 'delete',expectedVersion: 7 }),status(400));
  });

  await t.test('literal search cannot inject SQL or interpret wildcards and stored messages remain plain text', async t => {
    const { store,alice,bob,pool } = await fixture(t); const payload = '<img src=x onerror=alert(1)> \u0027 OR 1=1 --';
    const ticket = await store.createTicket(alice.id,{ subject: 'Synthetic literal %_ search',body: payload }); await store.createTicket(bob.id,input);
    assert.equal((await store.listCustomerTickets(alice.id,{ search: '%_' })).total,1);
    assert.equal((await store.listCustomerTickets(alice.id,{ search: "' OR 1=1 --" })).total,0);
    assert.equal((await store.getCustomerTicket(ticket.id,alice.id)).messages.items[0].body,payload);
    const audit = (await pool.query('SELECT details FROM support_ticket_audit')).rows; assert.ok(!JSON.stringify(audit).includes('onerror'));
  });

  await t.test('audit failures roll back create, messages, versions and status together', async t => {
    const { store,alice,pool } = await fixture(t); const ticket = await store.createTicket(alice.id,input);
    await pool.query("CREATE FUNCTION synthetic_ticket_audit_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Synthetic ticket audit failure'; END $$; CREATE TRIGGER synthetic_ticket_audit_failure BEFORE INSERT ON support_ticket_audit FOR EACH ROW EXECUTE FUNCTION synthetic_ticket_audit_failure()");
    await assert.rejects(store.createTicket(alice.id,input),/Synthetic ticket audit failure/);
    await assert.rejects(store.replyAsCustomer(ticket.id,alice.id,{ body: 'Never committed',expectedVersion: 1 }),/Synthetic ticket audit failure/);
    await assert.rejects(store.updateTicket(ticket.id,{ status: 'resolved',expectedVersion: 1 },'bootstrap'),/Synthetic ticket audit failure/);
    const current = await store.getCustomerTicket(ticket.id,alice.id); assert.equal(current.version,1); assert.equal(current.status,'open'); assert.equal(current.messageCount,1);
    assert.equal((await pool.query('SELECT count(*)::integer AS count FROM support_tickets')).rows[0].count,1);
  });

  await t.test('account erasure blocks open obligations and redacts entire resolved thread while retaining audit', async t => {
    const { store,alice,bob,pool,auth } = await fixture(t); const ticket = await store.createTicket(alice.id,{ subject: 'Synthetic private identity',body: 'SYNTHETIC-CUSTOMER-PII' }); const other = await store.createTicket(bob.id,input);
    const privacy = createPostgresPrivacyStore(pool); const request = await privacy.createPrivacyRequest({ userId: alice.id,type: 'deletion',phone: alice.phone!,message: 'Synthetic erase' });
    await assert.rejects(privacy.updatePrivacyRequest(request.id,'completed','',true),/Chưa thể xóa.*hỗ trợ.*đang xử lý/);
    await assert.rejects(pool.query('DELETE FROM users WHERE id=$1',[alice.id]),/Unresolved support tickets/);
    assert.ok(await auth.getCustomer(alice.id));
    await store.replyAsAdmin(ticket.id,{ body: 'SYNTHETIC-STAFF-QUOTED-PII',internal: true,expectedVersion: 1 },'bootstrap');
    await store.updateTicket(ticket.id,{ status: 'resolved',expectedVersion: 2 },'bootstrap');
    await privacy.updatePrivacyRequest(request.id,'completed','',true); assert.equal(await auth.getCustomer(alice.id),null);
    const redacted = await store.getAdminTicket(ticket.id); assert.equal(redacted.userId,null); assert.equal(redacted.subject,'Yêu cầu đã ẩn danh');
    assert.ok(redacted.messages.items.every(row => row.body === '[Nội dung đã được ẩn danh]')); assert.ok(!JSON.stringify(redacted).includes('SYNTHETIC-'));
    assert.equal((await store.getCustomerTicket(other.id,bob.id)).subject,input.subject);
    await assert.rejects(store.updateTicket(ticket.id,{ status: 'open',expectedVersion: redacted.version },'bootstrap'),status(409));
    await assert.rejects(pool.query('DELETE FROM support_ticket_audit'),error => (error as { code?: string }).code === '55000');
  });

  await t.test('active ticket creation limit is serialized across concurrent customer requests', async t => {
    const { store,alice } = await fixture(t);
    const attempts = await Promise.allSettled(Array.from({ length: 22 },() => store.createTicket(alice.id,input)));
    assert.equal(attempts.filter(row => row.status === 'fulfilled').length,20);
    for (const row of attempts) if (row.status === 'rejected') assert.ok(status(409)(row.reason));
    const result = await store.listCustomerTickets(alice.id,{},1,1000); assert.equal(result.total,20); assert.equal(result.pageSize,100);
  });

  await t.test('concurrent staff replies and status updates cannot overwrite each other', async t => {
    const { store,alice } = await fixture(t);
    for (let round = 0; round < 6; round++) {
      const ticket = await store.createTicket(alice.id,input);
      const attempts = await Promise.allSettled([
        store.replyAsAdmin(ticket.id,{ body: 'Synthetic concurrent response',expectedVersion: 1 },'bootstrap'),
        store.updateTicket(ticket.id,{ status: 'closed',expectedVersion: 1 },'bootstrap'),
      ]);
      assert.equal(attempts.filter(row => row.status === 'fulfilled').length,1);
      for (const row of attempts) if (row.status === 'rejected') assert.ok(status(409)(row.reason));
      const current = await store.getAdminTicket(ticket.id); assert.equal(current.version,2);
      assert.equal(current.status,attempts[0].status === 'fulfilled' ? 'waiting_customer' : 'closed');
      assert.equal(current.messageCount,attempts[0].status === 'fulfilled' ? 2 : 1);
      assert.equal(current.audit.length,2);
    }
  });

  await t.test('staff revocation racing a reply is serialized and never authorizes later writes', async t => {
    const { store,alice,employee,staff } = await fixture(t); let writer = await employee('ticket.revocation');
    for (let round = 0; round < 6; round++) {
      const ticket = await store.createTicket(alice.id,input);
      const attempts = await Promise.allSettled([
        store.replyAsAdmin(ticket.id,{ body: 'Synthetic before revocation',expectedVersion: 1 },writer.id),
        staff.setStaffStatus(writer.id,'locked',writer.version,'bootstrap'),
      ]);
      assert.equal(attempts[1].status,'fulfilled');
      if (attempts[0].status === 'rejected') assert.ok(status(403)(attempts[0].reason));
      const current = await store.getAdminTicket(ticket.id);
      assert.equal(current.version,attempts[0].status === 'fulfilled' ? 2 : 1);
      assert.equal(current.messageCount,current.version);
      await assert.rejects(store.replyAsAdmin(ticket.id,{ body: 'Synthetic forbidden after revocation',expectedVersion: current.version },writer.id),status(403));
      const locked = await staff.getStaff(writer.id); assert.ok(locked);
      writer = await staff.setStaffStatus(writer.id,'active',locked.version,'bootstrap');
    }
  });

  await t.test('customer ticket creation and reopening racing erasure preserve obligations or redact all content', async t => {
    const { store,auth,pool } = await fixture(t); const privacy = createPostgresPrivacyStore(pool);
    const hash = hashCustomerPassword('Synthetic-privacy-race!123');
    for (const reopen of [false,true]) for (let round = 0; round < 5; round++) {
      const customer = await auth.createCustomer('Synthetic erase race','09100000' + (reopen ? '1' : '0') + round,hash);
      const request = await privacy.createPrivacyRequest({ userId: customer.id,type: 'deletion',phone: customer.phone!,message: 'Synthetic erase race' });
      const initial = reopen ? await store.createTicket(customer.id,{ subject: 'Synthetic private race',body: 'SYNTHETIC-RACE-PII' }) : null;
      if (initial) await store.updateTicket(initial.id,{ status: 'resolved',expectedVersion: 1 },'bootstrap');
      const attempts = await Promise.allSettled([
        initial ? store.reopenTicket(initial.id,customer.id,{ body: 'SYNTHETIC-REOPEN-PII',expectedVersion: 2 }) : store.createTicket(customer.id,{ subject: 'Synthetic race request',body: 'SYNTHETIC-CREATE-PII' }),
        privacy.updatePrivacyRequest(request.id,'completed','',true),
      ]);
      assert.equal(attempts.filter(row => row.status === 'fulfilled').length,1);
      if (attempts[1].status === 'fulfilled') {
        assert.equal(await auth.getCustomer(customer.id),null);
        assert.equal(attempts[0].status,'rejected');
        if (attempts[0].status === 'rejected') assert.ok(status(401)(attempts[0].reason));
        if (initial) { const redacted = await store.getAdminTicket(initial.id); assert.equal(redacted.userId,null); assert.ok(!JSON.stringify(redacted).includes('SYNTHETIC-')); }
      } else {
        assert.match(String(attempts[1].reason),/Chưa thể xóa.*hỗ trợ.*đang xử lý/);
        assert.ok(await auth.getCustomer(customer.id));
        assert.equal((await store.listCustomerTickets(customer.id,{ status: 'open' })).total,1);
      }
    }
  });
});
