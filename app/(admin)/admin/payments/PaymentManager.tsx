'use client';

import { useEffect, useState, type FormEvent } from 'react';
import type { PaymentPage, PaymentKind, PaymentEntry } from '@/lib/admin/payments';
import { usePreferences } from '@/app/_components/layout/PreferencesProvider';
import styles from '../operations.module.css';

const kindLabels = { receipt: 'Tiền đã nhận', refund: 'Hoàn tiền đã ghi nhận', pending: 'Chờ thanh toán' };
const statusLabels = { confirmed: 'Đã đối soát', refunded: 'Đã ghi nhận hoàn tiền', pending: 'Chờ thanh toán' };
const methods: Record<PaymentEntry['method'], string> = { SePay: 'SePay', external_refund: 'Hoàn ngoài hệ thống đã đối soát', bank_transfer: 'Chuyển khoản chờ đối soát' };

export default function PaymentManager() {
  const { t, locale } = usePreferences();
  const [data, setData] = useState<PaymentPage | null>(null);
  const [draft, setDraft] = useState(''), [query, setQuery] = useState('');
  const [kind, setKind] = useState<PaymentKind | 'all'>('all');
  const [status, setStatus] = useState('all'), [page, setPage] = useState(1), [revision, setRevision] = useState(0);
  const [settled, setSettled] = useState(''), [error, setError] = useState('');
  const key = JSON.stringify([query, kind, status, page, revision]);
  const loading = key !== settled;
  const money = (value: number) => new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'vi-VN', { style: 'currency', currency: 'VND', maximumFractionDigits: 0 }).format(value);
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ q: query, kind, status, page: String(page), pageSize: '12' });
    void fetch('/api/admin/payments?' + params, { cache: 'no-store', signal: controller.signal }).then(async response => {
      const value = await response.json();
      if (!response.ok) throw new Error(value.error || 'Không thể tải sổ giao dịch.');
      if (!controller.signal.aborted) { setData(value); setError(''); if (value.page !== page) setPage(value.page); }
    }).catch(cause => { if (!controller.signal.aborted) { setData(null); setError(cause instanceof Error ? cause.message : 'Không thể tải sổ giao dịch.'); } }).finally(() => { if (!controller.signal.aborted) setSettled(key); });
    return () => controller.abort();
  }, [query, kind, status, page, revision, key]);
  function search(event: FormEvent) { event.preventDefault(); setQuery(draft.trim()); setPage(1); }
  function reset() { setDraft(''); setQuery(''); setKind('all'); setStatus('all'); setPage(1); setRevision(value => value + 1); }
  const first = data?.total ? (data.page - 1) * data.pageSize + 1 : 0;
  return <div className={styles.manager} aria-busy={loading}>
    <div className={styles.stats}>{[['Tổng giao dịch', data?.summary.count, false], ['Tiền đã nhận', data?.summary.received, true], ['Hoàn tiền đã ghi nhận', data?.summary.refunded, true], ['Chờ thanh toán', data?.summary.pending, true]].map(([label, value, currency]) => <article className={styles.stat} key={String(label)}><span>{t(String(label))}</span><strong>{typeof value === 'number' ? currency ? money(value) : value.toLocaleString(locale) : '—'}</strong><small>{t('Theo bộ lọc hiện tại')}</small></article>)}</div>
    <form className={styles.toolbar} onSubmit={search}><label className={styles.search}><span>{t('Mã giao dịch / mã đơn')}</span><input type="search" value={draft} maxLength={100} placeholder={t('Tìm mã đơn hoặc mã tham chiếu…')} onChange={event => setDraft(event.target.value)} /></label><label><span>{t('Loại giao dịch')}</span><select value={kind} onChange={event => { setKind(event.target.value as typeof kind); setPage(1); }}><option value="all">{t('Tất cả giao dịch')}</option>{Object.entries(kindLabels).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}</select></label><label><span>{t('Trạng thái')}</span><select value={status} onChange={event => { setStatus(event.target.value); setPage(1); }}><option value="all">{t('Tất cả trạng thái')}</option>{Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}</select></label><button className={styles.primary} disabled={loading}>{t('Tìm kiếm')}</button><button type="button" disabled={loading} onClick={() => setRevision(value => value + 1)}>{t('Làm mới')}</button><button type="button" onClick={reset}>{t('Xóa bộ lọc')}</button></form>
    <p className={styles.note}>{t('Sổ giao dịch ghi nhận tiền nhận và khoản hoàn theo lịch sử đối soát, độc lập với trạng thái giao hàng. Khoản chờ là nghĩa vụ thanh toán của đơn, chưa phải tiền đã nhận. Không có thao tác xóa giao dịch tài chính.')}</p>
    <section className={styles.panel} aria-label={t('Sổ giao dịch thanh toán')}><header className={styles.heading}><h2>{t('Sổ giao dịch thanh toán')}</h2><span>{data?.total.toLocaleString(locale) ?? '—'} {t('kết quả')}</span></header>
      {loading ? <p className={styles.empty} role="status">{t('Đang tải sổ giao dịch…')}</p> : error ? <div className={styles.empty} role="alert"><h3>{t('Không thể tải dữ liệu')}</h3><p>{t(error)}</p><button onClick={() => setRevision(value => value + 1)}>{t('Thử lại')}</button></div> : !data?.items.length ? <div className={styles.empty}><h3>{t('Chưa có giao dịch phù hợp')}</h3><p>{t('Điều chỉnh bộ lọc hoặc kiểm tra đơn hàng. Chỉ các sự kiện đã được hệ thống lưu mới xuất hiện tại đây.')}</p><button onClick={reset}>{t('Xóa bộ lọc')}</button></div> : <div className={styles.tableWrap} tabIndex={0} role="region" aria-label={t('Danh sách giao dịch')}><table className={styles.table}><thead><tr><th>{t('Mã giao dịch / tham chiếu')}</th><th>{t('Đơn hàng / khách hàng')}</th><th>{t('Loại giao dịch')}</th><th className={styles.numeric}>{t('Số tiền')}</th><th>{t('Phương thức')}</th><th>{t('Trạng thái')}</th><th>{t('Thời gian')}</th></tr></thead><tbody>{data.items.map(item => <tr key={item.id}><td><code>{item.id}</code><small>{item.reference || t('Chưa có mã tham chiếu')}</small></td><td><a href={item.href}>#{item.orderId}</a><small>{item.customerName || item.customerEmail || t('Khách hàng đã ẩn danh')}</small></td><td>{t(kindLabels[item.kind])}<small>{t(item.source === 'commerce' ? 'Sản phẩm số' : 'Đặt hộ / tài khoản')}</small></td><td className={styles.numeric}><strong>{money(item.amount)}</strong></td><td>{t(methods[item.method])}</td><td><span className={styles.badge} data-status={item.status}>{t(statusLabels[item.status])}</span></td><td><time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString(locale === 'en' ? 'en-US' : 'vi-VN', { dateStyle: 'short', timeStyle: 'short' })}</time></td></tr>)}</tbody></table></div>}
      {data && !loading && <nav className={styles.pagination} aria-label={t('Phân trang giao dịch')}><span>{first}–{Math.min(data.page * data.pageSize, data.total)} / {data.total}</span><div><button disabled={data.page <= 1} onClick={() => setPage(value => value - 1)}>{t('Trước')}</button><span>{data.page} / {data.pageCount || 1}</span><button disabled={data.page >= data.pageCount} onClick={() => setPage(value => value + 1)}>{t('Sau')}</button></div></nav>}
    </section>
    <p className={styles.note}>{t('Các sự kiện bị nhà cung cấp từ chối hoặc không khớp chưa được lưu trong sổ này. Ghi nhận hoàn tiền chỉ xác nhận nghiệp vụ đã đối soát; không gửi lệnh chuyển tiền qua ngân hàng.')} {t('Số liệu trên không bao gồm các biến động chỉ liên quan đến số dư cửa hàng.')}</p>
  </div>;
}
