import test from 'node:test';
import assert from 'node:assert/strict';
import { percentToBasisPoints, readReferralPolicyDraft, referralPolicyDraft } from '../../app/_components/referrals/referral-form-state.ts';
import { referralFromQuery } from '../../app/_components/referrals/referral-attribution.ts';
import type { ReferralPolicy } from '../../lib/referrals/types.ts';

const policy: ReferralPolicy = { id: 'policy', version: 4, createdAt: '2026-11-19T00:00:00Z', rateBps: 115, holdDays: 7, maxReward: 50000, productKind: 'all', includeRenewals: false, maxSpendBps: 2550, terms: 'Các điều kiện được chủ website cấu hình.', acknowledgeReversalDebt: true };

test('referral form converts percentages without floating point rounding', () => {
  assert.equal(percentToBasisPoints('1.15'), 115);
  assert.equal(percentToBasisPoints('0.01'), 1);
  assert.equal(percentToBasisPoints('99.99'), 9999);
  assert.equal(percentToBasisPoints('25.5'), 2550);
});
test('referral form rejects zero, full cashback, exponent and excessive precision', () => {
  for (const value of ['0', '100', '100.00', '-1', '1e1', '0.001', '', '1,5', 'NaN']) assert.equal(percentToBasisPoints(value), null, value);
});
test('referral policy has no fabricated default rate, cap or terms', () => {
  const draft = referralPolicyDraft(null);
  assert.equal(draft.rate, ''); assert.equal(draft.maxReward, ''); assert.equal(draft.maxSpendRate, ''); assert.equal(draft.terms, '');
  assert.throws(() => readReferralPolicyDraft(draft, 0));
});
test('referral policy editing requires a fresh acknowledgement and preserves version', () => {
  const draft = referralPolicyDraft(policy);
  assert.equal(draft.acknowledgeReversalDebt, false);
  assert.throws(() => readReferralPolicyDraft(draft, 7), /xác nhận/);
  assert.deepEqual(readReferralPolicyDraft({ ...draft, acknowledgeReversalDebt: true }, 7), { rateBps: 115, holdDays: 7, maxReward: 50000, productKind: 'all', includeRenewals: false, maxSpendBps: 2550, terms: policy.terms, acknowledgeReversalDebt: true, expectedVersion: 7 });
});
test('referral form blocks premature releases, invalid money and missing public terms', () => {
  const valid = { ...referralPolicyDraft(policy), acknowledgeReversalDebt: true };
  for (const fields of [{ holdDays: '6' }, { holdDays: '7.5' }, { holdDays: '366' }, { maxReward: '0' }, { maxReward: '1e3' }, { maxReward: '1000000001' }, { terms: ' ' }, { terms: 'x'.repeat(10001) }]) assert.throws(() => readReferralPolicyDraft({ ...valid, ...fields }, 4));
});
test('referral attribution forwards only a bounded public code', () => {
  assert.equal(referralFromQuery(' abc123def456 '), 'ABC123DEF456');
  for (const value of [null, undefined, ['ABC123DEF456'], 'javascript:alert(1)', '<script>', 'A'.repeat(13), 'ABC123DEF45', 'ABC123DEF45-']) assert.equal(referralFromQuery(value), '');
});
