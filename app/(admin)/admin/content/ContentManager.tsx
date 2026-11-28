'use client';

import { usePreferences } from '@/app/_components/layout/PreferencesProvider';
import { useEffect,useRef,useState,type FormEvent } from 'react';
import { contentKinds,contentStatuses,contentTargets,type ContentDetail,type ContentInput,type ContentKind,type ContentPage,type ContentStatus } from '@/lib/content/types';
import styles from './content.module.css';

const kinds: Record<ContentKind,string> = { page:'Trang thông tin',faq:'Câu hỏi thường gặp',banner:'Banner',notice:'Thông báo',policy:'Chính sách bổ sung' };
const statuses: Record<ContentStatus,string> = { draft:'Bản nháp',published:'Đã xuất bản',archived:'Đã lưu trữ' };
const blank: ContentInput = { slug:'',kind:'page',title:'',summary:'',body:'',status:'draft',target:'',linkLabel:'',position:0 };

async function jsonRequest<T>(path: string,options?: RequestInit): Promise<T> {
  const response = await fetch(path,{cache:'no-store',...options}); const body = await response.json();
  if (!response.ok) throw Object.assign(new Error(body.error || 'Không thể tải nội dung.'),{status:response.status}); return body;
}
export default function ContentManager({canWrite}:{canWrite:boolean}) {
  const { t, locale } = usePreferences();
  const date = (value: string) => new Date(value).toLocaleString(locale === 'en' ? 'en-US' : 'vi-VN');
  const [data,setData] = useState<ContentPage | null>(null),[detail,setDetail] = useState<ContentDetail | null>(null),[form,setForm] = useState<ContentInput>(blank);
  const [search,setSearch] = useState(''),[query,setQuery] = useState(''),[kind,setKind] = useState('all'),[status,setStatus] = useState('all'),[page,setPage] = useState(1);
  const [reading,setReading] = useState(false),[busy,setBusy] = useState(false),[error,setError] = useState(''),[notice,setNotice] = useState(''),[refresh,setRefresh] = useState(0);
  const requestKey = JSON.stringify([query,kind,status,page,refresh]);
  const [settledRequest,setSettledRequest] = useState('');
  const loading = settledRequest !== requestKey;
  const [selection,setSelection] = useState<string[]>([]),[archiveIds,setArchiveIds] = useState<{id:string;expectedVersion:number}[]>([]);
  const confirm = useRef<HTMLDialogElement>(null),requestSequence = useRef(0);
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({search:query,kind,status,page:String(page),pageSize:'12'});
    jsonRequest<ContentPage>('/api/admin/content?'+params,{signal:controller.signal}).then(result => { if (!controller.signal.aborted) { setData(result); setError(''); setSelection([]); if (result.page !== page) setPage(result.page); } }).catch(failure => { if (!controller.signal.aborted) { setData(null); setError(failure.message); } }).finally(() => { if (!controller.signal.aborted) setSettledRequest(requestKey); });
    return () => controller.abort();
  },[query,kind,status,page,refresh,requestKey]);
  async function select(id: string) {
    if (busy) return; const sequence = ++requestSequence.current; setReading(true); setError(''); setNotice('');
    try { const result = await jsonRequest<ContentDetail>('/api/admin/content/'+id); if (sequence === requestSequence.current) { setDetail(result); setForm(result.document); } }
    catch (failure) { if (sequence === requestSequence.current) setError((failure as Error).message); }
    finally { if (sequence === requestSequence.current) setReading(false); }
  }
  function create() { requestSequence.current++; setDetail(null); setForm({...blank}); setReading(false); setError(''); setNotice(''); }
  function update<Key extends keyof ContentInput>(key: Key,value: ContentInput[Key]) { setForm(previous=>({...previous,[key]:value})); }
  async function save(event: FormEvent) {
    event.preventDefault(); if (!canWrite || busy) return; setBusy(true); setError(''); setNotice('');
    try {
      const result = await jsonRequest<ContentDetail>('/api/admin/content',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...form,action:'save',...(detail?{id:detail.document.id,expectedVersion:detail.document.version}:{})})});
      setDetail(result); setForm(result.document); setNotice(result.document.status === 'published'?t("Đã xuất bản nội dung."):t("Đã lưu nội dung.")); setRefresh(value=>value+1);
    } catch (failure) { const problem = failure as Error & {status?:number}; setError(problem.message+(problem.status===409?t(" Bản đang soạn được giữ lại. Chọn Tải phiên bản mới để đối chiếu."):'')); }
    finally { setBusy(false); }
  }
  function askArchive(ids: {id:string;expectedVersion:number}[]) { setArchiveIds(ids); confirm.current?.showModal(); }
  async function archive() {
    if (!canWrite || busy || !archiveIds.length) return;
    setBusy(true); setError('');
    try {
      await jsonRequest('/api/admin/content',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'archive',items:archiveIds})});
      setNotice(t("Đã lưu trữ ")+archiveIds.length+t(" nội dung. Liên kết công khai đã được gỡ.")); setRefresh(value=>value+1);
      if (detail && archiveIds.some(item=>item.id===detail.document.id)) {
        const result = await jsonRequest<ContentDetail>('/api/admin/content/'+detail.document.id);
        requestSequence.current++; setDetail(result); setForm(result.document); setReading(false);
      }
      confirm.current?.close(); setArchiveIds([]);
    } catch (failure) { setError((failure as Error).message); confirm.current?.close(); }
    finally { setBusy(false); }
  }
  return <div className={styles.manager}>
    <div className={styles.toolbar}><form onSubmit={event=>{event.preventDefault();setQuery(search);setPage(1);}}><label className={styles.srOnly} htmlFor="content-search">{t("Tìm nội dung")}</label><input id="content-search" value={search} onChange={event=>setSearch(event.target.value)} maxLength={120} placeholder={t("Tìm tiêu đề hoặc đường dẫn")}/><button>{t("Tìm kiếm")}</button></form><label>{t("Loại")}<select value={kind} onChange={event=>{setKind(event.target.value);setPage(1);}}><option value="all">{t("Tất cả")}</option>{contentKinds.map(value=><option key={value} value={value}>{t(kinds[value])}</option>)}</select></label><label>{t("Trạng thái")}<select value={status} onChange={event=>{setStatus(event.target.value);setPage(1);}}><option value="all">{t("Tất cả")}</option>{contentStatuses.map(value=><option key={value} value={value}>{t(statuses[value])}</option>)}</select></label><button onClick={()=>setRefresh(value=>value+1)} disabled={loading}>{t("Làm mới")}</button>{canWrite&&<button className={styles.primary} onClick={create} disabled={busy}>{t("+ Thêm nội dung")}</button>}</div>
    {error&&<div className={styles.error} role="alert">{t(error)}</div>}{notice&&<div className={styles.success} role="status">{t(notice)}</div>}
    <p className={styles.hint}>{t("Nội dung là văn bản thuần, không thực thi HTML. Chỉ bản xuất bản được hiển thị công khai. Banner có đường dẫn")}{" "}<strong>homepage-hero</strong> {t("thay tiêu đề/mô tả trong bố cục trang chủ hiện có. Chính sách bổ sung không thay phiên bản điều khoản đã được chấp thuận khi mua hàng.")}</p>
    <div className={styles.columns}><section className={styles.panel} aria-label={t("Danh sách nội dung")} aria-busy={loading}>
      <div className={styles.panelHeading}><h2>{t("Nội dung")}{" "}<span>{data?.total??0}</span></h2>{canWrite&&selection.length>0&&<button onClick={()=>askArchive((data?.items??[]).filter(item=>selection.includes(item.id)).map(item=>({id:item.id,expectedVersion:item.version})))} disabled={busy}>{t("Lưu trữ")}{selection.length} {t("mục")}</button>}</div>
      {loading?<p role="status">{t("Đang tải nội dung…")}</p>:!data?.items.length?<div className={styles.empty}><strong>{t("Chưa có nội dung phù hợp")}</strong><p>{t("Thêm bản nháp hoặc thay đổi bộ lọc.")}</p></div>:data.items.map(item=><div className={styles.item} data-active={detail?.document.id===item.id} key={item.id}>{canWrite&&<input type="checkbox" aria-label={t("Chọn ")+item.title} checked={selection.includes(item.id)} disabled={busy} onChange={event=>setSelection(previous=>event.target.checked?[...previous,item.id]:previous.filter(id=>id!==item.id))}/>}<button className={styles.itemButton} onClick={()=>select(item.id)} disabled={busy}><span><b>{item.title}</b><small>{t(kinds[item.kind])} · /noi-dung/{item.slug}</small></span><span className={styles.badge} data-status={item.status}>{t(statuses[item.status])}</span><small>{t("Cập nhật")}{" "}{date(item.updatedAt)} · v{item.version}</small></button></div>)}
      <nav className={styles.pagination} aria-label={t("Phân trang nội dung")}><button disabled={loading||page<=1} onClick={()=>setPage(value=>value-1)}>{t("Trước")}</button><span>{t("Trang")} {data?.page??page} / {data?.pageCount||1}</span><button disabled={loading||!data||page>=data.pageCount} onClick={()=>setPage(value=>value+1)}>{t("Sau")}</button></nav>
    </section><section className={styles.panel} aria-label={t("Biên tập nội dung")} aria-busy={reading}>
      <div className={styles.panelHeading}><h2>{detail?t("Chi tiết nội dung"):t("Nội dung mới")}</h2>{detail&&<button onClick={()=>select(detail.document.id)} disabled={busy||reading}>{t("Tải phiên bản mới")}</button>}</div>
      {reading?<p role="status">{t("Đang tải bản biên tập…")}</p>:<form className={styles.editor} onSubmit={save}>
        <fieldset disabled={!canWrite||busy} className={styles.fields}><label>{t("Tiêu đề")}<input required minLength={5} maxLength={160} value={form.title} onChange={event=>update('title',event.target.value)}/></label><div className={styles.pair}><label>{t("Đường dẫn")}<input required minLength={3} maxLength={100} pattern="[a-z0-9]+(-[a-z0-9]+)*" value={form.slug} readOnly={Boolean(detail?.document.publishedAt)} onChange={event=>update('slug',event.target.value)}/></label><label>{t("Loại nội dung")}<select value={form.kind} onChange={event=>update('kind',event.target.value as ContentKind)}>{contentKinds.map(value=><option key={value} value={value}>{t(kinds[value])}</option>)}</select></label></div><label>{t("Mô tả ngắn")}<textarea maxLength={500} rows={2} value={form.summary} onChange={event=>update('summary',event.target.value)}/></label><label>{t("Nội dung")}<textarea required minLength={5} maxLength={form.kind==='banner'?1000:50000} rows={10} value={form.body} onChange={event=>update('body',event.target.value)}/></label><div className={styles.pair}><label>{t("Nhãn liên kết")}<input maxLength={60} value={form.linkLabel} onChange={event=>update('linkLabel',event.target.value)}/></label><label>{t("Đích liên kết")}<select value={form.target} onChange={event=>update('target',event.target.value as ContentInput['target'])}>{Object.entries(contentTargets).map(([key,path])=><option key={key} value={key}>{path||t("Không có liên kết")}</option>)}</select></label></div><div className={styles.pair}><label>{t("Trạng thái")}<select value={form.status} onChange={event=>update('status',event.target.value as ContentStatus)}>{contentStatuses.map(value=><option key={value} value={value}>{t(statuses[value])}</option>)}</select></label><label>{t("Thứ tự")}<input type="number" min={0} max={10000} required value={form.position} onChange={event=>update('position',Number(event.target.value))}/></label></div><button type="submit" className={styles.primary}>{busy?t("Đang lưu…"):form.status==='published'?t("Lưu & xuất bản"):t("Lưu nội dung")}</button></fieldset>
        {detail?.document.status==='published'&&<a href={'/noi-dung/'+detail.document.slug} target="_blank" rel="noreferrer">{t("Xem trang công khai")}</a>}
        {detail&&canWrite&&detail.document.status!=='archived'&&<button type="button" onClick={()=>askArchive([{id:detail.document.id,expectedVersion:detail.document.version}])} disabled={busy}>{t("Lưu trữ nội dung này")}</button>}
      </form>}
      {detail&&<details className={styles.history}><summary>{t("Lịch sử xuất bản · v")}{detail.document.version}</summary><ol>{detail.audit.map(event=><li key={event.id}><strong>{event.action} · v{event.version}</strong><span>{event.actor==='bootstrap'?t("Quản trị viên hệ thống"):event.actor}</span><time dateTime={event.createdAt}>{date(event.createdAt)}</time></li>)}</ol></details>}
    </section></div>
    <dialog ref={confirm} className={styles.dialog} onCancel={event=>{if(busy){event.preventDefault();return;}setArchiveIds([]);}}><h2>{t("Lưu trữ nội dung?")}</h2><p>{archiveIds.length} {t("mục sẽ được gỡ khỏi phần công khai. Bản lưu và lịch sử vẫn được giữ lại để đối chiếu.")}</p><div className={styles.actions}><button disabled={busy} onClick={()=>{confirm.current?.close();setArchiveIds([]);}}>{t("Quay lại")}</button><button disabled={busy} className={styles.primary} onClick={archive}>{busy?t("Đang xử lý…"):t("Xác nhận lưu trữ")}</button></div></dialog>
  </div>;
}
