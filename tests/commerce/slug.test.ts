import assert from 'node:assert/strict';
import {test} from 'node:test';
import {slugFromName} from '../../lib/commerce/slug.ts';

test('product slugs normalize Vietnamese names and repeated punctuation', () => {
  assert.equal(slugFromName('  Đăng ký Tài khoản Đặc biệt — 3 tháng!  ', 100), 'dang-ky-tai-khoan-dac-biet-3-thang');
  assert.equal(slugFromName('ĐỒ DÙNG & TÀI KHOẢN', 80), 'do-dung-tai-khoan');
  assert.equal(slugFromName('---Tài___khoản + cao cấp---', 100), 'tai-khoan-cao-cap');
});

test('product slugs accept decomposed input and compatibility characters', () => {
  assert.equal(slugFromName('Điện thoại'.normalize('NFD'), 100), 'dien-thoai');
  assert.equal(slugFromName('ＡＣＣ １２ tháng', 100), 'acc-12-thang');
});

test('product and category slugs respect limits without trailing hyphens', () => {
  assert.equal(slugFromName('Đ'.repeat(150), 100), 'd'.repeat(100));
  assert.equal(slugFromName('Đ'.repeat(100), 80), 'd'.repeat(80));
  assert.equal(slugFromName('A'.repeat(99)+' B', 100), 'a'.repeat(99));
  assert.equal(slugFromName('Tên', 0), '');
});

test('empty and unsupported names do not produce an invalid separator-only slug', () => {
  for(const name of ['', '  ', '🎉🛍️', '---', '中文']){
    assert.equal(slugFromName(name, 100), '');
  }
});
