import assert from 'node:assert/strict';
import test from 'node:test';
import { assistantTopic, assistantReply } from '../../app/_components/layout/home-assistant.ts';
import { orderFee, vouchers } from '../../lib/orders/requests.ts';

const fees = vouchers.map(voucher => ({ voucher, amount: orderFee(voucher, false)! }));
const options = { fees, warrantyFee: orderFee('40', true)! - orderFee('40', false)!, locale: 'vi' as const, t: (text: string) => text, products: [
  { id: 'real-1', name: 'Gói học tập', active: true, price: 43210, availableCount: 2, salesReviewStatus: 'approved' as const },
  { id: 'hidden', name: 'Gói học tập cũ', active: false, price: 123, availableCount: 5, salesReviewStatus: 'approved' as const },
] };

test('assistant understands Vietnamese accents and English storefront topics', () => {
  assert.equal(assistantTopic('phí đặt hộ Shopee là bao nhiêu?'), 'fees');
  assert.equal(assistantTopic('Bảo hành và hoàn tiền'), 'warranty');
  assert.equal(assistantTopic('Theo dõi đơn hàng'), 'orders');
  assert.equal(assistantTopic('Where is my order?'), 'orders');
  assert.equal(assistantTopic('hello!'), 'greeting');
});
test('assistant fee response follows the existing authoritative fee function', () => {
  const reply = assistantReply('Phí đặt hộ Shopee', options);
  assert.equal(reply.body.split('\n').filter(line => /^V/.test(line)).length, 5);
  assert.match(reply.body, /V40: 20\.000/);
  assert.match(reply.body, /V100: 25\.000/);
  assert.match(reply.body, /5\.000/);
  assert.equal(reply.links?.[0].href, '/dat-ho');
});
test('assistant shows only actual active products and preserves source price and identity', () => {
  const reply = assistantReply('tôi muốn tìm học tập', options);
  assert.equal(reply.links?.length, 1);
  assert.equal(reply.links?.[0].href, '/san-pham/real-1');
  assert.match(reply.body, /43\.210/);
  assert.doesNotMatch(reply.body, /cũ/);
  assert.equal(assistantReply('Search accounts', options).links?.[0].href, '/san-pham/real-1');
});
test('assistant never invents unavailable products or personal order status', () => {
  const reply = assistantReply('tài khoản không tồn tại <script>', { ...options, products: [] });
  assert.match(reply.body, /chưa tìm thấy/);
  assert.match(reply.links![0].href, /%3Cscript%3E/);
  assert.equal(assistantReply('đơn hàng của tôi', options).links?.[0].href, '/don-hang');
  assert.doesNotMatch(assistantReply('đơn hàng của tôi', options).body, /Đã giao|Đã thanh toán/);
});
