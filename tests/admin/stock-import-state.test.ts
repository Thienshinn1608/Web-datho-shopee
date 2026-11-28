import assert from 'node:assert/strict';
import test from 'node:test';
import { manualStockPayloads, stockImportDraft, stockImportQuantity } from '../../app/_components/commerce/stock-import-state.ts';

test('manual quantity accepts only whole numbers within the inventory API limit', () => {
  for (const [input, expected] of [['1', 1], ['500', 500], [' 12 ', 12], ['005', 5]] as const) assert.equal(stockImportQuantity(input), expected);
  for (const input of ['', ' ', '0', '501', '-1', '1.5', '1e2', 'NaN', 'Infinity', '9007199254740993']) assert.equal(stockImportQuantity(input), null, input);
});

test('account lists trim CRLF and blank lines without changing the delivery contents', () => {
  assert.deepEqual(stockImportDraft(' user@example.test | secret \r\n\r\n code-2 \n '), { payloads: ['user@example.test | secret', 'code-2'], count: 2, error: null });
  assert.equal(stockImportDraft(' \r\n ').error, 'empty');
});

test('account lists reject duplicates after trimming and enforce the backend limits', () => {
  assert.equal(stockImportDraft('code\n code ').error, 'duplicate');
  assert.equal(stockImportDraft(Array.from({ length: 500 }, (_, i) => 'code-' + i).join('\n')).error, null);
  assert.equal(stockImportDraft(Array.from({ length: 501 }, (_, i) => 'code-' + i).join('\n')).error, 'limit');
  assert.equal(stockImportDraft('x'.repeat(16_000)).error, null);
  assert.equal(stockImportDraft('x'.repeat(16_001)).error, 'length');
});

test('manual capacity entries are unique, product-scoped and have the requested count', () => {
  const payloads = manualStockPayloads('product-30-days', 500);
  assert.equal(payloads.length, 500);
  assert.equal(new Set(payloads).size, 500);
  assert.ok(payloads.every(payload => payload.startsWith('manual-stock:product-30-days:')));
  assert.ok(manualStockPayloads('other-product', 1)[0].startsWith('manual-stock:other-product:'));
  for (const count of [0, 501, 1.1, -1, NaN, Infinity]) assert.throws(() => manualStockPayloads('product', count), RangeError);
});
