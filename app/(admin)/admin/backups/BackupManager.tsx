'use client';


import { usePreferences } from '@/app/_components/layout/PreferencesProvider';
import { useEffect, useRef, useState } from 'react';
import type { PostgresBackupJob, PostgresBackupList, PostgresBackupStatus } from '@/lib/admin/backups';
import styles from './backups.module.css';

const statusLabels: Record<PostgresBackupStatus,string> = { creating: 'Đang tạo',verified: 'Đã xác minh',failed: 'Không thành công' };
const auditLabels: Record<string,string> = { started: 'Bắt đầu sao lưu',created: 'Đã tạo và xác minh bản sao lưu',verified: 'Kiểm tra toàn vẹn thành công',failed: 'Sao lưu không thành công',verification_failed: 'Kiểm tra toàn vẹn không đạt',interrupted: 'Ghi nhận tác vụ bị gián đoạn',restored: 'Phục hồi vào database mới bằng CLI' };
const errorLabels: Record<string,string> = { checksum_mismatch: 'Checksum không khớp',storage_limit: 'Vượt giới hạn dung lượng',interrupted: 'Tác vụ bị gián đoạn',command_timeout: 'Hết thời gian xử lý',command_failed: 'Công cụ PostgreSQL không hoàn thành',file_io: 'Không thể đọc hoặc ghi tệp',operation_failed: 'Thao tác không hoàn thành',invalid_manifest: 'Manifest không hợp lệ',manifest_mismatch: 'Manifest không khớp',migration_mismatch: 'Migration không tương thích' };

function bytes(value: number) { return value >= 1_073_741_824 ? (value / 1_073_741_824).toFixed(2) + ' GB' : value >= 1_048_576 ? (value / 1_048_576).toFixed(2) + ' MB' : value >= 1024 ? (value / 1024).toFixed(1) + ' KB' : value + ' B'; }
function DatabaseIcon() { return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v7c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12v7c0 1.7 3.6 3 8 3s8-1.3 8-3v-7"/></svg>; }
function RestoreIcon() { return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 10a9 9 0 1 1 2 8M3 4v6h6M12 7v5l3 2"/></svg>; }
async function result<T>(response: Response): Promise<T> {
  let payload: unknown; try { payload = await response.json(); } catch { throw new Error('Không thể đọc phản hồi của máy chủ.'); }
  if (!response.ok) throw new Error(response.status === 401 ? 'Phiên quản trị đã hết hạn. Vui lòng đăng nhập lại.' : payload && typeof payload === 'object' && 'error' in payload && typeof payload.error === 'string' ? payload.error : 'Không thể xử lý yêu cầu sao lưu.');
  return payload as T;
}
export default function BackupManager() {
  const { t, locale } = usePreferences();
  const date = (value: string) => new Date(value).toLocaleString(locale === 'en' ? 'en-US' : 'vi-VN',{ dateStyle: 'short',timeStyle: 'short' });
  const [data,setData] = useState<PostgresBackupList | null>(null);
  const [status,setStatus] = useState<PostgresBackupStatus | 'all'>('all');
  const [page,setPage] = useState(1);
  const [revision,setRevision] = useState(0);
  const [request,setRequest] = useState({ key: '',error: '' });
  const [actionError,setActionError] = useState('');
  const [success,setSuccess] = useState('');
  const [busy,setBusy] = useState('');
  const [instructions,setInstructions] = useState(false);
  const [confirming,setConfirming] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const createButton = useRef<HTMLButtonElement>(null);
  const requestKey = JSON.stringify([status,page,revision]);
  const loading = request.key !== requestKey;
  const error = loading ? '' : request.error;
  useEffect(() => {
    const controller = new AbortController();
    void fetch('/api/admin/backups?' + new URLSearchParams({ status,page: String(page),pageSize: '10' }),{ cache: 'no-store',signal: controller.signal })
      .then(response => result<PostgresBackupList>(response)).then(value => { if (!controller.signal.aborted) { setData(value); setRequest({ key: requestKey,error: '' }); } })
      .catch((failure: unknown) => { if (!controller.signal.aborted) { setRequest({ key: requestKey,error: failure instanceof Error ? failure.message : t("Không thể tải bản sao lưu.") }); setData(null); } });
    return () => controller.abort();
  },[status,page,revision,requestKey,t]);
  useEffect(() => {
    if (confirming && !dialog.current?.open) dialog.current?.showModal();
    else if (!confirming && dialog.current?.open) dialog.current.close();
  },[confirming]);
  async function mutate(action: 'create' | 'verify',id = '') {
    setBusy(id || action); setActionError(''); setSuccess(''); setConfirming(false);
    try {
      const item = await result<PostgresBackupJob>(await fetch('/api/admin/backups',{ method: 'POST',headers: { 'Content-Type': 'application/json' },body: JSON.stringify(action === 'create' ? { action,confirmation: 'CREATE_POSTGRES_BACKUP' } : { action,id }) }));
      setSuccess(action === 'create' ? t("Đã tạo bản sao lưu PostgreSQL và xác minh checksum.") : t("Bản sao lưu đã vượt qua kiểm tra toàn vẹn."));
      if (action === 'create') { setStatus('all'); setPage(1); }
      setRevision(value => value + 1);
      if (item.status !== 'verified') setActionError("Bản sao lưu chưa sẵn sàng sử dụng. Vui lòng kiểm tra lịch sử.");
    } catch (failure) { setActionError(failure instanceof Error ? failure.message : t("Thao tác không hoàn thành.")); setRevision(value => value + 1); }
    finally { setBusy(''); }
  }
  const unavailable = !data?.capabilities.available;
  return <section className={styles.manager} aria-label={t("Quản lý sao lưu PostgreSQL")}>
    <div className={styles.actions}>
      <article className={styles.actionCard}><span className={styles.icon}><DatabaseIcon /></span><div><h2>{t("Sao lưu dữ liệu")}</h2><p>{t("Tạo bản sao lưu PostgreSQL dạng custom, kèm checksum SHA-256 và lịch sử migration.")}</p><button ref={createButton} type="button" className={styles.primary} disabled={loading || Boolean(error) || Boolean(busy) || unavailable} onClick={() => setConfirming(true)}>{busy === 'create' ? t("Đang tạo bản sao lưu…") : t("Tạo bản sao lưu")}</button></div></article>
      <article className={styles.actionCard}><span className={styles.icon}><RestoreIcon /></span><div><h2>{t("Khôi phục dữ liệu")}</h2><p>{t("Phục hồi bằng CLI vào database mới, trống. Chỉ quản trị viên gốc được phép thực hiện.")}</p><button type="button" className={styles.secondary} aria-expanded={instructions} aria-controls="restore-instructions" onClick={() => setInstructions(value => !value)}>{instructions ? t("Ẩn hướng dẫn") : t("Hướng dẫn khôi phục")}</button></div></article>
    </div>
    {instructions && <article id="restore-instructions" className={styles.instructions}><h2>{t("Phục hồi có kiểm soát")}</h2><ol><li>{t("Dừng các tiến trình có thể truy cập database đích. Chuẩn bị database PostgreSQL mới và trống.")}</li><li>{t("Cấu hình")}<code>RESTORE_DATABASE_URL</code> {t("tới database mới; giữ")}<code>DATABASE_URL</code> {t("là nguồn và")}<code>POSTGRES_SCHEMA</code> {t("khớp bản sao lưu.")}</li><li>{t("Chạy lệnh bên dưới với đường dẫn tệp sao lưu riêng tư và tên database đích chính xác.")}</li><li>{t("Kiểm tra kết quả phục hồi, toàn vẹn dữ liệu và các chức năng trên môi trường cô lập trước khi chuyển ứng dụng.")}</li></ol><pre><code>node --experimental-strip-types scripts/postgres-restore.mjs &lt;backup.dump&gt; &lt;ten-database-moi&gt;</code></pre><p>{t("Công cụ kiểm tra checksum, migration, database khác nguồn, trạng thái trống và phiên kết nối đang hoạt động. Tệp sao lưu chứa dữ liệu nhạy cảm; chỉ lưu trữ trong khu vực riêng tư.")}</p></article>}
    {success && <p className={styles.success} role="status">{t(success)}</p>}
    {actionError && <p className={styles.error} role="alert">{t(actionError)}</p>}
    {data && unavailable && <p className={styles.notice} role="status">{data.capabilities.reason === 'tools_incompatible' ? t("Phiên bản pg_dump/pg_restore chưa tương thích với PostgreSQL đang chạy.") : t("Công cụ PostgreSQL chưa sẵn sàng. Cần cấu hình pg_dump, pg_restore và thư mục sao lưu riêng tư trên máy chủ.")} {t("Bạn vẫn có thể xem lịch sử đã lưu.")}</p>}
    <article className={styles.panel} aria-busy={loading}>
      <header className={styles.heading}><div><h2>{t("Danh sách bản sao lưu")}</h2><p>{data ? data.total.toLocaleString(locale === 'en' ? 'en-US' : 'vi-VN') + t(" bản sao lưu") : t("Lịch sử sao lưu PostgreSQL")}</p></div><div className={styles.filters}><label><span className={styles.srOnly}>{t("Lọc trạng thái sao lưu")}</span><select value={status} disabled={Boolean(busy)} onChange={event => { setStatus(event.target.value as typeof status); setPage(1); }}><option value="all">{t("Tất cả trạng thái")}</option><option value="verified">{t("Đã xác minh")}</option><option value="creating">{t("Đang tạo")}</option><option value="failed">{t("Không thành công")}</option></select></label><button className={styles.secondary} type="button" disabled={loading || Boolean(busy)} onClick={() => setRevision(value => value + 1)}>{t("Làm mới")}</button></div></header>
      {loading ? <div className={styles.state} role="status">{t("Đang tải lịch sử sao lưu…")}<span className={styles.skeleton}/><span className={styles.skeleton}/></div> : error ? <div className={styles.state} role="alert"><h3>{t("Không thể tải dữ liệu")}</h3><p>{t(error)}</p><button className={styles.secondary} type="button" onClick={() => setRevision(value => value + 1)}>{t("Thử lại")}</button></div> : !data?.items.length ? <div className={styles.state}><span className={styles.emptyIcon}><DatabaseIcon /></span><h3>{status === 'all' ? t("Chưa có bản sao lưu") : t("Không có bản sao lưu phù hợp")}</h3><p>{status === 'all' ? t("Tạo bản sao lưu đầu tiên để lưu lại dữ liệu và migration hiện tại.") : t("Chọn trạng thái khác để xem lịch sử.")}</p></div> : <><div className={styles.tableWrap}><table className={styles.table}><thead><tr><th scope="col">{t("Tên tệp")}</th><th scope="col">{t("Dung lượng")}</th><th scope="col">{t("Thời gian")}</th><th scope="col">{t("Trạng thái")}</th><th scope="col">{t("Thao tác")}</th></tr></thead><tbody>{data.items.map(item => <tr key={item.id}><td><strong className={styles.fileName}>{item.fileName}</strong><span className={styles.meta}>Migration {item.migrationVersion} · {item.createdBy}</span>{item.sha256 && <details className={styles.checksum}><summary>Checksum SHA-256</summary><code>{item.sha256}</code></details>}</td><td>{bytes(item.sizeBytes)}</td><td><time dateTime={item.createdAt}>{date(item.createdAt)}</time>{item.verifiedAt && <span className={styles.meta}>{t("Xác minh:")}{" "}{date(item.verifiedAt)}</span>}</td><td><span className={styles.badge} data-status={item.status}>{t(statusLabels[item.status])}</span>{item.errorCode && <span className={styles.meta}>{t(errorLabels[item.errorCode] || 'Cần kiểm tra cấu hình và nhật ký máy chủ')}</span>}</td><td><button className={styles.verify} type="button" disabled={Boolean(busy) || item.status !== 'verified' || unavailable} onClick={() => void mutate('verify',item.id)} aria-label={t("Kiểm tra bản sao lưu ") + item.fileName}>{busy === item.id ? t("Đang kiểm tra…") : t("Kiểm tra")}</button></td></tr>)}</tbody></table></div><nav className={styles.pagination} aria-label={t("Phân trang sao lưu")}><span>{t("Trang")} {data.page}/{data.pageCount || 1}</span><div><button type="button" disabled={loading || Boolean(busy) || data.page <= 1} onClick={() => setPage(data.page - 1)}>{t("Trước")}</button><button type="button" disabled={loading || Boolean(busy) || data.page >= data.pageCount} onClick={() => setPage(data.page + 1)}>{t("Sau")}</button></div></nav></>}
    </article>
    {data && !loading && !error && <article className={styles.panel}><header className={styles.heading}><div><h2>{t("Nhật ký sao lưu gần đây")}</h2><p>{t("Lịch sử chỉ ghi thêm, không sửa hoặc xóa.")}</p></div><span className={styles.private}>{t("Chỉ quản trị viên gốc")}</span></header>{!data.audit.length ? <p className={styles.auditEmpty}>{t("Chưa có hoạt động sao lưu.")}</p> : <ol className={styles.audit}>{data.audit.map(entry => <li key={entry.id}><span className={styles.auditDot}/><div><strong>{t(auditLabels[entry.action] || 'Hoạt động sao lưu')}</strong><span>{entry.actor} {t("· Bản sao")}{" "}{entry.jobId.slice(0,8)}</span></div><time dateTime={entry.createdAt}>{date(entry.createdAt)}</time></li>)}</ol>}</article>}
    <dialog ref={dialog} className={styles.dialog} aria-labelledby="backup-confirm-title" onCancel={() => setConfirming(false)} onClose={() => { setConfirming(false); createButton.current?.focus(); }}><h2 id="backup-confirm-title">{t("Tạo bản sao lưu PostgreSQL?")}</h2><p>{t("Thao tác tạo tệp sao lưu riêng tư trên máy chủ và kiểm tra toàn vẹn trước khi ghi nhận thành công. Dữ liệu đang hoạt động được đọc từ cùng một snapshot PostgreSQL.")}</p><div><button className={styles.secondary} type="button" autoFocus onClick={() => setConfirming(false)}>{t("Hủy")}</button><button className={styles.primary} type="button" onClick={() => void mutate('create')}>{t("Xác nhận sao lưu")}</button></div></dialog>
  </section>;
}
