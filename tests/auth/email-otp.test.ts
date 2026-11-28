import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import {
  hashCustomerPassword, hashEmailOtp, normalizeEmail, safeNextPath,
  validateLogin, validateRegistration, verifyCustomerPassword,
} from '../../lib/auth/customer-auth.ts';
import { createStore } from '../../lib/storage/db.ts';
import { privacyNoticeVersion } from '../../lib/privacy/privacy.ts';

process.env.SESSION_SECRET = 'otp-registration-test-secret-with-32-characters';
process.env.PAYMENT_SANDBOX = 'true';

const email = 'khach@example.com';
const now = Date.parse('2026-10-24T04:00:00Z');

function registration(store: ReturnType<typeof createStore>, time = now) {
  store.startEmailRegistration({
    name: 'Nguyễn Văn An', email,
    passwordHash: hashCustomerPassword('Correct-pass-123!'),
    privacyConsentVersion: privacyNoticeVersion,
    otpHash: hashEmailOtp(email, '123456'),
  }, time);
}

test('validates registration, sign-in email and safe return paths', () => {
  assert.deepEqual(validateRegistration({
    name: ' Nguyễn Văn An ', email: ' KHACH@EXAMPLE.COM ', password: 'Correct-pass-123!',
  }), { name: 'Nguyễn Văn An', email, password: 'Correct-pass-123!' });
  assert.deepEqual(validateLogin({ identifier: ' KHACH@EXAMPLE.COM ', password: 'abc' }),
    { identifier: email, password: 'abc' });
  assert.equal(normalizeEmail(' Khach@Example.com '), email);
  assert.equal(safeNextPath('/dat-ho'), '/dat-ho');
  assert.equal(safeNextPath('//outside.example'), '/khach-hang');
  assert.throws(() => validateRegistration({ name: 'A', email, password: 'short' }), /tên/);
  assert.throws(() => validateRegistration({ name: 'An', email, password: 'short' }), /Mật khẩu/);
  assert.throws(() => validateRegistration({ name: 'An', email, password: 'lowercaseonly123!' }), /Mật khẩu/);
});

test('only a verified OTP creates an email customer and stores consent', () => {
  const store = createStore(new DatabaseSync(':memory:'));
  registration(store);
  assert.equal(store.getCustomerByEmail(email), null);
  const user = store.completeEmailRegistration(email, hashEmailOtp(email, '123456'), now + 1_000);
  assert.equal(user.name, 'Nguyễn Văn An');
  assert.equal(user.email, email);
  assert.equal(user.phone, null);
  assert.equal(user.privacyConsentVersion, privacyNoticeVersion);
  assert.equal(verifyCustomerPassword('Correct-pass-123!', user.passwordHash), true);
  assert.equal(store.getCustomerByEmail(email)?.id, user.id);
  assert.throws(() => store.completeEmailRegistration(email, hashEmailOtp(email, '123456'), now + 2_000));
});

test('changes an email password only with the matching reset OTP', () => {
  const store = createStore(new DatabaseSync(':memory:'));
  registration(store);
  const user = store.completeEmailRegistration(email, hashEmailOtp(email, '123456'), now + 1_000);
  const resetAt = now + 2_000;
  store.startPasswordReset({ email, otpHash: hashEmailOtp(email, '654321') }, resetAt);
  assert.throws(
    () => store.completePasswordReset(email, hashEmailOtp(email, '000000'), hashCustomerPassword('New-pass-456!'), resetAt + 1_000),
    /OTP/,
  );
  store.completePasswordReset(email, hashEmailOtp(email, '654321'), hashCustomerPassword('New-pass-456!'), resetAt + 2_000);
  const updated = store.getCustomer(user.id)!;
  assert.equal(verifyCustomerPassword('Correct-pass-123!', updated.passwordHash), false);
  assert.equal(verifyCustomerPassword('New-pass-456!', updated.passwordHash), true);
});

test('allows sending OTP before password validation, then requires details to finish', () => {
  const store = createStore(new DatabaseSync(':memory:'));
  store.startEmailOtp({ email, otpHash: hashEmailOtp(email, '123456') }, now);
  assert.throws(() => store.completeEmailRegistration(email, hashEmailOtp(email, '123456'), now + 1_000), /hoàn tất thông tin/);
  store.updatePendingEmailRegistration({
    email,
    name: 'Nguyễn Văn An',
    passwordHash: hashCustomerPassword('Correct-pass-123!'),
    privacyConsentVersion: privacyNoticeVersion,
  });
  assert.equal(store.completeEmailRegistration(email, hashEmailOtp(email, '123456'), now + 2_000).email, email);
});

test('limits attempts, enforces resend cooldown and expires OTP', () => {
  const store = createStore(new DatabaseSync(':memory:'));
  registration(store);
  assert.throws(() => registration(store, now + 30_000), /60 giây/);
  for (let i = 0; i < 5; i++) {
    assert.throws(
      () => store.completeEmailRegistration(email, hashEmailOtp(email, '555555'), now + i * 1000),
      /OTP/,
    );
  }
  assert.throws(() => store.completeEmailRegistration(email, hashEmailOtp(email, '123456'), now + 5_000), /hết hạn/);
  assert.equal(store.getCustomerByEmail(email), null);

  registration(store, now + 61_000);
  assert.throws(() => store.completeEmailRegistration(email, hashEmailOtp(email, '123456'), now + 11 * 60_000 + 2_000), /hết hạn/);
  assert.equal(store.getCustomerByEmail(email), null);
});

test('email-only customers have request ownership and validated email', () => {
  const store = createStore(new DatabaseSync(':memory:'));
  registration(store);
  const user = store.completeEmailRegistration(email, hashEmailOtp(email, '123456'), now + 1_000);
  const saved = store.createRequest({
    type: 'order', quantity: 1, name: 'Khác', phone: '0900000000', email: 'spoofed@example.com',
    productUrl: 'https://shopee.vn/abc', productDetails: '', voucher: '40',
    address: '123 Nguyễn Trãi', warranty: false, note: '',
  }, user.id);
  assert.equal(saved.userId, user.id);
  assert.equal(saved.name, user.name);
  assert.equal(saved.email, email);
  assert.equal(store.listCustomerRequestsPage(user.id).total, 1);
});

test('migrates legacy phone customers without losing credentials', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT NOT NULL, phone TEXT NOT NULL UNIQUE, passwordHash TEXT NOT NULL, createdAt TEXT NOT NULL) STRICT');
  db.prepare('INSERT INTO users VALUES (?, ?, ?, ?, ?)').run('legacy-id', 'Khách cũ', '0900000001', 'previous-hash', '2026-01-01');
  const store = createStore(db);
  assert.equal(store.getCustomer('legacy-id')?.phone, '0900000001');
  assert.equal(store.getCustomer('legacy-id')?.passwordHash, 'previous-hash');
  assert.equal(store.getCustomer('legacy-id')?.email, '');
  registration(store);
  assert.equal(store.completeEmailRegistration(email, hashEmailOtp(email, '123456'), now + 1_000).phone, null);
});
