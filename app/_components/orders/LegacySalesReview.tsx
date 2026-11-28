import {getServerPreferences} from '@/lib/i18n/server';
import {translator} from '@/lib/i18n';
import { reviewLegacySales } from '@/lib/orders/sales-policy';
import {getStore} from '@/lib/storage/runtime';
import CommerceText from '@/app/_components/commerce/CommerceText';

export async function LegacySalesUnavailable() {
  const {locale}=await getServerPreferences();
  const t=translator(locale);
  return <div role="status" aria-label={t("Dịch vụ chưa mở bán")}><h2><CommerceText>Dịch vụ chưa mở bán</CommerceText></h2><p><CommerceText>Giá, quyền cung cấp và chính sách của dịch vụ chưa được xác minh. Website chưa nhận yêu cầu mua mới hoặc thanh toán cho dịch vụ này.</CommerceText></p><p><CommerceText>Bạn vẫn có thể</CommerceText>{' '}<a href="/khach-hang"><CommerceText>xem các yêu cầu đã có</CommerceText></a>{' '}<CommerceText>và theo dõi việc xử lý trong tài khoản.</CommerceText></p></div>;
}

export default async function LegacySalesReview() {
  const {locale}=await getServerPreferences();
  const t=translator(locale);
  const voucherCatalog=(await getStore().getVoucherCatalog()).filter(item=>!item.deleted);
  const review = reviewLegacySales({voucherCatalog, paymentSandbox: process.env.PAYMENT_SANDBOX, approvedSalesFingerprint: process.env.LEGACY_APPROVED_SALES_FINGERPRINT });
  const labels = { approved: 'Đã cấu hình xác minh mở bán', sandbox: 'Chỉ cho phép thử nghiệm — chưa xác minh thương mại', unverified: 'Chưa xác minh — không mở bán' };
  return <section className="commerce-panel" aria-label={t("Duyệt bán dịch vụ cũ")}><h2>{t("Dịch vụ đặt hộ & tài khoản")}</h2><p><strong>{t(labels[review.salesReviewStatus])}</strong></p><p className="commerce-muted">{t("Giá, quyền cung cấp và chính sách cần được chủ website xác minh. Mã dưới đây chỉ dùng đối chiếu cấu hình máy chủ; giao diện không có quyền phê duyệt mở bán.")}</p><p className="commerce-wrap">{t("Mã đối chiếu:")}{' '}<code>{review.salesReviewFingerprint}</code></p></section>;
}
