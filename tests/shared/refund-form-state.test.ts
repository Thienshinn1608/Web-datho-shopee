import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRefundQuote, refundAmount, refundRecordPayload } from '../../app/_components/commerce/refund-form-state.ts';

test('refund amount accepts only whole positive VND within remaining approval', () => {
  assert.equal(refundAmount('25000', 50000), 25000);
  assert.equal(refundAmount('50000', 50000), 50000);
  for (const value of ['', '0', '-1', '25000.0', '1e3', '01', ' 2000', '2000 ', '50001', '9007199254740992']) assert.equal(refundAmount(value, 50000), null, value);
  assert.equal(refundAmount('1', -1), null);
});

test('refund quote must match the exact amount and valid backend split', () => {
  const quote = { amount: 25000, walletAmount: 2000, externalAmount: 23000 };
  assert.deepEqual(parseRefundQuote(quote, 25000), quote);
  for (const value of [null, {}, { ...quote, amount: 24000 }, { ...quote, walletAmount: -1 }, { ...quote, externalAmount: 23000.5 }, { ...quote, externalAmount: '23000' }, { ...quote, walletAmount: 3000 }, { ...quote, walletAmount: Number.NaN }]) assert.throws(() => parseRefundQuote(value, 25000));
});

test('refund recording forwards server split exactly and normalizes reference', () => {
  const quote = { amount: 25000, walletAmount: 2000, externalAmount: 23000 };
  assert.deepEqual(refundRecordPayload('claim-1', 25000, quote, ' TX-123 ', true), { action: 'record_refund', claimId: 'claim-1', reference: 'TX-123', ...quote });
});

test('refund recording rejects missing or stale quote and unconfirmed split', () => {
  const quote = { amount: 25000, walletAmount: 2000, externalAmount: 23000 };
  assert.throws(() => refundRecordPayload('claim-1', null, quote, 'TX-123', true));
  assert.throws(() => refundRecordPayload('claim-1', 25000, null, 'TX-123', true));
  assert.throws(() => refundRecordPayload('claim-1', 24000, quote, 'TX-123', true));
  assert.throws(() => refundRecordPayload('claim-1', 25000, quote, 'TX-123', false));
});

test('refund recording bounds reference and rejects all control characters', () => {
  const quote = { amount: 25000, walletAmount: 0, externalAmount: 25000 };
  for (const reference of ['', 'xx', 'x'.repeat(129), 'TX' + String.fromCharCode(10) + '123', 'TX' + String.fromCharCode(0) + '123', 'TX' + String.fromCharCode(127) + '123']) assert.throws(() => refundRecordPayload('claim-1', 25000, quote, reference, true));
  assert.equal(refundRecordPayload('claim-1', 25000, quote, 'x'.repeat(128), true).reference.length, 128);
});

test('refund recording supports pure external and pure wallet funding without inferred allocation', () => {
  assert.deepEqual(refundRecordPayload('cash', 10000, { amount: 10000, walletAmount: 0, externalAmount: 10000 }, 'CASH-1', true), { action: 'record_refund', claimId: 'cash', reference: 'CASH-1', amount: 10000, walletAmount: 0, externalAmount: 10000 });
  assert.deepEqual(refundRecordPayload('wallet', 10000, { amount: 10000, walletAmount: 10000, externalAmount: 0 }, 'WALLET-1', true), { action: 'record_refund', claimId: 'wallet', reference: 'WALLET-1', amount: 10000, walletAmount: 10000, externalAmount: 0 });
});
