import assert from 'node:assert/strict';
import test from 'node:test';
import type { CommerceProduct, ProductMedia } from '../../lib/commerce/types.ts';
import { productGallery, productThumbnail } from '../../app/_components/commerce/product-media.ts';
import { productVariantLabel, productVariants } from '../../app/_components/commerce/product-variants.ts';
import { filterCatalogProducts } from '../../app/_components/commerce/ProductCatalog.state.ts';
import { translator } from '../../lib/i18n/index.ts';

const media = (id: string, sortOrder = 0): ProductMedia => ({ id, url: '/api/products/p/media/' + id, width: 800, height: 600, alt: 'Product ' + id, sortOrder });
const product = (id: string, durationDays = 30): CommerceProduct => ({ id, slug: id, name: id, description: '', kind: 'subscription', fulfillment: 'instant', price: durationDays * 1000, durationDays, warrantyDays: 30, active: true, salesReviewStatus: 'approved', salesReviewFingerprint: '', availableCount: 2, reservedCount: 0, soldCount: 0, createdAt: '', updatedAt: '', categoryId: 'premium', categoryName: 'Premium', variantGroup: 'group' });

test('media prioritizes main and cover, sorts gallery, deduplicates, and remains optional', () => {
  const p = { ...product('p'), media: { mainImage: media('main'), coverImage: media('cover'), gallery: [media('late', 5), media('early', 1), media('main')] } };
  assert.deepEqual(productGallery(p).map(item => item.id), ['main', 'cover', 'early', 'late']);
  assert.equal(productThumbnail(p)?.id, 'main');
  assert.deepEqual(productGallery(product('empty')), []);
  assert.equal(productThumbnail(product('empty')), null);
  assert.equal(productThumbnail({ media: { mainImage: null, coverImage: null, gallery: [media('late', 5), media('early', 1)] } })?.id, 'early');
});

test('duration choices contain only real matching products and preserve current duplicate term', () => {
  const current = product('current');
  const candidates = [product('quarter', 90), { ...product('inactive', 180), active: false }, { ...product('other-category', 365), categoryId: 'other' }, { ...product('other-group', 365), variantGroup: 'other' }, { ...product('digital', 365), kind: 'digital' as const }, product('duplicate', 30)];
  assert.deepEqual(productVariants(current, candidates).map(item => item.id), ['current', 'quarter']);
  assert.deepEqual(productVariants({ ...current, variantGroup: '' }, candidates).map(item => item.id), ['current']);
  assert.equal(productVariantLabel(current, value => value), '1 tháng');
  assert.equal(productVariantLabel({ ...current, durationDays: 45 }, value => value), '45 ngày');
  assert.equal(productVariantLabel({ ...current, variantLabel: 'Authored plan' }, value => value), 'Authored plan');
});

test('category filter preserves stock facts and excludes inactive or other categories', () => {
  const current = product('current');
  const result = filterCatalogProducts([current, { ...product('other'), categoryId: 'other' }, { ...product('inactive'), active: false }], { search: '', kind: '', categoryId: 'premium', minPrice: 0, maxPrice: 1000000, sort: 'popular' });
  assert.deepEqual(result.map(item => item.id), ['current']);
  assert.equal(result[0].availableCount, 2);
});

test('authored standard month labels follow the selected language and preserve custom labels', () => {
  for (const months of [1, 3, 6, 12]) {
    const selected = { ...product('term'), variantLabel: months + ' tháng' };
    assert.equal(productVariantLabel(selected, translator('en')), months + (months === 1 ? ' month' : ' months'));
    assert.equal(productVariantLabel(selected, translator('vi')), months + ' tháng');
  }
  assert.equal(productVariantLabel({ ...product('custom'), variantLabel: 'Gói riêng của cửa hàng' }, translator('en')), 'Gói riêng của cửa hàng');
});
