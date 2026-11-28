'use client';

import { usePreferences } from '@/app/_components/layout/PreferencesProvider';

import Link from 'next/link';
import Image from 'next/image';

import { FormEvent, useEffect, useState } from 'react';
import type { CommerceClaim, CommerceOrder, CommerceProduct } from '@/lib/commerce/types';
import OrderProductArtwork from './OrderProductArtwork';
import type { PaymentDetails } from '@/lib/orders/payment';
import { claimStatus, commerceApi, dateTime, errorMessage, money, orderStatus, useCommerceData } from './client';

type OrderResponse = { order: CommerceOrder; payment: (PaymentDetails & { sandbox?: boolean }) | null; claims?: CommerceClaim[] };
function SandboxNotice() {
  const { t } = usePreferences(); return <p className="commerce-notice" role="status"><strong>{t("MÔI TRƯỜNG THỬ NGHIỆM")}</strong> {t("· Mã QR này không dùng để chuyển tiền. Không thực hiện giao dịch thật.")}</p>; }
function missingDelivery(item: CommerceOrder['items'][number], order: CommerceOrder, claims: CommerceClaim[] = []) {
  if (!item.deliveredAt && claims.some(claim => claim.itemId === item.id && claim.kind === 'refund' && claim.status === 'refund_approved')) return 'Mục hàng đang chờ đối soát hoàn tiền. Việc bàn giao tạm dừng cho đến khi khoản hoàn được xử lý.';
  if (claims.some(claim => claim.itemId === item.id && claim.refundedAmount > 0)) return 'Quyền xem nội dung mục hàng đã được thu hồi sau khi ghi nhận hoàn tiền.';
  if (item.deliveredAt && item.kind === 'subscription') return 'Thời hạn tài khoản đã được cập nhật. Xem tại mục Tài khoản đã mua.';
  if (item.deliveredAt) return 'Sản phẩm đã được bàn giao. Liên hệ hỗ trợ nếu cần kiểm tra lại thông tin.';
  if (order.status === 'pending_payment') return 'Thông tin được bàn giao sau khi xác nhận thanh toán.';
  if (['cancelled', 'expired'].includes(order.status)) return 'Đơn chưa được bàn giao.';
  return 'Đang chờ bàn giao.';
}
export default function OrderDetail({ orderId }: { orderId: string }) {
  const { t, locale } = usePreferences();
  const { data: catalog } = useCommerceData<{ products: CommerceProduct[] }>('/api/products');
  const { data, error, loading, refresh, setData } = useCommerceData<OrderResponse>('/api/orders/' + encodeURIComponent(orderId));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const order = data?.order;
  const status = order?.status;
  useEffect(() => {
    if (!status || !['pending_payment', 'paid'].includes(status)) return;
    const timer = window.setInterval(() => { void refresh(); }, 6000);
    return () => window.clearInterval(timer);
  }, [status, refresh]);
  async function cancel() {
    if (busy) return; setBusy(true); setMessage('');
    try { const result = await commerceApi<OrderResponse>('/api/orders/' + encodeURIComponent(orderId) + '/cancel', { method: 'POST', body: JSON.stringify({}) }); setData(previous => previous ? { ...previous, ...result } : result); setMessage("Đã hủy đơn chưa thanh toán."); }
    catch (cause) { setMessage(errorMessage(cause)); } finally { setBusy(false); }
  }
  async function submitClaim(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (busy) return;
    const form = event.currentTarget; const fields = Object.fromEntries(new FormData(form));
    setBusy(true); setMessage('');
    try { await commerceApi('/api/orders/' + encodeURIComponent(orderId) + '/claims', { method: 'POST', body: JSON.stringify({ itemId: fields.itemId, kind: fields.kind, reason: fields.reason }) }); form.reset(); setMessage("Đã gửi yêu cầu hỗ trợ. Bạn có thể theo dõi kết quả ngay bên dưới."); await refresh(); }
    catch (cause) { setMessage(errorMessage(cause)); } finally { setBusy(false); }
  }
  async function copy(value: string) {
    try { await navigator.clipboard.writeText(value); setMessage("Đã sao chép thông tin."); }
    catch { setMessage("Trình duyệt không cho phép sao chép tự động. Hãy chọn và sao chép nội dung bên dưới."); }
  }
  return <>{data?.payment?.sandbox && <SandboxNotice />}{loading && <p role="status">{t("Đang tải chi tiết đơn…")}</p>}{error && <p className="commerce-notice error" role="alert">{t(error)} <button type="button" onClick={() => void refresh()}>{t("Thử lại")}</button></p>}{message && <p className="commerce-notice" role="status">{t(message)}</p>}{order && <><section className="commerce-panel"><div className="commerce-panel-heading"><div><span className={'commerce-tag status-' + order.status}>{t(orderStatus[order.status] || order.status)}</span><h2>{t("Đơn #")}{order.id.slice(0, 8).toUpperCase()}</h2></div><button className="commerce-text-button" type="button" disabled={busy} onClick={() => void refresh()}>{t("Cập nhật trạng thái")}</button></div><dl className="commerce-facts"><div><dt>{t("Mã đơn")}</dt><dd className="commerce-wrap">{order.id}</dd></div><div><dt>{t("Ngày tạo")}</dt><dd>{dateTime(order.createdAt, locale)}</dd></div><div><dt>{t("Tổng tiền")}</dt><dd className="commerce-price">{money(order.totalAmount, locale)}</dd></div>{(order.walletAmount ?? 0) > 0 && <><div><dt>{t("Số dư hoàn tiền sử dụng")}</dt><dd>{money(order.walletAmount!, locale)}</dd></div><div><dt>{t("Thanh toán qua chuyển khoản")}</dt><dd>{order.externalAmount !== undefined ? money(order.externalAmount, locale) : data?.payment ? money(data.payment.amount, locale) : t("Đang kiểm tra")}</dd></div></>}</dl></section>{order.status === 'pending_payment' && <section className="commerce-panel payment-panel"><div><span className="eyebrow">{t("CHUYỂN KHOẢN QUA SEPAY")}</span><h2>{t("Thanh toán đúng nội dung")}</h2><p>{t("Hạn thanh toán:")}{' '}<strong>{dateTime(order.expiresAt, locale)}</strong>{t(". Trạng thái được cập nhật tự động khi hệ thống nhận giao dịch hợp lệ.")}</p>{data?.payment ? <><dl className="commerce-facts"><div><dt>{t("Ngân hàng")}</dt><dd>{data.payment.bankName}</dd></div><div><dt>{t("Số tài khoản")}</dt><dd>{data.payment.accountNumber}</dd></div><div><dt>{t("Người nhận")}</dt><dd>{data.payment.accountName}</dd></div><div><dt>{t("Số tiền")}</dt><dd>{money(data.payment.amount, locale)}</dd></div><div><dt>{t("Nội dung")}</dt><dd><code>{data.payment.transferCode}</code> <button type="button" className="commerce-text-button" onClick={() => void copy(data.payment!.transferCode)}>{t("Sao chép")}</button></dd></div></dl><p className="commerce-muted">{t("Không sửa số tiền hoặc nội dung chuyển khoản. Nếu đã chuyển nhưng chưa cập nhật, hãy liên hệ hỗ trợ với mã đơn và mã giao dịch; không chuyển lần nữa.")}</p></> : <p className="commerce-notice error" role="alert">{t("Thanh toán hiện chưa được mở cho đơn này. Vui lòng cập nhật lại hoặc liên hệ hỗ trợ; bạn vẫn có thể hủy đơn chưa thanh toán.")}</p>}<button type="button" className="commerce-button secondary" disabled={busy} onClick={() => void cancel()}>{busy ? t("Đang xử lý…") : t("Hủy đơn chưa thanh toán")}</button></div>{data?.payment && <Image unoptimized width={320} height={320} className="payment-qr" src={data.payment.qrUrl} alt={t("Mã QR thanh toán ") + money(data.payment.amount, locale) + t(" cho đơn hàng")} />}</section>}{order.status === 'paid' && <p className="commerce-notice" role="status">{t("Đã nhận thanh toán. Đơn đang được chuẩn bị bàn giao; sản phẩm xử lý thủ công sẽ do nhân viên cập nhật.")}</p>}{['cancelled', 'expired'].includes(order.status) && <p className="commerce-notice">{t("Đơn đã")}{' '}{order.status === 'expired' ? t("hết hạn") : t("hủy")}{t(". Không chuyển tiền theo mã đơn này. Nếu đã chuyển, liên hệ hỗ trợ để đối soát.")}</p>}<section className="commerce-panel"><h2>{t("Sản phẩm & thông tin bàn giao")}</h2>{order.items.map(item => <article className="order-delivery" key={item.id}><div className="commerce-panel-heading"><div><span className="order-product-thumbnail"><OrderProductArtwork productId={item.productId} name={item.productName} kind={item.kind} products={catalog?.products} /></span><h3>{item.productName} {t("×")}{' '}{item.quantity}</h3><p>{money(item.unitPrice, locale)} {t("/ sản phẩm ·")}{' '}{item.warrantyDays > 0 ? t("Bảo hành ") + item.warrantyDays + t(" ngày") : t("Bảo hành theo mô tả")}</p></div><strong>{money(item.totalAmount, locale)}</strong></div>{item.deliveries.length ? <><p>{t("Đã giao:")}{' '}{dateTime(item.deliveredAt, locale)}</p>{item.deliveries.map((payload, index) => <div className="delivery-secret" key={index}><div><strong>{t("Sản phẩm")}{' '}{index + 1}</strong><button type="button" className="commerce-text-button" onClick={() => void copy(payload)}>{t("Sao chép")}</button></div><pre>{payload}</pre></div>)}</> : <p className="commerce-muted">{t(missingDelivery(item, order, data?.claims))}</p>}</article>)}</section>{['paid', 'fulfilled', 'refunded'].includes(order.status) && <section className="commerce-panel"><h2>{t("Bảo hành & hoàn tiền")}</h2><p>{t("Nêu rõ vấn đề để được kiểm tra theo")}{' '}<Link href="/chinh-sach">{t("chính sách")}</Link>{t(". Yêu cầu được duyệt không đồng nghĩa tiền đã được hoàn; kết quả hoàn tiền sẽ được ghi nhận riêng.")}</p>{order.status !== 'refunded' && <form className="commerce-form" onSubmit={submitClaim}><label>{t("Sản phẩm cần hỗ trợ")}<select name="itemId" required disabled={busy}>{order.items.map(item => <option key={item.id} value={item.id}>{item.productName}</option>)}</select></label><label>{t("Loại yêu cầu")}<select name="kind" required disabled={busy}><option value="warranty">{t("Bảo hành / thay thế")}</option><option value="refund">{t("Xem xét hoàn tiền")}</option></select></label><label className="span-all">{t("Mô tả vấn đề")}<textarea name="reason" required minLength={10} maxLength={2000} rows={4} disabled={busy} placeholder={t("Mô tả lỗi và thời điểm xảy ra; không gửi mật khẩu ngân hàng hoặc mã OTP.")} /></label><button type="submit" className="commerce-button" disabled={busy}>{busy ? t("Đang gửi…") : t("Gửi yêu cầu hỗ trợ")}</button></form>}<div className="claim-list">{data?.claims?.map(claim => <article className="claim-card" key={claim.id}><div className="commerce-panel-heading"><strong>{claim.kind === 'warranty' ? t("Bảo hành") : t("Hoàn tiền")}</strong><span className="commerce-tag">{t(claimStatus[claim.status] || claim.status)}</span></div><p>{claim.reason}</p>{claim.note && <p><strong>{t("Phản hồi:")}</strong> {claim.note}</p>}{claim.approvedAmount > 0 && <p>{t("Đã duyệt:")}{' '}{money(claim.approvedAmount, locale)} {t("· Đã hoàn:")}{' '}{money(claim.refundedAmount, locale)}</p>}<small>{dateTime(claim.updatedAt, locale)}</small></article>)}</div></section>}<Link href="/don-hang">{t("← Danh sách đơn hàng")}</Link></>}</>;
}
