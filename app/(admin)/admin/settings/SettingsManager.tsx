'use client';

import { usePreferences } from '@/app/_components/layout/PreferencesProvider';
import { useState, type FormEvent } from 'react';
import type { PublicSiteSettings, SettingsResponse } from '@/lib/admin/site-settings';
import styles from './settings.module.css';

const fields: { key: keyof PublicSiteSettings; label: string; type: 'text'|'email'|'url'; limit: number; hint: string }[] = [
  { key: 'controllerName', label: 'Cá nhân / đơn vị chịu trách nhiệm dữ liệu', type: 'text', limit: 150, hint: 'Chỉ nhập thông tin thực tế đã được phép công khai.' },
  { key: 'supportEmail', label: 'Email liên hệ công khai', type: 'email', limit: 254, hint: 'Để trống để không hiển thị liên kết email.' },
  { key: 'discordUrl', label: 'Discord', type: 'url', limit: 500, hint: 'Liên kết HTTPS chính thức của cửa hàng.' },
  { key: 'telegramUrl', label: 'Telegram', type: 'url', limit: 500, hint: 'Liên kết HTTPS chính thức của cửa hàng.' },
  { key: 'supportHours', label: 'Thời gian hỗ trợ', type: 'text', limit: 200, hint: 'Chỉ hiển thị khi có lịch hỗ trợ thực tế.' },
];
const values = (response: SettingsResponse): PublicSiteSettings => Object.fromEntries(fields.map(field => [field.key, response.settings[field.key]])) as PublicSiteSettings;
async function read(response: Response): Promise<SettingsResponse> {
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || 'Không thể tải cài đặt.');
  return payload;
}
export default function SettingsManager({ initial, canWrite }: { initial: SettingsResponse; canWrite: boolean }) {
  const { t, locale } = usePreferences();
  const [data, setData] = useState(initial), [form, setForm] = useState(() => values(initial));
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  async function reload() {
    if (busy) return; setBusy(true); setError(''); setNotice('');
    try { const next = await read(await fetch('/api/admin/settings', { cache: 'no-store' })); setData(next); setForm(values(next)); }
    catch (failure) { setError((failure as Error).message); } finally { setBusy(false); }
  }
  async function save(event: FormEvent) {
    event.preventDefault(); if (!canWrite || busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const next = await read(await fetch('/api/admin/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...form, action: 'save', expectedVersion: data.settings.version }) }));
      setData(next); setForm(values(next)); setNotice("Đã lưu thông tin công khai.");
    } catch (failure) { setError((failure as Error).message); } finally { setBusy(false); }
  }
  return <div className={styles.manager}>
    {error && <p role="alert" className={styles.error}>{t(error)}</p>}{notice && <p role="status" className={styles.success}>{t(notice)}</p>}
    <section className={styles.panel} aria-busy={busy}><header><div><h2>{t("Thông tin cửa hàng")}</h2><p>{t("Phiên bản")}{" "}{data.settings.version}{data.settings.updatedAt && t(" · Cập nhật ") + new Date(data.settings.updatedAt).toLocaleString(locale === 'en' ? 'en-US' : 'vi-VN')}</p></div><button onClick={reload} disabled={busy}>{t("Tải phiên bản mới")}</button></header>
      {!data.settings.configured && <p className={styles.note}>{t("Thông tin hiện được đọc từ cấu hình môi trường. Sau lần lưu đầu tiên, thông tin tại đây sẽ được dùng trên website; trường để trống sẽ được ẩn.")}</p>}
      <form onSubmit={save}><fieldset disabled={busy || !canWrite}>{fields.map(field => <label key={field.key} htmlFor={'settings-' + field.key}>{t(field.label)}<input id={'settings-' + field.key} type={field.type} maxLength={field.limit} value={form[field.key]} onChange={event => setForm(previous => ({ ...previous, [field.key]: event.target.value }))} aria-describedby={'hint-' + field.key} /><small id={'hint-' + field.key}>{t(field.hint)}</small></label>)}{canWrite && <button className={styles.primary} type="submit">{busy ? t("Đang lưu…") : t("Lưu cài đặt")}</button>}</fieldset></form>
      <p className={styles.note}>{t("Khóa thanh toán, SMTP, mã hóa, cơ sở dữ liệu và bảo mật phiên tiếp tục được quản lý riêng trong môi trường máy chủ. Các thay đổi tại đây không thay đổi giá hoặc điều khoản đã chấp thuận của đơn hàng.")}</p>
    </section>
    <section className={styles.panel}><header><h2>{t("Lịch sử thay đổi")}</h2><span>{data.audit.length ? t("30 thay đổi gần nhất") : t("Chưa có thay đổi")}</span></header><ol className={styles.history}>{data.audit.map(item => <li key={item.id}><strong>{t("Phiên bản")}{item.version}</strong><span>{item.actor === 'bootstrap' ? t("Quản trị viên hệ thống") : item.actor}</span><time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString(locale === 'en' ? 'en-US' : 'vi-VN')}</time></li>)}</ol></section>
  </div>;
}
