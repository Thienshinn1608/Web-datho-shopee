'use client';


import { usePreferences } from '@/app/_components/layout/PreferencesProvider';
import { useEffect, useState, type FormEvent } from 'react';
import { activityDomains, type ActivityDomain, type ActivityPage } from '@/lib/admin/activity';
import styles from './audit.module.css';

const domainLabels: Record<ActivityDomain,string> = { orders: 'Đơn đặt hộ',commerce: 'Sản phẩm số & thuê bao',staff: 'Nhân sự & phân quyền',shipping: 'Nhà vận chuyển',support: 'Hỗ trợ khách hàng',content: 'Quản lý nội dung',promotions: 'Voucher & khuyến mãi',backups: 'Sao lưu & khôi phục',settings: 'Cài đặt hệ thống',referrals: 'Giới thiệu bạn bè',notifications: 'Thông báo hệ thống' };
const actionLabels: Record<string,string> = {
  'settings.updated': 'Cập nhật thông tin cửa hàng',
  'product.created': 'Tạo sản phẩm','product.updated': 'Cập nhật sản phẩm','inventory.imported': 'Nhập kho tài khoản','item.delivered': 'Giao sản phẩm số','order.created': 'Tạo đơn hàng','order.cancelled': 'Hủy đơn hàng','order.expired': 'Đơn hàng hết hạn','order.fulfilled': 'Hoàn tất giao sản phẩm','payment.confirmed': 'Xác nhận thanh toán','refund.recorded': 'Ghi nhận hoàn tiền','claim.created': 'Tạo yêu cầu sau bán','claim.reject': 'Từ chối yêu cầu sau bán','claim.replace': 'Thay tài khoản bảo hành','claim.approve_refund': 'Duyệt hoàn tiền','subscription.started': 'Kích hoạt thuê bao','subscription.renewed': 'Gia hạn thuê bao','subscription.cancelled': 'Hủy thuê bao','renewal.cancelled_source_refund': 'Hủy gia hạn do hoàn tiền đơn nguồn',
  'customer.replied': 'Khách hàng phản hồi','customer.reopened': 'Khách hàng mở lại yêu cầu','staff.replied': 'Nhân viên phản hồi','staff.noted': 'Thêm ghi chú nội bộ','ticket.updated': 'Cập nhật yêu cầu hỗ trợ','ticket.erased': 'Ẩn danh yêu cầu hỗ trợ',
  'shipment.not_required': 'Không cần vận chuyển','shipment.unassigned': 'Chưa phân công vận chuyển','shipment.preparing': 'Chuẩn bị giao hàng','shipment.shipped': 'Đã bàn giao vận chuyển','shipment.delivered': 'Đã giao hàng','shipment.returned': 'Đơn hàng hoàn về','shipment.cancelled': 'Hủy vận chuyển',
  created: 'Tạo mới',updated: 'Cập nhật',archived: 'Lưu trữ',published: 'Xuất bản',unpublished: 'Ngừng xuất bản',started: 'Bắt đầu sao lưu',verified: 'Xác minh bản sao lưu',failed: 'Sao lưu không thành công',verification_failed: 'Kiểm tra sao lưu không đạt',interrupted: 'Sao lưu bị gián đoạn',restored: 'Phục hồi vào database mới',
};

type Filters = { q: string; domain: ActivityDomain | 'all'; from: string; to: string };
const initial: Filters = { q: '',domain: 'all',from: '',to: '' };
function SearchIcon() { return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/></svg>; }
function HistoryIcon() { return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 10a9 9 0 1 1 2 8M3 4v6h6M12 7v5l3 2"/></svg>; }
async function read(response: Response): Promise<ActivityPage> {
  let payload: unknown; try { payload = await response.json(); } catch { throw new Error('Không thể đọc phản hồi máy chủ.'); }
  if (!response.ok) throw new Error(response.status === 401 ? 'Phiên quản trị đã hết hạn. Vui lòng đăng nhập lại.' : payload && typeof payload === 'object' && 'error' in payload && typeof payload.error === 'string' ? payload.error : 'Không thể tải nhật ký hoạt động.');
  return payload as ActivityPage;
}
export default function ActivityManager() {
  const { t, locale } = usePreferences();
  const utcDate = (value: string) => new Date(value).toLocaleString(locale === 'en' ? 'en-US' : 'vi-VN',{ dateStyle: 'short',timeStyle: 'short',timeZone: 'UTC' });
  const [draft,setDraft] = useState<Filters>(initial);
  const [filters,setFilters] = useState<Filters>(initial);
  const [page,setPage] = useState(1);
  const [pageSize,setPageSize] = useState(20);
  const [revision,setRevision] = useState(0);
  const [data,setData] = useState<ActivityPage | null>(null);
  const [request,setRequest] = useState({ key: '',error: '' });
  const [validation,setValidation] = useState('');
  const requestKey = JSON.stringify([filters,page,pageSize,revision]);
  const loading = request.key !== requestKey;
  const error = loading ? '' : request.error;
  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ ...filters,page: String(page),pageSize: String(pageSize) });
    void fetch('/api/admin/activity?' + query,{ cache: 'no-store',signal: controller.signal })
      .then(read).then(value => { if (!controller.signal.aborted) { setData(value); setRequest({ key: requestKey,error: '' }); } })
      .catch((failure: unknown) => { if (!controller.signal.aborted) { setRequest({ key: requestKey,error: failure instanceof Error ? failure.message : t("Không thể tải nhật ký hoạt động.") }); setData(null); } });
    return () => controller.abort();
  },[filters,page,pageSize,revision,requestKey,t]);
  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (draft.from && draft.to && draft.from > draft.to) { setValidation(t("Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.")); return; }
    setValidation(''); setPage(1); setFilters({ ...draft,q: draft.q.trim() }); setRevision(value => value + 1);
  }
  function clear() { setDraft(initial); setFilters(initial); setPage(1); setValidation(''); setRevision(value => value + 1); }
  const hasFilters = Boolean(filters.q || filters.domain !== 'all' || filters.from || filters.to);
  return <section className={styles.manager} aria-label={t("Tra cứu nhật ký hoạt động")}>
    <form className={styles.filters} onSubmit={apply}>
      <label className={styles.search}><span className={styles.srOnly}>{t("Tìm theo người thực hiện, mã thao tác hoặc mã bản ghi")}</span><SearchIcon /><input type="search" maxLength={120} placeholder={t("Tìm người thực hiện, thao tác, mã bản ghi…")} value={draft.q} onChange={event => setDraft(value => ({ ...value,q: event.target.value }))}/></label>
      <label className={styles.select}><span className={styles.srOnly}>{t("Phân hệ")}</span><select value={draft.domain} onChange={event => setDraft(value => ({ ...value,domain: event.target.value as Filters['domain'] }))}><option value="all">{t("Tất cả phân hệ")}</option>{activityDomains.map(domain => <option value={domain} key={domain}>{domainLabels[domain]}</option>)}</select></label>
      <label className={styles.date}><span>{t("Từ ngày (UTC)")}</span><input aria-label={t("Từ ngày UTC")} type="date" value={draft.from} max={draft.to || undefined} onChange={event => setDraft(value => ({ ...value,from: event.target.value }))}/></label>
      <label className={styles.date}><span>{t("Đến ngày (UTC)")}</span><input aria-label={t("Đến ngày UTC")} type="date" value={draft.to} min={draft.from || undefined} onChange={event => setDraft(value => ({ ...value,to: event.target.value }))}/></label>
      <button type="submit" className={styles.primary}>{t("Áp dụng")}</button><button type="button" className={styles.secondary} onClick={clear}>{t("Xóa bộ lọc")}</button>
    </form>
    {validation && <p className={styles.error} role="alert">{t(validation)}</p>}
    <article className={styles.panel} aria-busy={loading}>
      <header className={styles.heading}><div><h2><HistoryIcon />{t("Lịch sử hoạt động")}</h2><p>{loading ? t("Đang tải dữ liệu…") : data ? data.total.toLocaleString(locale === 'en' ? 'en-US' : 'vi-VN') + t(" hoạt động") + (hasFilters ? t(" phù hợp bộ lọc") : t(" được ghi nhận")) : t("Nhật ký từ các phân hệ vận hành")}</p></div><button type="button" className={styles.secondary} disabled={loading} onClick={() => setRevision(value => value + 1)}>{t("Làm mới")}</button></header>
      {loading ? <div className={styles.state} role="status">{t("Đang tải nhật ký…")}<span className={styles.skeleton}/><span className={styles.skeleton}/><span className={styles.skeleton}/></div> : error ? <div className={styles.state} role="alert"><h3>{t("Không thể tải nhật ký")}</h3><p>{t(error)}</p><button type="button" className={styles.secondary} onClick={() => setRevision(value => value + 1)}>{t("Thử lại")}</button></div> : !data?.items.length ? <div className={styles.state}><span className={styles.emptyIcon}><HistoryIcon /></span><h3>{hasFilters ? t("Không có hoạt động phù hợp") : t("Chưa có nhật ký hoạt động")}</h3><p>{hasFilters ? t("Điều chỉnh phân hệ, từ khóa hoặc khoảng ngày để tìm lại.") : t("Các thao tác được hệ thống ghi nhận sẽ hiển thị tại đây.")}</p>{hasFilters && <button type="button" className={styles.secondary} onClick={clear}>{t("Xóa bộ lọc")}</button>}</div> : <div className={styles.tableWrap}><table className={styles.table}><thead><tr><th scope="col">#</th><th scope="col">{t("Người thực hiện")}</th><th scope="col">{t("Hành động")}</th><th scope="col">{t("Bản ghi")}</th><th scope="col">{t("Phân hệ")}</th><th scope="col">{t("Thời gian (UTC)")}</th></tr></thead><tbody>{data.items.map((entry,index) => <tr key={entry.id}><td>{(data.page - 1) * data.pageSize + index + 1}</td><td><span className={styles.actor}><span aria-hidden="true">{entry.actor ? entry.actor.charAt(0).toLocaleUpperCase('vi-VN') : '—'}</span><strong>{entry.actor || t("Chưa ghi nhận")}</strong></span></td><td><strong className={styles.action}>{t(actionLabels[entry.action] || entry.action)}</strong><code className={styles.actionCode}>{entry.action}</code></td><td><code className={styles.target}>{entry.targetId}</code></td><td><span className={styles.domain} data-domain={entry.domain}>{t(domainLabels[entry.domain])}</span></td><td><time dateTime={entry.createdAt}>{utcDate(entry.createdAt)}</time></td></tr>)}</tbody></table></div>}
      {data && !loading && !error && <nav className={styles.pagination} aria-label={t("Phân trang nhật ký")}><label>{t("Số dòng")}<select value={pageSize} onChange={event => { setPageSize(Number(event.target.value)); setPage(1); }}><option value={10}>10</option><option value={20}>20</option><option value={50}>50</option></select></label><span>{t("Trang")} {data.page}/{data.pageCount || 1}</span><div><button type="button" disabled={data.page <= 1 || loading} onClick={() => setPage(data.page - 1)}>{t("Trước")}</button><button type="button" disabled={data.page >= data.pageCount || loading} onClick={() => setPage(data.page + 1)}>{t("Sau")}</button></div></nav>}
    </article>
    <p className={styles.note}>{t("Chỉ hiển thị thông tin thao tác và mã bản ghi. Nội dung khách hàng, tài khoản giao và dữ liệu nhạy cảm được bảo vệ. Một số lịch sử cũ chưa ghi nhận người thực hiện; thời gian và bộ lọc ngày tại trang này dùng UTC.")}</p>
  </section>;
}
