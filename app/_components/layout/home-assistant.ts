import type { CommerceProduct } from '@/lib/commerce/types';
import { productDetailHref } from '../../../lib/commerce/product-url.ts';

export type AssistantTopic = 'fees' | 'orders' | 'warranty' | 'support' | 'payment' | 'greeting' | 'catalog';
export type AssistantReply = { body: string; links?: { label: string; href: string }[] };
export type AssistantFee = { voucher: string; amount: number };
export type AssistantProduct = Pick<CommerceProduct, 'id' | 'name' | 'active' | 'price' | 'availableCount' | 'salesReviewStatus'> & {slug?: string};

function normalize(text: string) { return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase(); }
export function assistantTopic(question: string): AssistantTopic {
  const text = normalize(question);
  if (/shopee|dat ho|voucher|phi dich vu|service fee/.test(text)) return 'fees';
  if (/bao hanh|hoan tien|warranty|refund/.test(text)) return 'warranty';
  if (/don hang|theo doi|order|tracking|giao hang/.test(text)) return 'orders';
  if (/ho tro|lien he|support|nhan vien|human/.test(text)) return 'support';
  if (/gio hang|thanh toan|cart|payment|sepay/.test(text)) return 'payment';
  if (/^(xin chao|chao|chao ban|hello|hi|hey)[!.?\s]*$/.test(text.trim())) return 'greeting';
  return 'catalog';
}

/** Bounded storefront guidance from public catalog data, not a general AI service. */
export function assistantReply(question: string, { products, fees, warrantyFee, locale, t }: { products: AssistantProduct[]; fees: AssistantFee[]; warrantyFee: number; locale: 'vi' | 'en'; t: (text: string) => string }): AssistantReply {
  const money = (amount: number) => new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'vi-VN', { style: 'currency', currency: 'VND', maximumFractionDigits: 0 }).format(amount);
  switch (assistantTopic(question)) {
    case 'greeting': return { body: t('Chào bạn! Tôi có thể giúp tìm tài khoản, xem phí đặt hộ Shopee và hướng dẫn theo dõi đơn hàng. Bạn cần hỗ trợ gì?') };
    case 'fees': return { body: t('Phí dịch vụ đặt hộ Shopee hiện tại:') + '\n' + fees.map(fee => 'V' + fee.voucher + ': ' + money(fee.amount)).join('\n') + '\n' + t('Bảo hành tùy chọn: +{0}.').replace('{0}', money(warrantyFee)) + '\n' + t('Phí chính thức được xác nhận trong form đặt hộ.'), links: [{ href: '/dat-ho', label: t('Đặt hộ Shopee') }] };
    case 'orders': return { body: t('Bạn có thể xem trạng thái, thông tin thanh toán và bàn giao trong Đơn hàng của tôi. Hãy đăng nhập bằng tài khoản đã đặt đơn.'), links: [{ href: '/don-hang', label: t('Đơn hàng của tôi') }, { href: '/don-hang?type=tracking', label: t('Theo dõi đơn hàng') }] };
    case 'warranty': return { body: t('Điều kiện và thời hạn bảo hành phụ thuộc từng sản phẩm. Mở đơn đã mua để kiểm tra chính sách và gửi yêu cầu bảo hành hoặc hoàn tiền.'), links: [{ href: '/don-hang?type=warranty', label: t('Bảo hành & hoàn tiền') }] };
    case 'support': return { body: t('Bạn có thể gửi yêu cầu cho nhân viên và theo dõi phản hồi trong trung tâm hỗ trợ. Không gửi mật khẩu hoặc mã OTP vào chat.'), links: [{ href: '/ho-tro', label: t('Gửi yêu cầu hỗ trợ') }] };
    case 'payment': return { body: t('Mở giỏ hàng để kiểm tra tài khoản, số lượng và tổng tiền. Hướng dẫn thanh toán chính thức sẽ được hiển thị trong đơn hàng.'), links: [{ href: '/gio-hang', label: t('Mở giỏ hàng') }] };
  }
  const stopWords = new Set(['toi', 'minh', 'ban', 'cho', 'co', 'khong', 'tim', 'mua', 'muon', 'can', 'tai', 'khoan', 'acc', 'san', 'pham', 'gia', 'bao', 'nhieu', 'nao', 'gi', 'voi', 'nhe', 'cac', 'the', 'loai', 'giup', 'i', 'want', 'find', 'search', 'catalog', 'buy', 'an', 'a', 'the', 'account', 'accounts', 'product', 'products', 'please', 'price', 'how', 'much', 'do', 'you', 'have']);
  const terms = normalize(question).replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(word => word && !stopWords.has(word));
  const active = products.filter(product => product.active);
  const matches = active.filter(product => terms.every(term => normalize(product.name).includes(term))).slice(0, 3);
  if (matches.length) return {
    body: t('Đây là tài khoản đang có trong danh mục:') + '\n\n' + matches.map(product => product.name + ' — ' + money(product.price) + ' · ' + t(product.availableCount > 0 ? 'Còn hàng' : 'Tạm hết hàng') + (product.salesReviewStatus === 'sandbox' ? ' (' + t('Thử nghiệm') + ')' : product.salesReviewStatus === 'unverified' ? ' (' + t('Cần xem điều kiện bán') + ')' : '')).join('\n\n') + '\n\n' + t('Mở chi tiết để xem gói, thời hạn và chính sách trước khi mua.'),
    links: matches.map(product => ({ href: productDetailHref(product), label: product.name })),
  };
  return { body: t('Tôi chưa tìm thấy sản phẩm phù hợp. Bạn có thể nhập tên tài khoản cụ thể, hỏi phí Shopee hoặc nhờ nhân viên hỗ trợ.'), links: [{ href: '/san-pham' + (terms.length ? '?q=' + encodeURIComponent(question.trim()) : ''), label: t('Mở danh mục tài khoản') }, { href: '/ho-tro', label: t('Gửi yêu cầu hỗ trợ') }] };
}
