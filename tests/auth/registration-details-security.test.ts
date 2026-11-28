import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createStore } from '../../lib/storage/db.ts';
import { hashCustomerPassword, hashEmailOtp, verifyCustomerPassword } from '../../lib/auth/customer-auth.ts';

process.env.SESSION_SECRET = 'sandbox-registration-details-secret-32-characters';

test('unverified registration details cannot replace a verified request password', (t) => {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  const store = createStore(db); const email = 'registration@example.test'; const now = Date.now();
  const owner = { name: 'Synthetic Owner', passwordHash: hashCustomerPassword('Owner-password-123!'), privacyConsentVersion: 'sandbox-v1' };
  const attacker = { name: 'Unverified Details', passwordHash: hashCustomerPassword('Attacker-password-456!'), privacyConsentVersion: 'sandbox-v1' };
  store.startEmailOtp({ email, otpHash: hashEmailOtp(email, '123456') }, now);
  assert.throws(() => store.completeEmailRegistration(email, hashEmailOtp(email, '000000'), now + 1000, attacker));
  assert.equal(db.prepare('SELECT passwordHash FROM pending_registrations WHERE email=?').get(email)!.passwordHash, '');
  // Even details already written by an older client cannot override the details
  // accompanying the request that actually proves possession of the email OTP.
  store.updatePendingEmailRegistration({ email, ...attacker });
  const user = store.completeEmailRegistration(email, hashEmailOtp(email, '123456'), now + 2000, owner);
  assert.equal(user.name, owner.name); assert.equal(user.passwordHash, owner.passwordHash);
  assert.equal(verifyCustomerPassword('Attacker-password-456!', user.passwordHash), false);
  assert.equal(verifyCustomerPassword('Owner-password-123!', user.passwordHash), true);
});
