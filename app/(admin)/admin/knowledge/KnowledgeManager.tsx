'use client';

import { useMemo, useRef, useState, type FormEvent } from 'react';
import type { ContentDocument, ContentPage, ContentStatus, ContentSummary } from '@/lib/content/types';
import { knowledgeFileBytes } from '@/lib/content/knowledge-limits';
import { commerceApi, errorMessage, useCommerceData } from '@/app/_components/commerce/client';
import { usePreferences } from '@/app/_components/layout/PreferencesProvider';
import styles from './knowledge.module.css';

const labels: Record<ContentStatus, string> = { draft: 'Bản nháp', published: 'Sẵn sàng', archived: 'Đã lưu trữ' };
type SourceFields = { title: string; summary: string; body: string; status: ContentStatus };
type AddMode = 'manual' | 'file';

function SourceEditor({ document, mode, canWrite, busy, onSave, onClose }: { document: ContentDocument | null; mode: AddMode; canWrite: boolean; busy: boolean; onSave: (fields: SourceFields) => Promise<void>; onClose: () => void }) {
  const { t } = usePreferences();
  const [title, setTitle] = useState(document?.title ?? '');
  const [summary, setSummary] = useState(document?.summary ?? '');
  const [body, setBody] = useState(document?.body ?? '');
  const [status, setStatus] = useState<ContentStatus>(document?.status ?? 'draft');
  const [importError, setImportError] = useState('');
  const [importing, setImporting] = useState(false);
  const [fileName, setFileName] = useState('');
  const bodyBytes = useMemo(() => new TextEncoder().encode(body).byteLength, [body]);
  const disabled = busy || importing || !canWrite;
  async function importText(file?: File) {
    if (!file || disabled) return;
    setImportError(''); setFileName('');
    if (!/\.(txt|md)$/i.test(file.name) || file.size > knowledgeFileBytes) { setImportError('Chọn tệp .txt hoặc .md, tối đa 5 MB.'); return; }
    setImporting(true);
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()).replace(/^\uFEFF/, '').trim();
      if (text.length < 5 || text.includes('\u0000')) throw new Error('Tài liệu cần ít nhất 5 ký tự và phải là văn bản UTF-8 hợp lệ.');
      setBody(text);
      setFileName(file.name);
      if (!title.trim()) setTitle(file.name.replace(/\.(txt|md)$/i, '').slice(0, 160));
    } catch (error) { setImportError(error instanceof TypeError ? 'Không đọc được file. Vui lòng chọn văn bản UTF-8 hợp lệ.' : errorMessage(error)); }
    finally { setImporting(false); }
  }
  function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); if (!disabled && (mode === 'manual' || fileName)) void onSave({ title, summary, body, status }); }
  return <section className={styles.panel} aria-labelledby="knowledge-editor-title">
    <div className={styles.heading}><h2 id="knowledge-editor-title">{t(document ? 'Chi tiết tài liệu' : mode === 'file' ? 'Thêm tài liệu bằng file' : 'Thêm tài liệu thủ công')}</h2><button type="button" disabled={busy || importing} onClick={onClose}>{t('Đóng')}</button></div>
    <form className={styles.editor} onSubmit={submit} aria-busy={busy || importing}>
      {mode === 'file' && canWrite && <label className={styles.import}>{t('Chọn file tài liệu')}<input type="file" accept=".txt,.md,text/plain,text/markdown" disabled={disabled} onChange={event => { void importText(event.target.files?.[0]); event.target.value = ''; }} /><small>{t('Tệp TXT/Markdown mã hóa UTF-8, tối đa 5 MB mỗi file. Chỉ lưu khi bấm Lưu tài liệu.')}</small>{fileName && <span className={styles.fileName}>{t('File đã chọn:')} {fileName}</span>}</label>}
      <label>{t('Tiêu đề tài liệu')}<input name="title" autoFocus required minLength={5} maxLength={160} value={title} disabled={disabled} onChange={event => setTitle(event.target.value)} /></label>
      <label>{t('Mô tả ngắn')}<textarea name="summary" rows={2} maxLength={500} value={summary} disabled={disabled} onChange={event => setSummary(event.target.value)} /></label>
      <label>{t(mode === 'file' ? 'Xem trước nội dung file' : 'Nội dung tài liệu')}<textarea name="body" rows={13} required minLength={5} maxLength={knowledgeFileBytes} value={mode === 'file' ? body.slice(0, 20_000) : body} readOnly={mode === 'file'} disabled={disabled} onChange={event => setBody(event.target.value)} /><small>{(bodyBytes / (1024 * 1024)).toFixed(2)} / 5 MB · {body.length.toLocaleString()} {t('ký tự')}</small>{mode === 'file' && body.length > 20_000 && <small>{t('Bản xem trước hiển thị 20.000 ký tự đầu. Toàn bộ nội dung vẫn được lưu.')}</small>}</label>
      <label>{t('Trạng thái nguồn')}<select name="status" value={status} disabled={disabled} onChange={event => setStatus(event.target.value as ContentStatus)}>{Object.entries(labels).map(([value, label]) => <option key={value} value={value} disabled={document?.status === 'archived' && value === 'published'}>{t(label)}</option>)}</select></label>
      <p className={styles.muted}>{t('Sẵn sàng nghĩa là nội dung đã được duyệt để dùng làm nguồn. Trạng thái này không có nghĩa tài liệu đã được lập chỉ mục hoặc chatbot đã sử dụng. Tài liệu lưu trữ cần đưa về bản nháp trước khi duyệt lại.')}</p>
      {importing && <p role="status">{t('Đang đọc tài liệu…')}</p>}
      {importError && <p className={styles.error} role="alert">{t(importError)}</p>}
      {bodyBytes > knowledgeFileBytes && <p className={styles.error} role="alert">{t('Tài liệu vượt quá giới hạn 5 MB.')}</p>}
      <div className={styles.actions}>{canWrite && <button type="submit" className={styles.primary} disabled={disabled || bodyBytes > knowledgeFileBytes || (mode === 'file' && !fileName)}>{t(busy ? 'Đang lưu…' : 'Lưu tài liệu')}</button>}<button type="button" disabled={busy || importing} onClick={onClose}>{t(canWrite ? 'Hủy' : 'Đóng chi tiết')}</button></div>
    </form>
  </section>;
}

export default function KnowledgeManager({ canWrite }: { canWrite: boolean }) {
  const { t, locale } = usePreferences();
  const [draft, setDraft] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<ContentDocument | 'new' | null>(null);
  const [addMode, setAddMode] = useState<AddMode>('manual');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [actionError, setActionError] = useState('');
  const [archive, setArchive] = useState<ContentSummary | null>(null);
  const [confirmAction, setConfirmAction] = useState<'archive' | 'delete'>('archive');
  const dialog = useRef<HTMLDialogElement>(null);
  const editor = useRef<HTMLDivElement>(null);
  const params = new URLSearchParams({ search, status, page: String(page), pageSize: '10' });
  const { data, loading, error, refresh } = useCommerceData<ContentPage>('/api/admin/knowledge?' + params);
  async function open(item: ContentSummary) {
    if (busy) return;
    setBusy(true); setActionError(''); setMessage('');
    try { const result = await commerceApi<{ document: ContentDocument }>('/api/admin/knowledge/' + encodeURIComponent(item.id)); setAddMode('manual'); setEditing(result.document); editor.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }); }
    catch (cause) { setActionError(errorMessage(cause)); } finally { setBusy(false); }
  }
  async function save(fields: SourceFields) {
    if (busy || !canWrite) return;
    setBusy(true); setActionError(''); setMessage('');
    try {
      const previous = editing && editing !== 'new' ? editing : null;
      const result = await commerceApi<{ document: ContentDocument }>('/api/admin/knowledge', { method: 'POST', body: JSON.stringify({ action: 'save', ...fields, ...(previous ? { id: previous.id, expectedVersion: previous.version } : {}) }) });
      setAddMode('manual'); setEditing(result.document); setMessage('Đã lưu tài liệu tri thức.'); await refresh();
    } catch (cause) { setActionError(errorMessage(cause)); } finally { setBusy(false); }
  }
  async function confirmArchive() {
    if (busy || !canWrite || !archive) return;
    setBusy(true); setActionError(''); setMessage('');
    try {
      if (confirmAction === 'delete') await commerceApi('/api/admin/knowledge/' + encodeURIComponent(archive.id), { method: 'DELETE', body: JSON.stringify({ expectedVersion: archive.version }) });
      else await commerceApi('/api/admin/knowledge', { method: 'POST', body: JSON.stringify({ action: 'archive', items: [{ id: archive.id, expectedVersion: archive.version }] }) });
      dialog.current?.close(); setArchive(null); setEditing(null); setMessage(confirmAction === 'delete' ? 'Đã xóa tài liệu khỏi kho tri thức.' : 'Đã lưu trữ tài liệu.'); await refresh();
    } catch (cause) { setActionError(errorMessage(cause)); } finally { setBusy(false); }
  }
  return <div className={styles.root}>
    <aside className={styles.notice}><strong>{t('Nguồn tri thức cho chatbot')}</strong><p>{t('Tài liệu được lưu riêng trong PostgreSQL, có phiên bản và lịch sử chỉnh sửa; không xuất hiện trên website công khai.')}</p><p>{t('Kết nối RAG: chưa được cấu hình. Hiện chatbot chưa truy xuất các tài liệu trong kho này.')}</p></aside>
    <div className={styles.toolbar}><form onSubmit={event => { event.preventDefault(); setSearch(draft.trim()); setPage(1); }}><label className={styles.srOnly} htmlFor="knowledge-search">{t('Tìm tài liệu')}</label><input id="knowledge-search" value={draft} maxLength={120} placeholder={t('Tìm theo tiêu đề tài liệu…')} onChange={event => setDraft(event.target.value)} /><button disabled={busy} type="submit">{t('Tìm kiếm')}</button></form><label><span className={styles.srOnly}>{t('Lọc trạng thái nguồn')}</span><select value={status} disabled={busy} onChange={event => { setStatus(event.target.value); setPage(1); }}><option value="all">{t('Tất cả trạng thái')}</option>{Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}</select></label>{canWrite && <div className={styles.actions}><button type="button" className={styles.primary} disabled={busy} onClick={() => { setAddMode('manual'); setEditing('new'); setActionError(''); setMessage(''); }}>{t('Thêm thủ công')}</button><button type="button" disabled={busy} onClick={() => { setAddMode('file'); setEditing('new'); setActionError(''); setMessage(''); }}>{t('Thêm bằng file')}</button></div>}</div>
    {message && <p className={styles.notice} role="status">{t(message)}</p>}
    {actionError && !archive && <p className={styles.error} role="alert">{t(actionError)}</p>}
    <div ref={editor}>{editing && <SourceEditor key={editing === 'new' ? 'new:' + addMode : editing.id + ':' + editing.version} document={editing === 'new' ? null : editing} mode={addMode} canWrite={canWrite} busy={busy} onSave={save} onClose={() => setEditing(null)} />}</div>
    <section className={styles.panel} aria-labelledby="knowledge-list-title" aria-busy={loading}><div className={styles.heading}><h2 id="knowledge-list-title">{t('Danh sách tài liệu')}</h2><span className={styles.muted}>{data?.total ?? '—'} {t('tài liệu')}</span><button type="button" disabled={loading || busy} onClick={() => void refresh()}>{t('Làm mới')}</button></div>
      {error && <p className={styles.error} role="alert">{t(error)}</p>}{loading && <p className={styles.empty} role="status">{t('Đang tải tài liệu…')}</p>}
      {!loading && data?.items.length === 0 && <div className={styles.empty}><h3>{t('Chưa có tài liệu phù hợp')}</h3><p>{t(search || status !== 'all' ? 'Thử thay đổi từ khóa hoặc trạng thái lọc.' : 'Thêm hướng dẫn, chính sách hoặc thông tin hỗ trợ đã kiểm chứng để chuẩn bị nguồn tri thức.')}</p></div>}
      {!!data?.items.length && <div className={styles.tableWrap}><table><thead><tr><th>{t('Tài liệu')}</th><th>{t('Trạng thái nguồn')}</th><th>{t('Phiên bản')}</th><th>{t('Cập nhật')}</th><th>{t('Thao tác')}</th></tr></thead><tbody>{data.items.map(item => <tr key={item.id}><td><strong>{item.title}</strong>{item.summary && <p className={styles.muted}>{item.summary}</p>}</td><td><span className={styles.badge} data-status={item.status}>{t(labels[item.status])}</span></td><td>v{item.version}</td><td><time dateTime={item.updatedAt}>{new Date(item.updatedAt).toLocaleString(locale === 'en' ? 'en-GB' : 'vi-VN', { dateStyle: 'short', timeStyle: 'short' })}</time></td><td><div className={styles.actions}><button type="button" disabled={busy} onClick={() => void open(item)}>{t(canWrite ? 'Chỉnh sửa' : 'Xem chi tiết')}</button>{canWrite && item.status !== 'archived' && <button type="button" disabled={busy} onClick={() => { setConfirmAction('archive'); setArchive(item); setActionError(''); dialog.current?.showModal(); }}>{t('Lưu trữ')}</button>}{canWrite && <button type="button" className={styles.danger} disabled={busy} onClick={() => { setConfirmAction('delete'); setArchive(item); setActionError(''); dialog.current?.showModal(); }}>{t('Xóa tài liệu')}</button>}</div></td></tr>)}</tbody></table></div>}
      {data && data.pageCount > 1 && <nav className={styles.pagination} aria-label={t('Phân trang tài liệu')}><span>{t('Trang')} {data.page} / {data.pageCount}</span><button type="button" disabled={loading || data.page <= 1} onClick={() => setPage(data.page - 1)}>{t('Trước')}</button><button type="button" disabled={loading || data.page >= data.pageCount} onClick={() => setPage(data.page + 1)}>{t('Sau')}</button></nav>}
    </section>
    <dialog ref={dialog} className={styles.dialog} aria-labelledby="knowledge-archive-title" onCancel={event => { if (busy) event.preventDefault(); }} onClose={() => { setArchive(null); setActionError(''); }}><h2 id="knowledge-archive-title">{t(confirmAction === 'delete' ? 'Xóa tài liệu khỏi kho tri thức?' : 'Lưu trữ tài liệu?')}</h2><p>{archive?.title}</p><p className={styles.muted}>{t(confirmAction === 'delete' ? 'Tài liệu sẽ bị gỡ khỏi danh sách và không còn được dùng làm nguồn tri thức. Nhật ký và phiên bản được giữ lại để kiểm tra.' : 'Tài liệu và lịch sử vẫn được giữ lại. Bạn có thể đưa tài liệu về bản nháp sau.')}</p>{actionError && <p className={styles.error} role="alert">{t(actionError)}</p>}<div className={styles.actions}><button type="button" disabled={busy} onClick={() => dialog.current?.close()}>{t('Hủy')}</button><button type="button" className={styles.primary} disabled={busy || !archive} onClick={() => void confirmArchive()}>{t(busy ? 'Đang xử lý…' : confirmAction === 'delete' ? 'Xác nhận xóa tài liệu' : 'Xác nhận lưu trữ')}</button></div></dialog>
  </div>;
}
