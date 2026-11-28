import assert from 'node:assert/strict';
import { randomBytes, scryptSync } from 'node:crypto';
import test from 'node:test';
import { createSession, readSession } from '../../lib/auth/auth.ts';

test('rotating Admin credentials revokes cookies without rotating the encryption secret', (t) => {
  const keys = ['SESSION_SECRET', 'ADMIN_USERNAME', 'ADMIN_PASSWORD_SCRYPT'] as const;
  const previous = Object.fromEntries(keys.map((name) => [name, process.env[name]]));
  t.after(() => { for (const name of keys) { if (previous[name] === undefined) delete process.env[name]; else process.env[name] = previous[name]; } });
  const credential = (password: string) => { const salt = randomBytes(16).toString('hex'); return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`; };
  process.env.SESSION_SECRET = 'sandbox-admin-cookie-rotation-secret-32-chars';
  const encryptionSecret = process.env.SESSION_SECRET;
  process.env.ADMIN_USERNAME = 'sandbox-admin'; process.env.ADMIN_PASSWORD_SCRYPT = credential('Old-admin-password-123!');
  const oldCookie = createSession(1000); assert.equal(readSession(oldCookie, 1001), true);
  process.env.ADMIN_PASSWORD_SCRYPT = credential('New-admin-password-456!'); assert.equal(readSession(oldCookie, 1001), false);
  const nextCookie = createSession(1000); assert.equal(readSession(nextCookie, 1001), true);
  process.env.ADMIN_USERNAME = 'new-sandbox-admin'; assert.equal(readSession(nextCookie, 1001), false);
  assert.equal(process.env.SESSION_SECRET, encryptionSecret);
  assert.equal(readSession(createSession(Number.MAX_SAFE_INTEGER), 1001), false);
});
