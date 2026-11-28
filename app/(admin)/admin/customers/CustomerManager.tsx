'use client';


import { usePreferences } from '@/app/_components/layout/PreferencesProvider';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { AdminCustomersResponse, CustomerFilters } from '@/lib/admin/customers';
import CustomerRelated from './CustomerRelated';
import CustomerEditor, { type CustomerUpdatePayload } from './CustomerEditor';
import styles from './customers.module.css';

type IconName = 'customers' | 'orders' | 'wallet' | 'subscription' | 'search' | 'filter' | 'refresh' | 'mail' | 'phone' | 'calendar' | 'arrow';
function Icon({ name }: { name: IconName }) {
  const paths: Record<IconName, ReactNode> = {
    customers: <><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M22 21v-2a4 4 0 0 0-3-3.87"/><circle cx="9" cy="7" r="4"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></>,
    orders: <><path d="m3 3 2 2 3 12h11l3-10H6M9 21h.01M18 21h.01"/></>,
    wallet: <><rect x="3" y="5" width="18" height="15" rx="3"/><path d="M3 8V5a2 2 0 0 1 2-2h12M16 11h6v5h-6a2.5 2.5 0 0 1 0-5Z"/></>,
    subscription: <><rect x="3" y="4" width="18" height="14" rx="2"/><path d="M8 22h8M12 18v4m-4-11 3 3 5-6"/></>,
    search: <><circle cx="10.5" cy="10.5" r="7"/><path d="m16 16 5 5"/></>,
    filter: <path d="M3 4h18l-7 8v7l-4 2v-9Z"/>,
    refresh: <><path d="M21 3v6h-6M3 21v-6h6"/><path d="M5.5 7a8 8 0 0 1 13-2L21 9M3 15l2.5 4a8 8 0 0 0 13-2"/></>,
    mail: <><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 6 9 7 9-7"/></>,
    phone: <path d="M5 3h4l2 5-3 2a16 16 0 0 0 6 6l2-3 5 2v4a2 2 0 0 1-2 2A18 18 0 0 1 3 5a2 2 0 0 1 2-2Z"/>,
    calendar: <><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18"/></>,
    arrow: <path d="M5 12h14m-5-5 5 5-5 5"/>,
  };
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}




function initials(name: string) { return name.trim().split(/\s+/).filter(Boolean).slice(-2).map(word => word[0]).join('').toLocaleUpperCase('vi-VN') || 'KH'; }
const statusLabels: Record<string, string> = { new: 'Mới', processing: 'Đang xử lý', completed: 'Hoàn tất', cancelled: 'Đã hủy', pending_payment: 'Chờ thanh toán', paid: 'Đã thanh toán', fulfilled: 'Đã bàn giao', expired: 'Hết hạn', refunded: 'Đã hoàn tiền' };
const paymentLabels: Record<string, string> = { not_required: 'Chưa áp dụng', pending: 'Chờ thanh toán', confirmed: 'Đã nhận tiền', partially_refunded: 'Đã hoàn một phần', refunded: 'Đã hoàn tiền' };

export default function CustomerManager({ canWrite = false, canReadCommerce = false, canReadSupport = false }: { canWrite?: boolean; canReadCommerce?: boolean; canReadSupport?: boolean }) {
  const { t, locale } = usePreferences();
  const number = (value: number) => value.toLocaleString(locale === 'en' ? 'en-US' : 'vi-VN');
  const money = (value: number) => number(value) + ' đ';
  function date(value: string | null, time = false) {
    if (!value || Number.isNaN(new Date(value).getTime())) return t('Chưa có');
    return new Date(value).toLocaleString(locale === 'en' ? 'en-US' : 'vi-VN', time ? { dateStyle: 'short', timeStyle: 'short' } : { dateStyle: 'short' });
  }
  const [data, setData] = useState<AdminCustomersResponse | null>(null);
  const [request,setRequest] = useState({ key: '',error: '' });
  const [draft, setDraft] = useState('');
  const [query, setQuery] = useState('');
  const [contact, setContact] = useState<NonNullable<CustomerFilters['contact']>>('all');
  const [orders, setOrders] = useState<NonNullable<CustomerFilters['orders']>>('all');
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState('');
  const [revision, setRevision] = useState(0);
  const [tab, setTab] = useState<'overview' | 'orders' | 'subscriptions' | 'warranties' | 'support'>('overview');
  const [editing, setEditing] = useState<'profile' | 'password' | null>(null), [saving, setSaving] = useState(false), [actionError, setActionError] = useState(''), [success, setSuccess] = useState('');
  const [statusChange, setStatusChange] = useState<{ id: string; name: string; status: 'active' | 'locked' } | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const requestKey = JSON.stringify([query,contact,orders,page,selectedId,revision]);
  const loading = request.key !== requestKey;
  const error = loading ? '' : request.error;

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ q: query, contact, orders, page: String(page), pageSize: '8' });
    if (selectedId) params.set('customer', selectedId);
    void fetch('/api/admin/customers?' + params, { signal: controller.signal, cache: 'no-store' }).then(async response => {
      const result = await response.json();
      if (!response.ok) throw new Error(typeof result.error === 'string' ? result.error : t("Không thể tải danh sách khách hàng."));
      if (!controller.signal.aborted) { setData(result as AdminCustomersResponse); setRequest({ key: requestKey,error: '' }); }
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setRequest({ key: requestKey,error: failure instanceof Error ? failure.message : t("Không thể tải dữ liệu. Vui lòng thử lại.") });
    });
    return () => controller.abort();
  }, [query, contact, orders, page, selectedId, revision, requestKey,t]);

  async function updateCustomer(id: string, body: CustomerUpdatePayload) {
    if (!canWrite || saving) return; setSaving(true); setActionError(''); setSuccess('');
    try {
      const response = await fetch('/api/admin/customers/' + encodeURIComponent(id), { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const result = await response.json(); if (!response.ok) throw new Error(result.error || t("Không thể cập nhật khách hàng."));
      setEditing(null); setStatusChange(null); dialog.current?.close(); setRevision(value => value + 1);
      setSuccess(body.status === 'locked' ? t("Đã khóa tài khoản và thu hồi phiên truy cập hiện tại.") : body.status === 'active' ? t("Đã mở khóa tài khoản. Khách hàng cần đăng nhập lại.") : body.password !== undefined ? t("Đã đổi mật khẩu và thu hồi các phiên đăng nhập của khách hàng.") : t("Đã cập nhật thông tin khách hàng."));
    } catch (failure) { setActionError(failure instanceof Error ? failure.message : t("Không thể cập nhật khách hàng.")); } finally { setSaving(false); }
  }
  function confirmStatus() { if (!customer || saving) return; setActionError(''); setStatusChange({ id: customer.id, name: customer.name, status: customer.status === 'locked' ? 'active' : 'locked' }); dialog.current?.showModal(); }
  function search(event: FormEvent) { event.preventDefault(); setQuery(draft.trim()); setPage(1); setSelectedId(''); setEditing(null); }
  function filterOrders(value: NonNullable<CustomerFilters['orders']>) { setOrders(value); setPage(1); setSelectedId(''); }
  const stats: { label: string; value: string; note: string; icon: IconName; tone: string }[] = [
    { label: t("Tổng khách hàng"), value: data ? number(data.summary.customers) : '—', note: t("Tài khoản đã đăng ký"), icon: 'customers', tone: 'orange' },
    { label: t("Khách đã đặt hàng"), value: data ? number(data.summary.withOrders) : '—', note: t("Có lịch sử đơn hàng"), icon: 'orders', tone: 'green' },
    { label: t("Thuê bao đang hoạt động"), value: data ? number(data.summary.activeSubscriptions) : '—', note: t("Theo thời hạn thực tế"), icon: 'subscription', tone: 'purple' },
    { label: t("Tiền đã thanh toán"), value: data ? money(data.summary.totalPaid) : '—', note: t("Sau các khoản đã hoàn"), icon: 'wallet', tone: 'yellow' },
  ];
  const customer = data?.selected?.customer;
  const first = data && data.total ? (data.page - 1) * data.pageSize + 1 : 0;
  const last = data ? Math.min(data.page * data.pageSize, data.total) : 0;

  return <div className={styles.manager} aria-busy={loading || saving}>
    <div className={styles.toolbar}>
      <form className={styles.search} onSubmit={search}><Icon name="search"/><label className={styles.srOnly} htmlFor="customer-search">{t("Tìm khách hàng theo tên, email hoặc số điện thoại")}</label><input id="customer-search" value={draft} maxLength={100} onChange={event => setDraft(event.target.value)} placeholder={t("Tìm theo tên, email, số điện thoại…")}/><button type="submit" disabled={loading}>{t("Tìm")}</button></form>
      <label className={styles.select}><Icon name="filter"/><span className={styles.srOnly}>{t("Lọc thông tin liên hệ")}</span><select value={contact} onChange={event => { setContact(event.target.value as typeof contact); setPage(1); setSelectedId(''); }}><option value="all">{t("Tất cả liên hệ")}</option><option value="email">{t("Có địa chỉ email")}</option><option value="phone">{t("Có số điện thoại")}</option></select></label>
      <div className={styles.filterTabs} role="group" aria-label={t("Lọc lịch sử đặt hàng")}>{([['all', t("Tất cả")], ['with', t("Đã đặt hàng")], ['without', t("Chưa đặt hàng")]] as const).map(([value, label]) => <button key={value} type="button" aria-pressed={orders === value} onClick={() => filterOrders(value)}>{t(label)}</button>)}</div>
      <button type="button" className={styles.refresh} disabled={loading} onClick={() => setRevision(value => value + 1)}><Icon name="refresh"/><span>{t("Làm mới")}</span></button>
    </div>
    <div className={styles.stats}>{stats.map(stat => <article className={styles.stat} key={t(stat.label)}><span className={styles.statIcon} data-tone={stat.tone}><Icon name={stat.icon}/></span><div><span>{t(stat.label)}</span><strong>{stat.value}</strong><small>{t(stat.note)}</small></div></article>)}</div>
    {success && <p className={styles.success} role="status">{t(success)}</p>}{actionError && !statusChange && <p className={styles.error} role="alert">{t(actionError)}</p>}
    {error && <div className={styles.error} role="alert"><span>{t(error)}</span><button type="button" onClick={() => setRevision(value => value + 1)}>{t("Thử lại")}</button></div>}
    {loading && <p className={styles.loading} role="status">{t("Đang cập nhật dữ liệu khách hàng…")}</p>}
    <div className={styles.columns}>
      <section className={styles.panel} aria-labelledby="customer-list-heading">
        <div className={styles.panelHeading}><h2 id="customer-list-heading">{t("Danh sách khách hàng")}</h2><span>{data ? number(data.total) + t(" kết quả") : t("Đang tải")}</span></div>
        <div className={styles.tableWrap}><table className={styles.table}><thead><tr><th scope="col">#</th><th scope="col">{t("Khách hàng")}</th><th scope="col">{t("Email / SĐT")}</th><th scope="col">{t("Số đơn")}</th><th scope="col">{t("Đã thanh toán")}</th><th scope="col">{t("Thuê bao")}</th><th scope="col">{t("Đơn gần nhất")}</th></tr></thead><tbody>
          {data?.items.map((item, index) => <tr key={item.id} className={customer?.id === item.id ? styles.selectedRow : undefined}><td>{first + index}</td><td><button type="button" className={styles.customerButton} disabled={saving} aria-pressed={customer?.id === item.id} onClick={() => { setSelectedId(item.id); setTab('overview'); setEditing(null); setActionError(''); setSuccess(''); }}><span className={styles.avatar}>{initials(item.name)}</span><span>{item.name || t("Chưa cập nhật tên")}</span></button></td><td><span className={styles.contactValue}>{item.email || t("Chưa có email")}</span><small>{item.phone || t("Chưa có số điện thoại")}</small></td><td className={styles.numeric}>{number(item.orderCount)}</td><td className={styles.numeric}>{money(item.paidAmount)}</td><td><span className={item.activeSubscriptionCount ? styles.subscriptionBadge : styles.muted}>{item.activeSubscriptionCount ? number(item.activeSubscriptionCount) + t(" đang dùng") : '—'}</span></td><td className={styles.lastOrder}>{date(item.lastOrderAt, true)}</td></tr>)}
        </tbody></table></div>
        {!loading && data?.items.length === 0 && <div className={styles.empty}><Icon name="customers"/><h3>{t("Chưa có khách hàng phù hợp")}</h3><p>{query || contact !== 'all' || orders !== 'all' ? t("Thử thay đổi từ khóa hoặc bộ lọc để xem thêm kết quả.") : t("Khách hàng sẽ xuất hiện tại đây sau khi hoàn tất đăng ký.")}</p></div>}
        {!data && loading && <div className={styles.skeleton} aria-hidden="true">{Array.from({ length: 6 }, (_, index) => <span key={index}/>)}</div>}
        <nav className={styles.pagination} aria-label={t("Phân trang khách hàng")}><span>{t("Hiển thị")}{" "}{first} – {last} {t("của")}{" "}{number(data?.total || 0)} {t("khách hàng")}</span><div><button type="button" aria-label={t("Trang trước")} disabled={loading || !data || data.page <= 1} onClick={() => { setPage(value => value - 1); setSelectedId(''); }}>‹</button><span className={styles.currentPage}>{data?.page || 1} / {data?.pageCount || 1}</span><button type="button" aria-label={t("Trang sau")} disabled={loading || !data || data.page >= data.pageCount} onClick={() => { setPage(value => value + 1); setSelectedId(''); }}>›</button></div></nav>
      </section>
      <section className={`${styles.panel} ${styles.detail}`} aria-labelledby="customer-detail-heading">
        {customer ? <>
          <div className={styles.identity}><span className={`${styles.avatar} ${styles.largeAvatar}`}>{initials(customer.name)}</span><div><h2 id="customer-detail-heading">{customer.name || t("Khách hàng")}</h2><span className={styles.customerId}>{t("Mã khách hàng:")}{" "}{customer.id}</span></div></div>
          <div className={styles.profileActions}><span className={styles.subscriptionBadge}>{customer.status === 'locked' ? t("Đã khóa") : t("Đang hoạt động")}</span>{canWrite && <><button type="button" disabled={saving || loading} onClick={() => { setEditing('profile'); setActionError(''); setSuccess(''); }}>{t("Chỉnh sửa thông tin")}</button><button type="button" disabled={saving || loading} onClick={() => { setEditing('password'); setActionError(''); setSuccess(''); }}>{t("Đổi mật khẩu")}</button><button type="button" disabled={saving || loading} onClick={confirmStatus}>{customer.status === 'locked' ? t("Mở khóa tài khoản") : t("Khóa tài khoản")}</button></>}</div>
          {editing && canWrite && <CustomerEditor key={customer.id + editing} customer={customer} mode={editing} busy={saving || loading} onCancel={() => setEditing(null)} onSave={body => updateCustomer(customer.id, body)} />}
          <div className={styles.contactGrid}><span><Icon name="mail"/>{customer.email || t("Chưa có email")}</span><span><Icon name="phone"/>{customer.phone || t("Chưa có số điện thoại")}</span><span><Icon name="calendar"/>{t("Tham gia:")} {date(customer.createdAt)}</span></div>
          <div className={styles.detailStats}><div><Icon name="orders"/><strong>{number(customer.orderCount)}</strong><span>{t("Tổng đơn hàng")}</span></div><div><Icon name="wallet"/><strong>{money(customer.paidAmount)}</strong><span>{t("Đã thanh toán")}</span></div><div><Icon name="subscription"/><strong>{number(customer.activeSubscriptionCount)}</strong><span>{t("Thuê bao hoạt động")}</span></div></div>
          <div className={styles.detailTabs} role="tablist" aria-label={t("Chi tiết khách hàng")}><button type="button" id="overview-tab" role="tab" aria-selected={tab === 'overview'} aria-controls="customer-overview" onClick={() => setTab('overview')}><Icon name="customers"/>{t("Tổng quan")}</button><button type="button" id="orders-tab" role="tab" aria-selected={tab === 'orders'} aria-controls="customer-orders" onClick={() => setTab('orders')}><Icon name="orders"/>{t("Đơn hàng gần đây")}</button>{([['subscriptions', t("Thuê bao")], ['warranties', t("Bảo hành")], ['support', t("Hỗ trợ")]] as const).map(([value, label]) => <button key={value} type="button" role="tab" id={'customer-' + value + '-tab'} aria-selected={tab === value} aria-controls={'customer-' + value} onClick={() => setTab(value)}>{t(label)}</button>)}</div>
          {tab !== 'overview' && tab !== 'orders' && <div role="tabpanel" id={'customer-' + tab} aria-labelledby={'customer-' + tab + '-tab'}><CustomerRelated key={customer.id + tab} userId={customer.id} view={tab} canReadCommerce={canReadCommerce} canReadSupport={canReadSupport} /></div>}
          {tab === 'overview' && <div role="tabpanel" id="customer-overview" aria-labelledby="overview-tab" className={styles.overview}><h3>{t("Thông tin khách hàng")}</h3><dl><div><dt>{t("Họ và tên")}</dt><dd>{customer.name || t("Chưa cập nhật")}</dd></div><div><dt>Email</dt><dd>{customer.email || t("Chưa cập nhật")}</dd></div><div><dt>{t("Số điện thoại")}</dt><dd>{customer.phone || t("Chưa cập nhật")}</dd></div><div><dt>{t("Ngày đăng ký")}</dt><dd>{date(customer.createdAt, true)}</dd></div><div><dt>{t("Đơn gần nhất")}</dt><dd>{date(customer.lastOrderAt, true)}</dd></div></dl><p className={styles.notice}>{t("Thông tin và tổng hợp lấy từ tài khoản, đơn hàng và thuê bao đã ghi nhận trong hệ thống.")}</p><button type="button" className={styles.openOrders} onClick={() => setTab('orders')}>{t("Xem lịch sử đơn hàng")}<Icon name="arrow"/></button></div>}
          {tab === 'orders' && <div role="tabpanel" id="customer-orders" aria-labelledby="orders-tab" className={styles.orderHistory}><h3>{t("Đơn hàng gần đây")}</h3>{data?.selected?.orders.length ? <><ul>{data.selected.orders.map(order => <li key={order.type + order.id}><div className={styles.orderTitle}><a href={order.href}>#{order.id}</a><time dateTime={order.createdAt}>{date(order.createdAt)}</time></div><p>{order.label}</p><div className={styles.orderMeta}><strong>{money(order.amount)}</strong><span>{t(statusLabels[order.status] || order.status)}</span></div><small>{t(paymentLabels[order.paymentStatus] || order.paymentStatus)}</small></li>)}</ul>{data.selected.recentOrdersLimited && <p className={styles.notice}>{t("Hiển thị 10 đơn gần nhất. Mở khu vực quản lý đơn hàng để xem lịch sử đầy đủ.")}</p>}</> : <div className={styles.empty}><Icon name="orders"/><h3>{t("Chưa có đơn hàng")}</h3><p>{t("Khách hàng này chưa có đơn hàng được ghi nhận.")}</p></div>}</div>}
        </> : <div className={styles.empty}><Icon name="customers"/><h2 id="customer-detail-heading">{t("Chi tiết khách hàng")}</h2><p>{t("Chọn một khách hàng trong danh sách để xem thông tin và lịch sử đơn hàng.")}</p></div>}
      </section>
    </div>
    <dialog ref={dialog} className={styles.dialog} aria-labelledby="customer-status-title" onCancel={event => { if (saving) event.preventDefault(); else setStatusChange(null); }} onClose={() => { if (!saving) setStatusChange(null); }}><h2 id="customer-status-title">{statusChange?.status === 'locked' ? t("Khóa tài khoản khách hàng?") : t("Mở khóa tài khoản khách hàng?")}</h2><p>{statusChange?.name}</p><p>{statusChange?.status === 'locked' ? t("Khách hàng sẽ không đăng nhập được và các phiên hiện tại bị thu hồi. Đơn hàng, giao dịch, thuê bao và lịch sử hỗ trợ được giữ để xử lý tiếp.") : t("Khách hàng có thể đăng nhập lại. Các phiên đã thu hồi vẫn không sử dụng được.")}</p>{actionError && <p className={styles.error} role="alert">{t(actionError)}</p>}<div className={styles.profileActions}><button type="button" disabled={saving} onClick={() => { dialog.current?.close(); setStatusChange(null); }}>{t("Quay lại")}</button><button type="button" disabled={saving || !statusChange} onClick={() => statusChange && void updateCustomer(statusChange.id, { status: statusChange.status })}>{saving ? t("Đang lưu…") : t("Xác nhận")}</button></div></dialog>
  </div>;
}
