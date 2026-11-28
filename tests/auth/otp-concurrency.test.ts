import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createStore } from '../../lib/storage/db.ts';
import { hashCustomerPassword, hashEmailOtp, hashPasswordResetOtp } from '../../lib/auth/customer-auth.ts';

process.env.SESSION_SECRET = 'sandbox-otp-concurrency-secret-32-characters';
const now = Date.parse('2026-11-18T00:00:00Z');
const email = 'concurrency@example.test';

function worker(path: string, action: 'reset' | 'register' | 'send-register' | 'send-reset', otpHash: string, passwordHash: string) {
  const child = spawn(process.execPath, ['--experimental-strip-types', fileURLToPath(new URL('./otp-race-worker.ts', import.meta.url)), path, action, email, otpHash, passwordHash, String(now + 3000)], { stdio: ['pipe', 'pipe', 'pipe'] });
  let buffer = '';
  let stderr = '';
  let readyResolve!: () => void; let readyReject!: (error: Error) => void;
  let resultResolve!: (result: { ok: boolean }) => void; let resultReject!: (error: Error) => void;
  const ready = new Promise<void>((resolve, reject) => { readyResolve = resolve; readyReject = reject; });
  const result = new Promise<{ ok: boolean }>((resolve, reject) => { resultResolve = resolve; resultReject = reject; });
  // Attach rejection handling immediately while both workers initialize.
  void result.catch(() => undefined);
  child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
  child.stdout.on('data', (chunk) => {
    buffer += chunk.toString();
    for (;;) {
      const boundary = buffer.indexOf('\n'); if (boundary < 0) break;
      const line = buffer.slice(0, boundary).trim(); buffer = buffer.slice(boundary + 1);
      if (line === 'ready') readyResolve();
      else if (line.startsWith('{')) { try { resultResolve(JSON.parse(line)); } catch (error) { resultReject(error as Error); } }
    }
  });
  child.on('error', (error) => { readyReject(error); resultReject(error); });
  const exited = new Promise<void>((resolve) => child.on('exit', (code) => {
    const error = new Error(`OTP worker exited (${code}): ${stderr}`); readyReject(error); resultReject(error); resolve();
  }));
  return { child, ready, result, exited };
}

for (const action of ['register', 'reset'] as const) test(`consumes a ${action} OTP exactly once across concurrent SQLite connections`, { timeout: 20_000 }, async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'webshopee-otp-race-'));
  const path = join(directory, 'fixture.sqlite');
  const db = new DatabaseSync(path);
  const store = createStore(db);
  const oldHash = hashCustomerPassword('Old-password-123!');
  const nextHash = hashCustomerPassword('New-password-456!');
  store.startEmailRegistration({ email, name: 'Sandbox Customer', passwordHash: oldHash, privacyConsentVersion: 'sandbox-v1', otpHash: hashEmailOtp(email, '123456') }, now);
  if (action === 'reset') {
    store.completeEmailRegistration(email, hashEmailOtp(email, '123456'), now + 1000);
    store.startPasswordReset({ email, otpHash: hashPasswordResetOtp(email, '654321') }, now + 2000);
  }
  const otpHash = action === 'reset' ? hashPasswordResetOtp(email, '654321') : hashEmailOtp(email, '123456');
  const first = worker(path, action, otpHash, nextHash);
  const second = worker(path, action, otpHash, nextHash);
  t.after(async () => {
    first.child.kill(); second.child.kill();
    await Promise.all([first.exited, second.exited]);
    db.close(); rmSync(directory, { recursive: true, force: true });
  });
  await Promise.all([first.ready, second.ready]);
  first.child.stdin.end('start\n'); second.child.stdin.end('start\n');
  const results = await Promise.all([first.result, second.result]);
  assert.equal(results.filter((result) => result.ok).length, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM users WHERE email = ?').get(email)!.count, 1);
  if (action === 'reset') assert.equal(store.getCustomerByEmail(email)!.passwordHash, nextHash);
});

for (const action of ['send-register', 'send-reset'] as const) test(`sends a ${action} OTP at most once during a concurrent cooldown window`, { timeout: 20_000 }, async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'webshopee-otp-resend-race-'));
  const path = join(directory, 'fixture.sqlite');
  const db = new DatabaseSync(path); createStore(db);
  const passwordHash = hashCustomerPassword('Old-password-123!');
  const otpHash = action === 'send-reset' ? hashPasswordResetOtp(email, '654321') : hashEmailOtp(email, '123456');
  const first = worker(path, action, otpHash, passwordHash); const second = worker(path, action, otpHash, passwordHash);
  t.after(async () => { first.child.kill(); second.child.kill(); await Promise.all([first.exited, second.exited]); db.close(); rmSync(directory, { recursive: true, force: true }); });
  await Promise.all([first.ready, second.ready]);
  first.child.stdin.end('start\n'); second.child.stdin.end('start\n');
  const results = await Promise.all([first.result, second.result]); assert.equal(results.filter((result) => result.ok).length, 1);
  const table = action === 'send-reset' ? 'password_resets' : 'pending_registrations';
  assert.equal(db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get()!.count, 1);
});
