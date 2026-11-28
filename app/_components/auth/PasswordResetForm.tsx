'use client';

import { usePreferences } from '@/app/_components/layout/PreferencesProvider';

import { FormEvent, useEffect, useState } from 'react';
import styles from './PasswordResetForm.module.css';
import OtpInput from './OtpInput';

type Pending = { email: string };

const stages = ['Nhập email', 'Xác minh OTP', 'Đặt mật khẩu mới'];

export default function PasswordResetForm({ loginPath, audience = 'customer' }: { loginPath: string; audience?: 'customer' | 'staff' }) {
  const { t } = usePreferences();
  const apiPath = audience === 'staff' ? '/api/admin/password-reset' : '/api/user/password-reset';
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState<Pending | null>(null);
  const [cooldown, setCooldown] = useState(0);
  const [showPassword, setShowPassword] = useState(false);
  const [emailError, setEmailError] = useState('');
  const [completed, setCompleted] = useState(false);

  useEffect(() => {
    if (!cooldown) return;
    const timer = window.setTimeout(() => setCooldown(value => Math.max(value - 1, 0)), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  async function post(url: string, payload: unknown) {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Không thể tiếp tục. Vui lòng thử lại.");
  }

  async function sendOtp(form: HTMLFormElement | null) {
    if (busy || cooldown > 0 || !form) return;
    const emailInput = form.elements.namedItem('email');
    const email = emailInput instanceof HTMLInputElement ? emailInput.value.trim().toLowerCase() : '';
    if (!pending && (!(emailInput instanceof HTMLInputElement) || !emailInput.checkValidity() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
      setEmailError("Vui lòng nhập email hợp lệ.");
      if (emailInput instanceof HTMLInputElement) emailInput.focus();
      return;
    }
    setBusy(true);
    setEmailError('');
    setMessage('');
    try {
      const response = await fetch(apiPath + '/send-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: pending?.email ?? email }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Không thể gửi mã OTP. Vui lòng thử lại.");
      setPending({ email: pending?.email ?? email });
      setCooldown(60);
      setMessage("Nếu địa chỉ này có tài khoản, mã xác minh sẽ được gửi đến email.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Không thể gửi mã OTP.");
    } finally {
      setBusy(false);
    }
  }

  async function submitReset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !pending) return;
    setBusy(true);
    setMessage('');
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    try {
      const password = String(fields.password || '');
      const passwordConfirmation = String(fields.passwordConfirmation || '');
      if (password !== passwordConfirmation) throw new Error("Mật khẩu nhập lại không khớp.");
      await post(apiPath, {
        email: pending.email,
        code: String(fields.code || '').trim(),
        password,
        passwordConfirmation,
      });
      setCompleted(true);
      setMessage("Mật khẩu đã được cập nhật.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Không thể đổi mật khẩu.");
    } finally {
      setBusy(false);
    }
  }

  const activeStage = completed ? 2 : pending ? 1 : 0;

  return <div className={styles.resetFlow}>
    <ol className={styles.steps} aria-label={t("Các bước khôi phục mật khẩu")}>
      {stages.map((stage, index) => <li key={t(stage)} className={index === activeStage ? styles.active : index < activeStage ? styles.done : ''} aria-current={index === activeStage ? 'step' : undefined}>
        <span className={styles.stepIcon} aria-hidden="true">{index < activeStage ? <CheckIcon /> : index === 0 ? <MailIcon /> : index === 1 ? <ShieldIcon /> : <LockIcon />}</span>
        <strong>{t(stage)}</strong>
      </li>)}
    </ol>

    {completed ? <div className={styles.success} role="status">
      <span className={styles.successMark} aria-hidden="true"><CheckIcon /></span>
      <h3>{t("Đổi mật khẩu thành công")}</h3>
      <p>{t("Mật khẩu mới đã được cập nhật. Bạn có thể đăng nhập lại ngay bây giờ.")}</p>
      <a className={styles.submitButton} href={loginPath}>{t("Đăng nhập ngay")}</a>
    </div> : <form className={styles.form} onSubmit={submitReset}>
      <label htmlFor="reset-email">
        <span className={styles.label}><MailIcon />{" "}{t("Địa chỉ email")}</span>
        <span className={styles.inputWrap}>
          <MailIcon />
          <input id="reset-email" name="email" type="email" autoComplete="email" placeholder={t("Nhập email đã đăng ký với tài khoản")} maxLength={254} required disabled={Boolean(pending)} aria-invalid={Boolean(emailError)} aria-describedby={emailError ? 'reset-email-error' : undefined} onChange={() => emailError && setEmailError('')} />
        </span>
        {emailError && <small id="reset-email-error" className={styles.error}>{t(emailError)}</small>}
      </label>

      {pending && <div className={styles.otpBlock}>
        <div className={styles.otpHeading}>
          <label htmlFor="reset-code"><span className={styles.label}><ShieldIcon />{" "}{t("Mã OTP xác minh")}</span></label>
          <button type="button" className={styles.resend} disabled={busy || cooldown > 0} onClick={event => void sendOtp(event.currentTarget.form)}>{cooldown ? `${t("Gửi lại sau")} ${cooldown}s` : t("Gửi lại mã")}</button>
        </div>
        <OtpInput id="reset-code" required autoFocus aria-describedby="otp-help" />
        <small id="otp-help" className={styles.hint}>{t("Nếu email đã đăng ký, mã xác minh sẽ được gửi đến địa chỉ này.")}</small>
      </div>}

      {pending && <label htmlFor="reset-password">
        <span className={styles.label}>{t("Mật khẩu mới")}</span>
        <span className={styles.passwordWrap}>
          <input id="reset-password" name="password" type={showPassword ? 'text' : 'password'} autoComplete="new-password" minLength={10} maxLength={200} placeholder={t("Tối thiểu 10 ký tự")} required />
          <button type="button" className={styles.passwordToggle} onClick={() => setShowPassword(!showPassword)} aria-label={showPassword ? t("Ẩn mật khẩu") : t("Hiện mật khẩu")} aria-pressed={showPassword}>{showPassword ? t("Ẩn") : t("Hiện")}</button>
        </span>
        <small className={styles.hint}>{t("Tối thiểu 10 ký tự, gồm chữ hoa, chữ thường, số và ký tự đặc biệt.")}</small>
      </label>}

      {pending && <label htmlFor="reset-password-confirmation">
        <span className={styles.label}>{t("Nhập lại mật khẩu")}</span>
        <span className={styles.passwordWrap}>
          <input id="reset-password-confirmation" name="passwordConfirmation" type={showPassword ? 'text' : 'password'} autoComplete="new-password" minLength={10} maxLength={200} placeholder={t("Nhập lại mật khẩu mới")} required />
        </span>
      </label>}

      {!pending && <button className={styles.submitButton} type="button" disabled={busy} onClick={event => void sendOtp(event.currentTarget.form)}>{busy ? t("Đang gửi mã...") : t("Gửi mã OTP")}<SendIcon /></button>}
      {pending && <button className={styles.submitButton} type="submit" disabled={busy}>{busy ? t("Đang xác minh...") : t("Xác minh OTP và đổi mật khẩu")}<SendIcon /></button>}
      <p role="alert" aria-live="polite" className={styles.message}>{t(message)}</p>
    </form>}
  </div>;
}

function MailIcon() { return <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2" stroke="currentColor" strokeWidth="2"/><path d="m4 7 8 6 8-6" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"/></svg>; }
function ShieldIcon() { return <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m12 2 8 3v6c0 5.7-3.5 9.2-8 11-4.5-1.8-8-5.3-8-11V5l8-3Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"/><path d="m9 12 2 2 4-4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>; }
function LockIcon() { return <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="4" y="10" width="16" height="12" rx="2" stroke="currentColor" strokeWidth="2"/><path d="M8 10V7a4 4 0 1 1 8 0v3" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/></svg>; }
function SendIcon() { return <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m22 2-7 20-4-9-9-4 20-7ZM22 2 11 13" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>; }
function CheckIcon() { return <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m5 12 4.5 4.5L19 7" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/></svg>; }
