'use client';

import { useEffect, useState, type FormEvent } from 'react';
import type { AdminCarriersResponse, Carrier, CarrierStatus } from '@/lib/admin/carriers';
import ui from '../customers/customers.module.css';
import styles from './shipping.module.css';
import {usePreferences} from '@/app/_components/layout/PreferencesProvider';

type Draft = { code: string; name: string; region: string; trackingUrl: string; baseFee: string; deliveryEstimate: string; status: 'active' | 'inactive' };
const emptyDraft: Draft = { code: '', name: '', region: '', trackingUrl: '', baseFee: '', deliveryEstimate: '', status: 'active' };
const labels: Record<CarrierStatus, string> = { active: 'Đang sử dụng', inactive: 'Tạm ngưng', archived: 'Đã lưu trữ' };
const actionLabels = { created: 'Thêm nhà vận chuyển', updated: 'Cập nhật cấu hình', archived: 'Lưu trữ nhà vận chuyển' };


function Truck() { return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 5h11v12H3ZM14 9h4l3 4v4h-7"/><circle cx="7" cy="18" r="2"/><circle cx="18" cy="18" r="2"/></svg>; }

export default function CarrierManager({canWrite=false}:{canWrite?:boolean}) {
  const {t,locale}=usePreferences();
  const money=(value:number|null)=>value===null?t('Chưa cấu hình'):new Intl.NumberFormat(locale==='en'?'en-US':'vi-VN',{style:'currency',currency:'VND',maximumFractionDigits:0}).format(value);
  const date=(value:string)=>new Date(value).toLocaleString(locale==='en'?'en-US':'vi-VN',{dateStyle:'short',timeStyle:'short'});
  const [data, setData] = useState<AdminCarriersResponse | null>(null);
  const [query, setQuery] = useState('');
  const [draftQuery, setDraftQuery] = useState('');
  const [status, setStatus] = useState<CarrierStatus | 'all'>('all');
  const [region, setRegion] = useState('');
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState('');
  const [revision, setRevision] = useState(0);
  const [request,setRequest] = useState({ key: '',error: '' });
  const [saving, setSaving] = useState(false);
  const [actionError, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [editing, setEditing] = useState<Carrier | 'new' | null>(null);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [tab, setTab] = useState<'general' | 'history'>('general');
  const [confirmArchive, setConfirmArchive] = useState(false);
  const requestKey = JSON.stringify([query,status,region,page,selectedId,revision]);
  const loading = request.key !== requestKey;
  const error = actionError || (loading ? '' : request.error);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ q: query, status, region, page: String(page), pageSize: '8' });
    if (selectedId) params.set('carrier', selectedId);
    void fetch('/api/admin/carriers?' + params, { signal: controller.signal, cache: 'no-store' }).then(async response => {
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || t("Không thể tải nhà vận chuyển."));
      if (!controller.signal.aborted) { setData(result as AdminCarriersResponse); setRequest({ key: requestKey,error: '' }); }
    }).catch((failure: unknown) => { if (!controller.signal.aborted) setRequest({ key: requestKey,error: failure instanceof Error ? failure.message : t("Không thể tải dữ liệu.") }); });
    return () => controller.abort();
  }, [query, status, region, page, selectedId, revision, requestKey, t]);

  function edit(carrier?: Carrier) {
    if (!canWrite) return;
    setEditing(carrier || 'new'); setConfirmArchive(false); setError(''); setSuccess('');
    setDraft(carrier ? { code: carrier.code, name: carrier.name, region: carrier.region, trackingUrl: carrier.trackingUrl, baseFee: carrier.baseFee === null ? '' : String(carrier.baseFee), deliveryEstimate: carrier.deliveryEstimate, status: carrier.status === 'active' ? 'active' : 'inactive' } : emptyDraft);
  }
  async function mutate(body: Record<string, unknown>) {
    if (!canWrite) return;
    setSaving(true); setError(''); setSuccess('');
    try {
      const response = await fetch('/api/admin/carriers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || t("Không thể lưu nhà vận chuyển."));
      setSelectedId(result.carrier.id); setEditing(null); setConfirmArchive(false); setPage(1); setRevision(value => value + 1);
      setSuccess(body.action === 'archive' ? t("Đã lưu trữ nhà vận chuyển và giữ lại lịch sử.") : t("Đã lưu cấu hình nhà vận chuyển."));
    } catch (failure) { setError(failure instanceof Error ? failure.message : t("Không thể lưu dữ liệu.")); }
    finally { setSaving(false); }
  }
  function save(event: FormEvent) {
    event.preventDefault();
    if (!editing) return;
    void mutate({ ...draft, baseFee: draft.baseFee.trim() === '' ? null : Number(draft.baseFee), action: 'save', ...(editing === 'new' ? {} : { id: editing.id, expectedVersion: editing.version }) });
  }
  function search(event: FormEvent) { event.preventDefault(); setQuery(draftQuery.trim()); setPage(1); setSelectedId(''); }
  const selected = data?.selected;
  const stats = [
    [t("Đối tác đang sử dụng"), data ? data.summary.active + ' / ' + data.summary.total : t("—"), t("Cấu hình trong hệ thống"), 'orange'],
    [t("Link tra cứu vận đơn"), data ? data.summary.withTracking : t("—"), t("Đã cấu hình đường dẫn"), 'purple'],
    [t("Đối tác tạm ngưng"), data ? data.summary.inactive : t("—"), t("Không phải lỗi kết nối"), 'yellow'],
    [t("Đối tác đã lưu trữ"), data ? data.summary.archived : t("—"), t("Giữ nguyên lịch sử"), 'green'],
  ];
  const start = data?.total ? (data.page - 1) * data.pageSize + 1 : 0;

  return <div className={ui.manager} aria-busy={loading || saving}>
    <div className={ui.toolbar}><form className={ui.search} onSubmit={search}><span aria-hidden="true">⌕</span><label className={ui.srOnly} htmlFor="carrier-search">{t("Tìm nhà vận chuyển hoặc mã đối tác")}</label><input id="carrier-search" value={draftQuery} maxLength={100} onChange={event => setDraftQuery(event.target.value)} placeholder={t("Tìm theo nhà vận chuyển, mã đối tác…")}/><button type="submit" disabled={loading}>{t("Tìm")}</button></form><label className={ui.select}><span className={ui.srOnly}>{t("Trạng thái nhà vận chuyển")}</span><select value={status} onChange={event => { setStatus(event.target.value as typeof status); setPage(1); setSelectedId(''); }}><option value="all">{t("Tất cả trạng thái")}</option><option value="active">{t("Đang sử dụng")}</option><option value="inactive">{t("Tạm ngưng")}</option><option value="archived">{t("Đã lưu trữ")}</option></select></label><label className={ui.select}><span className={ui.srOnly}>{t("Khu vực phục vụ")}</span><select value={region} onChange={event => { setRegion(event.target.value); setPage(1); setSelectedId(''); }}><option value="">{t("Tất cả khu vực")}</option>{data?.regions.map(item => <option key={item}>{item}</option>)}</select></label>{canWrite && <button type="button" className={ui.refresh} onClick={() => edit()} disabled={saving}>{t("＋ Thêm nhà vận chuyển")}</button>}</div>
    <div className={ui.stats}>{stats.map(([label, value, note, tone]) => <article className={ui.stat} key={label}><span className={ui.statIcon} data-tone={tone}><Truck/></span><div><span>{label}</span><strong>{value}</strong><small>{note}</small></div></article>)}</div>
    {error && <div className={ui.error} role="alert"><span>{t(error)}</span><button type="button" disabled={loading || saving} onClick={() => setRevision(value => value + 1)}>{t("Tải lại")}</button></div>}
    {success && <p role="status" className={styles.success}>{t(success)}</p>}
    {loading && <p role="status" className={ui.loading}>{t("Đang tải cấu hình nhà vận chuyển…")}</p>}
    <div className={ui.columns}>
      <section className={ui.panel} aria-labelledby="carrier-list-title"><div className={ui.panelHeading}><h2 id="carrier-list-title">{t("Danh sách nhà vận chuyển (")}{data?.total || 0})</h2><button className={styles.textButton} type="button" disabled={loading || saving} onClick={() => setRevision(value => value + 1)}>{t("Làm mới ↻")}</button></div><div className={ui.tableWrap}><table className={ui.table}><thead><tr><th scope="col">#</th><th scope="col">{t("Nhà vận chuyển")}</th><th scope="col">{t("Trạng thái")}</th><th scope="col">{t("Khu vực")}</th><th scope="col">{t("Phí tham khảo")}</th><th scope="col">{t("Dự kiến giao")}</th><th scope="col">{t("Thao tác")}</th></tr></thead><tbody>{data?.items.map((carrier, index) => <tr className={selected?.id === carrier.id ? ui.selectedRow : undefined} key={carrier.id}><td>{start + index}</td><td><button type="button" className={ui.customerButton} aria-pressed={selected?.id === carrier.id} onClick={() => { setSelectedId(carrier.id); setEditing(null); setTab('general'); setConfirmArchive(false); }}><span className={styles.carrierLogo}><Truck/></span><span>{carrier.name}<small>{carrier.code}</small></span></button></td><td><span className={styles.badge} data-status={carrier.status}>{t(labels[carrier.status])}</span></td><td>{carrier.region || t("Chưa cấu hình")}</td><td className={ui.numeric}>{money(carrier.baseFee)}</td><td>{carrier.deliveryEstimate || t("Chưa cấu hình")}</td><td>{canWrite && <button className={styles.editButton} type="button" aria-label={t("Sửa ") + carrier.name} disabled={saving || carrier.status === 'archived'} onClick={() => edit(carrier)}>{t("Sửa")}</button>}</td></tr>)}</tbody></table></div>{!loading && !data?.items.length && <div className={ui.empty}><Truck/><h3>{t("Chưa có nhà vận chuyển phù hợp")}</h3><p>{query || status !== 'all' || region ? t("Thử thay đổi từ khóa hoặc bộ lọc.") : t("Thêm đối tác đầu tiên để quản lý cấu hình và link tra cứu vận đơn.")}</p></div>}<nav className={ui.pagination} aria-label={t("Phân trang nhà vận chuyển")}><span>{t("Hiển thị")} {start} – {data ? Math.min(data.page * data.pageSize, data.total) : 0} {t("của")} {data?.total || 0} {t("đối tác")}</span><div><button type="button" aria-label={t("Trang trước")} disabled={loading || !data || data.page <= 1} onClick={() => { setPage(value => value - 1); setSelectedId(''); }}>‹</button><span className={ui.currentPage}>{data?.page || 1} / {data?.pageCount || 1}</span><button type="button" aria-label={t("Trang sau")} disabled={loading || !data || data.page >= data.pageCount} onClick={() => { setPage(value => value + 1); setSelectedId(''); }}>›</button></div></nav></section>
      <section className={`${ui.panel} ${ui.detail}`} aria-labelledby="carrier-detail-title">
        {canWrite && editing ? <form className={styles.form} onSubmit={save}><div className={styles.formHeading}><h2 id="carrier-detail-title">{editing === 'new' ? t("Thêm nhà vận chuyển") : t("Chỉnh sửa nhà vận chuyển")}</h2><button type="button" aria-label={t("Đóng biểu mẫu")} onClick={() => setEditing(null)} disabled={saving}>×</button></div><div className={styles.formRow}><label>{t("Mã đối tác")}<input autoFocus required maxLength={24} pattern="[A-Za-z0-9][A-Za-z0-9_-]{1,23}" value={draft.code} onChange={event => setDraft({ ...draft, code: event.target.value })} placeholder={t("Mã do cửa hàng quản lý")}/></label><label>{t("Trạng thái")}<select value={draft.status} onChange={event => setDraft({ ...draft, status: event.target.value as Draft['status'] })}><option value="active">{t("Đang sử dụng")}</option><option value="inactive">{t("Tạm ngưng")}</option></select></label></div><label>{t("Tên nhà vận chuyển")}<input required maxLength={80} value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })}/></label><label>{t("Khu vực phục vụ")}<input maxLength={120} value={draft.region} onChange={event => setDraft({ ...draft, region: event.target.value })} placeholder={t("Để trống nếu chưa cấu hình")}/></label><div className={styles.formRow}><label>{t("Phí tham khảo (đ)")}<input type="number" min={0} max={1000000000} step={1} value={draft.baseFee} onChange={event => setDraft({ ...draft, baseFee: event.target.value })} placeholder={t("Không bắt buộc")}/></label><label>{t("Thời gian giao dự kiến")}<input maxLength={80} value={draft.deliveryEstimate} onChange={event => setDraft({ ...draft, deliveryEstimate: event.target.value })} placeholder={t("Theo chính sách đối tác")}/></label></div><label>{t("Đường dẫn tra cứu vận đơn")}<input maxLength={1000} value={draft.trackingUrl} onChange={event => setDraft({ ...draft, trackingUrl: event.target.value })} placeholder={t("https://…?code={trackingNumber}")}/><small>{t("Dùng HTTPS và đúng một")}{'{trackingNumber}'}{t(". Để trống nếu chưa có link được xác minh.")}</small></label><p className={styles.explanation}>{t("Phí tham khảo dùng cho quản lý cấu hình; chưa tự áp dụng vào đơn hàng. Thông tin này không thiết lập kết nối API với đối tác.")}</p><div className={styles.actions}><button className={styles.primary} type="submit" disabled={saving}>{saving ? t("Đang lưu…") : t("Lưu nhà vận chuyển")}</button><button className={styles.secondary} type="button" onClick={() => setEditing(null)} disabled={saving}>{t("Hủy")}</button></div></form> : selected ? <>
          <div className={ui.identity}><span className={`${styles.carrierLogo} ${styles.largeLogo}`}><Truck/></span><div><h2 id="carrier-detail-title">{selected.name}</h2><span className={ui.customerId}>{t("Mã đối tác:")} {selected.code}</span></div><span className={styles.badge} data-status={selected.status}>{t(labels[selected.status])}</span></div><div className={ui.detailTabs} role="tablist" aria-label={t("Thông tin nhà vận chuyển")}><button id="carrier-general-tab" type="button" role="tab" aria-selected={tab === 'general'} aria-controls="carrier-general" onClick={() => setTab('general')}>{t("Thông tin chung")}</button><button id="carrier-history-tab" type="button" role="tab" aria-selected={tab === 'history'} aria-controls="carrier-history" onClick={() => setTab('history')}>{t("Lịch sử cập nhật")}</button></div>
          {tab === 'general' ? <div id="carrier-general" role="tabpanel" aria-labelledby="carrier-general-tab"><dl className={styles.details}><div><dt>{t("Phương thức vận hành")}</dt><dd>{t("Nhập vận đơn thủ công")}</dd></div><div><dt>{t("Khu vực phục vụ")}</dt><dd>{selected.region || t("Chưa cấu hình")}</dd></div><div><dt>{t("Phí tham khảo")}</dt><dd>{money(selected.baseFee)}</dd></div><div><dt>{t("Thời gian giao dự kiến")}</dt><dd>{selected.deliveryEstimate || t("Chưa cấu hình")}</dd></div><div><dt>{t("Cập nhật gần nhất")}</dt><dd>{date(selected.updatedAt)}</dd></div><div><dt>{t("Phiên bản")}</dt><dd>{selected.version}</dd></div></dl><div className={styles.config}><h3>{t("Cấu hình tra cứu vận đơn")}</h3><span>{selected.trackingUrl || t("Chưa cấu hình đường dẫn tra cứu.")}</span></div><p className={styles.explanation}>{t("Chưa có kết nối API hoặc webhook nhà vận chuyển trong mô-đun này. Trạng thái giao hàng tiếp tục được quản trị viên cập nhật tại chi tiết đơn.")}</p></div> : <div id="carrier-history" role="tabpanel" aria-labelledby="carrier-history-tab" className={styles.history}><h3>{t("10 thay đổi gần nhất")}</h3>{data?.audit.length ? <ol>{data.audit.map(entry => <li key={entry.id}><strong>{t(actionLabels[entry.action])}</strong><span>{date(entry.createdAt)} {t("· Phiên bản")}{entry.version}</span><small>{t("Thực hiện:")}{entry.actor}</small></li>)}</ol> : <p>{t("Chưa có lịch sử cập nhật.")}</p>}</div>}
          {canWrite && selected.status !== 'archived' && <div className={styles.actions}><button className={styles.primary} type="button" onClick={() => edit(selected)} disabled={saving}>{t("Chỉnh sửa cấu hình")}</button><button className={styles.secondary} type="button" onClick={() => setConfirmArchive(true)} disabled={saving}>{t("Lưu trữ")}</button></div>}
          {canWrite && confirmArchive && <div className={styles.confirm} role="group" aria-label={t("Xác nhận lưu trữ nhà vận chuyển")}><h3>{t("Lưu trữ")}{selected.name}{t("?")}</h3><p>{t("Đối tác sẽ được đánh dấu lưu trữ. Cấu hình và lịch sử vẫn được giữ lại; thông tin các đơn hàng không thay đổi.")}</p><div className={styles.actions}><button className={styles.danger} type="button" disabled={saving} onClick={() => void mutate({ action: 'archive', id: selected.id, expectedVersion: selected.version })}>{saving ? t("Đang lưu trữ…") : t("Xác nhận lưu trữ")}</button><button className={styles.secondary} type="button" disabled={saving} onClick={() => setConfirmArchive(false)}>{t("Hủy")}</button></div></div>}
        </> : <div className={ui.empty}><Truck/><h2 id="carrier-detail-title">{t("Thông tin nhà vận chuyển")}</h2><p>{t("Chọn đối tác trong danh sách hoặc thêm nhà vận chuyển đầu tiên.")}</p></div>}
      </section>
    </div>
  </div>;
}
