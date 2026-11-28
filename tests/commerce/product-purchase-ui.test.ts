import assert from 'node:assert/strict';
import test from 'node:test';
import { cartQuantityAfterAdd, productQuantityLimit, productSelectionFromQuery } from '../../app/_components/commerce/product-purchase-state.ts';

const digital = { active: true, availableCount: 8, kind: 'digital' as const };
const subscription = { active: true, availableCount: 8, kind: 'subscription' as const };

test('product detail enforces stock and cart limits, and never selects more than one subscription', () => {
  assert.equal(productQuantityLimit(digital), 8);
  assert.equal(productQuantityLimit({ ...digital, availableCount: 100 }), 20);
  assert.equal(productQuantityLimit(subscription), 1);
  for (const availableCount of [-1, 0, 1.5, NaN, Infinity]) assert.equal(productQuantityLimit({ ...digital, availableCount }), 0);
  assert.equal(productQuantityLimit({ ...digital, active: false }), 0);
});

test('adding detail quantities preserves existing cart lines without exceeding stock', () => {
  assert.equal(cartQuantityAfterAdd(digital, 3, 2), 5);
  assert.equal(cartQuantityAfterAdd(digital, 8), 8);
  assert.throws(() => cartQuantityAfterAdd(digital, 7, 2), /giới hạn/);
  for (const quantity of [0, -1, 1.5, 9, NaN]) assert.throws(() => cartQuantityAfterAdd(digital, quantity), /số lượng hợp lệ/);
  assert.throws(() => cartQuantityAfterAdd({ ...digital, availableCount: 0 }, 1), /không còn hàng/);
  assert.throws(() => cartQuantityAfterAdd(digital, 1, -1), /số lượng hợp lệ/);
});

test('an existing subscription remains a single cart item when adding or buying again', () => {
  assert.equal(cartQuantityAfterAdd(subscription, 1), 1);
  assert.equal(cartQuantityAfterAdd(subscription, 1, 1), 1);
  assert.throws(() => cartQuantityAfterAdd(subscription, 2), /số lượng hợp lệ/);
});

test('buy-now query selects one explicit product and ignores missing, duplicate or malformed selection', () => {
  assert.deepEqual(productSelectionFromQuery('?productId=product-123'), ['product-123']);
  assert.deepEqual(productSelectionFromQuery('?other=x&productId=product-123'), ['product-123']);
  for (const query of ['', '?productId=', '?productId=%20product', '?productId=a&productId=b', '?productId=' + 'x'.repeat(201)]) assert.equal(productSelectionFromQuery(query), null);
});
