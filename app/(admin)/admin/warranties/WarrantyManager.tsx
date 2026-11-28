'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { usePreferences } from '@/app/_components/layout/PreferencesProvider';
import { commerceApi, errorMessage } from '@/app/_components/commerce/client';
import AdminRefundForm from '@/app/_components/commerce/AdminRefundForm';
import LegacySupportManager from '../requests/[id]/LegacySupportManager';
import type { CommerceClaim, CommerceOrder } from '@/lib/commerce/types';
import type { LegacySupportClaim } from '@/lib/orders/support';
import type { RequestRecord } from '@/lib/orders/requests';
import { claimMatches, claimResolution } from './warranty-state';
import styles from '../operations.module.css';

type LegacyRequest = Pick<RequestRecord, 'id' | 'feeAmount' | 'status'>;
const statusLabels: Record<string, string> = { open: 'Mới tiếp nhận', rejected: 'Đã từ chối', replaced: 'Đã thay thế', resolved: 'Đã xử lý bảo hành', refund_approved: 'Đã duyệt, chờ ghi nhận hoàn', refunded: 'Đã ghi nhận hoàn tiền' };

function CommerceReview({ claim, busy, onSubmit }: { claim: CommerceClaim; busy: boolean; onSubmit: (body: object) => Promise<void> }) {
  const { t } = usePreferences();
  const [action, setAction] = useState('reject'), [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const data = new FormData(event.currentTarget);
    try { const resolution = claimResolution(claim.kind, action, String(data.get('note') || ''), String(data.get('replacement') || '')); setError(''); await onSubmit({ action: 'resolve_claim', claimId: claim.id, resolution }); }
    catch (cause) { setError(errorMessage(cause)); }
  }
  return <form className={styles.resolution} onSubmit={submit}><label>{t('Kết quả xem xét')}<select value={action} onChange={event => setAction(event.target.value)} disabled={busy}><option value="reject">{t('Từ chối có lý do')}</option>{claim.kind === 'warranty' && <option value="replace">{t('Thay thế sản phẩm')}</option>}{claim.kind === 'refund' && <option value="approve_refund">{t('Duyệt hoàn tiền')}</option>}</select></label><label>{t('Phản hồi cho khách')}<textarea name="note" required minLength={3} maxLength={2000} rows={3} disabled={busy} /></label>{action === 'replace' && <label className={styles.wide}>{t('Nội dung thay thế')}<textarea name="replacement" maxLength={200000} rows={4} disabled={busy} /><small>{t('Hàng thủ công: mỗi dòng là một đơn vị thay thế. Hàng tự động: để trống để lấy từ kho. Không nhập dữ liệu này vào thông báo chung.')}</small></label>}{action === 'approve_refund' && <p className={`${styles.note} ${styles.wide}`}>{t('Duyệt hoàn tiền xác định nghĩa vụ hoàn. Tiền chỉ được ghi nhận đã hoàn ở bước đối soát tiếp theo.')}</p>}{error && <p className={`${styles.error} ${styles.wide}`} role="alert">{t(error)}</p>}<button className={styles.primary} disabled={busy}>{t(busy ? 'Đang lưu…' : 'Lưu kết quả xem xét')}</button></form>;
}

export default function WarrantyManager({ legacyClaims, legacyRequests, canReadCommerce, canWrite, initialCustomer = '' }: { legacyClaims: LegacySupportClaim[]; legacyRequests: LegacyRequest[]; canReadCommerce: boolean; canWrite: boolean; initialCustomer?: string }) {
  const { t, locale } = usePreferences();
  const router = useRouter();
  const [data, setData] = useState<{ claims: CommerceClaim[]; orders: CommerceOrder[] } | null>(null), [error, setError] = useState(''), [settled, setSettled] = useState(false);
  const sequence = useRef(0);
  const loading = canReadCommerce && !settled;
  const refresh = useCallback(async () => {
    if (!canReadCommerce) return;
    const current = ++sequence.current;
    try { const result = await commerceApi<{ claims: CommerceClaim[]; orders: CommerceOrder[] }>('/api/admin/commerce'); if (current === sequence.current) { setData(result); setError(''); } }
    catch (cause) { if (current === sequence.current) setError(errorMessage(cause)); }
    finally { if (current === sequence.current) setSettled(true); }
  }, [canReadCommerce]);
  useEffect(() => {
    if (!canReadCommerce) return;
    const controller = new AbortController(), current = ++sequence.current;
    void commerceApi<{ claims: CommerceClaim[]; orders: CommerceOrder[] }>('/api/admin/commerce', { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted && current === sequence.current) { setData(result); setError(''); } })
      .catch(cause => { if (!controller.signal.aborted && current === sequence.current) setError(errorMessage(cause)); })
      .finally(() => { if (!controller.signal.aborted && current === sequence.current) setSettled(true); });
    return () => controller.abort();
  }, [canReadCommerce]);
  const [query, setQuery] = useState(''), [kind, setKind] = useState('all'), [status, setStatus] = useState('all'), [source, setSource] = useState('all');
  const [selected, setSelected] = useState('');
  const [customer, setCustomer] = useState(initialCustomer), [page, setPage] = useState(1), [busy, setBusy] = useState(false), [message, setMessage] = useState(''), [issue, setIssue] = useState('');
  const money = (value: number) => new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'vi-VN', { style: 'currency', currency: 'VND', maximumFractionDigits: 0 }).format(value);
  const claims = [...(canReadCommerce ? data?.claims || [] : []).map(claim => ({ ...claim, source: 'commerce' as const })), ...legacyClaims.map(claim => ({ ...claim, orderId: claim.requestId, source: 'legacy' as const }))].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const matched = claims.filter(claim => (source === 'all' || claim.source === source) && claimMatches(claim, { query, kind, status, customer }));
  const pageCount = Math.max(1, Math.ceil(matched.length / 8)), activePage = Math.min(page, pageCount), shown = matched.slice((activePage - 1) * 8, activePage * 8);
  async function reload() { if (canReadCommerce) await refresh(); router.refresh(); }
  async function mutate(body: object) {
    if (busy || !canWrite) return; setBusy(true); setIssue(''); setMessage('');
    try { await commerceApi('/api/admin/commerce', { method: 'POST', body: JSON.stringify(body) }); setMessage('Đã lưu kết quả xem xét.'); await reload(); }
    catch (cause) { setIssue(errorMessage(cause)); await reload(); } finally { setBusy(false); }
  }
  return <div className={styles.manager} aria-busy={busy}>
    <div className={styles.stats}>{[['Tổng yêu cầu', claims.length], ['Mới tiếp nhận', claims.filter(item => item.status === 'open').length], ['Chờ ghi nhận hoàn', claims.filter(item => item.status === 'refund_approved').length], ['Đã kết thúc', claims.filter(item => !['open', 'refund_approved'].includes(item.status)).length]].map(([label, value]) => <article className={styles.stat} key={String(label)}><span>{t(String(label))}</span><strong>{Number(value).toLocaleString(locale)}</strong><small>{t('Theo dữ liệu được cấp quyền')}</small></article>)}</div>
    {!canWrite && <p className={styles.note}>{t('Bạn có quyền xem. Cần quyền xử lý bảo hành và hoàn tiền để thay đổi hồ sơ.')}</p>}
    <div className={styles.toolbar}><label className={styles.search}>{t('Tìm yêu cầu')}<input type="search" maxLength={128} value={query} placeholder={t('Mã hồ sơ, mã đơn hoặc mã khách hàng…')} onChange={event => { setQuery(event.target.value); setPage(1); }} /></label><label>{t('Loại yêu cầu')}<select value={kind} onChange={event => { setKind(event.target.value); setPage(1); }}><option value="all">{t('Tất cả loại')}</option><option value="warranty">{t('Bảo hành')}</option><option value="refund">{t('Hoàn tiền')}</option></select></label><label>{t('Trạng thái')}<select value={status} onChange={event => { setStatus(event.target.value); setPage(1); }}><option value="all">{t('Tất cả trạng thái')}</option>{Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}</select></label><label>{t('Nguồn đơn')}<select value={source} onChange={event => { setSource(event.target.value); setPage(1); }}><option value="all">{t('Tất cả nguồn')}</option><option value="commerce">{t('Sản phẩm số')}</option><option value="legacy">{t('Đặt hộ / tài khoản')}</option></select></label><button disabled={busy || (canReadCommerce && loading)} onClick={() => void reload()}>{t('Làm mới')}</button></div>
    {customer && <p className={styles.note}>{t('Đang lọc khách hàng')}: {customer} <button onClick={() => { setCustomer(''); setPage(1); }}>{t('Bỏ lọc khách hàng')}</button></p>}
    {canReadCommerce && loading && <p role="status">{t('Đang tải yêu cầu sản phẩm số…')}</p>}{canReadCommerce && error && <p className={styles.error} role="alert">{t(error)} <button onClick={() => void reload()}>{t('Thử lại')}</button></p>}{issue && <p className={styles.error} role="alert">{t(issue)}</p>}{message && <p className={styles.success} role="status">{t(message)}</p>}
    <section className={styles.panel}><header className={styles.heading}><h2>{t('Danh sách yêu cầu')}</h2><span>{matched.length.toLocaleString(locale)} {t('kết quả')}</span></header><div className={styles.tableWrap} tabIndex={0} role="region" aria-label={t('Danh sách yêu cầu bảo hành và hoàn tiền')}><table className={styles.table}><thead><tr><th>#</th><th>{t('Mã yêu cầu')}</th><th>{t('Mã đơn')}</th><th>{t('Loại yêu cầu')}</th><th>{t('Trạng thái')}</th><th>{t('Ngày tạo')}</th><th>{t('Thao tác')}</th></tr></thead><tbody>{shown.map((claim,index)=><tr key={claim.source+claim.id} data-selected={selected===claim.source+claim.id}><td>{(activePage-1)*8+index+1}</td><td><strong>#{claim.id.slice(0,8).toUpperCase()}</strong><small>{t(claim.source==='commerce'?'Tài khoản':'Đặt hộ / tài khoản')}</small></td><td><a href={claim.source==='commerce'?'/admin/orders?order='+encodeURIComponent(claim.orderId):'/admin/requests/'+encodeURIComponent(claim.orderId)}>#{claim.orderId.slice(0,8).toUpperCase()}</a></td><td>{t(claim.kind==='warranty'?'Bảo hành':'Hoàn tiền')}</td><td><span className={styles.badge} data-status={claim.status}>{t(statusLabels[claim.status]||claim.status)}</span></td><td><time dateTime={claim.createdAt}>{new Date(claim.createdAt).toLocaleDateString(locale==='en'?'en-US':'vi-VN')}</time></td><td><button type="button" disabled={busy} aria-expanded={selected===claim.source+claim.id} aria-controls={'claim-'+claim.id} onClick={()=>setSelected(selected===claim.source+claim.id?'':claim.source+claim.id)}>{t('Xem chi tiết')}</button></td></tr>)}</tbody></table></div></section>
    <div className={styles.claimList}>{shown.filter(claim=>selected===claim.source+claim.id).map(claim => <article className={styles.claim} key={claim.source + claim.id} id={'claim-' + claim.id}><header className={styles.heading}><button type="button" onClick={()=>setSelected('')} disabled={busy}>{t('Đóng')}</button><div><h2>{t(claim.kind === 'warranty' ? 'Bảo hành' : 'Hoàn tiền')} · #{claim.orderId.slice(0, 8).toUpperCase()}</h2><small>{t(claim.source === 'commerce' ? 'Sản phẩm số' : 'Đặt hộ / tài khoản')}</small></div><span className={styles.badge} data-status={claim.status}>{t(statusLabels[claim.status] || claim.status)}</span></header><p><strong>{t('Mã yêu cầu')}:</strong> {claim.id}<br /><strong>{t('Mã khách hàng')}:</strong> {claim.userId || t('Đã ẩn danh')}</p><p>{claim.reason}</p>{claim.note && <p><strong>{t('Phản hồi')}:</strong> {claim.note}</p>}<p>{t('Đã duyệt')} <strong>{money(claim.approvedAmount)}</strong> · {t('Đã ghi nhận hoàn')} <strong>{money(claim.refundedAmount)}</strong></p><small>{t('Cập nhật')}: {new Date(claim.updatedAt).toLocaleString(locale === 'en' ? 'en-US' : 'vi-VN')}</small>
      {claim.source === 'commerce' ? <>{claim.status === 'open' && canWrite && <CommerceReview key={claim.id} claim={claim} busy={busy} onSubmit={mutate} />}{claim.status === 'refund_approved' && canWrite && <AdminRefundForm key={[claim.id, claim.approvedAmount, claim.refundedAmount].join(':')} claim={claim} busy={busy} onBusyChange={setBusy} onMessage={setMessage} onRefresh={reload} />}</> : <>{legacyRequests.find(item => item.id === claim.requestId) && <details><summary>{t('Mở hồ sơ xử lý phí dịch vụ')}</summary>{canWrite ? <LegacySupportManager requestId={claim.requestId} feeAmount={legacyRequests.find(item => item.id === claim.requestId)!.feeAmount} status={legacyRequests.find(item => item.id === claim.requestId)!.status} initialClaims={legacyClaims.filter(item => item.requestId === claim.requestId)} /> : <p className={styles.note}>{t('Chỉ xem hồ sơ. Cần quyền xử lý để ghi nhận thay đổi.')}</p>}</details>}<a href={'/admin/requests/' + encodeURIComponent(claim.requestId)}>{t('Xem đơn gốc')}</a></>}
    </article>)}</div>
    {!shown.length && !(canReadCommerce && loading) && <div className={styles.panel}><div className={styles.empty}><h3>{t('Chưa có yêu cầu phù hợp')}</h3><p>{t('Yêu cầu khách hàng gửi từ đơn đủ điều kiện sẽ xuất hiện tại đây. Thử thay đổi từ khóa hoặc bộ lọc.')}</p></div></div>}
    <nav className={styles.pagination} aria-label={t('Phân trang bảo hành')}><span>{matched.length} {t('kết quả')} · {activePage}/{pageCount}</span><div><button disabled={busy || activePage <= 1} onClick={() => setPage(activePage - 1)}>{t('Trước')}</button><button disabled={busy || activePage >= pageCount} onClick={() => setPage(activePage + 1)}>{t('Sau')}</button></div></nav>
    <p className={styles.note}>{t('Chỉ ghi nhận khoản hoàn sau khi đã đối soát đúng nguồn thanh toán. Duyệt hoàn và ghi nhận hoàn là hai bước riêng; website không gửi lệnh chuyển tiền ngân hàng.')}</p>
  </div>;
}
