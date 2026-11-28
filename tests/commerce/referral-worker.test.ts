import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { referralWorkerOptions } from '../../lib/referrals/worker.ts';

test('referral worker is explicit, bounded and fails closed on malformed configuration', () => {
  assert.deepEqual(referralWorkerOptions({}), { enabled: false, batchSize: 100 });
  assert.deepEqual(referralWorkerOptions({ REFERRAL_SETTLEMENT_WORKER_ENABLED: 'true', REFERRAL_SETTLEMENT_BATCH_SIZE: '200' }), { enabled: true, batchSize: 200 });
  for (const flag of ['1', 'TRUE', 'yes', '']) assert.throws(() => referralWorkerOptions({ REFERRAL_SETTLEMENT_WORKER_ENABLED: flag }));
  for (const value of ['0', '201', '-1', '1.5', 'Infinity', '10000']) assert.throws(() => referralWorkerOptions({ REFERRAL_SETTLEMENT_BATCH_SIZE: value }));
});

test('disabled referral worker opens no database and exposes no configured secrets', () => {
  const secret = 'synthetic-secret-never-connect.invalid';
  const result = spawnSync(process.execPath, ['--experimental-strip-types', 'scripts/referral-worker.mjs'], {
    cwd: process.cwd(), encoding: 'utf8', timeout: 10000,
    env: { ...process.env, REFERRAL_SETTLEMENT_WORKER_ENABLED: 'false', REFERRAL_SETTLEMENT_BATCH_SIZE: '100', DATABASE_URL: secret },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { enabled: false });
  assert.ok(!result.stderr.includes(secret));
});
