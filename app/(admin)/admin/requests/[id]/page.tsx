import Link from 'next/link';
import {TranslatedText} from '@/app/_components/layout/PreferencesProvider';
import { notFound } from 'next/navigation';
import { requireAdminPage } from '@/lib/auth/admin-page';
import { hasAdminPermission } from '@/lib/auth/admin-principal';
import { getStore } from '@/lib/storage/runtime';
import { getPaymentDetails } from '@/lib/orders/payment';
import { translator } from '@/lib/i18n';
import { getServerPreferences } from '@/lib/i18n/server';
import AdminFrame from '../../AdminFrame';
import UpdateForm from './UpdateForm';
import ShipmentManager from './ShipmentManager';
import LegacySupportManager from './LegacySupportManager';

export default async function RequestDetails({ params }: { params: Promise<{ id: string }> }) {
  const principal = await requireAdminPage('requests.read');
  const { locale } = await getServerPreferences();
  const t = translator(locale);
  const store = getStore();
  const item = (await store.getRequest((await params).id));
  if (!item) notFound();
  const deliveryBlockedReason = (await store.legacySupport.hasFulfillmentHold(item.id)) ? 'Tạm dừng bàn giao: yêu cầu đã được duyệt hoàn phí hoặc đã ghi nhận hoàn phí. Không tiếp tục cấp tài khoản hay tạo lượt gửi hàng mới.' : undefined;
  const shipment = item.type === 'order' ? (await store.getShipment(item.id)) : null;
  const refundTerminalOnly = Boolean(deliveryBlockedReason && shipment && ['shipped', 'delivered'].includes(shipment.status));
  const shipmentBlockedReason = (!refundTerminalOnly && deliveryBlockedReason) || (item.status === 'cancelled' ? 'Đơn đã hủy, không thể tạo hoặc cập nhật vận chuyển.'
    : item.status === 'completed' && !shipment ? 'Đơn đã hoàn tất trước khi có theo dõi vận chuyển. Không thể tạo vận đơn mới.'
    : item.feeAmount <= 0 || item.paymentStatus !== 'confirmed' ? 'Chỉ cập nhật vận chuyển sau khi đã xác nhận thanh toán.'
    : !item.name.trim() ? 'Đơn đã ẩn danh, không thể cập nhật vận chuyển.' : undefined);
  let payment = null;
  const saleApproved = (await store.isRequestSaleApproved(item.id));
  try { payment = item.feeAmount > 0 && item.paymentStatus === 'pending' && item.status !== 'cancelled' && saleApproved ? getPaymentDetails(item.id, item.feeAmount) : null; } catch { /* Show the order even if receiver configuration is incomplete. */ }
  return <AdminFrame title={t('Yêu cầu #{0}').replace('{0}', item.id.slice(0, 8).toUpperCase())} subtitle={t('Được gửi lúc {0}').replace('{0}', new Date(item.createdAt).toLocaleString(locale === 'en' ? 'en-US' : 'vi-VN'))}>
    <Link className="admin-back" href="/admin/requests"><TranslatedText>← Quay lại danh sách</TranslatedText></Link>
    <div className="admin-detail-grid">
      <div className="admin-detail-column">
        <section className="admin-panel admin-detail-card"><div className="admin-panel-head"><div><span className="eyebrow"><TranslatedText>THÔNG TIN KHÁCH HÀNG</TranslatedText></span><h2><TranslatedText>Người đặt</TranslatedText></h2></div></div><dl className="admin-detail-list"><div><dt><TranslatedText>Họ tên</TranslatedText></dt><dd>{item.name}</dd></div><div><dt><TranslatedText>Số điện thoại</TranslatedText></dt><dd>{item.phone}</dd></div><div><dt><TranslatedText>Tài khoản khách</TranslatedText></dt><dd>{item.userId ? t("Đã liên kết") : t("Khách chưa đăng nhập")}</dd></div>{item.address && <div><dt><TranslatedText>Địa chỉ nhận hàng</TranslatedText></dt><dd>{item.address}</dd></div>}{item.email && <div><dt><TranslatedText>Email (đơn cũ)</TranslatedText></dt><dd>{item.email}</dd></div>}</dl></section>
        <section className="admin-panel admin-detail-card"><div className="admin-panel-head"><div><span className="eyebrow"><TranslatedText>CHI TIẾT YÊU CẦU</TranslatedText></span><h2>{item.type === 'order' ? t("Đặt hộ Shopee") : t("Tài khoản mới")}</h2></div></div><dl className="admin-detail-list"><div><dt><TranslatedText>Số lượng</TranslatedText></dt><dd>{item.quantity}</dd></div>{item.type === 'account' && <div><dt><TranslatedText>Gói tài khoản</TranslatedText></dt><dd>{item.accountPlan === 'email_phone_voucher' ? t("Email + SĐT · Voucher 100.000đ · 20.000đ") : item.accountPlan === 'phone_only' ? t("Chỉ có SĐT · 8.000đ") : t("Chưa chọn gói")}</dd></div>}{item.type === 'order' && <><div><dt><TranslatedText>Voucher</TranslatedText></dt><dd>{item.voucher}</dd></div><div><dt><TranslatedText>Link sản phẩm</TranslatedText></dt><dd className="break-word"><a href={item.productUrl} target="_blank" rel="noopener noreferrer">{item.productUrl} ↗</a></dd></div><div><dt><TranslatedText>Chi tiết sản phẩm</TranslatedText></dt><dd>{item.productDetails || '—'}</dd></div><div><dt><TranslatedText>Bảo hành</TranslatedText></dt><dd>{item.warranty ? t("Có · +5.000đ") : t("Không")}</dd></div></>}<div><dt><TranslatedText>Ghi chú khách</TranslatedText></dt><dd>{item.note || '—'}</dd></div></dl></section>
      </div>
      <div className="admin-detail-column"><section className="admin-panel admin-detail-card"><div className="admin-panel-head"><div><span className="eyebrow"><TranslatedText>THANH TOÁN</TranslatedText></span><h2><TranslatedText>Tiền công dịch vụ</TranslatedText></h2></div></div><div className="admin-payment-amount">{item.feeAmount > 0 ? new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'vi-VN', { style: 'currency', currency: 'VND', maximumFractionDigits: 0 }).format(item.feeAmount) : t("Chưa báo giá")}</div><p className="admin-payment-note">{payment ? t('Khách quét mã {0} cho {1}. Khi tiền vào đúng mã và đúng số tiền, SePay tự cập nhật trạng thái để admin xử lý tiếp.').replace('{0}', payment.provider).replace('{1}', t(item.type === 'account' ? 'gói tài khoản đã chọn' : 'phí đặt hộ')) : item.paymentStatus === 'confirmed' ? t("Đã xác nhận thanh toán. Tiếp tục thực hiện nghĩa vụ của đơn hàng.") : !saleApproved ? t("Chào bán chưa được xác minh; chưa mở nhận thanh toán cho yêu cầu này.") : item.status === 'cancelled' ? t("Yêu cầu đã hủy; không tiếp tục nhận thanh toán.") : t("Chưa có thông tin thanh toán khả dụng. Kiểm tra cấu hình nhận tiền trước khi tiếp tục.")}</p><p><span className={`admin-badge payment-${item.paymentStatus}`}>{({ pending: t("Chờ thanh toán"), confirmed: t("Đã nhận tiền"), not_required: t("Chưa áp dụng") })[item.paymentStatus]}</span></p>{payment && <dl className="admin-detail-list"><div><dt><TranslatedText>Nội dung chuyển khoản</TranslatedText></dt><dd>{payment.transferCode}</dd></div><div><dt><TranslatedText>Ngân hàng nhận</TranslatedText></dt><dd>{payment.bankName} · {payment.accountName}</dd></div></dl>}</section>
        {hasAdminPermission(principal, 'requests.write') && <section className="admin-panel admin-detail-card"><div className="admin-panel-head"><div><span className="eyebrow"><TranslatedText>CẬP NHẬT ĐƠN</TranslatedText></span><h2><TranslatedText>Xử lý yêu cầu</TranslatedText></h2></div></div><UpdateForm key={item.updatedAt} id={item.id} type={item.type} status={item.status} paymentStatus={item.paymentStatus} internalNote={item.internalNote} shipmentManaged={Boolean(shipment)} deliveryBlockedReason={deliveryBlockedReason} accountsText={hasAdminPermission(principal, 'inventory.write') && item.type === 'account' && !deliveryBlockedReason ? (await store.getDeliveredAccounts(item.id))?.map(account => `${account.email} | ${account.password}`).join('\n') : undefined} /></section>}
        {item.type === 'order' && hasAdminPermission(principal, 'requests.write') && <section className="admin-panel admin-detail-card"><div className="admin-panel-head"><div><span className="eyebrow"><TranslatedText>GIAO HÀNG ĐẶT HỘ</TranslatedText></span><h2><TranslatedText>Vận chuyển</TranslatedText></h2></div></div><ShipmentManager key={shipment?.version ?? 'new'} id={item.id} shipment={shipment} blockedReason={shipmentBlockedReason || undefined} refundTerminalOnly={refundTerminalOnly} /></section>}
        {hasAdminPermission(principal, 'claims.write') && <section className="admin-panel admin-detail-card"><div className="admin-panel-head"><div><span className="eyebrow"><TranslatedText>HỖ TRỢ SAU DỊCH VỤ</TranslatedText></span><h2><TranslatedText>Hỗ trợ & hoàn phí</TranslatedText></h2></div></div><LegacySupportManager requestId={item.id} feeAmount={item.feeAmount} status={item.status} initialClaims={(await store.legacySupport.listClaims(item.id))} /></section>}
      </div>
    </div>
  </AdminFrame>;
}
