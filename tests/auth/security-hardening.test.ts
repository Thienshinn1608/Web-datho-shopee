import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { sameOrigin } from '../../lib/auth/auth.ts';
import { createCustomerSession, hashCustomerPassword, hashEmailOtp, hashPasswordResetOtp } from '../../lib/auth/customer-auth.ts';
import { readAuthenticatedCustomer } from '../../lib/auth/customer-session.ts';
import { createStore } from '../../lib/storage/db.ts';

process.env.SESSION_SECRET = 'isolated-session-security-test-secret-32-chars';

test('checks the public Host when Next canonicalizes a loopback request URL', () => {
  assert.equal(sameOrigin(new Request('http://localhost:3000/api', { headers: { origin: 'http://127.0.0.1:3000', host: '127.0.0.1:3000' } })), true);
  assert.equal(sameOrigin(new Request('http://localhost:3000/api', { headers: { origin: 'https://shop.example', host: 'shop.example', 'x-forwarded-proto': 'https' } })), true);
  for (const origin of ['http://evil.example', 'null', 'https://shop.example.evil.example', 'http://shop.example']) {
    assert.equal(sameOrigin(new Request('http://localhost:3000/api', { headers: { origin, host: 'shop.example', 'x-forwarded-proto': 'https' } })), false);
  }
  assert.equal(sameOrigin(new Request('http://localhost:3000/api', { headers: { origin: 'http://localhost:3000', host: 'evil.example' } })), false);
  assert.equal(sameOrigin(new Request('https://shop.example/api')), false);
});

test('binds authenticated customer sessions to the current password hash', () => {
  const store = createStore(new DatabaseSync(':memory:'));
  const user = store.createCustomer('Sandbox Customer', '0900000001', hashCustomerPassword('Old-password-123!'));
  const token = createCustomerSession(user.id, 1000, user.passwordHash);
  assert.equal(readAuthenticatedCustomer(token, store, 1001)?.id, user.id);
  assert.equal(readAuthenticatedCustomer(token + 'x', store, 1001), null);
  assert.equal(readAuthenticatedCustomer(createCustomerSession(user.id, 1000), store, 1001), null);
  const changed = { ...store, getCustomer: (id: string) => id === user.id ? { ...user, passwordHash: hashCustomerPassword('New-password-456!') } : null };
  assert.equal(readAuthenticatedCustomer(token, changed, 1001), null);
  const removed = { ...store, getCustomer: () => null };
  assert.equal(readAuthenticatedCustomer(token, removed, 1001), null);
});

test('separates password-reset and email-registration OTP purposes', () => {
  assert.notEqual(hashEmailOtp('sandbox@example.test', '123456'), hashPasswordResetOtp('sandbox@example.test', '123456'));
});
