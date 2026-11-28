'use client';

import {useEffect,useState,type FormEvent} from 'react';
import {usePreferences} from '@/app/_components/layout/PreferencesProvider';
import {productTextFields,type ProductTextField,type ProductTranslationData} from '@/lib/commerce/translations';
import {commerceApi,errorMessage,useCommerceData} from './client';
import styles from './AdminCatalogTranslations.module.css';

type TranslationData=ProductTranslationData&{providerConfigured:boolean};
type DraftField={text:string;sourceHash:string;expectedVersion:number};
const states={missing:'Chưa dịch',queued:'Đang chờ dịch',processing:'Đang dịch',ready:'Đã dịch',failed:'Lỗi dịch'};
const errors:Record<string,string>={quota_exceeded:'Đã hết hạn mức dịch hôm nay. Sản phẩm tiếng Việt vẫn được lưu; bạn có thể thử lại sau.',sensitive_content:'Nội dung có dấu hiệu chứa email, số điện thoại hoặc thông tin đăng nhập. Hãy bỏ thông tin riêng tư trước khi dịch.',rate_limited:'Dịch vụ đang giới hạn tốc độ. Vui lòng thử lại sau.',provider_unavailable:'Dịch vụ dịch tạm thời không phản hồi. Sản phẩm tiếng Việt đã được lưu.'};
export default function AdminCatalogTranslations({entityId}:{entityId:string}){
  const {t}=usePreferences();const url='/api/admin/translations/product/'+encodeURIComponent(entityId);
  const {data,error,loading,refresh}=useCommerceData<TranslationData>(url);
  const [draft,setDraft]=useState<Partial<Record<ProductTextField,DraftField>>>({});
  const [busy,setBusy]=useState(false),[preview,setPreview]=useState(false),[message,setMessage]=useState(''),[failed,setFailed]=useState(false);
  const pending=Boolean(data?.providerConfigured&&data.translations.some(row=>row.status==='queued'||row.status==='processing'));
  useEffect(()=>{if(!pending||busy)return;const timer=window.setInterval(()=>void refresh(),2500);return()=>window.clearInterval(timer);},[pending,busy,refresh]);
  function change(field:ProductTextField,value:string){if(!data)return;const row=data.translations.find(item=>item.field===field);setDraft(previous=>({...previous,[field]:{...previous[field]??{sourceHash:data.source.hashes[field],expectedVersion:row?.version??0},text:value}}));setMessage('');}
  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(!data||busy||!Object.keys(draft).length)return;setBusy(true);setMessage('');setFailed(false);
    try{await commerceApi(url,{method:'POST',body:JSON.stringify({action:'save',locale:'en',fields:draft})});setDraft({});await refresh();setMessage('Đã lưu bản dịch.');}
    catch(cause){setFailed(true);setMessage(errorMessage(cause));}finally{setBusy(false);}
  }
  async function translate(){
    if(!data||!data.providerConfigured||busy||pending)return;
    if(Object.keys(draft).length&&!window.confirm(t('Bỏ thay đổi bản dịch chưa lưu?')))return;
    setBusy(true);setMessage('');setFailed(false);
    try{await commerceApi(url,{method:'POST',body:JSON.stringify({action:'translate',locale:'en',sourceHash:data.source.hash,replaceManual:false})});setDraft({});await refresh();setMessage('Đã xếp hàng dịch tự động.');}
    catch(cause){setFailed(true);setMessage(errorMessage(cause));}finally{setBusy(false);}
  }
  return <section id="product-translation-editor" className={styles.panel} aria-labelledby="product-translation-title" aria-busy={busy}>
    <header className={styles.heading}><div><h2 id="product-translation-title">{t('Bản dịch English')}</h2><p>{t('Ngôn ngữ gốc: Tiếng Việt. Tự dịch tên sản phẩm và mô tả đã thay đổi sau khi lưu sản phẩm; bản chỉnh tay được giữ nếu nguồn không đổi.')}</p></div><span className={styles.badge} data-status={data?.status??'missing'}>{t(data?states[data.status]:'Đang tải…')}</span></header>
    {loading&&!data&&<p role="status">{t('Đang tải bản dịch…')}</p>}
    {error&&<p role="alert">{t(error)} <button type="button" onClick={()=>void refresh()}>{t('Thử lại')}</button></p>}
    {message&&<p role={failed?'alert':'status'} className={styles.feedback} data-error={failed}>{t(message)}</p>}
    {data&&<>
      {!data.providerConfigured&&<p className={styles.notice}>{t('Tự dịch đang tắt. Bạn vẫn có thể nhập và lưu bản dịch thủ công.')}</p>}
      {data.translations.some(row=>row.errorCode)&&<p className={styles.notice} role="status">{t(errors[data.translations.find(row=>row.errorCode)?.errorCode??'']??'Dịch chưa thành công. Sản phẩm tiếng Việt đã được lưu; bạn có thể thử lại.')}</p>}
      <div className={styles.actions}><button type="button" aria-expanded={preview} onClick={()=>setPreview(!preview)}>{t(preview?'Đóng xem trước':'Xem trước bản dịch')}</button>{(data.status==='missing'||data.status==='failed')&&<button type="button" disabled={busy||pending||!data.providerConfigured} onClick={()=>void translate()}>{t('Thử dịch lại')}</button>}</div>
      {preview&&<div className={styles.source} aria-label={t('Xem trước bản dịch')}>{productTextFields.map(field=><div key={field.key}><strong>{t(field.label)}</strong><p>{draft[field.key]?.text??data.translations.find(row=>row.field===field.key&&!row.stale&&row.status==='ready')?.text??data.source.fields[field.key]}</p></div>)}</div>}
      <form className={styles.form} onSubmit={save}>
        {productTextFields.map(field=>{const row=data.translations.find(item=>item.field===field.key);return <label key={field.key} className={field.key==='name'?undefined:styles.full} htmlFor={'translation-'+field.key}>
          <span>{t(field.label)} <small className={styles.note}>{t(row?.stale?'Cần cập nhật':row?states[row.status]:'Chưa dịch')}{row?.origin==='manual'?' · '+t('Đã chỉnh tay'):''}</small></span>
          {field.key==='name'?<input id={'translation-'+field.key} maxLength={field.limit} disabled={busy} value={draft[field.key]?.text??row?.text??''} onChange={event=>change(field.key,event.target.value)}/>:<textarea id={'translation-'+field.key} rows={field.key==='description'?3:4} maxLength={field.limit} disabled={busy} value={draft[field.key]?.text??row?.text??''} onChange={event=>change(field.key,event.target.value)}/>}
        </label>;})}
        <div className={styles.actions}><button type="submit" className={styles.primary} disabled={busy||!Object.keys(draft).length}>{t(busy?'Đang lưu…':'Lưu bản dịch')}</button><span className={styles.note}>{t('Chỉ lưu các ô bạn đã chỉnh. Bản dịch lỗi không ảnh hưởng sản phẩm gốc.')}</span></div>
      </form>
    </>}
  </section>;
}
