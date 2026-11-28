'use client';

import {useEffect, useId, useRef} from 'react';
import {usePreferences} from '@/app/_components/layout/PreferencesProvider';
import styles from './ConfirmDeleteDialog.module.css';

export default function ConfirmDeleteDialog({title, description, busy, error, onConfirm, onCancel}: {
  title: string; description: string; busy: boolean; error?: string;
  onConfirm: () => void; onCancel: () => void;
}) {
  const {t} = usePreferences();
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const element = dialog.current;
    const previousFocus = document.activeElement;
    const overflow = document.documentElement.style.overflow;
    element?.showModal();
    document.documentElement.style.overflow = 'hidden';
    return () => {
      element?.close();
      document.documentElement.style.overflow = overflow;
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus({preventScroll:true});
    };
  }, []);
  return <dialog ref={dialog} className={styles.dialog} role="alertdialog" aria-labelledby={id+'-title'} aria-describedby={id+'-description'} aria-busy={busy}
    onCancel={event => {event.preventDefault(); if (!busy) onCancel();}}
    onClick={event => {if (event.target !== event.currentTarget || busy) return; const rect=event.currentTarget.getBoundingClientRect(); if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)onCancel();}}>
    <span className={styles.icon} aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/></svg></span>
    <h2 id={id+'-title'}>{title}</h2>
    <p id={id+'-description'}>{description}</p>
    {error&&<p className={styles.error} role="alert">{t(error)}</p>}
    <div className={styles.actions}><button type="button" autoFocus disabled={busy} onClick={onCancel}>{t('Hủy')}</button><button className={styles.danger} type="button" disabled={busy} onClick={onConfirm}>{t(busy?'Đang xóa…':'Xác nhận xóa')}</button></div>
  </dialog>;
}
