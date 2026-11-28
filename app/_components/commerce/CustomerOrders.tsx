'use client';

import { usePreferences } from '@/app/_components/layout/PreferencesProvider';

import Link from 'next/link';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { CommerceProduct } from '@/lib/commerce/types';
import OrderProductArtwork from './OrderProductArtwork';
import type { LegacySupportClaim } from '@/lib/orders/support';
import LegacySupport from '@/app/_components/orders/LegacySupport';
import { dateTime, money, orderStatus, useCommerceData } from './client';
import { matchesTrackingView, selectedTrackingItem, type TrackingHistory, type TrackingView } from './tracking-state';
import styles from './OrderTracking.module.css';

export type TrackingRequest = {
  id: string; kind: 'request'; requestType: 'order' | 'account'; source: 'shopee' | 'digital';
  status: 'new' | 'processing' | 'completed' | 'cancelled'; paymentStatus: 'pending' | 'confirmed' | 'not_required';
  createdAt: string; updatedAt: string; feeAmount: number; title: string; description: string;
  productUrl: string; voucher: string; warranty: boolean; quantity: number;
  shipment: { status: 'preparing' | 'shipped' | 'delivered' | 'returned'; carrier: string; trackingNumber: string; updatedAt: string; events: { status: 'preparing' | 'shipped' | 'delivered' | 'returned'; createdAt: string }[] } | null;
  claims: LegacySupportClaim[];
};
export type TrackingCommerceOrder = {
  id: string; kind: 'commerce'; source: 'digital' | 'subscription';
  status: 'pending_payment' | 'paid' | 'fulfilled' | 'cancelled' | 'expired' | 'refunded';
  paymentStatus: 'pending' | 'confirmed' | 'partially_refunded' | 'refunded'; createdAt: string; updatedAt: string;
  totalAmount: number; items: { productId?: string; productName: string; kind: 'digital' | 'subscription'; quantity: number; unitPrice: number; totalAmount: number }[];
};
export type TrackingItem = TrackingRequest | TrackingCommerceOrder;
type Props = { items: TrackingItem[]; selectedId?: string; history?: TrackingHistory; view?: TrackingView };
function historyHref(batch: number, view: TrackingView, selected?: string) {
  const params = new URLSearchParams({ batch: String(batch) });
  if (view !== 'all') params.set('type', view);
  if (selected) params.set('selected', selected);
  return '/don-hang?' + params.toString();
}

const requestStatus: Record<TrackingRequest['status'], string> = { new: 'Mới tiếp nhận', processing: 'Đang xử lý', completed: 'Hoàn tất', cancelled: 'Đã hủy' };
const paymentStatus: Record<TrackingRequest['paymentStatus'], string> = { pending: 'Chờ xác nhận', confirmed: 'Đã xác nhận', not_required: 'Chưa áp dụng' };
const shippingStatus: Record<NonNullable<TrackingRequest['shipment']>['status'], string> = { preparing: 'Đang chuẩn bị hàng', shipped: 'Đã giao đơn vị vận chuyển', delivered: 'Đã giao đến khách', returned: 'Đã hoàn về' };
const title = (item: TrackingItem) => item.kind === 'request' ? item.requestType === 'order' ? 'Đặt hộ Shopee' : item.title || 'Yêu cầu mua tài khoản' : 'Đơn tài khoản';
const status = (item: TrackingItem) => item.kind === 'request' ? item.shipment ? shippingStatus[item.shipment.status] : requestStatus[item.status] : orderStatus[item.status];
const paid = (item: TrackingItem) => item.kind === 'request' ? paymentStatus[item.paymentStatus] : item.paymentStatus === 'confirmed' ? 'Đã xác nhận' : item.paymentStatus === 'refunded' ? 'Đã hoàn tiền' : item.paymentStatus === 'partially_refunded' ? 'Đã hoàn một phần' : 'Chờ thanh toán';
const amount = (item: TrackingItem) => item.kind === 'request' ? item.feeAmount : item.totalAmount;
const description = (item: TrackingItem) => item.kind === 'request' ? item.description || (item.requestType === 'order' ? 'Đặt hộ sản phẩm Shopee' : item.quantity + ' tài khoản') : item.items.map(product => product.productName + ' × ' + product.quantity).join(' · ');
const code = (id: string) => '#' + id.slice(0, 8).toUpperCase();

function ParcelArt() {
  const { t } = usePreferences();
  return <svg className={styles.parcelArt} viewBox="0 0 390 178" role="img" aria-label={t("Minh họa theo dõi kiện hàng")}><defs>
    <linearGradient id="parcel-front" x1="0" x2="1" y1="0" y2="1"><stop stopColor="#ff9d32"/><stop offset="1" stopColor="#e9580b"/></linearGradient>
    <linearGradient id="parcel-side" x1="0" x2="1" y1="0" y2="1"><stop stopColor="#f87916"/><stop offset="1" stopColor="#b93805"/></linearGradient>
    <filter id="parcel-glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="8"/></filter>
  </defs><ellipse cx="241" cy="144" rx="116" ry="15" fill="#f36a0a" opacity=".22" filter="url(#parcel-glow)"/><path d="M38 144c35-44 77-55 118-46m107 5c32-46 54-58 92-62" fill="none" stroke="#ff7a12" strokeWidth="2" opacity=".7"/>
  <g transform="translate(48 21)"><rect x="10" y="25" width="74" height="109" rx="10" fill="#151414" stroke="#5e3820" strokeWidth="2"/><rect x="24" y="13" width="47" height="24" rx="5" fill="#26201c" stroke="#ef7c20" strokeWidth="3"/><path d="M38 25c0-8 18-8 18 0" fill="none" stroke="#ef7c20" strokeWidth="4"/><path d="m27 59 5 5 9-12m-14 31 5 5 9-12m-14 31 5 5 9-12" fill="none" stroke="#ff9b30" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"/><path d="M49 60h22m-22 7h19m-19 16h22m-22 7h17m-17 16h22m-22 7h19" stroke="#a69a8c" strokeWidth="2" strokeLinecap="round"/></g>
  <g transform="translate(140 16)"><path d="m0 39 71-29 88 26-76 33z" fill="#ffb547"/><path d="m0 39 83 30v77L0 112z" fill="url(#parcel-front)"/><path d="m83 69 76-33v77l-76 33z" fill="url(#parcel-side)"/><path d="m47 20 83 27-47 22-83-30z" fill="#ffce6d" opacity=".85"/><path d="m79 68 8 3v77l-8-3z" fill="#ffc05b"/><rect x="48" y="85" width="40" height="36" rx="8" fill="#fff8ed"/><path d="M58 97v-4a10 10 0 0 1 20 0v4m-23 0h26v17H55z" fill="none" stroke="#eb650e" strokeWidth="3"/><circle cx="68" cy="105" r="2" fill="#eb650e"/></g>
  <g transform="translate(316 76)"><path d="M27 0C12 0 0 12 0 27c0 20 27 47 27 47s27-27 27-47C54 12 42 0 27 0Z" fill="#ee690b" stroke="#ffb046" strokeWidth="2"/><circle cx="27" cy="27" r="10" fill="#22150d"/><circle cx="27" cy="27" r="4" fill="#ffb046"/></g></svg>;
}
function SourceMark({ item, products }: { item: TrackingItem; products?: CommerceProduct[] }) {
  const product = item.kind === 'commerce' ? item.items[0] : null;
  return <span className={styles.sourceMark} aria-hidden="true">{product ? <OrderProductArtwork productId={product.productId} name={product.productName} kind={product.kind} products={products} /> : item.source === 'shopee' ? 'S' : <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>}</span>;
}

export default function CustomerOrders({ items, selectedId, history, view = 'all' }: Props) {
  const { t, locale } = usePreferences();
  const { data: catalog } = useCommerceData<{ products: CommerceProduct[] }>('/api/products');
  const router = useRouter(); const [query, setQuery] = useState(''); const [statusFilter, setStatusFilter] = useState('all'); const [message, setMessage] = useState('');
  const filtered = useMemo(() => items.filter(item => {
    const searchable = (item.id + ' ' + title(item) + ' ' + description(item) + ' ' + (item.kind === 'request' ? item.productUrl : '')).toLocaleLowerCase('vi');
    return matchesTrackingView(item, view) && searchable.includes(query.trim().toLocaleLowerCase('vi')) && (statusFilter === 'all' || item.status === statusFilter || (item.kind === 'request' && item.shipment?.status === statusFilter));
  }), [items, query, statusFilter, view]);
  const selected = selectedTrackingItem(filtered, selectedId);
  const tabs: { id: TrackingView; label: string }[] = [{ id: 'all', label: t('Tất cả đơn hàng') }, { id: 'acc', label: t('Đơn tài khoản') }, { id: 'shopee', label: t('Đơn đặt hộ Shopee') }, { id: 'tracking', label: t('Theo dõi vận chuyển') }, { id: 'warranty', label: t('Bảo hành & hoàn tiền') }];
  return <div className={styles.page}>
    <section className={styles.hero}><div className={styles.breadcrumb}><Link href="/">{t("Trang chủ")}</Link><span>›</span><Link href="/khach-hang">{t("Tài khoản của tôi")}</Link><span>›</span><span>{t("Đơn hàng & Bảo hành")}</span></div><div className={styles.heroCopy}><span className={styles.eyebrow}>{t("ĐƠN HÀNG & BẢO HÀNH")}</span><h1>{view === 'warranty' ? t('Bảo hành & hoàn tiền') : view === 'tracking' ? t('Theo dõi vận chuyển') : t('Theo dõi đơn hàng')}</h1><p>{t('Quản lý tài khoản đã mua, đơn đặt hộ Shopee và các yêu cầu bảo hành.')}</p></div><ParcelArt /></section>
    {history && <div className={styles.historyNavigation}><div><strong>{t("Nhóm lịch sử")}{' '}{history.batch}</strong><p>{t("Mỗi nhóm tải tối đa 50 yêu cầu và 50 đơn tài khoản. Bộ lọc áp dụng cho nhóm đang xem; đây không phải phân trang chung theo thời gian.")}</p>{history.selectedOutsideBatch && <p role="status">{t("Đang kèm riêng đơn được mở trực tiếp ngoài nhóm lịch sử này.")}</p>}</div><nav aria-label={t("Chuyển nhóm lịch sử đơn hàng")}>{history.hasPrevious && <Link href={historyHref(history.batch - 1, view)}>{t("Nhóm mới hơn")}</Link>}<span aria-current="page">{history.batch}</span>{history.hasNext && <Link href={historyHref(history.batch + 1, view)}>{t("Nhóm cũ hơn")}</Link>}</nav></div>}
    <nav className={styles.tabs} aria-label={t("Lọc theo loại đơn hàng")}>{tabs.map(tab => <Link key={tab.id} href={historyHref(history?.batch ?? 1, tab.id)} className={view === tab.id ? styles.activeTab : ''} aria-current={view === tab.id ? 'page' : undefined}>{tab.label}<small>{items.filter(item => matchesTrackingView(item, tab.id)).length}</small></Link>)}</nav>
    {view === 'warranty' && <p className={styles.viewGuidance}>{t('Chọn đơn cần hỗ trợ. Gửi hồ sơ trong chi tiết đơn để cửa hàng kiểm tra điều kiện bảo hành hoặc hoàn tiền.')}</p>}
    {view === 'tracking' && <p className={styles.viewGuidance}>{t('Chỉ hiển thị đơn Shopee đã có thông tin vận chuyển trong nhóm lịch sử đang xem.')}</p>}
    <div className={styles.trackingGrid}>
      <section className={styles.listPanel} aria-label={t("Danh sách đơn hàng")}><div className={styles.filters}><label className={styles.searchBox}><span aria-hidden="true">⌕</span><input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder={t("Tìm theo mã đơn…")} aria-label={t("Tìm đơn hàng")} /></label><label className={styles.filterSelect}><span className={styles.srOnly}>{t("Lọc trạng thái")}</span><select value={statusFilter} onChange={event => setStatusFilter(event.target.value)}><option value="all">{t("Mọi trạng thái")}</option><option value="new">{t("Mới tiếp nhận")}</option><option value="processing">{t("Đang xử lý")}</option><option value="pending_payment">{t("Chờ thanh toán")}</option><option value="paid">{t("Đã nhận tiền")}</option><option value="fulfilled">{t("Đã giao")}</option><option value="completed">{t("Hoàn tất")}</option><option value="cancelled">{t("Đã hủy")}</option><option value="expired">{t("Hết hạn")}</option><option value="refunded">{t("Đã hoàn tiền")}</option></select></label></div><div className={styles.listHeading}><h2>{t("Đơn hàng của bạn")}</h2><span>{filtered.length} {t("đơn")}</span></div>
      {items.length === 0 ? <div className={styles.empty}><span aria-hidden="true">▢</span><h3>{t("Chưa có đơn hàng")}</h3><p>{t("Các đơn bạn gửi sau khi đăng nhập sẽ xuất hiện tại đây.")}</p><Link href="/dat-ho">{t("Đặt hộ Shopee")}</Link><Link href="/san-pham">{t("Khám phá tài khoản")}</Link></div> : filtered.length === 0 ? <div className={styles.emptyCompact}>{t("Không tìm thấy đơn phù hợp. Thử đổi từ khóa hoặc bộ lọc.")}</div> : <div className={styles.orderList}>{filtered.map(item => <button className={styles.orderCard + ' ' + (selected?.id === item.id ? styles.selectedCard : '')} type="button" key={item.kind + '-' + item.id} onClick={() => router.push(historyHref(history?.batch ?? 1, view, item.id), { scroll: false })} aria-pressed={selected?.id === item.id}><SourceMark item={item} products={catalog?.products}/><span className={styles.orderCardBody}><strong>{code(item.id)}</strong><small>{dateTime(item.createdAt, locale)}</small><span className={styles.orderCardDescription}>{description(item)}</span></span><span className={styles.orderCardMeta}><span className={styles.statusBadge + ' ' + (styles['status_' + item.status] || '')}>{t(status(item))}</span><strong>{money(amount(item), locale)}</strong></span></button>)}</div>}</section>
      <section className={styles.detailPanel} aria-label={t("Chi tiết đơn hàng")} aria-live="polite">{selectedId && !selected && <p className={styles.liveMessage} role="status">{t("Đơn được chọn không nằm trong bộ lọc hiện tại hoặc không còn khả dụng.")}</p>}{selected ? <>
        <header className={styles.detailHeader}><div className={styles.detailTitle}><SourceMark item={selected} products={catalog?.products}/><div><span className={styles.detailKicker}>{t(title(selected))}</span><h2>{code(selected.id)}</h2><p>{t("Đặt lúc:")}{' '}{dateTime(selected.createdAt, locale)}</p></div></div><div className={styles.detailActions}><button type="button" className={styles.refreshButton} onClick={() => { router.refresh(); setMessage("Đã yêu cầu làm mới dữ liệu."); }} aria-label={t("Làm mới trạng thái đơn")}>↻ <span>{t("Làm mới")}</span></button>{selected.kind === 'commerce' && <Link className={styles.moreButton} href={'/don-hang/' + encodeURIComponent(selected.id)} aria-label={t("Mở chi tiết đầy đủ")}>···</Link>}</div></header>
        {message && <p className={styles.liveMessage} role="status">{t(message)}</p>}
      {selected.kind === 'request' && selected.shipment ? <><div className={styles.statusSummary}><span className={styles.statusBadge + ' ' + (styles['status_' + selected.status] || '')}>{t(requestStatus[selected.status])}</span><span>{t("Thanh toán:")}{' '}<strong>{t(paid(selected))}</strong></span><small>{t("Trạng thái thanh toán, xử lý và vận chuyển được hiển thị riêng.")}</small></div><div className={styles.timeline} aria-label={t("Lịch sử vận chuyển")}>{selected.shipment.events.length ? selected.shipment.events.map((event, index) => <div className={styles.timelineEvent} key={event.createdAt + '-' + index}><span className={styles.timelineDot} aria-hidden="true">✓</span><strong>{t(shippingStatus[event.status])}</strong><time dateTime={event.createdAt}>{dateTime(event.createdAt, locale)}</time></div>) : <p>{t("Thông tin vận chuyển đang được cập nhật.")}</p>}</div></> : <div className={styles.statusSummary}><span className={styles.statusBadge + ' ' + (styles['status_' + selected.status] || '')}>{t(status(selected))}</span><span>{t("Thanh toán:")}{' '}<strong>{t(paid(selected))}</strong></span><small>{t("Trạng thái thanh toán và xử lý được hiển thị riêng với vận chuyển.")}</small></div>}
        <div className={styles.infoGrid}><article className={styles.infoCard}><h3><span aria-hidden="true">◈</span> {t("Thông tin sản phẩm")}</h3>{selected.kind === 'request' ? <><p className={styles.productTitle}>{selected.title || selected.description || title(selected)}</p>{selected.description && selected.title && <p>{selected.description}</p>}{selected.requestType === 'order' && <p>{t("Voucher:")}{' '}<strong>{selected.voucher}{t("đ")}</strong><span className={styles.inlineDivider}>{t("Số lượng:")}{' '}<strong>{selected.quantity}</strong></span></p>}{selected.productUrl && <Link className={styles.productLink} href={selected.productUrl} target="_blank" rel="noreferrer">{t("Mở link sản phẩm ↗")}</Link>}</> : <ul className={styles.productItems}>{selected.items.map((product, index) => <li key={product.productName + '-' + index}><span className={styles.productThumbnail}><OrderProductArtwork productId={product.productId} name={product.productName} kind={product.kind} products={catalog?.products} /></span><span><strong>{product.productName}</strong><small>{t('Tài khoản')} {t("· Số lượng:")}{' '}{product.quantity}</small></span><b>{money(product.totalAmount, locale)}</b></li>)}</ul>}</article>
          <article className={styles.infoCard}><h3><span aria-hidden="true">▣</span> {t("Thông tin thanh toán")}</h3><dl className={styles.facts}><div><dt>{selected.kind === 'request' ? t("Phí dịch vụ") : t("Tổng thanh toán")}</dt><dd>{money(amount(selected), locale)}</dd></div><div><dt>{t("Trạng thái thanh toán")}</dt><dd>{t(paid(selected))}</dd></div>{selected.kind === 'request' && selected.requestType === 'order' && <div><dt>{t("Bảo hành đặt hộ")}</dt><dd>{selected.warranty ? t("Đã chọn") : t("Không chọn")}</dd></div>}</dl></article>
          <article className={styles.infoCard}><h3><span aria-hidden="true">▤</span> {t("Thông tin đơn hàng")}</h3><dl className={styles.facts}><div><dt>{t("Mã đơn")}</dt><dd>{selected.id}</dd></div><div><dt>{t("Loại đơn")}</dt><dd>{t(title(selected))}</dd></div><div><dt>{t("Cập nhật")}</dt><dd>{dateTime(selected.updatedAt, locale)}</dd></div></dl></article>
          <article className={styles.infoCard}><h3><span aria-hidden="true">◷</span> {t("Lịch sử xử lý đơn")}</h3>{selected.kind === 'request' && selected.shipment ? <ol className={styles.historyList}>{selected.shipment.events.map((event, index) => <li key={event.createdAt + '-' + index}><span className={styles.historyDot} aria-hidden="true"/><div><strong>{t(shippingStatus[event.status])}</strong><time dateTime={event.createdAt}>{dateTime(event.createdAt, locale)}</time></div></li>)}</ol> : <div className={styles.historySummary}><span className={styles.historyDot} aria-hidden="true"/><div><strong>{t(status(selected))}</strong><small>{selected.kind === 'request' ? t("Yêu cầu được cập nhật trong tài khoản của bạn.") : t("Trạng thái đơn được ghi nhận bởi cửa hàng.")}</small><time dateTime={selected.updatedAt}>{dateTime(selected.updatedAt, locale)}</time></div></div>}{selected.kind === 'request' && selected.shipment && <dl className={styles.facts + ' ' + styles.shipmentFacts}><div><dt>{t("Đơn vị vận chuyển")}</dt><dd>{selected.shipment.carrier || t("Chưa cập nhật")}</dd></div><div><dt>{t("Mã vận đơn")}</dt><dd className={styles.trackingCode}>{selected.shipment.trackingNumber || t("Chưa cập nhật")}{selected.shipment.trackingNumber && <button type="button" onClick={async () => { try { await navigator.clipboard.writeText(selected.shipment!.trackingNumber); setMessage("Đã sao chép mã vận đơn."); } catch { setMessage("Hãy chọn và sao chép mã vận đơn."); } }} aria-label={t("Sao chép mã vận đơn")}>▢</button>}</dd></div></dl>}</article></div>
        {selected.kind === 'request' ? <div className={styles.supportCard}><LegacySupport requestId={selected.id} paid={selected.paymentStatus === 'confirmed'} feeAmount={selected.feeAmount} type={selected.requestType} warranty={selected.warranty} status={selected.status} initialClaims={selected.claims}/></div> : <p className={styles.detailFootnote}><Link href={'/don-hang/' + encodeURIComponent(selected.id)}>{t("Mở chi tiết để xem tài khoản đã nhận, thanh toán và gửi yêu cầu bảo hành.")}</Link></p>}
      </> : <div className={styles.emptyDetail}><span aria-hidden="true">▢</span><h2>{t("Chọn một đơn hàng")}</h2><p>{t("Chọn đơn trong danh sách để xem trạng thái, thanh toán và thông tin liên quan.")}</p></div>}</section>
    </div>
  </div>;
}
