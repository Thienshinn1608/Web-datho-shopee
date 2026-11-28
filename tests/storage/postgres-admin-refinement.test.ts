import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test, { type TestContext } from 'node:test';
import { createPostgresPool, migratePostgres, postgresIdentifier } from '../../lib/storage/postgres.ts';
import { createPostgresAuthStore } from '../../lib/storage/postgres-auth.ts';
import { createPostgresContentStore } from '../../lib/storage/postgres-content.ts';
import { createCustomerSession, customerSessionAfterRevocation, customerSessionMatchesPassword, hashCustomerPassword, hashPasswordResetOtp, verifyCustomerPassword } from '../../lib/auth/customer-auth.ts';
import { mutateKnowledge } from '../../lib/content/knowledge.ts';
import { CommerceError } from '../../lib/commerce/types.ts';
import { ContentError } from '../../lib/content/types.ts';
import { knowledgeFileBytes } from '../../lib/content/knowledge-limits.ts';

const target = process.env.TEST_POSTGRES_URL;
process.env.SESSION_SECRET = 'admin-refinement-synthetic-session-secret-more-than-32';
async function fixture(t: TestContext) {
  const url = new URL(target!);
  assert.ok(['127.0.0.1', 'localhost', '::1'].includes(url.hostname.replace(/^\[|\]$/g, '')));
  assert.match(url.pathname, /(test|fixture)/);
  const schema = 'thienstore_test_' + randomUUID().replaceAll('-', '');
  const pool = createPostgresPool({ ...process.env, DATABASE_URL: target!, NODE_ENV: 'test', POSTGRES_SCHEMA: schema });
  t.after(async () => { try { await pool.query('DROP SCHEMA IF EXISTS ' + postgresIdentifier(schema) + ' CASCADE'); } finally { await pool.end(); } });
  await migratePostgres(pool, { schema });
  return { pool, auth: createPostgresAuthStore(pool), content: createPostgresContentStore(pool), knowledge: createPostgresContentStore(pool, 'knowledge') };
}
const status = (code: number) => (error: unknown) => error instanceof CommerceError && error.status === code;
const source = { action: 'save', title: 'Synthetic support source', summary: 'Synthetic QA document only', body: 'This is a synthetic support document. No customer data.', status: 'published' };

test('PostgreSQL admin customer edits preserve identity and session integrity', { skip: !target, timeout: 90_000 }, async t => {
  const { pool, auth } = await fixture(t);
  const original = hashCustomerPassword('Synthetic-original-123!');
  const first = await auth.createCustomer('Synthetic First', '0900000001', original);
  const second = await auth.createCustomer('Synthetic Second', '0900000002', original);
  const token = createCustomerSession(first.id, Date.now() - 5000, original);
  await t.test('name only preserves sessions; verified identity changes revoke sessions', async () => {
    let updated = await auth.updateCustomerAdmin(first.id, { name: 'Synthetic Renamed' });
    assert.equal(updated.sessionsRevokedAt, null);
    updated = await auth.updateCustomerAdmin(first.id, { email: ' SYNTHETIC@EXAMPLE.TEST ', phone: '0900000003' });
    assert.equal(updated.email, 'synthetic@example.test'); assert.equal(updated.phone, '0900000003');
    assert.equal(customerSessionAfterRevocation(token, updated.sessionsRevokedAt), false);
    assert.equal((await pool.query('SELECT email_verified_at FROM users WHERE id=$1', [first.id])).rows[0].email_verified_at, null);
  });
  await t.test('duplicate email/phone and missing identifiers fail atomically', async () => {
    await assert.rejects(auth.updateCustomerAdmin(second.id, { name: 'Do not save', email: 'SYNTHETIC@example.test' }), status(409));
    await assert.rejects(auth.updateCustomerAdmin(second.id, { phone: '0900000003' }), status(409));
    await assert.rejects(auth.updateCustomerAdmin(first.id, { phone: '', email: '' }), status(400));
    assert.equal((await auth.getCustomer(second.id))?.name, 'Synthetic Second');
    assert.equal((await auth.getCustomer(second.id))?.email, '');
  });
  await t.test('password replacement hashes credentials and invalidates stale reset codes', async () => {
    const otp = hashPasswordResetOtp('synthetic@example.test', '123456');
    await auth.startPasswordReset({ email: 'synthetic@example.test', otpHash: otp });
    const password = 'Synthetic-replacement-456!';
    const updated = await auth.updateCustomerAdmin(first.id, { password, passwordConfirmation: password });
    assert.equal(verifyCustomerPassword(password, updated.passwordHash), true);
    assert.equal(verifyCustomerPassword('Synthetic-original-123!', updated.passwordHash), false);
    assert.equal(customerSessionMatchesPassword(token, updated.passwordHash), false);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM password_resets WHERE email=$1', [updated.email])).rows[0].n, 0);
    const audit = (await pool.query('SELECT details FROM commerce_audit WHERE target_id=$1', [first.id])).rows;
    assert.doesNotMatch(JSON.stringify(audit), /Synthetic-replacement|password_hash|synthetic@example|0900000003/);
    assert.ok(audit.some(row => row.details.passwordChanged === true));
  });
  await t.test('lock/unlock and concurrent partial updates retain expected fields', async () => {
    assert.equal((await auth.updateCustomerAdmin(first.id, { status: 'locked' })).status, 'locked');
    assert.equal((await auth.updateCustomerAdmin(first.id, { status: 'active' })).status, 'active');
    await Promise.all([auth.updateCustomerAdmin(first.id, { name: 'Concurrent Customer' }), auth.updateCustomerAdmin(first.id, { phone: '0900000004' })]);
    const updated = await auth.getCustomer(first.id);
    assert.equal(updated?.name, 'Concurrent Customer'); assert.equal(updated?.phone, '0900000004');
  });
});

test('PostgreSQL knowledge sources are private, versioned and separate from CMS', { skip: !target, timeout: 90_000 }, async t => {
  const { pool, content, knowledge } = await fixture(t);
  const result = await mutateKnowledge(knowledge, source, 'bootstrap');
  if (!('document' in result)) throw new Error('Expected source document');
  const document = result.document;
  await t.test('ready sources never appear in published CMS or public reads', async () => {
    assert.equal((await knowledge.listDocuments()).total, 1);
    assert.equal((await content.listDocuments()).total, 0);
    assert.equal((await content.listPublished()).total, 0);
    assert.equal(await content.getPublished(document.slug), null);
    assert.equal(await knowledge.getPublished(document.slug), null);
    assert.equal((await knowledge.listPublished()).total, 0);
    await assert.rejects(content.getDocument(document.id), status(404));
  });
  await t.test('namespace writes and stale saves cannot cross into CMS', async () => {
    await assert.rejects(content.saveDocument(document, 'bootstrap'), ContentError);
    await assert.rejects(content.archiveDocuments([{ id: document.id, expectedVersion: 1 }], 'bootstrap'), status(404));
    await assert.rejects(mutateKnowledge(knowledge, { ...source, id: document.id, expectedVersion: 99 }, 'bootstrap'), status(409));
    const cms = await content.saveDocument({ ...document, slug: 'public-synthetic-guide' }, 'bootstrap');
    await assert.rejects(knowledge.getDocument(cms.document.id), status(404));
    assert.equal((await content.listPublished()).total, 1);
  });
  await t.test('save, archive and restore keep revision history and bounded search', async () => {
    const saved = await mutateKnowledge(knowledge, { ...source, id: document.id, expectedVersion: 1, body: source.body + ' Updated.' }, 'bootstrap');
    if (!('document' in saved)) throw new Error('Expected source document');
    assert.equal(saved.document.version, 2);
    await knowledge.archiveDocuments([{ id: document.id, expectedVersion: 2 }], 'bootstrap');
    const archived = await knowledge.getDocument(document.id);
    assert.equal(archived.document.status, 'archived');
    assert.equal(archived.audit.length, 3);
    await assert.rejects(mutateKnowledge(knowledge, { ...source, id: document.id, expectedVersion: 3 }, 'bootstrap'), ContentError);
    const restored = await mutateKnowledge(knowledge, { ...source, id: document.id, expectedVersion: 3, status: 'draft' }, 'bootstrap');
    if (!('document' in restored)) throw new Error('Expected source document');
    assert.equal(restored.document.version, 4);
    assert.equal((await knowledge.listDocuments({ search: 'support', status: 'draft' })).total, 1);
    assert.equal((await knowledge.listDocuments({ search: "' OR 1=1 --" })).total, 0);
  });
  await t.test('delete hides sources from reads and preserves immutable audit history', async () => {
    await assert.rejects(knowledge.deleteDocument(document.id, 3, 'bootstrap'), status(409));
    await assert.rejects(content.deleteDocument(document.id, 4, 'bootstrap'), status(403));
    assert.deepEqual(await knowledge.deleteDocument(document.id, 4, 'bootstrap'), { deleted: true });
    assert.equal((await knowledge.listDocuments()).total, 0);
    await assert.rejects(knowledge.getDocument(document.id), status(404));
    await assert.rejects(knowledge.deleteDocument(document.id, 4, 'bootstrap'), status(404));
    const row = (await pool.query('SELECT deleted_at,status,version FROM content_documents WHERE id=$1', [document.id])).rows[0];
    assert.ok(row.deleted_at); assert.equal(row.status, 'archived'); assert.equal(row.version, 5);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM content_revisions WHERE document_id=$1', [document.id])).rows[0].n, 5);
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM content_audit WHERE document_id=$1 AND action='deleted'", [document.id])).rows[0].n, 1);
    await assert.rejects(pool.query('DELETE FROM content_audit WHERE document_id=$1', [document.id]), /immutable/);
  });
  await t.test('5 MB knowledge text is stored fully while CMS and UTF-8 byte limits stay enforced', async () => {
    const body = 'x'.repeat(knowledgeFileBytes);
    const large = await mutateKnowledge(knowledge, { ...source, title: 'Synthetic large source', body }, 'bootstrap');
    if (!('document' in large)) throw new Error('Expected document');
    assert.equal(large.document.body.length, knowledgeFileBytes);
    assert.equal((await knowledge.getDocument(large.document.id)).document.body, body);
    await assert.rejects(mutateKnowledge(knowledge, { ...source, body: body + 'x' }, 'bootstrap'), status(413));
    await assert.rejects(mutateKnowledge(knowledge, { ...source, body: 'ệ'.repeat(Math.floor(knowledgeFileBytes / 3) + 1) }, 'bootstrap'), status(413));
    await assert.rejects(content.saveDocument({ ...large.document, slug: 'cms-size-limit' }, 'bootstrap'), ContentError);
    assert.equal(Object.hasOwn((await knowledge.listDocuments()).items[0], 'body'), false);
  });
});
