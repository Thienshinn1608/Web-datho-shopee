'use client';

import { usePreferences } from '@/app/_components/layout/PreferencesProvider';

import Link from 'next/link';
import { useRouter } from 'next/navigation';

import { useState, type FormEvent } from 'react';
import type { TicketDetail, TicketSummary } from '@/lib/support/types';
import { dateTime, errorMessage, useCommerceData } from '@/app/_components/commerce/client';
import { resolveTicketSelection, ticketListQuery, validateTicketDraft, validateTicketReply } from './ticket-form-state';
import styles from './CustomerSupport.module.css';

type TicketStatus = TicketSummary['status'];
type TicketList = { items: TicketSummary[]; total: number; page: number; pageSize: number; pageCount: number };
const statusLabels: Record<TicketStatus, string> = { open: 'Đang tiếp nhận', in_progress: 'Đang xử lý', waiting_customer: 'Chờ bạn phản hồi', resolved: 'Đã giải quyết', closed: 'Đã đóng' };
const priorityLabels: Record<TicketSummary['priority'], string> = { low: 'Thấp', normal: 'Bình thường', high: 'Cao', urgent: 'Khẩn cấp' };

function Icon({ name }: { name: 'support' | 'plus' | 'search' | 'message' | 'refresh' | 'arrow' | 'lock' }) {
  const paths = {
    support: <><path d="M4 13a8 8 0 0 1 16 0M4 13v7h4v-8H5m15 1v7h-4v-8h3M16 22h-4" /></>,
    plus: <path d="M12 5v14M5 12h14" />,
    search: <><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 5 5" /></>,
    message: <path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5H3l2.8-4.2A8.5 8.5 0 1 1 21 11.5Z" />,
    refresh: <><path d="M20 7v5h-5M4 17v-5h5" /><path d="M6 7a7 7 0 0 1 12-1l2 3M4 15l2 3a7 7 0 0 0 12-1" /></>,
    arrow: <path d="M4 12h16M14 6l6 6-6 6" />,
    lock: <><rect x="5" y="10" width="14" height="11" rx="2" /><path d="M8 10V6a4 4 0 0 1 8 0v4M12 14v3" /></>,
  };
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

class TicketApiError extends Error { constructor(message: string, public status: number) { super(message); } }
async function mutateTicket<T>(url: string, body: object, onUnauthorized: () => void): Promise<T> {
  const response = await fetch(url, { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const result = await response.json().catch(() => ({}));
  if (response.status === 401) onUnauthorized();
  if (!response.ok) throw new TicketApiError(result.error || 'Chưa thể gửi yêu cầu. Vui lòng thử lại.', response.status);
  return result as T;
}

function Status({ status }: { status: TicketStatus }) {
  const { t } = usePreferences(); return <span className={`${styles.status} ${styles[status]}`}>{t(statusLabels[status])}</span>; }

function NewTicket({ onCreated, onClose }: { onCreated(ticket: TicketDetail): void; onClose(): void }) {
  const { t } = usePreferences();
  const router = useRouter();
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const validation = validateTicketDraft(subject, body);
    if (validation) { setError(validation); return; }
    setBusy(true); setError('');
    try { const result = await mutateTicket<{ ticket: TicketDetail }>('/api/tickets', { subject: subject.trim(), body: body.trim() }, () => router.replace('/dang-nhap?next=%2Fho-tro')); onCreated(result.ticket); }
    catch (cause) { setError(errorMessage(cause)); } finally { setBusy(false); }
  }
  return <section className={styles.createPanel} aria-labelledby="new-ticket-title"><div className={styles.panelTitle}><h2 id="new-ticket-title"><Icon name="plus" />{" "}{t("Tạo yêu cầu hỗ trợ")}</h2><button type="button" className={styles.textButton} disabled={busy} onClick={onClose}>{t("Đóng biểu mẫu")}</button></div><form onSubmit={submit} aria-busy={busy}>
    <label htmlFor="ticket-subject">{t("Tiêu đề yêu cầu")}{" "}<span aria-hidden="true">*</span></label><input autoFocus id="ticket-subject" name="subject" value={subject} minLength={5} maxLength={160} required placeholder={t("Mô tả ngắn vấn đề bạn cần hỗ trợ")} onChange={event => setSubject(event.target.value)} disabled={busy} aria-describedby="ticket-subject-help" /><small id="ticket-subject-help">{t("Từ 5 đến 160 ký tự ·")}{" "}{subject.length}/160</small>
    <label htmlFor="ticket-body">{t("Nội dung cần hỗ trợ")}{" "}<span aria-hidden="true">*</span></label><textarea id="ticket-body" name="body" rows={6} value={body} minLength={5} maxLength={6000} required placeholder={t("Nêu vấn đề, mã đơn liên quan (nếu có) và thời điểm xảy ra. Không gửi mật khẩu hoặc mã OTP.")} onChange={event => setBody(event.target.value)} disabled={busy} aria-describedby="ticket-body-help" /><small id="ticket-body-help">{t("Tối đa 6.000 ký tự ·")}{" "}{body.length}{t("/6.000. Không gửi mật khẩu hoặc mã OTP.")}</small>
    {error && <p className={styles.error} role="alert">{t(error)}</p>}<div className={styles.formActions}><button type="button" className={styles.secondaryButton} disabled={busy} onClick={onClose}>{t("Hủy")}</button><button type="submit" className={styles.primaryButton} disabled={busy}><Icon name="message" />{busy ? t("Đang gửi…") : t("Gửi yêu cầu")}</button></div>
  </form></section>;
}

function TicketThread({ ticketId, onChanged }: { ticketId: string; onChanged(): void }) {
  const { t, locale } = usePreferences();
  const router = useRouter();
  const [messagePage, setMessagePage] = useState(1);
  const { data, error, loading, refresh, setData } = useCommerceData<{ ticket: TicketDetail }>('/api/tickets/' + encodeURIComponent(ticketId) + '?messagePage=' + messagePage + '&messagePageSize=25');
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const ticket = data?.ticket;
  const editable = ticket && (ticket.status === 'open' || ticket.status === 'in_progress' || ticket.status === 'waiting_customer' || ticket.status === 'resolved');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !ticket || !editable) return;
    const validation = validateTicketReply(reply);
    if (validation) { setActionError(validation); return; }
    setBusy(true); setActionError(''); setNotice('');
    try {
      const result = await mutateTicket<{ ticket: TicketDetail }>('/api/tickets/' + encodeURIComponent(ticketId), { action: ticket.status === 'resolved' ? 'reopen' : 'reply', body: reply.trim(), expectedVersion: ticket.version }, () => router.replace('/dang-nhap?next=%2Fho-tro'));
      setData(result); setMessagePage(1); setReply(''); setNotice(ticket.status === 'resolved' ? "Đã mở lại yêu cầu và gửi nội dung của bạn." : "Đã gửi phản hồi."); onChanged();
    } catch (cause) {
      if (cause instanceof TicketApiError && cause.status === 409) {
        const current = await refresh(); onChanged();
        setActionError(current ? "Yêu cầu vừa được cập nhật ở nơi khác. Nội dung mới đã được tải lại; phản hồi chưa gửi của bạn vẫn được giữ nguyên. Kiểm tra cuộc trao đổi rồi gửi lại nếu phù hợp." : "Yêu cầu vừa được cập nhật ở nơi khác nhưng chưa tải lại được. Phản hồi chưa gửi của bạn vẫn được giữ nguyên. Bấm Thử lại để xem nội dung mới.");
      }
      else setActionError(errorMessage(cause));
    } finally { setBusy(false); }
  }
  if (loading && !ticket) return <section className={styles.threadPanel}><div className={styles.loading} role="status">{t("Đang tải cuộc trao đổi…")}</div></section>;
  if (error) return <section className={styles.threadPanel}><div className={styles.error} role="alert">{t(error)}<button type="button" className={styles.textButton} onClick={() => void refresh()}>{t("Thử lại")}</button></div></section>;
  if (!ticket) return null;
  return <section className={styles.threadPanel} aria-labelledby="ticket-detail-title" aria-busy={busy || loading}><header className={styles.threadHeader}><div><span className={styles.ticketCode}>{t("Yêu cầu #")}{ticket.id.slice(0, 8)}</span><h2 id="ticket-detail-title">{ticket.subject}</h2><Status status={ticket.status} /></div><button type="button" className={styles.iconButton} aria-label={t("Làm mới cuộc trao đổi")} disabled={busy || loading} onClick={() => { setNotice(''); void refresh(); }}><Icon name="refresh" /></button></header>
    <dl className={styles.metadata}><div><dt>{t("Ngày tạo")}</dt><dd>{dateTime(ticket.createdAt, locale)}</dd></div><div><dt>{t("Cập nhật")}</dt><dd>{dateTime(ticket.updatedAt, locale)}</dd></div><div><dt>{t("Mức ưu tiên")}</dt><dd>{t(priorityLabels[ticket.priority])}</dd></div><div><dt>{t("Người xử lý")}</dt><dd>{ticket.assigneeName || t("Chưa phân công")}</dd></div></dl>
    <div className={styles.messageHeading}><h3><Icon name="message" />{" "}{t("Lịch sử trao đổi")}</h3><span>{ticket.messages.total} {t("tin nhắn")}</span></div>
    {ticket.messages.pageCount > 1 && <nav className={styles.messagePagination} aria-label={t("Các trang tin nhắn")}><button type="button" disabled={busy || loading || messagePage >= ticket.messages.pageCount} onClick={() => setMessagePage(value => value + 1)}>{t("← Tin cũ hơn")}</button><span>{t("Nhóm")}{" "}{ticket.messages.page}/{ticket.messages.pageCount}{ticket.messages.page === 1 ? t(" · Mới nhất") : ''}</span><button type="button" disabled={busy || loading || messagePage <= 1} onClick={() => setMessagePage(value => value - 1)}>{t("Tin mới hơn →")}</button></nav>}
    <ol className={styles.messages} aria-label={t("Tin nhắn trong yêu cầu")}>{ticket.messages.items.map(message => <li key={message.id} className={message.authorType === 'customer' ? styles.customerMessage : styles.staffMessage}><div className={styles.messageAuthor}><span className={styles.authorAvatar} aria-hidden="true">{message.authorType === 'customer' ? 'B' : 'TS'}</span><strong>{message.authorType === 'customer' ? t("Bạn") : message.authorName || t("Hỗ trợ ThienStore")}</strong><time dateTime={message.createdAt}>{dateTime(message.createdAt, locale)}</time></div><p>{message.body}</p></li>)}</ol>
    {ticket.messages.items.length === 0 && <p className={styles.emptyMessage}>{t("Chưa có nội dung trao đổi.")}</p>}
    {notice && <p className={styles.success} role="status">{t(notice)}</p>}{actionError && <p className={styles.error} role="alert">{t(actionError)}</p>}
    {editable ? <form className={styles.replyForm} onSubmit={submit}><label htmlFor="ticket-reply">{ticket.status === 'resolved' ? t("Bạn cần mở lại yêu cầu?") : t("Gửi phản hồi")}</label>{ticket.status === 'resolved' && <p>{t("Yêu cầu đã được đánh dấu giải quyết. Nêu vấn đề còn lại để mở lại cuộc trao đổi.")}</p>}<textarea id="ticket-reply" rows={4} minLength={1} maxLength={6000} required value={reply} onChange={event => setReply(event.target.value)} disabled={busy} placeholder={t("Nhập nội dung. Không gửi mật khẩu hoặc mã OTP.")} aria-describedby="ticket-reply-help" /><div className={styles.replyFooter}><small id="ticket-reply-help">{reply.length}{t("/6.000 ký tự")}</small><button type="submit" className={styles.primaryButton} disabled={busy || !reply.trim()}><Icon name="arrow" />{busy ? t("Đang gửi…") : ticket.status === 'resolved' ? t("Mở lại yêu cầu") : t("Gửi phản hồi")}</button></div></form> : <><p className={styles.readOnly}><Icon name="lock" />{" "}{t("Yêu cầu đã đóng và chỉ được xem lại. Bạn có thể tạo yêu cầu mới nếu cần hỗ trợ thêm.")}</p>{reply && <div className={styles.replyForm}><label htmlFor="ticket-unsent-reply">{t("Phản hồi chưa gửi của bạn")}</label><textarea id="ticket-unsent-reply" rows={4} value={reply} readOnly /><p>{t("Nội dung vẫn được giữ để bạn sao chép khi cần tạo yêu cầu mới.")}</p></div>}</>}
  </section>;
}

export default function CustomerSupport() {
  const { t, locale } = usePreferences();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [searchDraft, setSearchDraft] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [notice, setNotice] = useState('');
  const { data, error, loading, refresh } = useCommerceData<TicketList>(ticketListQuery(page, status, search));
  const activeTicketId = resolveTicketSelection(selectedId, data?.items);
  function created(ticket: TicketDetail) { setSelectedId(ticket.id); setShowCreate(false); setStatus(''); setSearch(''); setSearchDraft(''); setPage(1); setNotice("Đã tạo yêu cầu hỗ trợ. Bạn có thể theo dõi phản hồi trong cuộc trao đổi bên dưới."); void refresh(); }
  return <main className={styles.root}>
    <nav className={styles.breadcrumb} aria-label={t("Điều hướng vị trí")}><Link href="/khach-hang">{t("Tài khoản")}</Link><span aria-hidden="true">›</span><span aria-current="page">{t("Yêu cầu hỗ trợ")}</span></nav>
    <section className={styles.hero}><div className={styles.heroIcon}><Icon name="support" /></div><div><span className={styles.eyebrow}>{t("TRUNG TÂM HỖ TRỢ")}</span><h1>{t("Chúng tôi có thể giúp gì cho bạn?")}</h1><p>{t("Gửi yêu cầu và theo dõi trao đổi với ThienStore trong tài khoản của bạn.")}</p></div><button type="button" className={styles.primaryButton} onClick={() => { setShowCreate(true); setNotice(''); }} aria-expanded={showCreate} aria-controls="support-create-region"><Icon name="plus" />{" "}{t("Tạo yêu cầu mới")}</button></section>
    <div className={styles.quickLinks}><Link href="/don-hang"><Icon name="message" /><span>{t("Đơn hàng & bảo hành")}{" "}<small>{t("Gửi yêu cầu gắn với giao dịch")}</small></span><Icon name="arrow" /></Link><Link href="/chinh-sach"><Icon name="lock" /><span>{t("Hướng dẫn & chính sách")}{" "}<small>{t("Thanh toán, giao hàng và hoàn tiền")}</small></span><Icon name="arrow" /></Link></div>
    <div id="support-create-region">{showCreate && <NewTicket onCreated={created} onClose={() => setShowCreate(false)} />}</div>
    {notice && <p className={styles.success} role="status">{t(notice)}</p>}
    <div className={styles.workspace}>
      <section className={styles.listPanel} aria-labelledby="support-list-title" aria-busy={loading}><div className={styles.panelTitle}><h2 id="support-list-title">{t("Yêu cầu của bạn")}</h2><span>{data?.total ?? '—'}</span><button type="button" className={styles.iconButton} aria-label={t("Làm mới danh sách yêu cầu")} disabled={loading} onClick={() => void refresh()}><Icon name="refresh" /></button></div>
        <form className={styles.filters} onSubmit={event => { event.preventDefault(); setSearch(searchDraft.trim()); setPage(1); setSelectedId(null); }}><label className={styles.search}><span className={styles.srOnly}>{t("Tìm yêu cầu hỗ trợ")}</span><Icon name="search" /><input aria-label={t("Tìm yêu cầu hỗ trợ")} type="search" maxLength={120} value={searchDraft} onChange={event => setSearchDraft(event.target.value)} placeholder={t("Tìm tiêu đề yêu cầu…")} /><button type="submit" aria-label={t("Tìm kiếm yêu cầu")}><Icon name="arrow" /></button></label><label className={styles.statusFilter}><span>{t("Trạng thái")}</span><select value={status} onChange={event => { setStatus(event.target.value); setPage(1); setSelectedId(null); }}><option value="">{t("Tất cả trạng thái")}</option>{Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}</select></label></form>
        {error && <div className={styles.error} role="alert">{t(error)}<button type="button" className={styles.textButton} onClick={() => void refresh()}>{t("Thử lại")}</button></div>}
        {loading && <p className={styles.loading} role="status">{t("Đang tải yêu cầu…")}</p>}
        {!loading && !error && !data?.items.length && <div className={styles.empty}><Icon name="message" /><h3>{search || status ? t("Chưa có yêu cầu phù hợp") : t("Bạn chưa có yêu cầu hỗ trợ")}</h3><p>{search || status ? t("Thử thay đổi từ khóa hoặc trạng thái.") : t("Khi cần trợ giúp, hãy gửi yêu cầu để bắt đầu trao đổi.")}</p>{search || status ? <button type="button" className={styles.textButton} onClick={() => { setSearch(''); setSearchDraft(''); setStatus(''); setPage(1); }}>{t("Xóa bộ lọc")}</button> : <button type="button" className={styles.primaryButton} onClick={() => setShowCreate(true)}>{t("Tạo yêu cầu")}</button>}</div>}
        {data && !error && <ul className={styles.ticketList}>{data.items.map(ticket => <li key={ticket.id}><button type="button" className={`${styles.ticketCard} ${activeTicketId === ticket.id ? styles.selected : ''}`} aria-pressed={activeTicketId === ticket.id} onClick={() => { setSelectedId(ticket.id); setNotice(''); }}><div><span className={styles.ticketCode}>#{ticket.id.slice(0, 8)}</span><Status status={ticket.status} /></div><h3>{ticket.subject}</h3><p><span>{ticket.messageCount} {t("tin nhắn")}</span><time dateTime={ticket.lastMessageAt}>{dateTime(ticket.lastMessageAt, locale)}</time></p></button></li>)}</ul>}
        {data && data.pageCount > 1 && <nav className={styles.pagination} aria-label={t("Trang yêu cầu hỗ trợ")}><button type="button" disabled={loading || page <= 1} onClick={() => { setPage(value => value - 1); setSelectedId(null); }}>{t("← Trước")}</button><span>{data.page}/{data.pageCount}</span><button type="button" disabled={loading || page >= data.pageCount} onClick={() => { setPage(value => value + 1); setSelectedId(null); }}>{t("Sau")}{' →'}</button></nav>}
      </section>
      {activeTicketId ? <TicketThread key={activeTicketId} ticketId={activeTicketId} onChanged={() => void refresh()} /> : <section className={styles.noSelection}><Icon name="support" /><h2>{t("Cuộc trao đổi của bạn")}</h2><p>{t("Chọn một yêu cầu để xem nội dung và gửi phản hồi.")}</p></section>}
    </div>
    <section className={styles.faq} aria-labelledby="support-faq-title"><h2 id="support-faq-title">{t("Câu hỏi thường gặp")}</h2><details><summary>{t("Tôi xem trạng thái thanh toán và bàn giao ở đâu?")}</summary><p>{t("Mở")}{" "}<Link href="/don-hang">{t("Đơn hàng & Bảo hành")}</Link>{t(", chọn đơn cần kiểm tra. Trạng thái thanh toán và trạng thái xử lý được hiển thị riêng.")}</p></details><details><summary>{t("Làm thế nào để đề nghị bảo hành hoặc hoàn tiền?")}</summary><p>{t("Gửi yêu cầu tại chi tiết đơn để liên kết đúng giao dịch. Thời hạn và điều kiện được kiểm tra theo")}{" "}<Link href="/chinh-sach">{t("chính sách hiện hành")}</Link>{t("; gửi yêu cầu không đồng nghĩa được tự động chấp thuận.")}</p></details><details><summary>{t("Tôi nên cung cấp thông tin gì khi cần hỗ trợ?")}</summary><p>{t("Nêu mã đơn, thời điểm và vấn đề gặp phải. Không gửi mật khẩu, mã OTP hoặc thông tin ngân hàng nhạy cảm. Lịch sử trao đổi được giữ trong tài khoản của bạn.")}</p></details></section>
  </main>;
}
