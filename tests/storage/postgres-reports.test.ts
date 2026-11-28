import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test, { type TestContext } from 'node:test';
import { reportRange } from '../../lib/admin/reports.ts';
import { createPostgresReportStore } from '../../lib/storage/postgres-reports.ts';
import { createPostgresPool, migratePostgres, postgresIdentifier } from '../../lib/storage/postgres.ts';

test('report date range uses Vietnam calendar, validates exact dates and bounds work', () => {
  assert.deepEqual(reportRange({}, new Date('2026-11-18T18:00:00Z')), { from: '2026-11-13', to: '2026-11-19', timeZone: 'Asia/Ho_Chi_Minh' });
  assert.equal(reportRange({ from: '2024-02-29', to: '2025-02-28' }).from, '2024-02-29');
  for (const range of [{ from: '2026-02-29' }, { from: '2026-2-01' }, { to: '2026-11-31' }, { from: '1999-12-31' }, { from: '2026-11-20', to: '2026-11-19' }, { from: '2025-01-01', to: '2026-01-02' }, { from: '2026-01-01; DROP TABLE users' }]) assert.throws(() => reportRange(range));
});
const target = process.env.TEST_POSTGRES_URL;
async function fixture(t: TestContext) {
  const url = new URL(target!); assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)); assert.match(url.pathname, /test|fixture/);
  const schema = 'thienstore_test_' + randomUUID().replaceAll('-', '');
  const pool = createPostgresPool({ DATABASE_URL: target!, NODE_ENV: 'test', POSTGRES_SCHEMA: schema, POSTGRES_POOL_MAX: '3' });
  t.after(async () => { try { await pool.query('DROP SCHEMA IF EXISTS ' + postgresIdentifier(schema) + ' CASCADE'); } finally { await pool.end(); } });
  await migratePostgres(pool, { schema });
  return { pool, reports: createPostgresReportStore(pool) };
}
test('PostgreSQL reports read real journals with calendar bounds and no customer secrets', { skip: target ? false : 'Set TEST_POSTGRES_URL for isolated PostgreSQL tests.', timeout: 120000 }, async t => {
  await t.test('empty snapshot zero-fills each requested date without inventing totals', async t => {
    const { reports } = await fixture(t);
    const result = await reports.getReport({ from: '2026-11-01', to: '2026-11-03' });
    assert.equal(result.daily.length, 3); assert.deepEqual(result.daily.map(row => row.date), ['2026-11-01', '2026-11-02', '2026-11-03']);
    assert.ok(Object.values(result.summary).every(value => value === 0));
    assert.deepEqual(result.recentOrders, []); assert.deepEqual(result.topProducts, []); assert.deepEqual(result.orderStatuses, []);
  });
  await t.test('receipt dates are independent from order dates and refunds can make the period negative', async t => {
    const { pool, reports } = await fixture(t);
    const userId = randomUUID(), requestId = randomUUID(), otherId = randomUUID(), claimId = randomUUID();
    await pool.query("INSERT INTO users(id,name,email,password_hash,created_at) VALUES($1,'Secret Customer Name','secret@example.test','DO_NOT_EXPOSE_HASH','2026-11-18T17:00:00Z')", [userId]);
    const requestSql = "INSERT INTO requests(id,type,quantity,name,phone,email,address,voucher,status,payment_status,fee_amount,user_id,created_at) VALUES($1,'order',1,'Secret Recipient','0900000000','recipient@example.test','Private delivery address','40','completed','confirmed',20000,$2,$3)";
    await pool.query(requestSql, [requestId, userId, '2026-10-01T00:00:00Z']);
    await pool.query(requestSql, [otherId, userId, '2026-11-19T16:59:59Z']);
    await pool.query("INSERT INTO payment_transaction_registry(transaction_id,domain,legacy_request_id) VALUES('report-receipt','legacy',$1)", [requestId]);
    await pool.query("INSERT INTO sepay_transactions(transaction_id,request_id,amount,payload,created_at) VALUES('report-receipt',$1,20000,'{\"secret\":\"PRIVATE_WEBHOOK\"}','2026-11-18T17:00:00Z')", [requestId]);
    await pool.query("INSERT INTO legacy_support_claims(id,request_id,user_id,kind,status,reason,approved_amount,refunded_amount,version) VALUES($1,$2,$3,'refund','refunded','Private reason',20000,20000,1)", [claimId, requestId, userId]);
    await pool.query("INSERT INTO refund_reference_registry(reference,domain,legacy_claim_id) VALUES('PRIVATE_REFUND_REFERENCE','legacy',$1)", [claimId]);
    await pool.query("INSERT INTO legacy_support_refunds(id,claim_id,request_id,reference,amount,created_at) VALUES($1,$2,$3,'PRIVATE_REFUND_REFERENCE',20000,'2026-11-20T05:00:00Z')", [randomUUID(), claimId, requestId]);
    const first = await reports.getReport({ from: '2026-11-19', to: '2026-11-19' });
    assert.equal(first.summary.externalReceived, 20000); assert.equal(first.summary.orderCount, 1); assert.equal(first.summary.paidOrderCount, 1); assert.equal(first.summary.customerCount, 1);
    assert.equal(first.recentOrders[0].id, otherId); assert.equal(first.daily[0].externalReceived, 20000);
    const refund = await reports.getReport({ from: '2026-11-20', to: '2026-11-20' });
    assert.equal(refund.summary.externalReceived, 0); assert.equal(refund.summary.externalRefunded, 20000); assert.equal(refund.summary.netExternalReceived, -20000); assert.equal(refund.daily[0].netExternalReceived, -20000);
    for (const value of ['Secret Customer Name', 'secret@example.test', 'Private delivery address', 'PRIVATE_WEBHOOK', 'PRIVATE_REFUND_REFERENCE', 'DO_NOT_EXPOSE_HASH', '0900000000']) assert.equal(JSON.stringify(first).includes(value), false);
    assert.equal((await pool.query('SELECT count(*) AS count FROM requests')).rows[0].count, '2');
  });
});
