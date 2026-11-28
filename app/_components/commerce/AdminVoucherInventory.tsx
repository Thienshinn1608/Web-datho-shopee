'use client';

import {useEffect, useRef, useState, type FormEvent} from 'react';
import {useRouter} from 'next/navigation';
import {usePreferences} from '@/app/_components/layout/PreferencesProvider';
import {isVoucherCode, type VoucherStock} from '@/lib/orders/requests';
import ConfirmDeleteDialog from './ConfirmDeleteDialog';
import styles from '@/app/(admin)/admin/InventoryManager.module.css';

type Draft = {voucher:string; stockCount:number; serviceFee:number; expectedVersion?:number; create:boolean};
function VoucherEditor({item,vouchers,busy,error,onSave,onClose}: {item:VoucherStock|'new';vouchers:VoucherStock[];busy:boolean;error:string;onSave:(draft:Draft)=>Promise<void>;onClose:()=>void}) {
  const {t}=usePreferences();const dialog=useRef<HTMLDialogElement>(null);const sending=useRef(false);
  const [code,setCode]=useState(item==='new'?'':item.voucher);
  const [quantity,setQuantity]=useState(item==='new'?'0':String(item.stockCount));
  const [fee,setFee]=useState(item==='new'?'':String(item.serviceFee));
  const existing=vouchers.find(row=>row.voucher===code.trim().toUpperCase());const reserved=existing?.reservedCount??0;
  useEffect(()=>{const element=dialog.current;const focus=document.activeElement;const overflow=document.documentElement.style.overflow;element?.showModal();document.documentElement.style.overflow='hidden';return()=>{element?.close();document.documentElement.style.overflow=overflow;if(focus instanceof HTMLElement&&focus.isConnected)focus.focus({preventScroll:true});};},[]);
  async function submit(event:FormEvent<HTMLFormElement>){event.preventDefault();if(busy||sending.current)return;sending.current=true;try{await onSave({voucher:code.trim().toUpperCase(),stockCount:Number(quantity),serviceFee:Number(fee),create:item==='new',expectedVersion:item==='new'?existing?.version:item.version});}finally{sending.current=false;}}
  return <dialog ref={dialog} className={styles.editorDialog} aria-labelledby="voucher-editor-title" onCancel={event=>{event.preventDefault();if(!busy)onClose();}}>
    <form className={'admin-form inventory-form '+styles.voucherEditor} onSubmit={submit} aria-busy={busy}>
      <div className={styles.editorHeading}><h3 id="voucher-editor-title">{t(item==='new'?'Thêm mã voucher':'Chỉnh sửa mã voucher')}</h3><button className={styles.secondaryButton} type="button" disabled={busy} onClick={onClose}>{t('Đóng')}</button></div>
      <label className={styles.full}>{t('Mã voucher')}<input autoFocus name="voucher" value={code} onChange={event=>setCode(event.target.value.toUpperCase())} readOnly={item!=='new'} disabled={busy} maxLength={32} pattern="[A-Z0-9][A-Z0-9_\-]{0,31}" placeholder={t('Ví dụ: 120 hoặc SALE120')} required/>{item==='new'&&<small>{t('Nhập mã mới. Mỗi mã có phí dịch vụ và số lượng riêng.')}</small>}</label>
      <label>{t('Phí dịch vụ (VND)')}<input name="serviceFee" type="number" inputMode="numeric" min="1" max="999995000" step="1" value={fee} onChange={event=>setFee(event.target.value)} disabled={busy} required/><small>{t('Dùng chung cho trang chủ và trang Đặt hộ. Đơn đã tạo giữ nguyên phí cũ.')}</small></label>
      <label>{t('Tổng số mã trong kho')}<input name="stockCount" type="number" inputMode="numeric" min={reserved} max="100000" step="1" value={quantity} onChange={event=>setQuantity(event.target.value)} disabled={busy} required/><small>{t('Bao gồm mã đang giữ chỗ:')} {reserved}. {t('Nhập tổng số thực tế, không phải số muốn thêm.')}</small></label>
      <div className={styles.quantityPreview}><span>{t('Có thể dùng sau khi lưu')}</span><strong>{/^\d+$/.test(quantity)?Math.max(0,Number(quantity)-reserved):'—'}</strong></div>
      {error&&<p className={styles.editorError} role="alert">{t(error)}</p>}
      <div className={styles.editorActions}><button className={styles.secondaryButton} type="button" disabled={busy} onClick={onClose}>{t('Hủy')}</button><button className="primary-button" type="submit" disabled={busy}>{t(busy?'Đang lưu…':'Lưu mã voucher')}</button></div>
    </form>
  </dialog>;
}

export default function AdminVoucherInventory({vouchers,canWrite}: {vouchers:VoucherStock[];canWrite:boolean}) {
  const router=useRouter();const {t,locale}=usePreferences();const inFlight=useRef(false);
  const [editing,setEditing]=useState<VoucherStock|'new'|null>(null);const [removing,setRemoving]=useState<VoucherStock|null>(null);
  const [busy,setBusy]=useState(false);const [message,setMessage]=useState('');const [failed,setFailed]=useState(false);
  const money=(value:number)=>new Intl.NumberFormat(locale==='en'?'en-US':'vi-VN',{style:'currency',currency:'VND',maximumFractionDigits:0}).format(value);
  const visible=vouchers.filter(row=>!row.deleted);
  function open(item:VoucherStock|'new'){setEditing(item);setRemoving(null);setMessage('');setFailed(false);}
  function close(){if(busy)return;setEditing(null);setRemoving(null);setMessage('');setFailed(false);}
  async function save(draft:Draft){
    if(inFlight.current||!canWrite)return;
    if(!isVoucherCode(draft.voucher)){setMessage('Mã voucher chỉ gồm chữ, số, dấu gạch ngang hoặc gạch dưới.');setFailed(true);return;}
    await mutate('POST',{type:'voucher',...draft},'Đã lưu mã voucher, phí dịch vụ và số lượng.');
  }
  async function mutate(method:'POST'|'DELETE',body:unknown,success:string){
    if(inFlight.current||!canWrite)return;inFlight.current=true;setBusy(true);setMessage('');setFailed(false);
    try{const response=await fetch('/api/admin/inventory',{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const data=await response.json();if(!response.ok)throw new Error(data.error||t('Không thể cập nhật mã voucher.'));setEditing(null);setRemoving(null);setMessage(success);router.refresh();}
    catch(error){setMessage(error instanceof Error?error.message:t('Không thể cập nhật mã voucher.'));setFailed(true);}finally{inFlight.current=false;setBusy(false);}
  }
  return <div className="inventory-column" aria-busy={busy}>
    <div className="inventory-subhead"><h3>{t('Mã voucher đang dùng')}</h3>{canWrite&&<button className={styles.secondaryButton} type="button" disabled={busy} aria-haspopup="dialog" onClick={()=>open('new')}>{t('Thêm mã voucher')}</button>}</div>
    <div className={styles.voucherGrid}>{visible.map(item=><article className={styles.voucherCard} key={item.voucher}>
      <div className={styles.voucherHeading}><h4>{t('Voucher')} {item.voucher}</h4><span className={styles.stockBadge} data-empty={item.tracked&&item.availableCount===0}>{t(!item.tracked?'Chưa thiết lập':item.availableCount===0?'Hết mã':'Có sẵn')}</span></div>
      <p className={styles.fee}><span>{t('Phí dịch vụ')}</span><strong>{money(item.serviceFee)}</strong></p>
      <dl className={styles.voucherCounts}><div><dt>{t('Tổng số mã')}</dt><dd>{item.tracked?item.stockCount:'—'}</dd></div><div><dt>{t('Đang giữ chỗ')}</dt><dd>{item.reservedCount}</dd></div><div><dt>{t('Có thể dùng')}</dt><dd>{item.availableCount??'—'}</dd></div></dl>
      {canWrite&&<div className={styles.voucherActions}><button className={styles.secondaryButton} type="button" disabled={busy} aria-haspopup="dialog" onClick={()=>open(item)}>{t('Chỉnh sửa')}</button><button className={styles.deleteButton} type="button" disabled={busy||item.reservedCount>0} aria-haspopup="dialog" title={item.reservedCount>0?t('Mã đang giữ chỗ cho đơn hàng, chưa thể xóa.'):undefined} onClick={()=>{setRemoving(item);setMessage('');setFailed(false);}}>{t('Xóa mã')}</button></div>}
      {item.reservedCount>0&&<p className={styles.cardNote}>{t('Giữ lại mã đang được dùng cho đơn hàng.')}</p>}
    </article>)}</div>
    {!visible.length&&<p className={styles.empty}>{t('Chưa có mã voucher. Chọn Thêm mã voucher để cập nhật kho.')}</p>}
    {canWrite&&editing&&<VoucherEditor key={editing==='new'?'new':editing.voucher} item={editing} vouchers={vouchers} busy={busy} error={failed?t(message):''} onSave={save} onClose={close}/>}
    {canWrite&&removing&&<ConfirmDeleteDialog title={t('Xóa mã voucher')+' '+removing.voucher+'?'} description={t('Mã này sẽ ngừng hiển thị và nhận đơn mới. Lịch sử và phí của các đơn đã tạo được giữ lại.')} busy={busy} error={failed?t(message):undefined} onConfirm={()=>void mutate('DELETE',{voucher:removing.voucher,expectedStockCount:removing.stockCount,expectedVersion:removing.version},'Đã xóa mã voucher khỏi kho. Lịch sử đơn hàng được giữ lại.')} onCancel={close}/>}
    {message&&!editing&&!removing&&<p className={styles.message} data-outcome={failed?'error':'success'} role={failed?'alert':'status'}>{t(message)}</p>}
  </div>;
}
