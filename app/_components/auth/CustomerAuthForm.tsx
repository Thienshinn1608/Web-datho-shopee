'use client';

import { usePreferences } from '@/app/_components/layout/PreferencesProvider';

import { FormEvent, useEffect, useRef, useState } from 'react';
import { privacyNoticeVersion } from '@/lib/privacy/privacy';
import OtpInput from './OtpInput';
import { readRememberedLogin, saveRememberedLogin } from './remembered-login';

type Pending = { email: string; referralCode: string };
type RegistrationData = { name: string; email: string; password: string; privacyConsentVersion: string };

function readRegistrationData(fields: Record<string, FormDataEntryValue>): RegistrationData {
  const password = String(fields.password || '');
  const passwordConfirmation = String(fields.passwordConfirmation || '');
  if (password !== passwordConfirmation) throw new Error('Mật khẩu nhập lại không khớp.');
  return {
    name: String(fields.name || '').trim(),
    email: String(fields.email || '').trim().toLowerCase(),
    password,
    privacyConsentVersion: fields.privacyConsent === 'on' ? privacyNoticeVersion : '',
  };
}

export default function CustomerAuthForm({ mode, nextPath, referralCode = '' }: { mode: 'register' | 'login'; nextPath: string; referralCode?: string }) {
  const { t } = usePreferences();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState<Pending | null>(null);
  const [cooldown, setCooldown] = useState(0);
  const [showPassword, setShowPassword] = useState(false);
  const [emailError, setEmailError] = useState('');
  const form = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (mode !== 'login') return;
    try {
      const saved = readRememberedLogin(window.localStorage);
      const identifier = form.current?.elements.namedItem('identifier');
      const remember = form.current?.elements.namedItem('rememberAccount');
      if (identifier instanceof HTMLInputElement && !identifier.value) identifier.value = saved;
      if (remember instanceof HTMLInputElement) remember.checked = Boolean(saved);
    } catch { /* Storage can be disabled on shared or private devices. */ }
  }, [mode]);

  useEffect(() => {
    if (!cooldown) return;
    const timer = window.setTimeout(() => setCooldown(value => Math.max(value - 1, 0)), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  async function post(url: string, payload: unknown) {
    const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Không thể tiếp tục. Vui lòng thử lại.");
  }

  async function sendOtp(form: HTMLFormElement | null) {
    if (busy || cooldown > 0 || !form) return;
    const emailInput = form?.elements.namedItem('email');
    const emailValue = emailInput instanceof HTMLInputElement ? emailInput.value.trim() : '';
    if (!pending && (!(emailInput instanceof HTMLInputElement) || !emailInput.checkValidity() || emailValue.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailValue))) {
      setEmailError("Vui lòng nhập email hợp lệ, ví dụ ban@example.com.");
      if (emailInput instanceof HTMLInputElement) emailInput.focus();
      return;
    }
    const referralInput = form.elements.namedItem('referralCode');
    if (!pending && referralInput instanceof HTMLInputElement && !referralInput.reportValidity()) return;
    setBusy(true);
    setEmailError('');
    setMessage('');
    try {
      const email = emailValue.toLowerCase();
      const attribution = pending?.referralCode ?? (referralInput instanceof HTMLInputElement ? referralInput.value.trim().toUpperCase() : '');
      await post('/api/user/send-otp', { email, ...(attribution ? { referralCode: attribution } : {}) });
      setPending({ email, referralCode: attribution });
      setCooldown(60);
      setMessage('');
    } catch (error) { setMessage(error instanceof Error ? error.message : "Không thể gửi mã OTP."); }
    finally { setBusy(false); }
  }

  async function submitDetails(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setMessage('');
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    try {
      if (mode === 'login') {
        await post('/api/user/login', { identifier: String(fields.identifier || '').trim(), password: fields.password });
        try { saveRememberedLogin(window.localStorage, String(fields.identifier || ''), fields.rememberAccount === 'on'); } catch { /* Login does not depend on local storage. */ }
        window.location.assign(nextPath);
      } else {
        if (!pending) throw new Error("Hãy bấm “Gửi mã OTP” để nhận mã trước.");
        const code = String(fields.code || '').trim();
        if (!code) throw new Error("Vui lòng nhập mã OTP 6 chữ số.");
        const registration = readRegistrationData({ ...fields, email: pending.email });
        await post('/api/user/verify', { ...registration, passwordConfirmation: String(fields.passwordConfirmation || ''), code });
        window.location.assign(nextPath);
      }
    } catch (error) { setMessage(error instanceof Error ? error.message : "Có lỗi xảy ra."); }
    finally { setBusy(false); }
  }

  return <form ref={form} className="customer-auth-form" onSubmit={submitDetails}>
    {mode === 'register' && <label htmlFor="auth-name">{t("Họ và tên")}{" "}<input id="auth-name" name="name" type="text" placeholder={t("Nhập họ và tên")} autoComplete="name" minLength={2} maxLength={100} required />
    </label>}
    {mode === 'register' ? <label htmlFor="auth-email">{t("Địa chỉ email")}{" "}<span className="email-otp-row">
        <input id="auth-email" name="email" type="email" autoComplete="email" placeholder="ban@example.com" maxLength={254} required disabled={Boolean(pending)} aria-invalid={Boolean(emailError)} aria-describedby={emailError ? 'auth-email-error' : undefined} onChange={() => emailError && setEmailError('')} />
        <button type="button" className="email-otp-button" disabled={busy || cooldown > 0} onClick={event => void sendOtp(event.currentTarget.form)}>{cooldown ? `${t("Gửi lại sau")} ${cooldown}s` : pending ? t("Gửi lại mã OTP") : t("Gửi mã OTP")}</button>
      </span>
      {emailError && <small id="auth-email-error" className="field-error">{t(emailError)}</small>}
      {!pending && !emailError && <small className="field-hint">{t("Nhấn “Gửi mã OTP” để nhận mã xác minh qua email.")}</small>}
    </label> : <label htmlFor="auth-identifier">{t("Email hoặc số điện thoại")}{" "}<input id="auth-identifier" name="identifier" type="text" autoComplete="username" placeholder={t("Email hoặc số điện thoại đã đăng ký")} maxLength={254} required />
    </label>}
    {mode === 'register' && <div className="otp-field-group">
      <label htmlFor="verification-code">{t("Mã OTP xác minh email")}{" "}<OtpInput id="verification-code" aria-describedby={pending ? 'otp-help' : undefined} required={Boolean(pending)} disabled={!pending} autoFocus={Boolean(pending)} />
      </label>
      {pending && <div className="otp-field-meta">
        <small id="otp-help">{t("Mã đã gửi đến")}{" "}{pending.email}{t(". Bạn có thể dán mã trực tiếp từ email.")}</small>
        <div className="otp-actions">
          <button type="button" className="text-button" disabled={busy} onClick={() => { setPending(null); setCooldown(0); setMessage(''); }}>{t("Đổi email")}</button>
        </div>
      </div>}
    </div>}
    <label htmlFor="auth-password">{t("Mật khẩu")}{" "}<span className="password-field">
        <input id="auth-password" name="password" type={showPassword ? 'text' : 'password'} autoComplete={mode === 'register' ? 'new-password' : 'current-password'} minLength={mode === 'register' ? 10 : 1} maxLength={200} placeholder={mode === 'register' ? t("Tối thiểu 10 ký tự") : t("Nhập mật khẩu")} required />
        <button type="button" className="password-toggle" onClick={() => setShowPassword(!showPassword)} aria-label={showPassword ? t("Ẩn mật khẩu") : t("Hiện mật khẩu")} aria-pressed={showPassword}>{showPassword ? t("Ẩn") : t("Hiện")}</button>
      </span>
      {mode === 'register' && <small className="field-hint">{t("Tối thiểu 10 ký tự, gồm chữ hoa, chữ thường, số và ký tự đặc biệt.")}</small>}
    </label>
    {mode === 'login' && <label className="remember-login" htmlFor="auth-remember-account"><input id="auth-remember-account" name="rememberAccount" type="checkbox" onChange={event => { if (!event.currentTarget.checked) { try { saveRememberedLogin(window.localStorage, '', false); } catch { /* Storage is optional. */ } } }} /><span>{t('Ghi nhớ tài khoản')}</span></label>}
    {mode === 'register' && <label htmlFor="auth-password-confirmation">{t("Nhập lại mật khẩu")}{" "}<span className="password-field">
        <input id="auth-password-confirmation" name="passwordConfirmation" type={showPassword ? 'text' : 'password'} autoComplete="new-password" minLength={10} maxLength={200} placeholder={t("Nhập lại mật khẩu")} required />
      </span>
    </label>}
    {mode === 'register' && <label htmlFor="auth-referral-code">{t("Mã giới thiệu (nếu có)")}{" "}<input id="auth-referral-code" name="referralCode" type="text" defaultValue={referralCode} autoComplete="off" autoCapitalize="characters" spellCheck={false} minLength={12} maxLength={12} pattern="[A-Za-z0-9]{12}" title={t("Mã giới thiệu gồm 12 chữ cái hoặc chữ số.")} placeholder={t("Nhập mã giới thiệu")} disabled={Boolean(pending)} />
    </label>}
    {mode === 'register' && <label className="privacy-consent"><input name="privacyConsent" type="checkbox" required /><span>{t("Tôi đồng ý với")}{" "}<a href="/quyen-rieng-tu" target="_blank" rel="noopener noreferrer">{t("Chính sách quyền riêng tư")}</a>.</span></label>}
    <button className="primary-button auth-submit" disabled={busy}>{busy ? t("Đang xử lý...") : mode === 'register' ? t("Xác nhận đăng ký →") : t("Đăng nhập →")}</button>
    <p role="alert" aria-live="polite" className="form-message">{t(message)}</p>
  </form>;
}
