import assert from 'node:assert/strict';
import {test} from 'node:test';
import {productDetailHref} from '../../lib/commerce/product-url.ts';

test('product detail links prefer the saved public slug over the database ID', () => {
  assert.equal(productDetailHref({id: '41dd668d-bbe6-4665-827b-8f428fd136d3', slug: 'tai-khoan-premium-3-thang'}), '/san-pham/tai-khoan-premium-3-thang');
});

test('legacy product references without a usable slug keep ID links', () => {
  for(const slug of [undefined, null, '', '   ']){
    assert.equal(productDetailHref({id: '41dd668d-bbe6-4665-827b-8f428fd136d3', slug}), '/san-pham/41dd668d-bbe6-4665-827b-8f428fd136d3');
  }
});

test('product route keys are encoded as a single path component', () => {
  assert.equal(productDetailHref({id: 'legacy id/#?'}), '/san-pham/legacy%20id%2F%23%3F');
  assert.equal(productDetailHref({id: 'internal-id', slug: ' tài khoản /? '}), '/san-pham/t%C3%A0i%20kho%E1%BA%A3n%20%2F%3F');
});
