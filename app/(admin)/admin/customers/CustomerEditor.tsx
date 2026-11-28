'use client';

import { useState, type FormEvent } from 'react';
import type { AdminCustomerItem } from '@/lib/admin/customers';
import { usePreferences } from '@/app/_components/layout/PreferencesProvider';
import styles from './customers.module.css';

export type CustomerUpdatePayload = { name?: string; email?: string; phone?: string; password?: string; passwordConfirmation?: string; status?: 'active' | 'locked' };
export default function CustomerEditor({ customer, mode, busy, onCancel, onSave }: { customer: AdminCustomerItem; mode: 'profile' | 'password'; busy: boolean; onCancel: () => void; onSave: (body: CustomerUpdatePayload) => Promise<void> }) {
  const { t } = usePreferences();
  const [name, setName] = useState(customer.name);
  const [email, setEmail] = useState(customer.email);
  const [phone, setPhone] = useState(customer.phone || '');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError('');
    if (mode === 'password') {
      if (password !== confirmation) { setError('Mật khẩu nhập lại không khớp.'); return; }
      await onSave({ password, passwordConfirmation: confirmation });
    } else {
      if (!email.trim() && !phone.trim()) { setError('Tài khoản phải có email hoặc số điện thoại để đăng nhập.'); return; }
      await onSave({ name: name.trim(), email: email.trim(), phone: phone.trim() });
    }
  }
  return <form className={styles.profileEditor} onSubmit={submit} aria-label={t(mode === 'password' ? 'Đổi mật khẩu khách hàng' : 'Chỉnh sửa thông tin khách hàng')} aria-busy={busy}>
    <h3>{t(mode === 'password' ? 'Đổi mật khẩu khách hàng' : 'Chỉnh sửa thông tin khách hàng')}</h3>
    {mode === 'profile' ? <>
      <label>{t('Họ và tên')}<input name="name" autoComplete="off" autoFocus required minLength={2} maxLength={100} value={name} disabled={busy} onChange={event => setName(event.target.value)} /></label>
      <label>Email<input name="email" type="email" autoComplete="off" maxLength={254} value={email} disabled={busy} onChange={event => setEmail(event.target.value)} /></label>
      <label>{t('Số điện thoại')}<input name="phone" type="tel" inputMode="tel" autoComplete="off" pattern="0[0-9]{9}" maxLength={10} value={phone} disabled={busy} onChange={event => setPhone(event.target.value)} /></label>
      <p className={styles.notice}>{t('Chỉ cập nhật thông tin đã xác nhận với khách hàng. Thay đổi email hoặc số điện thoại sẽ thu hồi các phiên đăng nhập hiện tại.')}</p>
    </> : <>
      <label>{t('Mật khẩu mới')}<input name="newPassword" type={visible ? 'text' : 'password'} autoComplete="new-password" autoFocus required minLength={10} maxLength={200} value={password} disabled={busy} onChange={event => setPassword(event.target.value)} /></label>
      <label>{t('Nhập lại mật khẩu mới')}<input name="passwordConfirmation" type={visible ? 'text' : 'password'} autoComplete="new-password" required minLength={10} maxLength={200} value={confirmation} disabled={busy} onChange={event => setConfirmation(event.target.value)} /></label>
      <button type="button" className={styles.revealPassword} aria-pressed={visible} disabled={busy} onClick={() => setVisible(!visible)}>{t(visible ? 'Ẩn mật khẩu' : 'Hiện mật khẩu')}</button>
      <p className={styles.notice}>{t('Mật khẩu cần từ 10 ký tự, gồm chữ hoa, chữ thường, số và ký tự đặc biệt.')}{' '}{t('Khách hàng sẽ phải đăng nhập lại bằng mật khẩu mới. Mã đặt lại mật khẩu cũ sẽ hết hiệu lực.')}</p>
    </>}
    {error && <p className={styles.error} role="alert">{t(error)}</p>}
    <div><button type="submit" disabled={busy}>{t(busy ? 'Đang lưu…' : mode === 'password' ? 'Lưu mật khẩu mới' : 'Lưu thông tin khách hàng')}</button><button type="button" disabled={busy} onClick={onCancel}>{t('Hủy')}</button></div>
  </form>;
}
