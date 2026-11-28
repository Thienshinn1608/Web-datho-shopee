'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { usePreferences } from '@/app/_components/layout/PreferencesProvider';
import styles from './CustomerProfile.module.css';

type Profile = { name: string; email?: string | null; phone?: string | null; createdAt: string };
export default function CustomerProfile() {
  const { t, locale } = usePreferences();
  const router = useRouter();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<'profile' | 'password' | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/user/profile', { cache: 'no-store', signal: controller.signal }).then(async response => {
      const result = await response.json();
      if (response.status === 401) { router.replace('/dang-nhap?next=%2Fthong-tin-tai-khoan'); return; }
      if (!response.ok) throw new Error(result.error || 'Không thể tải thông tin tài khoản.');
      if (!controller.signal.aborted) { setProfile(result.profile); setName(result.profile.name); setPhone(result.profile.phone || ''); setError(''); }
    }).catch(cause => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Không thể tải thông tin tài khoản.'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [router, retry]);
  async function save(event: FormEvent<HTMLFormElement>, type: 'profile' | 'password') {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    if (type === 'password' && fields.get('password') !== fields.get('passwordConfirmation')) { setError('Mật khẩu nhập lại không khớp.'); setNotice(''); return; }
    setBusy(type); setError(''); setNotice('');
    try {
      const response = await fetch('/api/user/' + type, { method: type === 'profile' ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(type === 'profile' ? { name: name.trim(), phone: phone.trim() } : { currentPassword: fields.get('currentPassword'), password: fields.get('password'), passwordConfirmation: fields.get('passwordConfirmation') }) });
      const result = await response.json();
      if (response.status === 401) { router.replace('/dang-nhap?next=%2Fthong-tin-tai-khoan'); return; }
      if (!response.ok) throw new Error(result.error || 'Không thể lưu thay đổi. Vui lòng thử lại.');
      if (type === 'profile') { const updated = result.profile || (profile ? { ...profile, name: name.trim(), phone: phone.trim() } : null); setProfile(updated); setName(updated?.name || ''); setPhone(updated?.phone || ''); setNotice('Đã cập nhật thông tin tài khoản.'); }
      else { form.reset(); setShowPassword(false); setNotice('Đã đổi mật khẩu thành công.'); }
      router.refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Không thể lưu thay đổi. Vui lòng thử lại.'); }
    finally { setBusy(null); }
  }
  return <main className={styles.page}>
    <header className={styles.heading}><span className={styles.headingIcon} aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg></span><div><h1>{t('Thông tin tài khoản')}</h1><p>{t('Quản lý hồ sơ và mật khẩu tài khoản của bạn.')}</p></div></header>
    {error && <div className={styles.error} role="alert">{t(error)}{!profile && <button type="button" onClick={() => { setLoading(true); setRetry(value => value + 1); }}>{t('Thử lại')}</button>}</div>}
    {notice && <p className={styles.success} role="status">{t(notice)}</p>}
    {loading ? <div className={styles.loading} role="status">{t('Đang tải thông tin tài khoản…')}</div> : profile && <div className={styles.grid}>
      <section className={styles.panel} aria-labelledby="profile-heading"><h2 id="profile-heading">{t('Hồ sơ cá nhân')}</h2><p className={styles.hint}>{t('Cập nhật họ tên và số điện thoại liên hệ của bạn.')}</p><form onSubmit={event => void save(event, 'profile')} aria-busy={busy === 'profile'}>
        <label htmlFor="profile-name">{t('Họ và tên')}<input id="profile-name" name="name" autoComplete="name" required minLength={2} maxLength={100} value={name} disabled={Boolean(busy)} onChange={event => setName(event.target.value)} /></label>
        <label htmlFor="profile-phone">{t('Số điện thoại')}<input id="profile-phone" name="phone" type="tel" inputMode="numeric" pattern="0[0-9]{9}" maxLength={10} autoComplete="tel-national" aria-describedby="profile-phone-hint" value={phone} disabled={Boolean(busy)} required={!profile.email} placeholder={t('Nhập số điện thoại 10 số')} onChange={event => setPhone(event.target.value)} /></label>
        <p id="profile-phone-hint" className={styles.hint}>{t('Số điện thoại gồm 10 chữ số, bắt đầu bằng 0.')}</p>
        <dl className={styles.facts}>{profile.email && <div><dt>{t('Địa chỉ email')}</dt><dd>{profile.email}</dd></div>}<div><dt>{t('Ngày tham gia')}</dt><dd>{new Date(profile.createdAt).toLocaleDateString(locale === 'en' ? 'en-US' : 'vi-VN')}</dd></div><div><dt>{t('Loại tài khoản')}</dt><dd>{t('Khách hàng')}</dd></div></dl>
        <button className={styles.primary} disabled={Boolean(busy) || (name.trim() === profile.name && phone.trim() === (profile.phone || '')) || name.trim().length < 2 || (phone.trim() !== '' && !/^0[0-9]{9}$/.test(phone.trim())) || (!profile.email && !phone.trim())}>{t(busy === 'profile' ? 'Đang lưu…' : 'Lưu thay đổi')}</button>
      </form></section>
      <section id="password" className={styles.panel} aria-labelledby="password-heading"><h2 id="password-heading">{t('Đổi mật khẩu')}</h2><p id="profile-password-current-hint" className={styles.hint}>{t('Nhập mật khẩu hiện tại để xác nhận thay đổi.')}</p><form onSubmit={event => void save(event, 'password')} aria-busy={busy === 'password'}>
        {[['currentPassword', 'Mật khẩu hiện tại', 'current-password'], ['password', 'Mật khẩu mới', 'new-password'], ['passwordConfirmation', 'Xác nhận mật khẩu mới', 'new-password']].map(([field, label, autoComplete]) => <label key={field} htmlFor={'profile-' + field}>{t(label)}<input id={'profile-' + field} name={field} type={showPassword ? 'text' : 'password'} required minLength={field === 'currentPassword' ? 1 : 10} maxLength={200} autoComplete={autoComplete} aria-describedby={field === 'currentPassword' ? 'profile-password-current-hint' : 'profile-password-hint'} disabled={Boolean(busy)} /></label>)}
        <button className={styles.reveal} type="button" aria-pressed={showPassword} onClick={() => setShowPassword(value => !value)}>{t(showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu')}</button>
        <p id="profile-password-hint" className={styles.hint}>{t('Tối thiểu 10 ký tự, gồm chữ hoa, chữ thường, số và ký tự đặc biệt.')}</p>
        <button className={styles.primary} disabled={Boolean(busy)}>{t(busy === 'password' ? 'Đang lưu…' : 'Đổi mật khẩu')}</button>
      </form></section>
    </div>}
  </main>;
}
