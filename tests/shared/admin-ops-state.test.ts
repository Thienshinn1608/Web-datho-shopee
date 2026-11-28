import assert from 'node:assert/strict';
import test from 'node:test';
import { claimMatches, claimResolution } from '../../app/(admin)/admin/warranties/warranty-state.ts';
import { legacyRefundPayload } from '../../app/(admin)/admin/requests/[id]/legacy-refund-state.ts';

test('warranty decisions restrict resolution to the actual claim kind', () => {
  assert.deepEqual(claimResolution('warranty', 'replace', '  Replacement approved  ', 'first\r\n\n second '), { action: 'replace', note: 'Replacement approved', payloads: ['first', 'second'] });
  assert.deepEqual(claimResolution('refund', 'approve_refund', 'Approve refund', 'secret ignored'), { action: 'approve_refund', note: 'Approve refund' });
  assert.throws(() => claimResolution('warranty', 'approve_refund', 'Invalid decision', ''));
  assert.throws(() => claimResolution('refund', 'replace', 'Invalid decision', ''));
  assert.throws(() => claimResolution('refund', 'reject', '  ', ''));
});

test('claim filters require the exact customer and preserve independent kind/status filters', () => {
  const claim = { id: 'Claim-A', orderId: 'Order-B', userId: 'user-1', kind: 'refund', status: 'refund_approved' };
  const filters = { query: 'order-b', kind: 'all', status: 'all', customer: 'user-1' };
  assert.equal(claimMatches(claim, filters), true);
  assert.equal(claimMatches(claim, { ...filters, customer: 'user-10' }), false);
  assert.equal(claimMatches(claim, { ...filters, status: 'refunded' }), false);
  assert.equal(claimMatches(claim, { ...filters, kind: 'warranty' }), false);
  assert.equal(claimMatches({ ...claim, userId: null }, { ...filters, query: '', customer: '' }), true);
});

test('legacy refund records require exact positive whole amount, current version and acknowledgement', () => {
  assert.deepEqual(legacyRefundPayload('claim-1', 3, '10000', 20000, ' bank-123 ', true), { action: 'record_refund', claimId: 'claim-1', expectedVersion: 3, amount: 10000, reference: 'bank-123' });
  for (const amount of ['0', '-1', '1.5', '1e3', ' 100', '01', '20001', '9007199254740992']) assert.throws(() => legacyRefundPayload('claim-1', 3, amount, 20000, 'bank-123', true));
  assert.throws(() => legacyRefundPayload('claim-1', 0, '100', 20000, 'bank-123', true));
  assert.throws(() => legacyRefundPayload('claim-1', 3, '100', 20000, 'bank-123', false));
  assert.throws(() => legacyRefundPayload('claim-1', 3, '100', 20000, 'bank\n123', true));
  assert.throws(() => legacyRefundPayload('claim-1', 3, '100', 20000, 'ab', true));
});
