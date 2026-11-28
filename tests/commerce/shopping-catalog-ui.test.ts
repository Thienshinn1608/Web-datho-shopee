import assert from 'node:assert/strict';
import test from 'node:test';
import type { CommerceProduct } from '../../lib/commerce/types.ts';
import { catalogPage, filterCatalogProducts, normalizeProductSearch } from '../../app/_components/commerce/ProductCatalog.state.ts';
import { readProductQuantity } from '../../app/_components/commerce/product-purchase-state.ts';

const product = (id: string, overrides: Partial<CommerceProduct> = {}): CommerceProduct => ({ id, slug: id, name: 'Gói học tập', description: 'Bàn giao sau thanh toán', kind: 'digital', fulfillment: 'manual', price: 20_000, durationDays: 0, warrantyDays: 7, active: true, salesReviewStatus: 'sandbox', salesReviewFingerprint: '', availableCount: 12, reservedCount: 0, soldCount: 0, createdAt: '2026-11-19T01:00:00.000Z', updatedAt: '2026-11-19T01:00:00.000Z', ...overrides });
const filters = { search: '', kind: '' as const, minPrice: 0, maxPrice: 100_000, sort: 'popular' as const };

test('catalog search accepts Vietnamese with or without accents and ignores surrounding whitespace', () => {
  assert.equal(normalizeProductSearch('  ĐỒ   dùng  '), 'do dung');
  const products = [product('one'), product('two', { name: 'Khóa kỹ thuật', description: 'Tài liệu điện tử' })];
  assert.deepEqual(filterCatalogProducts(products, { ...filters, search: '  thanh   HOC ' }).map(item => item.id), ['one']);
  assert.deepEqual(filterCatalogProducts(products, { ...filters, search: 'dien tu' }).map(item => item.id), ['two']);
  assert.equal(filterCatalogProducts(products, { ...filters, search: 'không tồn tại' }).length, 0);
});

test('catalog filtering composes kind, price and active sale status without modifying source data', () => {
  const products = [product('digital'), product('plan', { kind: 'subscription', durationDays: 30, price: 40_000 }), product('hidden', { active: false, price: 40_000 })];
  assert.deepEqual(filterCatalogProducts(products, { ...filters, kind: 'subscription', minPrice: 40_000, maxPrice: 40_000 }).map(item => item.id), ['plan']);
  assert.deepEqual(products.map(item => item.id), ['digital', 'plan', 'hidden']);
  assert.equal(filterCatalogProducts(products, { ...filters, minPrice: 50_000 }).length, 0);
});

test('catalog sorting uses actual sales, price and creation values with deterministic ties', () => {
  const products = [product('b', { price: 30_000, soldCount: 3 }), product('a', { price: 10_000, soldCount: 3 }), product('new', { price: 20_000, soldCount: 1, createdAt: '2026-11-19T02:00:00.000Z' })];
  assert.deepEqual(filterCatalogProducts(products, filters).map(item => item.id), ['a', 'b', 'new']);
  assert.deepEqual(filterCatalogProducts(products, { ...filters, sort: 'price-asc' }).map(item => item.id), ['a', 'new', 'b']);
  assert.deepEqual(filterCatalogProducts(products, { ...filters, sort: 'price-desc' }).map(item => item.id), ['b', 'new', 'a']);
  assert.deepEqual(filterCatalogProducts(products, { ...filters, sort: 'newest' }).map(item => item.id), ['new', 'a', 'b']);
});

test('pagination bounds pages after filtering and covers every product once', () => {
  const products = Array.from({ length: 25 }, (_, index) => index + 1);
  assert.deepEqual(catalogPage(products, 1).items, products.slice(0, 12));
  assert.deepEqual(catalogPage(products, 2).items, products.slice(12, 24));
  assert.deepEqual(catalogPage(products, 3), { items: [25], page: 3, pageCount: 3, from: 25, to: 25 });
  assert.equal(catalogPage(products.slice(0, 3), 3).page, 1);
  assert.deepEqual(catalogPage([], 5), { items: [], page: 1, pageCount: 1, from: 0, to: 0 });
  assert.equal(catalogPage(products, NaN, 0).items.length, 12);
  assert.equal(catalogPage(products, -2, 24).page, 1);
});

test('quantity drafts are validated only as complete bounded integers', () => {
  assert.equal(readProductQuantity('12', 20), 12);
  assert.equal(readProductQuantity(' 2 ', 20), 2);
  assert.equal(readProductQuantity('1', 1), 1);
  for (const draft of ['', '0', '-1', '1.5', '1e1', '+2', '02', '21', 'NaN', 'Infinity']) assert.equal(readProductQuantity(draft, 20), null);
  assert.equal(readProductQuantity('2', 1), null);
  assert.equal(readProductQuantity('1', 0), null);
});
