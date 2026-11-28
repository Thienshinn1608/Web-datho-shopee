import { TranslatedText as T } from '@/app/_components/layout/PreferencesProvider';
import Link from 'next/link';
import { getServerPreferences } from '@/lib/i18n/server';
import { translator } from '@/lib/i18n';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { customerCookie } from '@/lib/auth/customer-auth';
import { readAuthenticatedCustomerAsync as readAuthenticatedCustomer } from '@/lib/auth/customer-session';
import type { CommerceClaim, CommerceOrder, CommerceSubscription } from '@/lib/commerce/types';
import type { LegacySupportClaim } from '@/lib/orders/support';
import { getStore } from '@/lib/storage/runtime';
import CustomerAccountShell from '@/app/_components/layout/CustomerAccountShell';
import ShipmentStatus from '@/app/_components/orders/ShipmentStatus';
import LegacySupport from '@/app/_components/orders/LegacySupport';
import styles from './customer-dashboard.module.css';

export const dynamic = 'force-dynamic';

const legacyStatus = {
  new: 'Mới', processing: 'Đang xử lý', completed: 'Hoàn tất', cancelled: 'Đã hủy',
} as const;
const paymentStatus = {
  pending: 'Chờ xác nhận', confirmed: 'Đã nhận tiền', not_required: 'Chưa áp dụng',
} as const;
const orderStatus = {
  pending_payment: 'Chờ thanh toán', paid: 'Đã thanh toán', fulfilled: 'Hoàn tất',
  cancelled: 'Đã hủy', expired: 'Hết hạn', refunded: 'Đã hoàn tiền',
} as const;

function date(value: string, locale: 'vi' | 'en') {
  return new Date(value).toLocaleDateString(locale === 'en' ? 'en-US' : 'vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
}
function money(value: number) {
  return new Intl.NumberFormat('vi-VN').format(value) + 'đ';
}
function Icon({ name }: { name: 'bag' | 'order' | 'layers' | 'support' | 'cart' | 'calendar' | 'mail' | 'phone' | 'user' | 'box' | 'ticket' | 'bolt' | 'shield' }) {
  const paths: Record<typeof name, React.ReactNode> = {
    bag: <><path d="M5 8h14l1 12H4L5 8Z"/><path d="M8 8V6a4 4 0 0 1 8 0v2"/></>,
    order: <><path d="M4 6h16v14H4z"/><path d="M8 10h8M8 14h8M8 18h4"/></>,
    layers: <><path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 12 9 5 9-5M3 16l9 5 9-5"/></>,
    support: <><path d="M4 13a8 8 0 0 1 16 0"/><path d="M4 13v4h4v-5H5m15 1v4h-4v-5h3M16 21h-4"/></>,
    cart: <><path d="M3 4h2l2.1 11.2a2 2 0 0 0 2 1.6h8.2a2 2 0 0 0 2-1.6L21 8H6"/><circle cx="10" cy="20" r="1"/><circle cx="18" cy="20" r="1"/></>,
    calendar: <><rect x="4" y="5" width="16" height="15" rx="2"/><path d="M8 3v4m8-4v4M4 10h16"/></>,
    mail: <><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m4 7 8 6 8-6"/></>,
    phone: <><path d="M7 3h10v18H7z"/><path d="M10 6h4m-2 12h.01"/></>,
    user: <><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></>,
    box: <><path d="m12 3 9 5v8l-9 5-9-5V8l9-5Z"/><path d="m3 8 9 5 9-5m-9 5v8"/></>,
    ticket: <><path d="M4 5h16v5a2 2 0 0 0 0 4v5H4v-5a2 2 0 0 0 0-4V5Z"/><path d="M12 8v8"/></>,
    bolt: <path d="m13 2-9 12h7l-1 8 10-13h-7l1-7Z"/>,
    shield: <><path d="M12 3 20 6v5c0 5-3.4 8.6-8 10-4.6-1.4-8-5-8-10V6l8-3Z"/><path d="m9 12 2 2 4-4"/></>,
  };
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>;
}

function StoreIllustration() {
  return <svg className={styles.illustration} viewBox="0 0 520 250" aria-hidden="true">
    <defs>
      <linearGradient id="storeBag" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#ff9b31"/><stop offset="1" stopColor="#f34b0b"/></linearGradient>
      <filter id="bagGlow" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="12"/></filter>
    </defs>
    <ellipse cx="265" cy="213" rx="174" ry="19" fill="#fa6a16" opacity=".28" filter="url(#bagGlow)"/>
    <ellipse cx="265" cy="208" rx="160" ry="15" fill="none" stroke="#ff781a" strokeWidth="2" opacity=".8"/>
    <path d="M69 185c57-81 109-74 174-104 61-28 119-19 185 17" fill="none" stroke="#f57b25" strokeWidth="1.5" opacity=".45"/>
    <g transform="translate(201 48)">
      <path d="M26 42h104l12 112H14L26 42Z" fill="url(#storeBag)" stroke="#ffb452" strokeWidth="2"/>
      <path d="M47 45V29a31 31 0 0 1 62 0v16" fill="none" stroke="#ff8a24" strokeWidth="8" strokeLinecap="round"/>
      <path d="M47 45V29a31 31 0 0 1 62 0v16" fill="none" stroke="#ffbf68" strokeWidth="2" strokeLinecap="round"/>
      <path d="m78 73 7 10 12-2-7 10 6 10-12-4-8 10v-13l-11-5 12-4 1-12Z" fill="#fff5e9" opacity=".95"/>
      <path d="M20 155c37 11 88 11 118 0" fill="none" stroke="#b43b0c" strokeWidth="3" opacity=".45"/>
    </g>
    <g transform="translate(94 81) rotate(-10)"><rect width="58" height="58" rx="14" fill="#1e242b" stroke="#504337"/><path d="m24 17 19 12-19 12V17Z" fill="#f7eee4"/></g>
    <g transform="translate(360 29) rotate(9)"><rect width="58" height="58" rx="14" fill="#26201d" stroke="#564332"/><path d="M20 17h18v24H20zM24 22h10m-10 6h10m-10 6h7" stroke="#ff8432" strokeWidth="3" strokeLinecap="round"/></g>
    <g transform="translate(384 108) rotate(12)"><rect width="58" height="58" rx="14" fill="#18241d" stroke="#3d4939"/><path d="M19 20c10 0 12 16 22 16m-22-2c10 0 12-16 22-16m-22 9h22" fill="none" stroke="#66ca76" strokeWidth="3" strokeLinecap="round"/></g>
    <g transform="translate(138 151) rotate(7)"><rect width="48" height="48" rx="13" fill="#21201e" stroke="#504337"/><path d="M16 15v18m8-13v13m8-18v18" stroke="#f1e6d9" strokeWidth="3" strokeLinecap="round"/></g>
  </svg>;
}

export default async function CustomerPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const { locale } = await getServerPreferences();
  const t = translator(locale);
  const store = getStore();
  const user = (await readAuthenticatedCustomer((await cookies()).get(customerCookie)?.value, store));
  if (!user) redirect('/dang-nhap');
  const requestTime = new Date().getTime();

  const requestedPage = Number((await searchParams).page);
  type History = Awaited<ReturnType<typeof store.listCustomerRequestsPage>>;
  let history: History = { items: [], total: 0, page: 1, pageSize: 6, pageCount: 1 };
  let orders: CommerceOrder[] = [];
  let subscriptions: CommerceSubscription[] = [];
  let claims: CommerceClaim[] = [];
  let legacyClaims: LegacySupportClaim[] = [];
  let dataError = false;
  try {
    history = (await store.listCustomerRequestsPage(
      user.id,
      Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1,
      6,
    ));
    orders = (await store.commerce.listOrders(user.id, 1, 100));
    subscriptions = (await store.commerce.listSubscriptions(user.id));
    claims = (await store.commerce.listClaims(user.id));
    legacyClaims = (await store.legacySupport.listClaims(undefined, user.id));
  } catch {
    dataError = true;
  }
  const activeSubscriptions = subscriptions.filter(item => item.status === 'active' && Date.parse(item.endsAt) > requestTime);
  const openSupportCount = claims.filter(item => item.status === 'open' || item.status === 'refund_approved').length
    + legacyClaims.filter(item => item.status === 'open' || item.status === 'refund_approved').length;
  const recentOrders = orders.slice(0, 3);
  const recentSubscriptions = subscriptions.slice(0, 2);

  return <CustomerAccountShell activeItem="overview">
    <div className={styles.dashboard}>
      <div className={styles.content}>
        <section className={styles.hero} aria-labelledby="dashboard-title">
          <div className={styles.heroCopy}>
            <p className={styles.eyebrow}><T>Tài khoản khách hàng</T></p>
            <h1 id="dashboard-title"><T>Xin chào,</T>{" "}{user.name} <span aria-hidden="true">👋</span></h1>
            <p className={styles.heroDescription}><T>Quản lý đơn hàng, tài khoản đã mua và thông tin cá nhân của bạn tại ThienStore.</T></p>
          </div>
          <div className={styles.heroArt}><StoreIllustration /></div>
        </section>

        {dataError && <p className={styles.dataError} role="alert"><T>Dữ liệu tài khoản chưa tải được. Hãy thử tải lại trang sau ít phút.</T></p>}

        <section className={styles.metrics} aria-label={t("Tổng quan tài khoản")}>
          <article className={styles.metricCard}><span className={styles.metricIcon}><Icon name="order" /></span><div><p><T>Đơn hàng gần đây</T></p><strong>{dataError ? '—' : orders.length}</strong><small>{orders.length === 100 ? t("Hiển thị tối đa 100 đơn gần nhất") : t("Đơn đã liên kết với tài khoản")}</small></div></article>
          <article className={styles.metricCard}><span className={styles.metricIcon}><Icon name="layers" /></span><div><p><T>Tài khoản có thời hạn đang dùng</T></p><strong>{dataError ? '—' : activeSubscriptions.length}</strong><small>{dataError ? t("Chưa tải được dữ liệu") : activeSubscriptions.length ? t("Đang sử dụng") : t("Chưa có tài khoản có thời hạn hoạt động")}</small></div></article>
          <article className={styles.metricCard}><span className={styles.metricIcon}><Icon name="ticket" /></span><div><p><T>Yêu cầu đã gửi</T></p><strong>{dataError ? '—' : history.total}</strong><small><T>Đặt hộ Shopee và yêu cầu tài khoản</T></small></div></article>
          <article className={styles.metricCard}><span className={styles.metricIcon}><Icon name="support" /></span><div><p><T>Yêu cầu hỗ trợ đang mở</T></p><strong className={openSupportCount ? styles.supportOpen : styles.supportClear}>{dataError ? '—' : openSupportCount}</strong><small>{dataError ? t("Chưa tải được dữ liệu") : openSupportCount ? t("Đang chờ xử lý") : t("Không có yêu cầu mở")}</small></div></article>
        </section>

        <div className={styles.panelGrid}>
          <section id="orders" className={styles.panel + ' ' + styles.orders} aria-labelledby="orders-title">
            <header className={styles.panelHeading}><div><span className={styles.panelIcon}><Icon name="box" /></span><h2 id="orders-title"><T>Đơn hàng gần đây</T></h2></div><Link href="/don-hang"><T>Xem tất cả</T><span aria-hidden="true">→</span></Link></header>
            {dataError ? <div className={styles.inlineError}><T>Danh sách đơn hàng chưa tải được.</T></div> : recentOrders.length ? <div className={styles.orderList}>{recentOrders.map(order => <article className={styles.orderRow} key={order.id}>
              <span className={styles.productMark}><Icon name={order.items[0]?.kind === 'subscription' ? 'layers' : 'bag'} /></span>
              <div className={styles.orderInfo}><Link className={styles.orderLink} href={'/don-hang/' + encodeURIComponent(order.id)}><strong>{order.items.map(item => item.productName).join(', ') || t("Đơn tài khoản")}</strong></Link><small>#{order.id.slice(0, 10).toUpperCase()} · {date(order.createdAt, locale)}</small></div>
              <span className={styles.statusPill} data-status={order.status}>{t(orderStatus[order.status])}</span>
              <strong className={styles.orderAmount}>{money(order.totalAmount)}</strong>
            </article>)}</div> : <div className={styles.emptyState}><span className={styles.emptyIcon}><Icon name="bag" /></span><strong><T>Chưa có đơn tài khoản</T></strong><p><T>Sản phẩm bạn mua sẽ xuất hiện tại đây.</T></p><Link href="/san-pham"><T>Khám phá sản phẩm</T><span aria-hidden="true">→</span></Link></div>}
          </section>

          <section id="profile" className={styles.panel + ' ' + styles.profile} aria-labelledby="profile-title">
            <header className={styles.panelHeading}><div><span className={styles.panelIcon}><Icon name="user" /></span><h2 id="profile-title"><T>Thông tin tài khoản</T></h2></div><Link href="/thong-tin-tai-khoan"><T>Chỉnh sửa</T></Link></header>
            <dl className={styles.profileList}>
              <div><dt><Icon name="mail" />Email</dt><dd>{user.email || t("Chưa cập nhật")}</dd><span className={user.email ? styles.verifiedDot : styles.mutedDot} aria-label={user.email ? t("Email đã xác minh") : t("Chưa có email")} /></div>
              <div><dt><Icon name="phone" /><T>Số điện thoại</T></dt><dd>{user.phone || t("Chưa cập nhật")}</dd>{!user.phone && <Link href="/thong-tin-tai-khoan"><T>Cập nhật</T></Link>}</div>
              <div><dt><Icon name="calendar" /><T>Ngày tham gia</T></dt><dd>{date(user.createdAt, locale)}</dd></div>
              <div><dt><Icon name="shield" /><T>Tài khoản</T></dt><dd><span className={styles.customerBadge}><T>Khách hàng</T></span></dd></div>
            </dl>
          </section>

          <section id="support" className={styles.panel + ' ' + styles.support} aria-labelledby="requests-title">
            <header className={styles.panelHeading}><div><span className={styles.panelIcon}><Icon name="ticket" /></span><h2 id="requests-title"><T>Đơn đặt hộ & yêu cầu</T></h2></div><Link href="/dat-ho"><T>Tạo yêu cầu</T><span aria-hidden="true">→</span></Link></header>
            {dataError ? <div className={styles.inlineError}><T>Danh sách yêu cầu chưa tải được.</T></div> : history.items.length ? <div className={styles.legacyList} id="don-dat-ho">{history.items.map(async item => {
              const shipment = item.type === 'order' ? (await store.getShipment(item.id)) : null;
              const itemClaims = (await store.legacySupport.listClaims(item.id, user.id));
              return <article className={styles.legacyCard} key={item.id}>
                <div className={styles.legacyHeading}>
                  <div><span className={styles.legacyType}><Link className={styles.orderLink} href={'/don-hang?type=' + (item.type === 'order' ? 'shopee' : 'acc') + '&selected=' + encodeURIComponent(item.id)}>{item.type === 'order' ? t("Đặt hộ Shopee") : t("Yêu cầu tài khoản")}</Link></span><h3>#{item.id.slice(0, 8).toUpperCase()}</h3><small>{date(item.createdAt, locale)}</small></div>
                  <span className={styles.statusPill} data-status={item.status}>{t(legacyStatus[item.status])}</span>
                </div>
                <dl className={styles.legacyDetails}>
                  {item.type === 'order' ? <><div><dt>Voucher</dt><dd>{item.voucher}<T>.000đ</T></dd></div><div><dt><T>Phí dịch vụ</T></dt><dd>{money(item.feeAmount)}</dd></div></> : <><div><dt><T>Số lượng</T></dt><dd>{item.quantity}</dd></div><div><dt><T>Phí dịch vụ</T></dt><dd>{money(item.feeAmount)}</dd></div></>}
                  <div><dt><T>Thanh toán</T></dt><dd>{t(paymentStatus[item.paymentStatus])}</dd></div>
                </dl>
                {shipment && <section className={styles.shipment} aria-label={t("Vận chuyển đơn đặt hộ")}><ShipmentStatus shipment={shipment} /></section>}
                {item.type === 'account' && item.status === 'completed' && !(await store.legacySupport.hasRecordedRefund(item.id)) && <div className={styles.delivery}><strong><T>Tài khoản đã cấp</T></strong>{(await store.getDeliveredAccounts(item.id))?.map((account, index) => <p key={index}>#{index + 1} · {account.email}<br /><T>Mật khẩu:</T><code>{account.password}</code></p>)}</div>}
                <LegacySupport requestId={item.id} paid={item.paymentStatus === 'confirmed'} feeAmount={item.feeAmount} type={item.type} warranty={item.warranty} status={item.status} initialClaims={itemClaims} />
              </article>;
            })}</div> : <div className={styles.emptyState}><span className={styles.emptyIcon}><Icon name="ticket" /></span><strong><T>Chưa có yêu cầu nào</T></strong><p><T>Yêu cầu đặt hộ và cấp tài khoản của bạn sẽ được lưu ở đây.</T></p><Link href="/dat-ho"><T>Đặt hộ Shopee</T><span aria-hidden="true">→</span></Link></div>}
            {history.pageCount > 1 && <nav className={styles.pagination} aria-label={t("Phân trang yêu cầu")}>
              <span>{t("Trang")} {history.page} / {history.pageCount}</span>
              <div>{history.page > 1 && <Link href={'/khach-hang?page=' + (history.page - 1)}><T>← Mới hơn</T></Link>}{history.page < history.pageCount && <Link href={'/khach-hang?page=' + (history.page + 1)}><T>Cũ hơn →</T></Link>}</div>
            </nav>}
          </section>

          <section id="subscriptions" className={styles.panel + ' ' + styles.subscriptions} aria-labelledby="subscriptions-title">
            <header className={styles.panelHeading}><div><span className={styles.panelIcon}><Icon name="layers" /></span><h2 id="subscriptions-title"><T>Tài Khoản đã mua</T></h2></div><Link href="/thue-bao"><T>Xem tất cả</T><span aria-hidden="true">→</span></Link></header>
            {dataError ? <div className={styles.inlineError}><T>Danh sách tài khoản đã mua chưa tải được.</T></div> : recentSubscriptions.length ? <div className={styles.subscriptionList}>{recentSubscriptions.map(subscription => <article className={styles.subscriptionRow} key={subscription.id}>
              <span className={styles.productMark}><Icon name="layers" /></span>
              <div><strong>{subscription.productName}</strong><small><T>Hết hạn:</T>{" "}{date(subscription.endsAt, locale)}</small></div>
              <span className={styles.statusPill} data-status={subscription.status}>{subscription.status === 'active' && Date.parse(subscription.endsAt) > requestTime ? t("Đang hoạt động") : subscription.status === 'cancelled' && Date.parse(subscription.endsAt) > requestTime ? t("Đã hủy gia hạn") : t("Đã hết hạn")}</span>
            </article>)}</div> : <div className={styles.emptyState}><span className={styles.emptyIcon}><Icon name="layers" /></span><strong><T>Chưa có tài khoản đã mua</T></strong><p><T>Các tài khoản có thời hạn đã mua sẽ hiển thị tại đây.</T></p><Link href="/san-pham"><T>Xem sản phẩm</T><span aria-hidden="true">→</span></Link></div>}
          </section>

          <section id="quick-actions" className={styles.panel + ' ' + styles.actions} aria-labelledby="quick-title">
            <header className={styles.panelHeading}><div><span className={styles.panelIcon}><Icon name="bolt" /></span><h2 id="quick-title"><T>Thao tác nhanh</T></h2></div></header>
            <nav className={styles.quickActions} aria-label={t("Thao tác nhanh")}>
              <Link href="/san-pham"><Icon name="bag" /><T>Mua tài khoản</T></Link><Link href="/gio-hang"><Icon name="cart" /><T>Giỏ hàng</T></Link><Link href="/don-hang"><Icon name="box" /><T>Đơn hàng</T></Link>
              <Link href="/thue-bao"><Icon name="layers" /><T>Tài khoản đang dùng</T></Link><Link href="/ho-tro"><Icon name="support" /><T>Hỗ trợ</T></Link><Link href="/thong-tin-tai-khoan#password"><Icon name="shield" /><T>Đổi mật khẩu</T></Link>
            </nav>
            <div className={styles.helpBox}><div><span className={styles.helpIcon}><Icon name="support" /></span><div><strong><T>Cần hỗ trợ?</T></strong><p><T>Gửi yêu cầu để được trợ giúp về đơn hàng.</T></p></div></div><Link href="/ho-tro" aria-label={t("Xem yêu cầu hỗ trợ")}>→</Link></div>
          </section>

        </div>
      </div>
    </div>
  </CustomerAccountShell>;
}
