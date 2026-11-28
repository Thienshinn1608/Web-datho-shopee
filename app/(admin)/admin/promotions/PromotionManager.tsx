'use client';


import { usePreferences } from '@/app/_components/layout/PreferencesProvider';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { CommerceProduct } from '@/lib/commerce/types';
import type { Promotion, PromotionDetail, PromotionInput, PromotionPage, PromotionStatus } from '@/lib/promotions/types';
import styles from './promotions.module.css';

const labels: Record<PromotionStatus, string> = { active: 'Đang bật', inactive: 'Tạm tắt', archived: 'Đã lưu trữ' };
type Draft = Omit<PromotionInput, 'startsAt' | 'endsAt'> & { startsAt: string; endsAt: string };
const blank: Draft = { code: '', name: '', discountType: 'fixed', discountValue: 1000, maxDiscount: null, minSubtotal: 0, totalLimit: null, perUserLimit: 1, startsAt: '', endsAt: '', productKind: 'all', productIds: [], status: 'inactive' };


function localTime(value: string) { const d = new Date(value); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); }
function draft(promotion: Promotion): Draft { return { ...promotion, status: promotion.status === 'active' ? 'active' : 'inactive', startsAt: localTime(promotion.startsAt), endsAt: localTime(promotion.endsAt) }; }
async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(path, { cache: 'no-store', ...options });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error || 'Không thể xử lý khuyến mãi.'), { status: response.status });
  return data;
}
export default function PromotionManager({ canWrite, canReadProducts }: { canWrite: boolean; canReadProducts: boolean }) {
  const { t, locale } = usePreferences();
  const money = (amount: number) => amount.toLocaleString(locale === 'en' ? 'en-US' : 'vi-VN') + 'đ';
  const date = (value: string) => new Date(value).toLocaleString(locale === 'en' ? 'en-US' : 'vi-VN');
  const [data, setData] = useState<PromotionPage | null>(null), [detail, setDetail] = useState<PromotionDetail | null>(null), [form, setForm] = useState<Draft>(blank);
  const [products, setProducts] = useState<CommerceProduct[]>([]), [productError, setProductError] = useState('');
  const [search, setSearch] = useState(''), [query, setQuery] = useState(''), [status, setStatus] = useState('all'), [page, setPage] = useState(1), [revision, setRevision] = useState(0);
  const [settled, setSettled] = useState(''), [busy, setBusy] = useState(false), [reading, setReading] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const sequence = useRef(0), confirm = useRef<HTMLDialogElement>(null);
  const key = JSON.stringify([query, status, page, revision]);
  const loading = settled !== key;
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ search: query, status, page: String(page), pageSize: '12' });
    request<PromotionPage>('/api/admin/promotions?' + params, { signal: controller.signal }).then(result => { if (!controller.signal.aborted) { setData(result); setError(''); } }).catch(cause => { if (!controller.signal.aborted) { setData(null); setError(cause.message); } }).finally(() => { if (!controller.signal.aborted) setSettled(key); });
    return () => controller.abort();
  }, [query, status, page, revision, key]);
  useEffect(() => {
    if (!canReadProducts) return;
    const controller = new AbortController();
    request<{ products: CommerceProduct[] }>('/api/admin/products', { signal: controller.signal }).then(result => { if (!controller.signal.aborted) setProducts(result.products); }).catch(cause => { if (!controller.signal.aborted) setProductError(cause.message); });
    return () => controller.abort();
  }, [canReadProducts]);
  async function select(id: string) {
    if (busy) return; const current = ++sequence.current; setReading(true); setError(''); setNotice('');
    try { const result = await request<{ promotion: PromotionDetail }>('/api/admin/promotions/' + id); if (current === sequence.current) { setDetail(result.promotion); setForm(draft(result.promotion)); } }
    catch (cause) { if (current === sequence.current) setError((cause as Error).message); }
    finally { if (current === sequence.current) setReading(false); }
  }
  function create() { sequence.current++; setDetail(null); setForm({ ...blank, productIds: [] }); setReading(false); setError(''); setNotice(''); }
  function update<K extends keyof Draft>(name: K, value: Draft[K]) { setForm(previous => ({ ...previous, [name]: value })); }
  async function save(event: FormEvent) {
    event.preventDefault(); if (!canWrite || busy || detail?.status === 'archived') return;
    setBusy(true); setError(''); setNotice('');
    try {
      const body: PromotionInput & { action?: string } = { ...form, code: form.code.trim().toUpperCase(), startsAt: new Date(form.startsAt).toISOString(), endsAt: new Date(form.endsAt).toISOString(), ...(detail ? { action: 'update', expectedVersion: detail.version } : {}) };
      const result = await request<{ promotion: PromotionDetail }>('/api/admin/promotions' + (detail ? '/' + detail.id : ''), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      setDetail(result.promotion); setForm(draft(result.promotion)); setRevision(value => value + 1); setNotice("Đã lưu khuyến mãi. Giá và hạn mức được kiểm tra trên máy chủ khi khách thanh toán.");
    } catch (cause) { const failure = cause as Error & { status?: number }; setError(failure.message + (failure.status === 409 ? t(" Bản đang soạn được giữ lại. Tải phiên bản mới để đối chiếu trước khi lưu.") : '')); }
    finally { setBusy(false); }
  }
  async function archive() {
    if (!detail || !canWrite || busy) return; setBusy(true); setError('');
    try { const result = await request<{ promotion: PromotionDetail }>('/api/admin/promotions/' + detail.id, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'archive', expectedVersion: detail.version }) }); setDetail(result.promotion); setForm(draft(result.promotion)); setRevision(value => value + 1); setNotice("Đã lưu trữ mã. Lịch sử sử dụng vẫn được giữ để đối soát."); confirm.current?.close(); }
    catch (cause) { setError((cause as Error).message); confirm.current?.close(); }
    finally { setBusy(false); }
  }
  const archived = detail?.status === 'archived';
  return <div className={styles.manager}>
    <div className={styles.toolbar}><form onSubmit={event => { event.preventDefault(); setQuery(search.trim()); setPage(1); }}><label className={styles.srOnly} htmlFor="promotion-search">{t("Tìm khuyến mãi")}</label><input id="promotion-search" maxLength={120} value={search} onChange={event => setSearch(event.target.value)} placeholder={t("Tìm mã hoặc tên khuyến mãi")} /><button>{t("Tìm kiếm")}</button></form><label>{t("Trạng thái")}<select value={status} onChange={event => { setStatus(event.target.value); setPage(1); }}><option value="all">{t("Tất cả")}</option>{Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}</select></label><button disabled={loading} onClick={() => setRevision(value => value + 1)}>{t("Làm mới")}</button>{canWrite && <button className={styles.primary} disabled={busy} onClick={create}>{t("+ Thêm mã giảm giá")}</button>}</div>
    {error && <div className={styles.error} role="alert">{t(error)}</div>}{notice && <div className={styles.success} role="status">{t(notice)}</div>}
    <div className={styles.stats}>{([[t("Tổng mã"), data?.summary.total], [t("Đang bật"), data?.summary.active], [t("Lượt đang giữ"), data?.summary.reserved], [t("Lượt đã dùng"), data?.summary.consumed]] as const).map(([label, value]) => <div key={String(label)}><span>{t(label)}</span><strong>{value ?? '—'}</strong></div>)}</div>
    <p className={styles.hint}>{t("Mỗi đơn chỉ áp dụng một mã. Đơn tối thiểu tính trên sản phẩm đủ điều kiện. Lượt dùng được giữ khi tạo đơn và đối soát theo trạng thái thanh toán; không tạo đơn miễn phí.")}</p>
    <div className={styles.columns}><section className={styles.panel} aria-label={t("Danh sách khuyến mãi")} aria-busy={loading}><div className={styles.panelHeading}><h2>{t("Mã giảm giá")}{" "}<span>{data?.total ?? 0}</span></h2></div>
      {loading ? <p role="status">{t("Đang tải khuyến mãi…")}</p> : !data?.items.length ? <div className={styles.empty}><strong>{t("Chưa có mã phù hợp")}</strong><p>{t("Thay đổi bộ lọc hoặc tạo mã mới.")}</p></div> : data.items.map(item => <button key={item.id} className={styles.item} data-active={detail?.id === item.id} onClick={() => void select(item.id)} disabled={busy}><span><b>{item.code}</b><small>{item.name}</small></span><span className={styles.badge} data-status={item.status}>{t(labels[item.status])}</span><strong>{item.discountType === 'percentage' ? item.discountValue + '%' : money(item.discountValue)}</strong><small>{date(item.startsAt)} → {date(item.endsAt)}</small><small>{t("Đã dùng")}{" "}{item.consumedCount} {t("· đang giữ")}{" "}{item.reservedCount} {t("· còn")}{" "}{item.availableCount ?? t("không giới hạn")}</small></button>)}
      <nav className={styles.pagination} aria-label={t("Phân trang khuyến mãi")}><button disabled={loading || page <= 1} onClick={() => setPage(value => value - 1)}>{t("Trước")}</button><span>{t("Trang")} {data?.page ?? page} / {data?.pageCount || 1}</span><button disabled={loading || !data || page >= data.pageCount} onClick={() => setPage(value => value + 1)}>{t("Sau")}</button></nav>
    </section><section className={styles.panel} aria-label={t("Biên tập khuyến mãi")} aria-busy={reading}><div className={styles.panelHeading}><h2>{detail ? t("Chi tiết khuyến mãi") : t("Khuyến mãi mới")}</h2>{detail && <button disabled={busy || reading} onClick={() => void select(detail.id)}>{t("Tải phiên bản mới")}</button>}</div>
      {reading ? <p role="status">{t("Đang tải chi tiết…")}</p> : <form onSubmit={save} className={styles.editor}><fieldset className={styles.fields} disabled={!canWrite || busy || archived}><div className={styles.pair}><label>{t("Mã giảm giá")}<input required minLength={3} maxLength={40} pattern="[A-Za-z0-9][A-Za-z0-9_-]{2,39}" value={form.code} onChange={event => update('code', event.target.value.toUpperCase())} /></label><label>{t("Tên khuyến mãi")}<input required maxLength={160} value={form.name} onChange={event => update('name', event.target.value)} /></label></div><div className={styles.pair}><label>{t("Loại giảm giá")}<select value={form.discountType} onChange={event => setForm(previous => ({ ...previous, discountType: event.target.value as Draft['discountType'], discountValue: 1, maxDiscount: null }))}><option value="fixed">{t("Số tiền cố định (VND)")}</option><option value="percentage">{t("Phần trăm")}</option></select></label><label>{form.discountType === 'percentage' ? t("Mức giảm (%)") : t("Mức giảm (VND)")}<input type="number" required min={1} max={form.discountType === 'percentage' ? 99 : 1000000000} step={1} value={form.discountValue} onChange={event => update('discountValue', Number(event.target.value))} /></label></div><div className={styles.pair}><label>{t("Đơn tối thiểu (VND)")}<input type="number" required min={0} max={1000000000000} step={1} value={form.minSubtotal} onChange={event => update('minSubtotal', Number(event.target.value))} /></label>{form.discountType === 'percentage' && <label>{t("Giảm tối đa (VND, có thể để trống)")}<input type="number" min={1} max={1000000000} step={1} value={form.maxDiscount ?? ''} onChange={event => update('maxDiscount', event.target.value === '' ? null : Number(event.target.value))} /></label>}</div><div className={styles.pair}><label>{t("Bắt đầu (giờ địa phương)")}<input type="datetime-local" required value={form.startsAt} onChange={event => update('startsAt', event.target.value)} /></label><label>{t("Kết thúc (giờ địa phương)")}<input type="datetime-local" required value={form.endsAt} onChange={event => update('endsAt', event.target.value)} /></label></div><div className={styles.pair}><label>{t("Tổng lượt (trống = không giới hạn)")}<input type="number" min={1} max={1000000000} step={1} value={form.totalLimit ?? ''} onChange={event => update('totalLimit', event.target.value === '' ? null : Number(event.target.value))} /></label><label>{t("Lượt tối đa mỗi khách")}<input type="number" required min={1} max={Math.min(1000000, form.totalLimit ?? 1000000)} step={1} value={form.perUserLimit} onChange={event => update('perUserLimit', Number(event.target.value))} /></label></div><div className={styles.pair}><label>{t("Loại sản phẩm áp dụng")}<select value={form.productKind} onChange={event => update('productKind', event.target.value as Draft['productKind'])}><option value="all">{t("Tất cả")}</option><option value="digital">{t("Sản phẩm số")}</option><option value="subscription">{t("Thuê bao")}</option></select></label><label>{t("Trạng thái")}<select value={form.status} onChange={event => update('status', event.target.value as Draft['status'])}><option value="inactive">{t("Tạm tắt")}</option><option value="active">{t("Đang bật")}</option></select></label></div>
        <fieldset className={styles.scope}><legend>{t("Giới hạn sản phẩm (không chọn = toàn bộ loại đã chọn)")}</legend>{productError && <p role="alert">{t(productError)}</p>}{canReadProducts && products.length ? <div className={styles.productList}>{products.map(product => <label key={product.id}><input type="checkbox" checked={form.productIds.includes(product.id)} onChange={event => update('productIds', event.target.checked ? [...form.productIds, product.id] : form.productIds.filter(id => id !== product.id))} /><span>{product.name}<small>{product.kind === 'subscription' ? t("Thuê bao") : t("Sản phẩm số")} · {money(product.price)}{!product.active ? t(" · Đang ẩn") : ''}</small></span></label>)}</div> : <p className={styles.hint}>{canReadProducts ? t("Chưa có sản phẩm để giới hạn.") : t("Tài khoản cần quyền xem kinh doanh để chọn sản phẩm cụ thể.")}</p>}{form.productIds.filter(id => !products.some(product => product.id === id)).map(id => <label key={id} className={styles.unknown}>{t("Sản phẩm")}{id}<button type="button" onClick={() => update('productIds', form.productIds.filter(value => value !== id))}>{t("Gỡ khỏi phạm vi")}</button></label>)}</fieldset>
        <button className={styles.primary} type="submit">{busy ? t("Đang lưu…") : detail ? t("Lưu thay đổi") : t("Tạo mã giảm giá")}</button></fieldset>{archived && <p className={styles.hint}>{t("Mã đã lưu trữ, chỉ đọc. Lịch sử và hạn mức được giữ nguyên.")}</p>}{!canWrite && <p className={styles.hint}>{t("Bạn có quyền xem. Liên hệ quản trị viên để được cấp quyền chỉnh sửa.")}</p>}{detail && canWrite && !archived && <button type="button" disabled={busy} onClick={() => confirm.current?.showModal()}>{t("Lưu trữ mã giảm giá")}</button>}</form>}
      {detail && <details className={styles.history}><summary>{t("Lịch sử thao tác · v")}{detail.version}</summary><ol>{detail.audit.map(entry => <li key={entry.id}><strong>{entry.action} · v{entry.version}</strong><span>{entry.actor}</span><time dateTime={entry.createdAt}>{date(entry.createdAt)}</time></li>)}</ol></details>}
    </section></div><dialog ref={confirm} className={styles.dialog} onCancel={event => { if (busy) event.preventDefault(); }}><h2>{t("Lưu trữ mã")}{" "}{detail?.code}?</h2><p>{t("Mã sẽ ngừng nhận đơn mới. Lượt sử dụng và lịch sử giao dịch được giữ để đối soát.")}</p><div className={styles.actions}><button disabled={busy} onClick={() => confirm.current?.close()}>{t("Quay lại")}</button><button className={styles.primary} disabled={busy} onClick={() => void archive()}>{busy ? t("Đang xử lý…") : t("Xác nhận lưu trữ")}</button></div></dialog>
  </div>;
}
