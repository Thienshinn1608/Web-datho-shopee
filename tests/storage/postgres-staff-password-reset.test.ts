import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { createStaffSession, readStaffSessionAsync } from '../../lib/auth/admin-principal.ts';
import { hashCustomerPassword, hashEmailOtp, hashPasswordResetOtp, verifyCustomerPassword } from '../../lib/auth/customer-auth.ts';
import { hashStaffPasswordResetOtp } from '../../lib/auth/staff-password-reset.ts';
import { EmailVerificationError, RegistrationCooldownError } from '../../lib/storage/errors.ts';
import { createPostgresAuthStore } from '../../lib/storage/postgres-auth.ts';
import { createPostgresStaffStore } from '../../lib/storage/postgres-operational.ts';
import { createPostgresStaffPasswordResetStore } from '../../lib/storage/postgres-staff-password-reset.ts';
import { createPostgresPool, migratePostgres, postgresIdentifier } from '../../lib/storage/postgres.ts';

const target = process.env.TEST_POSTGRES_URL;
const at = Date.parse('2026-11-20T00:00:00Z');
const originalPassword = 'Synthetic-staff-123!';
const nextPassword = 'Synthetic-new-staff-456!';
process.env.SESSION_SECRET = 'staff-reset-synthetic-test-session-secret-32';

test('staff recovery uses isolated PostgreSQL challenges, revokes sessions and preserves customer accounts', {
  skip: target ? false : 'Set TEST_POSTGRES_URL to an isolated local test database.', timeout: 90_000,
}, async t => {
  const url = new URL(target!);
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(url.hostname.replace(/^\[|\]$/g, '')));
  assert.match(url.pathname, /(^|_|\/)(test|fixture)(_|$)/i);
  const schema = 'thienstore_test_' + randomUUID().replaceAll('-', '');
  const pool = createPostgresPool({ DATABASE_URL: target!, NODE_ENV: 'test', POSTGRES_SCHEMA: schema, POSTGRES_POOL_MAX: '6' });
  t.after(async () => {
    try { await pool.query('DROP SCHEMA IF EXISTS ' + postgresIdentifier(schema) + ' CASCADE'); }
    finally { await pool.end(); }
  });
  assert.ok((await migratePostgres(pool, { schema })).currentVersion >= 26);
  assert.equal((await migratePostgres(pool, { schema })).applied.length, 0);
  const staff = createPostgresStaffStore(pool);
  const recovery = createPostgresStaffPasswordResetStore(pool);
  const customers = createPostgresAuthStore(pool);
  const nextHash = hashCustomerPassword(nextPassword);
  const role = await staff.saveRole({ name: 'Synthetic recovery role', description: '', permissions: ['dashboard.read'] }, undefined, 'synthetic-admin');
  async function employee(username: string) {
    return staff.saveStaff({ username, name: 'Synthetic employee', email: username + '@example.test', password: originalPassword, roleId: role.id, status: 'active' }, undefined, 'synthetic-admin');
  }
  async function challenge(email: string, code = '123456', now = at) {
    const otpHash = hashStaffPasswordResetOtp(email, code);
    assert.equal(await recovery.start({ email, otpHash }, now), true);
    return otpHash;
  }

  await t.test('a successful reset is atomic, single-use, audited and invalidates old staff sessions only', async () => {
    const user = await employee('reset.success');
    const customerHash = hashCustomerPassword('Customer-own-password-123!');
    await customers.startEmailRegistration({ email: user.email, name: 'Synthetic customer', passwordHash: customerHash, privacyConsentVersion: 'fixture-v1', otpHash: hashEmailOtp(user.email, '654321') }, at);
    const customer = await customers.completeEmailRegistration(user.email, hashEmailOtp(user.email, '654321'), at + 1000);
    const identity = (await staff.getSessionIdentity(user.id))!;
    const cookie = createStaffSession(identity, at + 1000);
    const otpHash = await challenge(user.email);
    const stored = (await pool.query('SELECT otp_hash,expires_at,last_sent_at FROM staff_password_resets WHERE staff_id=$1', [user.id])).rows[0];
    assert.equal(stored.otp_hash, otpHash);
    assert.notEqual(stored.otp_hash, '123456');
    assert.equal(stored.expires_at.getTime() - stored.last_sent_at.getTime(), 600_000);
    const completions = await Promise.allSettled([recovery.complete(user.email, otpHash, nextHash, at + 2000), recovery.complete(user.email, otpHash, nextHash, at + 2000)]);
    assert.equal(completions.filter(result => result.status === 'fulfilled').length, 1);
    assert.ok((completions.find(result => result.status === 'rejected') as PromiseRejectedResult).reason instanceof EmailVerificationError);
    assert.equal(await readStaffSessionAsync(cookie, staff, at + 3000), null);
    const updated = (await staff.getSessionIdentity(user.id))!;
    assert.equal(updated.credentialVersion, identity.credentialVersion + 1);
    assert.equal(updated.roleId, identity.roleId);
    assert.ok(verifyCustomerPassword(nextPassword, updated.passwordHash));
    assert.equal(await staff.authenticate(user.username, originalPassword), null);
    assert.equal((await staff.authenticate(user.username, nextPassword))?.id, user.id);
    assert.equal((await customers.getCustomer(customer.id))?.passwordHash, customerHash);
    assert.ok((await staff.listAudit()).some(row => row.action === 'staff.password_reset' && row.targetId === user.id && row.actor === 'staff:' + user.id));
  });

  await t.test('customer OTP purposes cannot reset a staff account', async () => {
    const user = await employee('reset.purpose');
    const correct = await challenge(user.email);
    assert.notEqual(correct, hashEmailOtp(user.email, '123456'));
    assert.notEqual(correct, hashPasswordResetOtp(user.email, '123456'));
    for (const invalid of [hashEmailOtp(user.email, '123456'), hashPasswordResetOtp(user.email, '123456')]) {
      await assert.rejects(recovery.complete(user.email, invalid, nextHash, at + 1000), EmailVerificationError);
    }
    assert.equal((await pool.query('SELECT attempts FROM staff_password_resets WHERE staff_id=$1', [user.id])).rows[0].attempts, 2);
    await recovery.complete(user.email, correct, nextHash, at + 2000);
  });

  await t.test('five concurrent incorrect attempts revoke verification and retain the resend cooldown', async () => {
    const user = await employee('reset.attempts');
    const correct = await challenge(user.email);
    const attempts = await Promise.allSettled(Array.from({ length: 5 }, () => recovery.complete(user.email, hashStaffPasswordResetOtp(user.email, '000000'), nextHash, at + 1000)));
    assert.ok(attempts.every(result => result.status === 'rejected'));
    assert.equal((await pool.query('SELECT attempts FROM staff_password_resets WHERE staff_id=$1', [user.id])).rows[0].attempts, 5);
    await assert.rejects(recovery.complete(user.email, correct, nextHash, at + 2000), EmailVerificationError);
    await assert.rejects(recovery.start({ email: user.email, otpHash: correct }, at + 30_000), RegistrationCooldownError);
    const replacement = await challenge(user.email, '222222', at + 61_000);
    await assert.rejects(recovery.complete(user.email, correct, nextHash, at + 62_000), EmailVerificationError);
    await recovery.complete(user.email, replacement, nextHash, at + 63_000);
  });

  await t.test('concurrent sends produce one challenge and expired codes do not change the password', async () => {
    const user = await employee('reset.expiry');
    const originalHash = (await staff.getSessionIdentity(user.id))!.passwordHash;
    const otpHash = hashStaffPasswordResetOtp(user.email, '123456');
    const sends = await Promise.allSettled([recovery.start({ email: user.email, otpHash }, at), recovery.start({ email: user.email, otpHash }, at)]);
    assert.equal(sends.filter(result => result.status === 'fulfilled').length, 1);
    assert.ok((sends.find(result => result.status === 'rejected') as PromiseRejectedResult).reason instanceof RegistrationCooldownError);
    await assert.rejects(recovery.complete(user.email, otpHash, nextHash, at + 600_000), EmailVerificationError);
    assert.equal((await staff.getSessionIdentity(user.id))!.passwordHash, originalHash);
  });

  await t.test('locked, archived and changed staff credentials cannot use an earlier challenge', async () => {
    const user = await employee('reset.changed');
    let otpHash = await challenge(user.email);
    let current = await staff.setStaffStatus(user.id, 'locked', user.version, 'synthetic-admin');
    assert.equal(await recovery.start({ email: user.email, otpHash }, at + 61_000), false);
    await assert.rejects(recovery.complete(user.email, otpHash, nextHash, at + 2000), EmailVerificationError);
    current = await staff.setStaffStatus(user.id, 'active', current.version, 'synthetic-admin');
    otpHash = await challenge(user.email, '222222', at + 62_000);
    current = await staff.resetPassword(user.id, originalPassword, current.version, 'synthetic-admin');
    await assert.rejects(recovery.complete(user.email, otpHash, nextHash, at + 63_000), EmailVerificationError);
    otpHash = await challenge(user.email, '333333', at + 124_000);
    await staff.setStaffStatus(user.id, 'archived', current.version, 'synthetic-admin');
    await assert.rejects(recovery.complete(user.email, otpHash, nextHash, at + 125_000), EmailVerificationError);
    assert.equal(await recovery.start({ email: user.email, otpHash }, at + 185_000), false);
  });

  await t.test('unknown accounts have no challenge and email/profile changes invalidate earlier codes', async () => {
    assert.equal(await recovery.start({ email: 'missing@example.test', otpHash: hashStaffPasswordResetOtp('missing@example.test', '123456') }, at), false);
    const user = await employee('reset.email');
    const otpHash = await challenge(user.email);
    await staff.saveStaff({ ...user, email: 'reset.new-email@example.test', expectedVersion: user.version }, user.id, 'synthetic-admin');
    await assert.rejects(recovery.complete(user.email, otpHash, nextHash, at + 1000), EmailVerificationError);
    const reassigned = await staff.saveStaff({ username: 'reset.reassigned', name: 'Synthetic employee', email: user.email, password: originalPassword, roleId: role.id, status: 'active' }, undefined, 'synthetic-admin');
    const fresh = await challenge(reassigned.email, '222222', at + 2000);
    await recovery.complete(reassigned.email, fresh, nextHash, at + 3000);
    assert.ok(verifyCustomerPassword(nextPassword, (await staff.getSessionIdentity(reassigned.id))!.passwordHash));
    assert.ok(verifyCustomerPassword(originalPassword, (await staff.getSessionIdentity(user.id))!.passwordHash));
  });

  await t.test('an inactive role blocks recovery and delivery cancellation only removes its own challenge', async () => {
    const user = await employee('reset.cancel');
    const old = await challenge(user.email);
    const fresh = await challenge(user.email, '222222', at + 61_000);
    await recovery.cancel(user.email, old);
    assert.equal((await pool.query('SELECT otp_hash FROM staff_password_resets WHERE staff_id=$1', [user.id])).rows[0].otp_hash, fresh);
    await recovery.cancel(user.email, fresh);
    await assert.rejects(recovery.complete(user.email, fresh, nextHash, at + 62_000), EmailVerificationError);
    const pending = await challenge(user.email, '333333', at + 63_000);
    await pool.query("UPDATE staff_roles SET status='archived',version=version+1 WHERE id=$1", [role.id]);
    await assert.rejects(recovery.complete(user.email, pending, nextHash, at + 64_000), EmailVerificationError);
    assert.equal(await recovery.start({ email: user.email, otpHash: pending }, at + 124_000), false);
  });
});
