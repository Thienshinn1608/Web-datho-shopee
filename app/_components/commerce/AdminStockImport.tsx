'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { CommerceProduct } from '@/lib/commerce/types';
import { usePreferences } from '@/app/_components/layout/PreferencesProvider';
import { commerceApi, errorMessage, money } from './client';
import { manualStockPayloads, stockImportDraft, stockImportLimit, stockImportQuantity } from './stock-import-state';
import styles from './AdminStockImport.module.css';

export default function AdminStockImport({ product, onClose, onImported, onBusyChange }: {
  product: CommerceProduct;
  onClose: () => void;
  onImported: (product: CommerceProduct, count: number) => Promise<void>;
  onBusyChange: (busy: boolean) => void;
}) {
  const { t, locale } = usePreferences();
  const dialog = useRef<HTMLDialogElement>(null);
  const inFlight = useRef(false);
  const prepared = useRef<{ quantity: number; payloads: string[] } | null>(null);
  const [mode, setMode] = useState<'quantity' | 'list'>(product.fulfillment === 'manual' ? 'quantity' : 'list');
  const [quantity, setQuantity] = useState('1');
  const [contents, setContents] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [attempted, setAttempted] = useState(false);
  const draft = stockImportDraft(contents);
  const count = mode === 'quantity' ? stockImportQuantity(quantity) ?? 0 : draft.count;
  const errors = { empty: 'Nhập danh sách tài khoản để bổ sung kho.', limit: 'Mỗi lần nhập tối đa 500 tài khoản.', length: 'Mỗi dòng nội dung tối đa 16.000 ký tự.', duplicate: 'Danh sách có dòng bị trùng. Vui lòng kiểm tra lại.' };
  const validation = mode === 'quantity' ? count ? '' : 'Nhập số nguyên từ 1 đến 500.' : draft.error ? errors[draft.error] : '';

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
    const previous = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    return () => { document.documentElement.style.overflow = previous; };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAttempted(true);
    if (inFlight.current || validation || !count) return;
    inFlight.current = true; setBusy(true); onBusyChange(true); setError('');
    try {
      let payloads = draft.payloads;
      if (mode === 'quantity') {
        if (product.fulfillment !== 'manual') return;
        // Retain the same codes on retry so a lost response cannot add the batch twice.
        if (prepared.current?.quantity !== count) prepared.current = { quantity: count, payloads: manualStockPayloads(product.id, count) };
        payloads = prepared.current.payloads;
      }
      const result = await commerceApi<{ product: CommerceProduct }>('/api/admin/products/' + encodeURIComponent(product.id) + '/inventory', { method: 'POST', body: JSON.stringify({ payloads }) });
      dialog.current?.close();
      await onImported(result.product, payloads.length);
    } catch (cause) { setError(errorMessage(cause)); }
    finally { inFlight.current = false; setBusy(false); onBusyChange(false); }
  }

  return <dialog ref={dialog} className={styles.dialog} aria-labelledby="stock-import-title" onCancel={event => { if (inFlight.current) event.preventDefault(); }} onClose={onClose}>
    <div className={styles.heading}><div><span>{t('Bổ sung tồn kho')}</span><h2 id="stock-import-title">{t('Nhập kho tài khoản')}</h2></div><button type="button" disabled={busy} onClick={() => dialog.current?.close()} aria-label={t('Đóng nhập kho')}>{t('Đóng')}</button></div>
    <div className={styles.product}><strong>{product.name}</strong><span>{product.categoryName || t('Chưa phân loại')} · {product.variantLabel || (product.durationDays > 0 ? product.durationDays + ' ' + t('ngày') : t('Tài khoản có sẵn'))} · {money(product.price, locale)}</span></div>
    <dl className={styles.stock}><div><dt>{t('Có sẵn')}</dt><dd>{product.availableCount}</dd></div><div><dt>{t('Đang giữ')}</dt><dd>{product.reservedCount}</dd></div><div><dt>{t('Đã bán')}</dt><dd>{product.soldCount}</dd></div></dl>
    <form onSubmit={event => void submit(event)} className={styles.form} aria-busy={busy}>
      {product.fulfillment === 'manual' && <fieldset className={styles.methods} disabled={busy}><legend>{t('Cách nhập kho')}</legend><label><input type="radio" name="stock-method" checked={mode === 'quantity'} onChange={() => { setMode('quantity'); setError(''); setAttempted(false); }} />{t('Thêm số lượng')}</label><label><input type="radio" name="stock-method" checked={mode === 'list'} onChange={() => { setMode('list'); setError(''); setAttempted(false); }} />{t('Nhập danh sách')}</label></fieldset>}
      {mode === 'quantity' ? <div className={styles.field}><label htmlFor="stock-quantity">{t('Số lượng cần thêm')}</label><input id="stock-quantity" name="quantity" type="number" inputMode="numeric" min={1} max={stockImportLimit} step={1} required value={quantity} disabled={busy} onChange={event => { setQuantity(event.target.value); setAttempted(true); setError(''); }} aria-describedby="stock-import-help stock-import-validation" aria-invalid={Boolean(validation)} /><p id="stock-import-help">{t('Dành cho sản phẩm nhân viên bàn giao. Hệ thống tạo mã kho riêng cho từng đơn vị; nội dung tài khoản thật được nhập khi bàn giao đơn hàng.')}</p></div> : <div className={styles.field}><label htmlFor="stock-contents">{t(product.fulfillment === 'instant' ? 'Danh sách tài khoản / mã bàn giao' : 'Danh sách mã nội bộ')}</label><textarea id="stock-contents" name="payloads" rows={6} maxLength={200000} required value={contents} disabled={busy} autoComplete="off" autoCapitalize="off" spellCheck={false} onChange={event => { setContents(event.target.value); setError(''); }} placeholder={t(product.fulfillment === 'instant' ? 'Mỗi dòng một tài khoản hoặc mã bàn giao' : 'Mỗi dòng một mã nội bộ riêng biệt')} aria-describedby="stock-import-help stock-import-validation" aria-invalid={Boolean((attempted || contents.length > 0) && validation)} /><p id="stock-import-help">{t(product.fulfillment === 'instant' ? 'Mỗi dòng hợp lệ tương ứng một tài khoản. Nội dung được mã hóa và dùng để bàn giao sau thanh toán.' : 'Mỗi mã hợp lệ tương ứng một đơn vị kho. Nội dung tài khoản thật được nhập khi nhân viên bàn giao.')}</p></div>}
      <p className={styles.validation} id="stock-import-validation" role={validation && (attempted || contents.length > 0) ? 'alert' : undefined}>{validation && (attempted || contents.length > 0) ? t(validation) : t('Tối đa 500 tài khoản mỗi lần. Dòng trống không được tính.')}</p>
      <div className={styles.preview} aria-live="polite"><span>{t('Sẽ thêm')} <strong>{count}</strong> {t('tài khoản')}</span><span>{t('Có sẵn sau nhập (dự kiến)')}: <b>{product.availableCount + (validation ? 0 : count)}</b></span></div>
      {error && <p className={styles.error} role="alert">{t(error)}</p>}
      <div className={styles.footer}><button type="button" disabled={busy} onClick={() => dialog.current?.close()}>{t('Hủy')}</button><button type="submit" className={styles.primary} disabled={busy || Boolean(validation)}>{t(busy ? 'Đang nhập kho…' : count ? 'Thêm {0} tài khoản vào kho' : 'Nhập kho tài khoản').replace('{0}', String(count))}</button></div>
    </form>
  </dialog>;
}
