'use client';


import { usePreferences } from '@/app/_components/layout/PreferencesProvider';
import { useEffect, useState, type FormEvent } from 'react';
import type { TicketAdminDetail, TicketAdminPage, TicketPriority, TicketStatus } from '@/lib/support/types';
import styles from './support.module.css';

const statuses: Record<TicketStatus, string> = { open: 'Mới tiếp nhận', in_progress: 'Đang xử lý', waiting_customer: 'Chờ khách phản hồi', resolved: 'Đã giải quyết', closed: 'Đã đóng' };
const priorities: Record<TicketPriority, string> = { low: 'Thấp', normal: 'Bình thường', high: 'Cao', urgent: 'Khẩn cấp' };
const auditLabels: Record<string, string> = { created: 'Tạo yêu cầu hỗ trợ', 'customer.replied': 'Khách hàng phản hồi', 'customer.reopened': 'Khách hàng mở lại yêu cầu', 'staff.replied': 'Nhân viên phản hồi', 'staff.noted': 'Thêm ghi chú nội bộ', 'ticket.updated': 'Cập nhật yêu cầu', 'ticket.erased': 'Ẩn danh dữ liệu theo yêu cầu' };

const shortId = (id: string) => 'TK-' + id.slice(0, 8).toUpperCase();
function SupportIcon() { return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 13v-2a8 8 0 0 1 16 0v2M4 12H3v7h4v-7H4ZM20 12h1v7h-4v-7h3ZM18 19c0 2-2 3-6 3"/></svg>; }
function SearchIcon() { return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/></svg>; }
function Loading({ text }: { text: string }) {
  const { t, locale } = usePreferences(); return <div className={styles.loading} role="status"><p>{t(text)}</p><span/><span/><span/></div>; }
function StatusBadge({ status }: { status: TicketStatus }) {
  const { t, locale } = usePreferences(); return <span className={styles.badge} data-status={status}>{t(statuses[status])}</span>; }
async function apiResult<T>(response: Response, fallback: string): Promise<T> {
  let result: unknown;
  try { result = await response.json(); } catch { throw new Error(fallback); }
  if (!response.ok) {
    const message = typeof result === 'object' && result !== null && 'error' in result && typeof result.error === 'string' ? result.error : fallback;
    throw new Error(response.status === 401 ? 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.' : message);
  }
  return result as T;
}

export default function SupportManager({ canWrite = false, initialTicket = '' }: { canWrite?: boolean; initialTicket?: string }) {
  const { t, locale } = usePreferences();
  const date = (value: string) => new Date(value).toLocaleString(locale === 'en' ? 'en-US' : 'vi-VN', { dateStyle: 'short', timeStyle: 'short' });
  const [list, setList] = useState<TicketAdminPage | null>(null);
  const [draftSearch, setDraftSearch] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<TicketStatus | ''>('');
  const [priority, setPriority] = useState<TicketPriority | ''>('');
  const [assignee, setAssignee] = useState('');
  const [page, setPage] = useState(1);
  const [listRevision, setListRevision] = useState(0);
  const [listRequest,setListRequest] = useState({ key: '',error: '' });
  const [selectedId, setSelectedId] = useState(initialTicket);
  const [storedTicket, setTicket] = useState<TicketAdminDetail | null>(null);
  const [messagePagination,setMessagePagination] = useState({ id: '',page: 1 });
  const [detailRevision, setDetailRevision] = useState(0);
  const [detailRequest,setDetailRequest] = useState({ key: '',error: '' });
  const [draftStatus, setDraftStatus] = useState<TicketStatus>('open');
  const [draftPriority, setDraftPriority] = useState<TicketPriority>('normal');
  const [draftAssignee, setDraftAssignee] = useState('');
  const [composer,setComposer] = useState<{ id: string; body: string; internal: boolean; tab: 'messages' | 'audit' }>({ id: '',body: '',internal: false,tab: 'messages' });
  const [saving, setSaving] = useState(false);
  const [actionIssue,setActionIssue] = useState({ id: '',message: '' });
  const [success, setSuccess] = useState('');
  const ticket = storedTicket?.id === selectedId ? storedTicket : null;
  const messagePage = messagePagination.id === selectedId ? messagePagination.page : 1;
  const body = composer.id === selectedId ? composer.body : '';
  const internal = composer.id === selectedId ? composer.internal : false;
  const tab = composer.id === selectedId ? composer.tab : 'messages';
  const actionError = actionIssue.id === selectedId ? actionIssue.message : '';
  const listKey = JSON.stringify([search,status,priority,assignee,page,listRevision]);
  const detailKey = JSON.stringify([selectedId,messagePage,detailRevision]);
  const listLoading = listRequest.key !== listKey;
  const detailLoading = Boolean(selectedId) && detailRequest.key !== detailKey;
  const listError = listLoading ? '' : listRequest.error;
  const detailError = selectedId && !detailLoading ? detailRequest.error : '';
  function setBody(value: string) { setComposer(previous => ({ id: selectedId,body: value,internal: previous.id === selectedId ? previous.internal : false,tab: previous.id === selectedId ? previous.tab : 'messages' })); }
  function setInternal(value: boolean) { setComposer(previous => ({ id: selectedId,body: previous.id === selectedId ? previous.body : '',internal: value,tab: previous.id === selectedId ? previous.tab : 'messages' })); }
  function setTab(value: 'messages' | 'audit') { setComposer(previous => ({ id: selectedId,body: previous.id === selectedId ? previous.body : '',internal: previous.id === selectedId ? previous.internal : false,tab: value })); }
  function setActionError(message: string) { setActionIssue({ id: selectedId,message }); }
  function setMessagePage(value: number | ((page: number) => number)) { setMessagePagination(previous => ({ id: selectedId,page: typeof value === 'function' ? value(previous.id === selectedId ? previous.page : 1) : value })); }

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ page: String(page), pageSize: '10' });
    if (search) query.set('search', search);
    if (status) query.set('status', status);
    if (priority) query.set('priority', priority);
    if (assignee) query.set('assigneeId', assignee);
    void fetch('/api/admin/tickets?' + query, { signal: controller.signal, cache: 'no-store' })
      .then(response => apiResult<TicketAdminPage>(response, t("Không thể tải danh sách hỗ trợ.")))
      .then(result => {
        if (controller.signal.aborted) return;
        setList(result);
        setListRequest({ key: listKey,error: '' });
        setSelectedId(previous => previous && previous === initialTicket ? previous : result.items.some(item => item.id === previous) ? previous : result.items[0]?.id || '');
      }).catch((failure: unknown) => { if (!controller.signal.aborted) { setListRequest({ key: listKey,error: failure instanceof Error ? failure.message : t("Không thể tải danh sách hỗ trợ.") }); setList(null); setSelectedId(''); } });
    return () => controller.abort();
  }, [search, status, priority, assignee, page, listRevision, listKey, initialTicket, t]);

  useEffect(() => {
    const controller = new AbortController();
    if (!selectedId) return () => controller.abort();
    const query = new URLSearchParams({ messagePage: String(messagePage), messagePageSize: '25' });
    void fetch('/api/admin/tickets/' + encodeURIComponent(selectedId) + '?' + query, { signal: controller.signal, cache: 'no-store' })
      .then(response => apiResult<{ ticket: TicketAdminDetail }>(response, t("Không thể tải hội thoại.")))
      .then(result => {
        if (controller.signal.aborted) return;
        setTicket(result.ticket); setDraftStatus(result.ticket.status); setDraftPriority(result.ticket.priority); setDraftAssignee(result.ticket.assigneeId || '');
        setDetailRequest({ key: detailKey,error: '' });
      }).catch((failure: unknown) => { if (!controller.signal.aborted) { setDetailRequest({ key: detailKey,error: failure instanceof Error ? failure.message : t("Không thể tải hội thoại.") }); setTicket(null); } });
    return () => controller.abort();
  }, [selectedId, messagePage, detailRevision, detailKey,t]);

  function changeFilter(change: () => void) { if (saving) return; change(); setPage(1); setSelectedId(''); setMessagePage(1); setActionError(''); }
  function searchTickets(event: FormEvent) { event.preventDefault(); changeFilter(() => setSearch(draftSearch.trim())); setListRevision(value => value + 1); }
  function selectTicket(id: string) { if (saving) return; setSelectedId(id); setMessagePage(1); setActionError(''); }
  function refresh() { setListRevision(value => value + 1); setDetailRevision(value => value + 1); }
  async function mutate(action: 'update' | 'reply') {
    if (!canWrite || !ticket || saving || detailLoading) return;
    const activeTicket = ticket;
    const payload = action === 'reply'
      ? { action, expectedVersion: activeTicket.version, body: body.trim(), internal }
      : { action, expectedVersion: activeTicket.version, ...(draftStatus !== activeTicket.status ? { status: draftStatus } : {}), ...(draftPriority !== activeTicket.priority ? { priority: draftPriority } : {}), ...(draftAssignee !== (activeTicket.assigneeId || '') ? { assigneeId: draftAssignee || null } : {}) };
    setSaving(true); setActionError(''); setSuccess('');
    try {
      const response = await fetch('/api/admin/tickets/' + encodeURIComponent(activeTicket.id), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      if (response.status === 409) {
        setDetailRevision(value => value + 1);
        const problem = await response.json().catch(() => null) as { error?: unknown } | null;
        throw new Error((typeof problem?.error === 'string' ? problem.error : t("Không thể lưu với trạng thái hiện tại.")) + t(" Thông tin đang được tải lại; vui lòng kiểm tra trước khi gửi lại. Nội dung đang soạn được giữ nguyên."));
      }
      const result = await apiResult<{ ticket: TicketAdminDetail }>(response, t("Không thể lưu yêu cầu hỗ trợ."));
      setTicket(result.ticket); setDraftStatus(result.ticket.status); setDraftPriority(result.ticket.priority); setDraftAssignee(result.ticket.assigneeId || '');
      setMessagePage(1); setListRevision(value => value + 1);
      if (action === 'reply') { setBody(''); setSuccess(internal ? t("Đã lưu ghi chú nội bộ. Khách hàng không nhìn thấy nội dung này.") : t("Đã gửi phản hồi cho khách hàng.")); }
      else setSuccess("Đã cập nhật trạng thái, mức ưu tiên và người phụ trách.");
    } catch (failure) { setActionError(failure instanceof Error ? failure.message : t("Không thể lưu yêu cầu hỗ trợ.")); }
    finally { setSaving(false); }
  }

  const changed = Boolean(ticket && (draftStatus !== ticket.status || draftPriority !== ticket.priority || draftAssignee !== (ticket.assigneeId || '')));
  const locked = !canWrite || saving || detailLoading || ticket?.userId === null;
  const replyRequiresReopen = ticket?.status === 'resolved' || ticket?.status === 'closed';
  const start = list?.total ? (list.page - 1) * list.pageSize + 1 : 0;
  const assignees = list?.assignees || [];
  const summary = list?.summary;
  const stats = [[t("Tổng yêu cầu"), summary?.total], [t("Đang xử lý"), summary?.inProgress], [t("Đã giải quyết"), summary?.resolved], [t("Chưa phân công"), summary?.unassigned]] as const;

  return <div className={styles.manager} aria-busy={saving}>
    <div className={styles.stats}>{stats.map(([label, value]) => <article className={styles.stat} key={t(label)}><span className={styles.statIcon}><SupportIcon/></span><div><span>{t(label)}</span><strong>{value === undefined ? '—' : value.toLocaleString(locale === 'en' ? 'en-US' : 'vi-VN')}</strong></div></article>)}</div>
    {!canWrite && <p className={styles.notice}>{t("Bạn có quyền xem yêu cầu hỗ trợ. Quyền xử lý và phản hồi cần được quản trị viên cấp thêm.")}</p>}
    {success && <div className={styles.success} role="status"><span>{t(success)}</span><button type="button" aria-label={t("Đóng thông báo thành công")} onClick={() => setSuccess('')}>{t("×")}</button></div>}
    <div className={styles.toolbar}>
      <form className={styles.search} onSubmit={searchTickets}><SearchIcon/><label className={styles.srOnly} htmlFor="support-search">{t("Tìm yêu cầu hỗ trợ")}</label><input id="support-search" maxLength={120} value={draftSearch} onChange={event => setDraftSearch(event.target.value)} disabled={saving} placeholder={t("Tìm mã yêu cầu, chủ đề, khách hàng…")}/><button type="submit" disabled={saving || listLoading}>{t("Tìm")}</button></form>
      <label className={styles.select}><span className={styles.srOnly}>{t("Lọc trạng thái")}</span><select value={status} disabled={saving} onChange={event => changeFilter(() => setStatus(event.target.value as typeof status))}><option value="">{t("Tất cả trạng thái")}</option>{Object.entries(statuses).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}</select></label>
      <label className={styles.select}><span className={styles.srOnly}>{t("Lọc mức ưu tiên")}</span><select value={priority} disabled={saving} onChange={event => changeFilter(() => setPriority(event.target.value as typeof priority))}><option value="">{t("Tất cả mức ưu tiên")}</option>{Object.entries(priorities).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}</select></label>
      <label className={styles.select}><span className={styles.srOnly}>{t("Lọc người phụ trách")}</span><select value={assignee} disabled={saving} onChange={event => changeFilter(() => setAssignee(event.target.value))}><option value="">{t("Tất cả người phụ trách")}</option><option value="unassigned">{t("Chưa phân công")}</option>{assignees.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label>
      <button type="button" className={styles.secondary} disabled={saving || listLoading || detailLoading} onClick={refresh}>{t("Làm mới ↻")}</button>
    </div>
    {listError && <div className={styles.error} role="alert"><span>{t(listError)}</span><button className={styles.secondary} type="button" onClick={refresh} disabled={listLoading}>{t("Thử lại")}</button></div>}
    <div className={styles.columns}>
      <section className={styles.panel} aria-labelledby="ticket-list-title" aria-busy={listLoading}>
        <div className={styles.panelHeading}><h2 id="ticket-list-title"><SupportIcon/>{t("Danh sách yêu cầu")}</h2><span>{list ? list.total.toLocaleString(locale === 'en' ? 'en-US' : 'vi-VN') + t(" kết quả") : t("Đang tải dữ liệu")}</span></div>
        {listLoading ? <Loading text={t("Đang tải yêu cầu hỗ trợ…")}/> : list?.items.length ? <div className={styles.tableWrap}><table className={styles.table}><thead><tr><th scope="col">{t("Mã yêu cầu / Chủ đề")}</th><th scope="col">{t("Khách hàng")}</th><th scope="col">{t("Trạng thái")}</th><th scope="col">{t("Cập nhật")}</th></tr></thead><tbody>{list.items.map(item => <tr key={item.id} data-selected={selectedId === item.id}><td><button type="button" className={styles.ticketLink} aria-pressed={selectedId === item.id} aria-label={t("Mở yêu cầu ") + item.subject} disabled={saving} onClick={() => selectTicket(item.id)}><strong>{shortId(item.id)}</strong><span>{item.subject}</span></button></td><td><span className={styles.customer}>{item.customerName || t("Khách hàng")}</span><span className={styles.assignee}>{item.assigneeName ? t("Phụ trách: ") + item.assigneeName : t("Chưa phân công")}</span></td><td><StatusBadge status={item.status}/><span className={styles.priority} data-priority={item.priority}>{t("Ưu tiên:")}{" "}{t(priorities[item.priority])}</span></td><td><time dateTime={item.updatedAt}>{date(item.updatedAt)}</time></td></tr>)}</tbody></table></div> : <div className={styles.empty}><SupportIcon/><h3>{listError ? t("Chưa tải được danh sách") : t("Chưa có yêu cầu phù hợp")}</h3><p>{listError ? t("Chọn Thử lại để tải dữ liệu từ hệ thống.") : search || status || priority || assignee ? t("Thử thay đổi từ khóa hoặc bộ lọc để tìm yêu cầu khác.") : t("Các yêu cầu khách hàng gửi sẽ xuất hiện tại đây.")}</p></div>}
        <nav className={styles.pagination} aria-label={t("Phân trang yêu cầu hỗ trợ")}><span>{t("Hiển thị")}{" "}{start}–{list ? Math.min(list.page * list.pageSize, list.total) : 0} / {list?.total || 0}</span><div><button type="button" disabled={saving || listLoading || !list || list.page <= 1} onClick={() => { setPage(value => value - 1); setSelectedId(''); setMessagePage(1); }}>{t("Trước")}</button><strong>{list?.page || 1} / {list?.pageCount || 1}</strong><button type="button" disabled={saving || listLoading || !list || list.page >= list.pageCount} onClick={() => { setPage(value => value + 1); setSelectedId(''); setMessagePage(1); }}>{t("Sau")}</button></div></nav>
      </section>
      <section className={styles.panel} aria-labelledby="ticket-detail-title" aria-busy={detailLoading || saving}>
        {detailError && <div className={`${styles.error} ${styles.detailError}`} role="alert"><span>{t(detailError)}</span><button type="button" className={styles.secondary} disabled={detailLoading} onClick={() => setDetailRevision(value => value + 1)}>{t("Thử lại")}</button></div>}
        {detailLoading ? <Loading text={t("Đang tải chi tiết hội thoại…")}/> : ticket && ticket.id === selectedId ? <>
          <header className={styles.detailHead}><div className={styles.detailTop}><strong title={ticket.id}>{shortId(ticket.id)}</strong><StatusBadge status={ticket.status}/></div><h2 id="ticket-detail-title">{ticket.subject}</h2><div className={styles.metadata}><span>{t("Khách hàng:")}{" "}{ticket.customerName || t("Khách hàng")}</span><span>{t("Tạo:")}{" "}<time dateTime={ticket.createdAt}>{date(ticket.createdAt)}</time></span><span>{ticket.messageCount} {t("tin nhắn · Phiên bản")}{" "}{ticket.version}</span></div></header>
          {ticket.userId === null && <p className={`${styles.notice} ${styles.detailError}`}>{t("Yêu cầu đã được ẩn danh và chỉ được giữ để đối chiếu. Các thao tác chỉnh sửa và phản hồi đã khóa.")}</p>}
          {actionError && <div className={`${styles.error} ${styles.detailError}`} role="alert">{t(actionError)}</div>}
          <form className={styles.settings} onSubmit={event => { event.preventDefault(); void mutate('update'); }}><label>{t("Trạng thái")}<select value={draftStatus} disabled={locked} onChange={event => setDraftStatus(event.target.value as TicketStatus)}>{Object.entries(statuses).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}</select></label><label>{t("Mức ưu tiên")}<select value={draftPriority} disabled={locked} onChange={event => setDraftPriority(event.target.value as TicketPriority)}>{Object.entries(priorities).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}</select></label><label>{t("Người phụ trách")}<select value={draftAssignee} disabled={locked} onChange={event => setDraftAssignee(event.target.value)}><option value="">{t("Chưa phân công")}</option>{draftAssignee && !assignees.some(person => person.id === draftAssignee) && <option value={draftAssignee}>{ticket.assigneeName || t("Nhân viên hiện tại")} {t("(không còn nhận yêu cầu)")}</option>}{assignees.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label><div className={styles.settingsActions}><p>{canWrite ? t("Thay đổi được lưu cùng lịch sử xử lý.") : t("Chỉ xem thông tin xử lý.")}</p><button className={styles.primary} type="submit" disabled={locked || !changed}>{saving ? t("Đang lưu…") : t("Lưu cập nhật")}</button></div></form>
          <div className={styles.tabs} role="tablist" aria-label={t("Chi tiết hỗ trợ")}><button type="button" id="ticket-messages-tab" role="tab" aria-selected={tab === 'messages'} aria-controls="ticket-messages-panel" onClick={() => setTab('messages')}>{t("Hội thoại")}</button><button type="button" id="ticket-audit-tab" role="tab" aria-selected={tab === 'audit'} aria-controls="ticket-audit-panel" onClick={() => setTab('audit')}>{t("Lịch sử xử lý")}</button></div>
          {tab === 'messages' ? <div id="ticket-messages-panel" role="tabpanel" aria-labelledby="ticket-messages-tab">
            <div className={styles.thread}>{ticket.messages.items.length ? ticket.messages.items.map(message => <article className={styles.message} key={message.id} data-author={message.authorType} data-internal={message.internal}><div className={styles.messageHead}><strong>{message.authorName || (message.authorType === 'customer' ? t("Khách hàng") : t("Nhân viên"))}{message.internal && <span className={styles.messageLabel}>{t("Nội bộ")}</span>}</strong><time dateTime={message.createdAt}>{date(message.createdAt)}</time></div><p>{message.body}</p></article>) : <div className={styles.empty}><h3>{t("Chưa có tin nhắn")}</h3><p>{t("Nội dung trao đổi sẽ được lưu tại đây.")}</p></div>}</div>
            {ticket.messages.pageCount > 1 && <nav className={styles.pagination} aria-label={t("Phân trang tin nhắn")}><span>{t("Nhóm tin")}{" "}{ticket.messages.page} / {ticket.messages.pageCount} {t("· Mới nhất ở nhóm 1")}</span><div><button type="button" disabled={saving || detailLoading || ticket.messages.page >= ticket.messages.pageCount} onClick={() => setMessagePage(value => value + 1)}>{t("Cũ hơn")}</button><button type="button" disabled={saving || detailLoading || ticket.messages.page <= 1} onClick={() => setMessagePage(value => value - 1)}>{t("Mới hơn")}</button></div></nav>}
            <form className={styles.reply} onSubmit={event => { event.preventDefault(); void mutate('reply'); }}><label htmlFor="ticket-reply">{internal ? t("Ghi chú cho nhân viên") : t("Phản hồi khách hàng")}<textarea id="ticket-reply" value={body} onChange={event => setBody(event.target.value)} minLength={1} maxLength={6000} required disabled={locked || (replyRequiresReopen && !internal)} placeholder={internal ? t("Nội dung chỉ hiển thị trong không gian quản trị…") : t("Nhập nội dung phản hồi khách hàng…")}/></label><div className={styles.replyMeta}><label className={styles.checkbox}><input type="checkbox" checked={internal} disabled={locked} onChange={event => setInternal(event.target.checked)}/>{t("Ghi chú nội bộ")}</label><span>{body.length.toLocaleString(locale === 'en' ? 'en-US' : 'vi-VN')} / 6.000</span></div><p className={styles.replyNote}>{!canWrite ? t("Bạn cần quyền xử lý hỗ trợ để gửi phản hồi.") : ticket.userId === null ? t("Yêu cầu đã ẩn danh; không thể gửi thêm nội dung.") : replyRequiresReopen && !internal ? t("Yêu cầu đã kết thúc. Chuyển trạng thái về Mới tiếp nhận và lưu cập nhật trước khi phản hồi.") : internal ? t("Chỉ nhân viên có quyền xem hỗ trợ được đọc ghi chú này.") : t("Nội dung phản hồi được hiển thị cho khách hàng trong yêu cầu hỗ trợ.")}</p><div className={styles.replyActions}><button className={styles.primary} type="submit" disabled={locked || !body.trim() || (replyRequiresReopen && !internal)}>{saving ? t("Đang gửi…") : internal ? t("Lưu ghi chú nội bộ") : t("Gửi phản hồi")}</button></div></form>
          </div> : <div id="ticket-audit-panel" role="tabpanel" aria-labelledby="ticket-audit-tab">{ticket.audit.length ? <ol className={styles.history}>{ticket.audit.map(entry => <li key={entry.id}><strong>{t(auditLabels[entry.action] || 'Thay đổi yêu cầu hỗ trợ')}</strong><span>{t("Thực hiện:")}{" "}{entry.actor} {t("· Phiên bản")}{" "}{entry.version}</span><time dateTime={entry.createdAt}>{date(entry.createdAt)}</time></li>)}</ol> : <div className={styles.empty}><h3>{t("Chưa có lịch sử xử lý")}</h3><p>{t("Các thao tác mới sẽ được ghi nhận tại đây.")}</p></div>}</div>}
        </> : <div className={styles.empty}><SupportIcon/><h2 id="ticket-detail-title">{t("Chi tiết yêu cầu hỗ trợ")}</h2><p>{t("Chọn một yêu cầu trong danh sách để xem hội thoại và thông tin xử lý.")}</p></div>}
      </section>
    </div>
  </div>;
}
