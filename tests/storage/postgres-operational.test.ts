import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { createStaffSession, hasAdminPermission, readStaffSessionAsync } from '../../lib/auth/admin-principal.ts';
import { mutateAdminCarrierAsync, readAdminCarriersAsync } from '../../lib/admin/carriers.ts';
import { mutateAdminStaffAsync, readAdminStaffAsync } from '../../lib/admin/rbac.ts';
import { CommerceError } from '../../lib/commerce/types.ts';
import { createPostgresCarrierStore, createPostgresStaffStore } from '../../lib/storage/postgres-operational.ts';
import { createPostgresPool, migratePostgres, postgresIdentifier } from '../../lib/storage/postgres.ts';

const target = process.env.TEST_POSTGRES_URL;
const actor = 'synthetic-bootstrap-admin';
const password = 'Synthetic-Staff!123';
const roleInput = { name: 'Synthetic customer support',description: 'Fixture role',permissions: ['dashboard.read','customers.read'] };
const carrierInput = { code: 'SYNTH',name: 'Synthetic carrier',region: 'Fixture region',trackingUrl: 'https://example.test/tracking/{trackingNumber}',baseFee: 15_000,deliveryEstimate: 'Fixture only',status: 'active' };
function staffInput(roleId: string, username: string) { return { username,name: 'Synthetic staff',email: username + '@example.test',roleId,status: 'active',password }; }
function statusError(status: number) { return (error: unknown) => error instanceof CommerceError && error.status === status; }
process.env.SESSION_SECRET = 'postgres-operational-synthetic-session-secret';

test('real PostgreSQL operational stores preserve staff security and carrier transactions', {
  skip: target ? false : 'Set TEST_POSTGRES_URL to an isolated local test database.',timeout: 90_000,
}, async t => {
  let url: URL;
  try { url = new URL(target!); } catch { throw new Error('Invalid isolated PostgreSQL test target.'); }
  assert.ok(['localhost','127.0.0.1','::1'].includes(url.hostname.replace(/^\[|\]$/g,'')),'Test database must use loopback.');
  assert.match(url.pathname,/(^|_|\/)(test|fixture)(_|$)/i,'Database must explicitly be named test/fixture.');
  const schema = 'thienstore_test_' + randomUUID().replaceAll('-','');
  const pool = createPostgresPool({ DATABASE_URL: target!,NODE_ENV: 'test',POSTGRES_SCHEMA: schema,POSTGRES_POOL_MAX: '8' });
  t.after(async () => {
    try { await pool.query('DROP SCHEMA IF EXISTS ' + postgresIdentifier(schema) + ' CASCADE'); }
    finally { await pool.end(); }
  });
  const migration = await migratePostgres(pool,{ schema });
  assert.ok(migration.currentVersion >= 7);
  assert.equal((await migratePostgres(pool,{ schema })).applied.length,0);
  const staff = createPostgresStaffStore(pool);
  const carriers = createPostgresCarrierStore(pool);

  await t.test('async API services resolve real repository values and share filter/mutation validation', async () => {
    const roleResult = await mutateAdminStaffAsync(staff,{ ...roleInput,name: 'Synthetic adapter role',action: 'saveRole' },actor);
    assert.ok('role' in roleResult && roleResult.role);
    if (!('role' in roleResult) || !roleResult.role) throw new Error('Expected role response.');
    const saved = await mutateAdminStaffAsync(staff,{ ...staffInput(roleResult.role.id,'support.adapter'),action: 'saveStaff' },actor);
    assert.ok('staff' in saved && saved.staff);
    if (!('staff' in saved) || !saved.staff) throw new Error('Expected staff response.');
    const response = await readAdminStaffAsync(staff,new URLSearchParams({ q: 'support.adapter',pageSize: '1' }));
    assert.equal(response.total,1); assert.equal(response.items[0].id,saved.staff.id);
    assert.ok(Array.isArray(response.roles)); assert.ok(Array.isArray(response.audit));
    await assert.rejects(readAdminStaffAsync(staff,new URLSearchParams({ status: 'invalid' })),statusError(400));
    await assert.rejects(mutateAdminStaffAsync(staff,{ action: 'status',id: saved.staff.id,status: 'active',expectedVersion: 0 },actor),statusError(400));
    await assert.rejects(mutateAdminStaffAsync(staff,{ action: 'unsupported',id: saved.staff.id,expectedVersion: 1 },actor),statusError(400));
    const carrier = (await mutateAdminCarrierAsync(carriers,{ ...carrierInput,code: 'ADAPTER',action: 'save' },actor)).carrier;
    const selected = await readAdminCarriersAsync(carriers,new URLSearchParams({ carrier: carrier.id,q: 'ADAPTER' }));
    assert.equal(selected.selected?.id,carrier.id); assert.equal(selected.audit[0].actor,actor);
    assert.equal((await mutateAdminCarrierAsync(carriers,{ action: 'archive',id: carrier.id,expectedVersion: 1 },actor)).carrier.status,'archived');
    await assert.rejects(readAdminCarriersAsync(carriers,new URLSearchParams({ carrier: randomUUID() })),statusError(404));
    await assert.rejects(readAdminCarriersAsync(carriers,new URLSearchParams({ status: 'unsupported' })),statusError(400));
    await assert.rejects(mutateAdminCarrierAsync(carriers,{ action: 'unsupported' },actor),statusError(400));
  });

  await t.test('safe staff CRUD, case-normalized uniqueness, pagination and immutable audit', async () => {
    const role = await staff.saveRole(roleInput,undefined,actor);
    await assert.rejects(staff.saveRole({ ...roleInput,name: roleInput.name.toUpperCase() },undefined,actor),statusError(409));
    const user = await staff.saveStaff(staffInput(role.id,'support.crud'),undefined,actor);
    assert.equal(user.version,1);
    assert.equal((await staff.listRoles()).find(item => item.id === role.id)?.staffCount,1);
    await assert.rejects(staff.saveStaff(staffInput(role.id,'support.crud'),undefined,actor),statusError(409));
    await assert.rejects(staff.saveStaff(staffInput(role.id,process.env.ADMIN_USERNAME || 'admin'),undefined,actor),statusError(400));
    await assert.rejects(staff.archiveRole(role.id,role.version,actor),statusError(409));
    const safe = JSON.stringify([user,await staff.listStaff({}),await staff.listRoles(),await staff.listAudit()]);
    for (const forbidden of ['passwordHash','password_hash','credentialVersion',password]) assert.equal(safe.includes(forbidden),false);
    assert.equal((await staff.listStaff({ query: "' OR 1=1 --" })).total,0);
    assert.equal((await staff.listStaff({ query: '%' })).total,0);
    assert.equal((await staff.listStaff({ roleId: 'invalid-uuid' })).total,0);
    assert.equal((await staff.listStaff({},999999,1000)).pageSize,50);
    assert.equal(await staff.getStaff('invalid-uuid'),null);
    assert.equal(await staff.getSessionIdentity('invalid-uuid'),null);
    const updated = await staff.saveStaff({ ...staffInput(role.id,'support.crud'),name: 'Updated synthetic staff',expectedVersion: 1 },user.id,actor);
    assert.equal(updated.version,2);
    await assert.rejects(staff.saveStaff({ ...staffInput(role.id,'support.crud'),expectedVersion: 1 },user.id,actor),statusError(409));
    const archived = await staff.setStaffStatus(user.id,'archived',2,actor);
    assert.equal(archived.version,3);
    await assert.rejects(staff.setStaffStatus(user.id,'active',3,actor),statusError(409));
    assert.equal((await staff.archiveRole(role.id,role.version,actor)).status,'archived');
    await assert.rejects(pool.query('DELETE FROM staff_roles WHERE id=$1',[role.id]),error => ['23503','23001'].includes((error as {code?:string}).code || ''));
    await assert.rejects(pool.query('DELETE FROM staff_audit'),error => (error as {code?:string}).code === '55000');
    const audit = await staff.listAudit(1,50);
    assert.ok(audit.some(item => item.action === 'staff.created' && item.targetId === user.id && item.actor === actor));
  });

  await t.test('authentication reads latest credentials and role versions for async session validation', async () => {
    const role = await staff.saveRole({ ...roleInput,name: 'Synthetic session role' },undefined,actor);
    let user = await staff.saveStaff(staffInput(role.id,'support.session'),undefined,actor);
    assert.equal(await staff.authenticate(user.username,'wrong-password'),null);
    assert.equal(await staff.authenticate('unknown-synthetic-user',password),null);
    const identity = (await staff.authenticate('  SUPPORT.SESSION  ',password))!;
    assert.ok(identity);
    assert.ok((await staff.getStaff(user.id))?.lastLoginAt);
    const now = Date.now();
    const token = () => staff.getSessionIdentity(user.id).then(value => createStaffSession(value!,now));
    let previous = createStaffSession(identity,now);
    const principal = await readStaffSessionAsync(previous,staff,now);
    assert.equal(principal?.id,user.id);
    assert.equal(hasAdminPermission(principal,'customers.read'),true);
    assert.equal(hasAdminPermission(principal,'products.write'),false);
    assert.equal(JSON.stringify(principal).includes(identity.passwordHash),false);
    assert.equal(await readStaffSessionAsync(previous + 'x',staff,now),null);
    assert.equal(await readStaffSessionAsync(previous,staff,now + 8*60*60*1000),null);
    await staff.saveRole({ ...roleInput,name: role.name,permissions: ['dashboard.read'],expectedVersion: role.version },role.id,actor);
    assert.equal(await readStaffSessionAsync(previous,staff,now),null);
    previous = await token();
    user = await staff.setStaffStatus(user.id,'locked',user.version,actor);
    assert.equal(await readStaffSessionAsync(previous,staff,now),null);
    assert.equal(await staff.authenticate(user.username,password),null);
    user = await staff.setStaffStatus(user.id,'active',user.version,actor);
    assert.equal(await readStaffSessionAsync(previous,staff,now),null,'unlock cannot revive old token');
    const nextRole = await staff.saveRole({ ...roleInput,name: 'Synthetic reassignment role' },undefined,actor);
    previous = await token();
    user = await staff.saveStaff({ ...staffInput(nextRole.id,user.username),expectedVersion: user.version },user.id,actor);
    assert.equal(await readStaffSessionAsync(previous,staff,now),null);
    previous = await token();
    user = await staff.saveStaff({ ...staffInput(nextRole.id,'support.renamed'),expectedVersion: user.version },user.id,actor);
    assert.equal(await readStaffSessionAsync(previous,staff,now),null);
    previous = await token();
    user = await staff.resetPassword(user.id,'Changed-Synthetic!456',user.version,actor);
    assert.equal(await readStaffSessionAsync(previous,staff,now),null);
    assert.equal(await staff.authenticate(user.username,password),null);
    assert.ok(await staff.authenticate(user.username,'Changed-Synthetic!456'));
    previous = await token();
    await staff.setStaffStatus(user.id,'archived',user.version,actor);
    assert.equal(await readStaffSessionAsync(previous,staff,now),null);
  });

  await t.test('concurrent staff edits reject stale versions and role archive cannot race assignment', async () => {
    const role = await staff.saveRole({ ...roleInput,name: 'Synthetic concurrency role' },undefined,actor);
    const user = await staff.saveStaff(staffInput(role.id,'support.concurrent'),undefined,actor);
    const changes = await Promise.allSettled([
      staff.saveStaff({ ...staffInput(role.id,user.username),name: 'First update',expectedVersion: 1 },user.id,actor),
      staff.saveStaff({ ...staffInput(role.id,user.username),name: 'Second update',expectedVersion: 1 },user.id,actor),
    ]);
    assert.equal(changes.filter(result => result.status === 'fulfilled').length,1);
    assert.ok(statusError(409)((changes.find(result => result.status === 'rejected') as PromiseRejectedResult).reason));
    const raceRole = await staff.saveRole({ ...roleInput,name: 'Synthetic assignment race' },undefined,actor);
    const race = await Promise.allSettled([
      staff.archiveRole(raceRole.id,1,actor),
      staff.saveStaff(staffInput(raceRole.id,'support.race'),undefined,actor),
    ]);
    assert.equal(race.filter(result => result.status === 'fulfilled').length,1);
    const invalid = await pool.query("SELECT COUNT(*) AS total FROM staff_users s JOIN staff_roles r ON r.id=s.role_id WHERE s.status<>'archived' AND r.status='archived'");
    assert.equal(Number(invalid.rows[0].total),0);
  });

  await t.test('staff mutation and password reset roll back if audit persistence fails', async () => {
    const role = await staff.saveRole({ ...roleInput,name: 'Synthetic rollback role' },undefined,actor);
    await pool.query("CREATE FUNCTION reject_staff_fixture_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action IN ('staff.created','staff.password_reset') THEN RAISE EXCEPTION 'synthetic audit unavailable'; END IF; RETURN NEW; END $$");
    await pool.query('CREATE TRIGGER reject_staff_fixture_audit BEFORE INSERT ON staff_audit FOR EACH ROW EXECUTE FUNCTION reject_staff_fixture_audit()');
    await assert.rejects(staff.saveStaff(staffInput(role.id,'support.rollback'),undefined,actor),/synthetic audit unavailable/);
    assert.equal((await staff.listStaff({ query: 'support.rollback' })).total,0);
    await pool.query('DROP TRIGGER reject_staff_fixture_audit ON staff_audit');
    const user = await staff.saveStaff(staffInput(role.id,'support.rollback'),undefined,actor);
    await pool.query('CREATE TRIGGER reject_staff_fixture_audit BEFORE INSERT ON staff_audit FOR EACH ROW EXECUTE FUNCTION reject_staff_fixture_audit()');
    await assert.rejects(staff.resetPassword(user.id,'Never-Saved!456',user.version,actor),/synthetic audit unavailable/);
    assert.equal((await staff.getStaff(user.id))?.version,1);
    assert.ok(await staff.authenticate(user.username,password));
    await pool.query('DROP TRIGGER reject_staff_fixture_audit ON staff_audit');
    assert.equal(JSON.stringify(await staff.listAudit(1,50)).includes('Never-Saved'),false);
    await assert.rejects(staff.saveRole({ ...roleInput,name: 'Invalid actor role' },undefined,'bad\nactor'),statusError(400));
    assert.equal((await staff.listRoles()).some(item => item.name === 'Invalid actor role'),false);
  });

  await t.test('carrier CRUD maps amounts/dates and uses literal filters and archive history', async () => {
    const carrier = await carriers.save(carrierInput,undefined,actor);
    assert.equal(carrier.baseFee,15_000);
    assert.ok(carrier.createdAt.endsWith('Z'));
    await assert.rejects(carriers.save({ ...carrierInput,code: 'synth' },undefined,actor),statusError(409));
    assert.equal((await carriers.list({ query: '%' })).total,0);
    assert.equal((await carriers.list({ query: "' OR 1=1 --" })).total,0);
    assert.equal((await carriers.list({ region: 'Fixture region',status: 'active' })).total,1);
    assert.equal((await carriers.list({},99999,1000)).pageSize,50);
    assert.equal(await carriers.get('invalid-uuid'),null);
    assert.deepEqual(await carriers.listAudit('invalid-uuid'),[]);
    const updated = await carriers.save({ ...carrierInput,name: 'Updated synthetic carrier',expectedVersion: 1 },carrier.id,actor);
    assert.equal(updated.version,2);
    await assert.rejects(carriers.save({ ...carrierInput,expectedVersion: 1 },carrier.id,actor),statusError(409));
    const archived = await carriers.archive(carrier.id,2,actor);
    assert.equal(archived.status,'archived');
    assert.equal((await carriers.archive(carrier.id,3,actor)).version,3);
    await assert.rejects(carriers.save({ ...carrierInput,expectedVersion: 3 },carrier.id,actor),statusError(409));
    const audit = await carriers.listAudit(carrier.id);
    assert.deepEqual(audit.map(item => item.action),['archived','updated','created']);
    assert.ok(audit.every(item => item.actor === actor));
    await assert.rejects(pool.query('DELETE FROM shipping_carrier_audit'),error => (error as {code?:string}).code === '55000');
    assert.ok((await carriers.list({ status: 'archived' })).items.some(item => item.id === carrier.id));
  });

  await t.test('concurrent carrier edits and duplicate codes have exactly one winner', async () => {
    const carrier = await carriers.save({ ...carrierInput,code: 'RACE' },undefined,actor);
    const changes = await Promise.allSettled([
      carriers.save({ ...carrierInput,code: 'RACE',name: 'First change',expectedVersion: 1 },carrier.id,actor),
      carriers.archive(carrier.id,1,actor),
    ]);
    assert.equal(changes.filter(result => result.status === 'fulfilled').length,1);
    assert.ok(statusError(409)((changes.find(result => result.status === 'rejected') as PromiseRejectedResult).reason));
    assert.equal((await carriers.get(carrier.id))?.version,2);
    const creates = await Promise.allSettled([
      carriers.save({ ...carrierInput,code: 'UNIQUE_RACE' },undefined,actor),
      carriers.save({ ...carrierInput,code: 'UNIQUE_RACE' },undefined,actor),
    ]);
    assert.equal(creates.filter(result => result.status === 'fulfilled').length,1);
    assert.equal((await carriers.list({ query: 'UNIQUE_RACE' })).total,1);
    assert.ok(statusError(409)((creates.find(result => result.status === 'rejected') as PromiseRejectedResult).reason));
  });

  await t.test('carrier updates roll back with audit failure and validator guards remain enabled', async () => {
    const carrier = await carriers.save({ ...carrierInput,code: 'ROLLBACK' },undefined,actor);
    await pool.query("CREATE FUNCTION reject_carrier_fixture_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic carrier audit unavailable'; END $$");
    await pool.query('CREATE TRIGGER reject_carrier_fixture_audit BEFORE INSERT ON shipping_carrier_audit FOR EACH ROW EXECUTE FUNCTION reject_carrier_fixture_audit()');
    await assert.rejects(carriers.archive(carrier.id,1,actor),/synthetic carrier audit unavailable/);
    assert.equal((await carriers.get(carrier.id))?.version,1);
    assert.equal((await carriers.get(carrier.id))?.status,'active');
    await pool.query('DROP TRIGGER reject_carrier_fixture_audit ON shipping_carrier_audit');
    await assert.rejects(carriers.save({ ...carrierInput,code: 'INVALID_URL',trackingUrl: 'https://{trackingNumber}.example.test/' },undefined,actor),statusError(400));
    await assert.rejects(carriers.save({ ...carrierInput,code: 'INVALID_FEE',baseFee: -1 },undefined,actor),statusError(400));
    await assert.rejects(carriers.save({ ...carrierInput,code: 'INVALID_ACTOR' },undefined,'bad\nactor'),statusError(400));
    assert.equal((await carriers.list({ query: 'INVALID_ACTOR' })).total,0);
  });
});
