import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { appendFile, lstat, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import test, { type TestContext } from 'node:test';
import { hashCustomerPassword } from '../../lib/auth/customer-auth.ts';
import { PostgresBackupError } from '../../lib/admin/backups.ts';
import { commerceTermsVersion } from '../../lib/commerce/policies.ts';
import { privacyNoticeVersion } from '../../lib/privacy/privacy.ts';
import { createPostgresAuthStore } from '../../lib/storage/postgres-auth.ts';
import { createPostgresBackupStore, restorePostgresBackup } from '../../lib/storage/postgres-backup.ts';
import { createPostgresCommerceStore } from '../../lib/storage/postgres-commerce.ts';
import { createPostgresPool, migratePostgres, postgresIdentifier } from '../../lib/storage/postgres.ts';

const target = process.env.TEST_POSTGRES_URL;
const hasCode = (code: string) => (error: unknown) => error instanceof PostgresBackupError && error.code === code;
process.env.SESSION_SECRET = 'synthetic-postgres-backup-test-secret-only-2026';
async function fixture(t: TestContext) {
  const url = new URL(target!);
  assert.ok(['localhost','127.0.0.1','::1'].includes(url.hostname.replace('[','').replace(']','')),'Only loopback test databases are allowed.');
  assert.ok(url.pathname.includes('test') || url.pathname.includes('fixture'),'The database must be explicitly named test/fixture.');
  const schema = 'thienstore_test_' + randomUUID().replaceAll('-','');
  const directory = await mkdtemp(join(process.cwd(),'.postgres-backup-test-'));
  const environment = { DATABASE_URL: target!,NODE_ENV: 'test',APP_ENV: 'test',POSTGRES_SCHEMA: schema,POSTGRES_POOL_MAX: '3',POSTGRES_BACKUP_DIR: directory };
  const pool = createPostgresPool(environment); const databases: string[] = [];
  t.after(async () => {
    try {
      for (const name of databases) { assert.match(name,/^thienstore_restore_test_[a-f0-9]{32}$/); assert.notEqual(name,url.pathname.slice(1)); await pool.query('DROP DATABASE IF EXISTS "' + name + '" WITH (FORCE)'); }
      await pool.query('DROP SCHEMA IF EXISTS ' + postgresIdentifier(schema) + ' CASCADE');
    } finally {
      await pool.end(); assert.equal(dirname(resolve(directory)),resolve(process.cwd())); assert.ok(basename(directory).startsWith('.postgres-backup-test-')); await rm(directory,{ recursive: true,force: true });
    }
  });
  await migratePostgres(pool,{ schema });
  async function freshDatabase() {
    const name = 'thienstore_restore_test_' + randomUUID().replaceAll('-',''); databases.push(name);
    await pool.query('CREATE DATABASE "' + name + '" TEMPLATE template0');
    const connection = new URL(target!); connection.pathname = '/' + name;
    return { name,url: connection.toString() };
  }
  return { pool,schema,directory,environment,store: createPostgresBackupStore(pool,environment),freshDatabase };
}
async function cli(file: string,args: string[],environment: Record<string,string>): Promise<{ code: number | null; stdout: string; stderr: string }> {
  const child = spawn(process.execPath,['--experimental-strip-types',file,...args],{ env: { ...process.env,...environment },windowsHide: true,stdio: ['ignore','pipe','pipe'] });
  let stdout = ''; let stderr = ''; child.stdout.on('data',chunk => { stdout += chunk; }); child.stderr.on('data',chunk => { stderr += chunk; });
  return new Promise((yes,no) => { child.once('error',no); child.once('close',code => yes({ code,stdout,stderr })); });
}

test('real PostgreSQL backups and offline fresh-database restore preserve data and fail closed', { skip: target ? false : 'Set TEST_POSTGRES_URL for real isolated PostgreSQL tests.',timeout: 180_000 },async t => {
  await t.test('actual pg_dump/pg_restore round trip preserves encrypted fulfillment, payment replay guard, constraints and audit',async t => {
    const { pool,environment,store,directory,freshDatabase,schema } = await fixture(t);
    const auth = createPostgresAuthStore(pool); const user = await auth.createCustomer('Synthetic Backup Customer','0900000000',hashCustomerPassword('Synthetic-Backup!123'));
    const commerce = createPostgresCommerceStore(pool,{ salesConfiguration: () => ({ paymentSandbox: 'true' }) });
    const product = await commerce.saveProduct({ slug: 'synthetic-backup-product',name: 'Synthetic backup product',description: '',kind: 'digital',fulfillment: 'instant',price: 25_000,durationDays: 0,warrantyDays: 7,active: true });
    await commerce.addInventory(product.id,['SYNTHETIC-BACKUP-CREDENTIAL|Synthetic-Only!']); await commerce.setCartItem(user.id,product.id,1);
    const order = await commerce.checkout(user.id,randomUUID(),JSON.stringify({ privacy: privacyNoticeVersion,terms: commerceTermsVersion }));
    assert.equal(await commerce.confirmPayment('synthetic-backup-payment',order.id,order.totalAmount,'{}'),'confirmed');
    const backup = await store.createBackup('bootstrap'); assert.equal(backup.status,'verified'); assert.ok(backup.sizeBytes > 1000); assert.match(backup.sha256!,/^[a-f0-9]{64}$/);
    const archive = join(directory,backup.fileName); assert.equal((await readFile(archive)).subarray(0,5).toString(),'PGDMP');
    const manifest = JSON.parse(await readFile(archive + '.json','utf8')); assert.equal(manifest.id,backup.id); assert.equal(manifest.schema,schema); assert.ok(!JSON.stringify(manifest).includes(new URL(target!).password));
    assert.equal((await store.verifyBackup(backup.id,'bootstrap')).status,'verified');
    await auth.createCustomer('After Snapshot','0900000001',hashCustomerPassword('Synthetic-After!123'));
    const destination = await freshDatabase();
    assert.equal((await restorePostgresBackup(archive,destination.name,{ ...environment,RESTORE_DATABASE_URL: destination.url })).restored,true);
    const restoredPool = createPostgresPool({ ...environment,DATABASE_URL: destination.url,POSTGRES_POOL_MAX: '2' });
    try {
      const restored = createPostgresCommerceStore(restoredPool,{ salesConfiguration: () => ({ paymentSandbox: 'true' }) });
      assert.equal((await restoredPool.query('SELECT count(*)::integer AS count FROM users')).rows[0].count,1);
      assert.equal((await restoredPool.query('SELECT count(*)::integer AS count FROM commerce_payments')).rows[0].count,1);
      assert.deepEqual((await restored.getOrder(order.id,user.id))!.items[0].deliveries,['SYNTHETIC-BACKUP-CREDENTIAL|Synthetic-Only!']);
      assert.equal(await restored.confirmPayment('synthetic-backup-payment',order.id,order.totalAmount,'{}'),'duplicate');
      assert.ok(!String((await restoredPool.query('SELECT encrypted FROM commerce_inventory')).rows[0].encrypted).includes('SYNTHETIC-BACKUP-CREDENTIAL'));
      assert.equal((await restoredPool.query("SELECT count(*)::integer AS count FROM postgres_backup_audit WHERE action='restored'")).rows[0].count,1);
      await assert.rejects(restoredPool.query('DELETE FROM postgres_backup_audit'),/append-only/i);
      assert.equal((await restoredPool.query('SELECT count(*)::integer AS count FROM pg_constraint WHERE connamespace=$1::regnamespace AND NOT convalidated',[schema])).rows[0].count,0);
    } finally { await restoredPool.end(); }
    assert.equal((await pool.query('SELECT count(*)::integer AS count FROM users')).rows[0].count,2);
    await assert.rejects(restorePostgresBackup(archive,destination.name,{ ...environment,RESTORE_DATABASE_URL: destination.url }),hasCode('target_not_empty'));
  });

  await t.test('restore refuses missing target, wrong confirmation, source database and existing user data without changes',async t => {
    const { store,environment,directory,freshDatabase } = await fixture(t); const backup = await store.createBackup('bootstrap'); const archive = join(directory,backup.fileName);
    await assert.rejects(restorePostgresBackup(archive,'unused',environment),hasCode('restore_target_required'));
    await assert.rejects(restorePostgresBackup(archive,'wrong',{ ...environment,RESTORE_DATABASE_URL: target! }),hasCode('confirmation_required'));
    await assert.rejects(restorePostgresBackup(archive,new URL(target!).pathname.slice(1),{ ...environment,RESTORE_DATABASE_URL: target! }),hasCode('same_database'));
    const destination = await freshDatabase(); const guard = createPostgresPool({ ...environment,DATABASE_URL: destination.url });
    await guard.query("CREATE TABLE public.synthetic_preserve(value text); INSERT INTO public.synthetic_preserve VALUES('PRESERVE-SYNTHETIC-EXISTING-DATA')");
    await assert.rejects(restorePostgresBackup(archive,destination.name,{ ...environment,RESTORE_DATABASE_URL: destination.url }),hasCode('target_not_empty'));
    assert.equal((await guard.query('SELECT value FROM public.synthetic_preserve')).rows[0].value,'PRESERVE-SYNTHETIC-EXISTING-DATA'); await guard.end();
  });

  await t.test('restore rejects an active client on an otherwise empty fresh target',async t => {
    const { store,environment,directory,freshDatabase } = await fixture(t); const backup = await store.createBackup('bootstrap'); const destination = await freshDatabase();
    const other = createPostgresPool({ ...environment,DATABASE_URL: destination.url }); await other.query('SELECT 1');
    try { await assert.rejects(restorePostgresBackup(join(directory,backup.fileName),destination.name,{ ...environment,RESTORE_DATABASE_URL: destination.url }),hasCode('target_in_use')); }
    finally { await other.end(); }
  });

  await t.test('checksum corruption is persisted as failure and never restored',async t => {
    const { pool,store,environment,directory,freshDatabase } = await fixture(t); const backup = await store.createBackup('bootstrap'); const archive = join(directory,backup.fileName);
    await appendFile(archive,'SYNTHETIC-CORRUPTION');
    await assert.rejects(store.verifyBackup(backup.id,'bootstrap'),hasCode('checksum_mismatch'));
    const selected = (await store.listBackups()).items[0]; assert.equal(selected.status,'failed'); assert.equal(selected.errorCode,'checksum_mismatch');
    assert.equal((await pool.query("SELECT count(*)::integer AS count FROM postgres_backup_audit WHERE action='verification_failed'")).rows[0].count,1);
    const destination = await freshDatabase(); await assert.rejects(restorePostgresBackup(archive,destination.name,{ ...environment,RESTORE_DATABASE_URL: destination.url }),hasCode('checksum_mismatch'));
  });

  await t.test('manifest mismatch, unsupported migration history and schema mismatch fail before any restore',async t => {
    const { store,environment,directory,freshDatabase } = await fixture(t); const backup = await store.createBackup('bootstrap'); const archive = join(directory,backup.fileName); const text = await readFile(archive + '.json','utf8'); const original = JSON.parse(text); const destination = await freshDatabase();
    await writeFile(archive + '.json',JSON.stringify({ ...original,migrations: [{ ...original.migrations[0],checksum: '0'.repeat(64) },...original.migrations.slice(1)] }));
    await assert.rejects(restorePostgresBackup(archive,destination.name,{ ...environment,RESTORE_DATABASE_URL: destination.url }),hasCode('migration_mismatch'));
    await writeFile(archive + '.json',text);
    await assert.rejects(restorePostgresBackup(archive,destination.name,{ ...environment,POSTGRES_SCHEMA: 'different_schema',RESTORE_DATABASE_URL: destination.url }),hasCode('schema_mismatch'));
    await writeFile(archive + '.json','{}');
    await assert.rejects(restorePostgresBackup(archive,destination.name,{ ...environment,RESTORE_DATABASE_URL: destination.url }),hasCode('invalid_manifest'));
  });

  await t.test('concurrent backup calls serialize; failed size limit leaves audited failed job and no partial artifact',async t => {
    const { pool,store,environment,directory } = await fixture(t);
    const attempts = await Promise.allSettled([store.createBackup('bootstrap'),store.createBackup('bootstrap')]);
    assert.equal(attempts.filter(result => result.status === 'fulfilled').length,1); for (const result of attempts) if (result.status === 'rejected') assert.ok(hasCode('busy')(result.reason));
    const limited = createPostgresBackupStore(pool,{ ...environment,POSTGRES_BACKUP_MAX_BYTES: '1024' });
    await assert.rejects(limited.createBackup('bootstrap'),hasCode('storage_limit'));
    assert.equal((await store.listBackups({ status: 'failed' })).total,1); assert.ok(!(await readdir(directory)).some(name => name.endsWith('.partial')));
    assert.equal((await pool.query("SELECT count(*)::integer AS count FROM postgres_backup_audit WHERE action='failed'")).rows[0].count,1);
  });

  await t.test('tool configuration is lazy, production fails closed, invalid paths never create archives and DTOs omit secrets',async t => {
    const { pool,environment,directory,store } = await fixture(t);
    const unavailable = createPostgresBackupStore(pool,{ ...environment,PG_DUMP_PATH: join(directory,'missing-tool') });
    assert.equal((await unavailable.capabilities()).available,false); await assert.rejects(unavailable.createBackup('bootstrap'),hasCode('tools_unavailable'));
    const production = createPostgresBackupStore(pool,{ ...environment,NODE_ENV: 'production',POSTGRES_SSL_MODE: 'verify-full' }); assert.equal((await production.capabilities()).available,false);
    const unsafe = createPostgresBackupStore(pool,{ ...environment,POSTGRES_BACKUP_DIR: resolve('public') }); await assert.rejects(unsafe.createBackup('bootstrap'),hasCode('unsafe_path'));
    await assert.rejects(store.verifyBackup('../escape','bootstrap'),hasCode('not_found'));
    const data = JSON.stringify(await store.listBackups()); assert.ok(!data.includes(new URL(target!).password)); assert.ok(!data.includes(directory)); assert.ok(!data.includes('DATABASE_URL'));
    assert.equal((await readdir(directory)).length,0);
  });

  await t.test('CLI uses real repositories and restore confirmation errors do not disclose URL/password',async t => {
    const { environment } = await fixture(t);
    const created = await cli('scripts/postgres-backup.mjs',['create'],environment); assert.equal(created.code,0,created.stderr); const backup = JSON.parse(created.stdout); assert.equal(backup.status,'verified');
    const checked = await cli('scripts/postgres-backup.mjs',['verify',backup.id],environment); assert.equal(checked.code,0,checked.stderr);
    const refused = await cli('scripts/postgres-restore.mjs',[join(environment.POSTGRES_BACKUP_DIR,backup.fileName),'wrong'],{ ...environment,RESTORE_DATABASE_URL: target! }); assert.equal(refused.code,1); assert.ok(!refused.stderr.includes(new URL(target!).password)); assert.ok(!refused.stderr.includes(target!));
  });

  await t.test('audit finalization failure never publishes a usable archive and is recorded as failed',async t => {
    const { pool,store,directory } = await fixture(t);
    await pool.query("CREATE FUNCTION synthetic_backup_audit_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='created' THEN RAISE EXCEPTION 'Synthetic backup audit failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER synthetic_backup_audit_failure BEFORE INSERT ON postgres_backup_audit FOR EACH ROW EXECUTE FUNCTION synthetic_backup_audit_failure()");
    await assert.rejects(store.createBackup('bootstrap'),hasCode('operation_failed'));
    const list = await store.listBackups(); assert.equal(list.total,1); assert.equal(list.items[0].status,'failed');
    assert.equal((await pool.query("SELECT count(*)::integer AS count FROM postgres_backup_audit WHERE action='created'")).rows[0].count,0);
    assert.equal((await pool.query("SELECT count(*)::integer AS count FROM postgres_backup_audit WHERE action='failed'")).rows[0].count,1);
    assert.deepEqual(await readdir(directory),[]);
  });
});
