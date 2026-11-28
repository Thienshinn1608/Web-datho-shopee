import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createStore } from '../../lib/storage/db.ts';
import { createCustomerSession, hashCustomerPassword, hashEmailOtp, hashPasswordResetOtp, safeNextPath, verifyCustomerPassword } from '../../lib/auth/customer-auth.ts';
import { readAuthenticatedCustomer } from '../../lib/auth/customer-session.ts';

process.env.SESSION_SECRET = 'sandbox-password-reset-security-secret-32-chars';
const email = 'reset@example.test';
const now = Date.parse('2026-11-18T00:00:00Z');

function registeredCustomer() {
  const db = new DatabaseSync(':memory:');
  const store = createStore(db);
  store.startEmailRegistration({ name: 'Sandbox Customer', email, passwordHash: hashCustomerPassword('Old-password-123!'), privacyConsentVersion: 'sandbox-v1', otpHash: hashEmailOtp(email, '123456') }, now);
  const user = store.completeEmailRegistration(email, hashEmailOtp(email, '123456'), now + 1000);
  return { db, store, user };
}

test('consumes a reset once and invalidates the previous authenticated cookie', (t) => {
  const { db, store, user } = registeredCustomer(); t.after(() => db.close());
  const token = createCustomerSession(user.id, now + 1000, user.passwordHash);
  store.startPasswordReset({ email, otpHash: hashPasswordResetOtp(email, '654321') }, now + 2000);
  const nextHash = hashCustomerPassword('New-password-456!');
  store.completePasswordReset(email, hashPasswordResetOtp(email, '654321'), nextHash, now + 3000);
  assert.equal(readAuthenticatedCustomer(token, store, now + 3001), null);
  assert.equal(verifyCustomerPassword('New-password-456!', store.getCustomer(user.id)!.passwordHash), true);
  assert.throws(() => store.completePasswordReset(email, hashPasswordResetOtp(email, '654321'), hashCustomerPassword('Replay-password-789!'), now + 4000));
  assert.equal(store.getCustomer(user.id)!.passwordHash, nextHash);
  assert.equal(readAuthenticatedCustomer(createCustomerSession(user.id, now + 4000, nextHash), store, now + 4001)?.id, user.id);
});

test('enforces password-reset purpose, attempt limit, resend cooldown and expiry', (t) => {
  const { db, store, user } = registeredCustomer(); t.after(() => db.close());
  const nextHash = hashCustomerPassword('New-password-456!');
  const resetAt = now + 2000;
  store.startPasswordReset({ email, otpHash: hashPasswordResetOtp(email, '654321') }, resetAt);
  assert.throws(() => store.startPasswordReset({ email, otpHash: hashPasswordResetOtp(email, '111111') }, resetAt + 30000), /60/);
  for (let attempt = 0; attempt < 5; attempt++) assert.throws(() => store.completePasswordReset(email, hashEmailOtp(email, '654321'), nextHash, resetAt + 1000 + attempt));
  assert.throws(() => store.completePasswordReset(email, hashPasswordResetOtp(email, '654321'), nextHash, resetAt + 2000));
  store.startPasswordReset({ email, otpHash: hashPasswordResetOtp(email, '222222') }, resetAt + 61000);
  assert.throws(() => store.completePasswordReset(email, hashPasswordResetOtp(email, '222222'), nextHash, resetAt + 661000));
  assert.equal(store.getCustomer(user.id)!.passwordHash, user.passwordHash);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM password_resets').get()!.count, 0);
});

test('allows commerce return paths and rejects external or normalized admin redirects', () => {
  for (const path of ['/gio-hang', '/don-hang/order-id', '/san-pham/product?ref=cart', '/thanh-toan', '/san-pham-so', '/thue-bao?tab=history', '/ho-tro', '/thong-bao', '/thong-tin-tai-khoan', '/gioi-thieu']) assert.equal(safeNextPath(path), path);
  for (const path of ['//evil.example', '/\\evil.example', '/admin', '/san-pham/../admin', '/san-pham/%2e%2e/admin', '/san-pham/%2f%2fevil.example', '/gio-hang\r\nLocation: https://evil.example']) assert.equal(safeNextPath(path), '/khach-hang');
});
