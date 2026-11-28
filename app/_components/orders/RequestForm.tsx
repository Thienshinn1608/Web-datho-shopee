'use client';

import { usePreferences } from '@/app/_components/layout/PreferencesProvider';
import { commerceText } from '@/app/_components/commerce/commerce-text';

import { FormEvent, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { accountPlans, orderFee, parseRequest, type VoucherDefinition } from '@/lib/orders/requests';
import { privacyNoticeVersion } from '@/lib/privacy/privacy';
import { canResetRequestAttempt, createRequestAttempt, restoreRequestAttempt, type RequestAttempt, type RequestAttemptFailure } from './request-attempt-state';
import styles from './RequestForm.module.css';

type Payment = { amount: number; transferCode: string; qrUrl: string; bankName: string; accountNumber: string; accountName: string; provider?: 'SePay' | 'VietQR' };
type Receipt = { id: string; payment: Payment | null; paymentStatus: 'pending' | 'confirmed' | 'not_required' };
type User = { id: string; name: string; phone: string | null; email: string };
type VoucherInventory = VoucherDefinition & { tracked: boolean; availableCount: number | null };
type AccountInventory = { value: string; managed: boolean; availableCount: number };
const noStoredAttempt = () => '';
function subscribeStorage(callback: () => void) { window.addEventListener('storage', callback); return () => window.removeEventListener('storage', callback); }

export default function RequestForm({ type, user, voucherInventory = [], accountInventory = [] }: { type: 'order' | 'account'; user: User; voucherInventory?: VoucherInventory[]; accountInventory?: AccountInventory[] }) {
  const { t, locale } = usePreferences();
  const numberLocale = locale === 'en' ? 'en-US' : 'vi-VN';
  const router = useRouter();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [requestedVoucher, setVoucher] = useState(voucherInventory.find(item => !item.tracked || (item.availableCount ?? 0) > 0)?.voucher ?? '');
  const voucher=voucherInventory.some(item=>item.voucher===requestedVoucher)?requestedVoucher:voucherInventory.find(item=>!item.tracked||(item.availableCount??0)>0)?.voucher??'';
  const [accountPlan, setAccountPlan] = useState<string>(accountInventory.find(item => item.managed && item.availableCount > 0)?.value ?? accountPlans[0].value);
  const [warranty, setWarranty] = useState(false);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [requestedAccountQuantity, setAccountQuantity] = useState(1);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [currentAttempt, setAttempt] = useState<RequestAttempt | null>(null);
  const [attemptFailure, setAttemptFailure] = useState<RequestAttemptFailure | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);
  const confirmButtonRef = useRef<HTMLButtonElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const dialogTriggerRef = useRef<HTMLElement | null>(null);
  const inFlight = useRef(false);
  const allowSubmitRef = useRef(false);
  const storageKey = `request-idempotency:${type}`;
  const snapshot = useSyncExternalStore(subscribeStorage, () => { try { return JSON.stringify({ raw: sessionStorage.getItem(storageKey) }); } catch { return 'unavailable'; } }, noStoredAttempt);
  const saved = snapshot && snapshot !== 'unavailable' ? restoreRequestAttempt((JSON.parse(snapshot) as { raw: string | null }).raw, type, user.id) : null;
  const storageReady = Boolean(snapshot);
  const storageError = snapshot === 'unavailable' ? t("Trình duyệt không cho phép lưu phiên yêu cầu. Vui lòng cho phép bộ nhớ phiên rồi tải lại trang.") : saved?.status === 'invalid' ? t("Không đọc được lần gửi trước. Kiểm tra đơn hàng và liên hệ hỗ trợ trước khi tạo yêu cầu mới.") : '';
  const attempt = currentAttempt ?? (saved?.status === 'valid' ? saved.attempt : null);
  const frozenPayload = attempt ? JSON.parse(attempt.body) as Record<string, unknown> : null;
  const canEditAttempt = Boolean(attempt && canResetRequestAttempt(attempt, attemptFailure));
  const selectedVoucherStock = voucherInventory.find(item => item.voucher === voucher);
  const selectedAccountStock = accountInventory.find(item => item.value === accountPlan);
  const selectedAccountPlan = accountPlans.find(item => item.value === accountPlan) ?? accountPlans[0];
  const maxAccountQuantity = Math.min(20, selectedAccountStock?.availableCount || 1);
  const accountQuantity = Math.min(Math.max(requestedAccountQuantity, 1), maxAccountQuantity);
  const accountTotal = selectedAccountPlan.fee * accountQuantity;
  const hasAvailableVoucher = voucherInventory.some(item => !item.tracked || (item.availableCount ?? 0) > 0);
  const hasAvailableAccount = accountInventory.some(item => item.managed && item.availableCount > 0);

  useEffect(() => {
    if (!confirmOpen) return;
    const returnFocus = dialogTriggerRef.current ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    const dialog = dialogRef.current;
    confirmButtonRef.current?.focus();
    const containFocus = (event: FocusEvent) => { if (event.target instanceof Node && !dialog?.contains(event.target)) confirmButtonRef.current?.focus(); };
    const keyboard = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); setConfirmOpen(false); return; }
      if (event.key !== 'Tab' || !dialog) return;
      const controls = [...dialog.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]')];
      const first = controls[0], last = controls[controls.length - 1];
      if (!first || !last) { event.preventDefault(); dialog.focus(); return; }
      if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('focusin', containFocus);
    window.addEventListener('keydown', keyboard);
    return () => { document.removeEventListener('focusin', containFocus); window.removeEventListener('keydown', keyboard); if (returnFocus?.isConnected) returnFocus.focus(); };
  }, [confirmOpen]);

  useEffect(() => {
    if (!receipt?.payment || receipt.paymentStatus === 'confirmed') return;
    let active = true;
    const checkPayment = async () => {
      try {
        const response = await fetch(`/api/requests/${encodeURIComponent(receipt.id)}`, { cache: 'no-store' });
        if (!active || !response.ok) return;
        const result = await response.json() as { paymentStatus?: Receipt['paymentStatus'] };
        if (result.paymentStatus === 'confirmed') setReceipt(current => current ? { ...current, paymentStatus: 'confirmed' } : current);
      } catch { /* The receipt remains usable while the next poll retries. */ }
    };
    const timer = window.setInterval(checkPayment, 4000);
    return () => { active = false; window.clearInterval(timer); };
  }, [receipt?.id, receipt?.payment, receipt?.paymentStatus]);

  function forgetPendingKey() {
    sessionStorage.removeItem(storageKey);
    setAttempt(null); setAttemptFailure(null);
  }

  function confirmAccountPayment() {
    const form = formRef.current;
    if (!form) return;
    const fields = form.querySelector('fieldset');
    // Inert fields protect the open dialog; remove inert synchronously before
    // validation/requestSubmit so native validity can focus an invalid field.
    if (fields) fields.inert = false;
    if (!form.reportValidity()) { setConfirmOpen(false); return; }
    allowSubmitRef.current = true;
    setConfirmOpen(false);
    form.requestSubmit();
  }

  function openAccountConfirm() {
    if (formRef.current?.reportValidity()) { dialogTriggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; setConfirmOpen(true); }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || attempt || !storageReady || storageError) return;
    if (type === 'order' && !hasAvailableVoucher) { setMessage("Hiện chưa có voucher sẵn sàng. Vui lòng quay lại sau."); return; }
    if (type === 'account' && !hasAvailableAccount) { setMessage("Hiện chưa có tài khoản sẵn sàng để mua."); return; }
    if (type === 'account' && !allowSubmitRef.current) { openAccountConfirm(); return; }
    allowSubmitRef.current = false;
    const data = Object.fromEntries(new FormData(event.currentTarget));
    const payload = {
      ...data, type, quantity: Number(data.quantity),
      warranty: type === 'order' && warranty,
      privacyConsentVersion: data.privacyConsent ? privacyNoticeVersion : '',
    };
    try {
      const validated = parseRequest(payload,voucherInventory);
      const pending = createRequestAttempt(crypto.randomUUID(), type, user.id, { ...validated, privacyConsentVersion: payload.privacyConsentVersion });
      sessionStorage.setItem(storageKey, JSON.stringify(pending));
      setAttempt(pending);
      await sendAttempt(pending);
    } catch (error) { setMessage(error instanceof Error ? error.message : t("Có lỗi xảy ra.")); }
  }

  async function sendAttempt(pending: RequestAttempt) {
    if (busy || inFlight.current) return;
    inFlight.current = true;
    setBusy(true); setMessage(''); setAttemptFailure(null);
    try {
      const stored = restoreRequestAttempt(sessionStorage.getItem(storageKey), type, user.id);
      if (stored.status !== 'valid' || stored.attempt.key !== pending.key || stored.attempt.body !== pending.body) throw new Error('Phiên yêu cầu đã thay đổi. Vui lòng tải lại trang để kiểm tra.');
      const response = await fetch('/api/requests', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': pending.key },
        body: pending.body,
      });
      const result = await response.json();
      if (response.status === 401) {
        router.replace(`/dang-nhap?next=${encodeURIComponent(type === 'order' ? '/dat-ho' : '/tai-khoan-moi')}`);
        return;
      }
      if (!response.ok) {
        const failureMessage = typeof result?.error === 'string' ? result.error : t("Không thể gửi yêu cầu.");
        setAttemptFailure({ key: pending.key, status: response.status, message: failureMessage });
        throw new Error(failureMessage);
      }
      if (typeof result?.id !== 'string' || !result.id) throw new Error('Chưa xác nhận được kết quả gửi. Giữ nguyên yêu cầu và thử lại để kiểm tra đúng đơn.');
      forgetPendingKey();
      setReceipt({ id: result.id, payment: result.payment, paymentStatus: result.paymentStatus || (result.payment ? 'pending' : 'not_required') });
    } catch (error) { setMessage(error instanceof Error ? error.message : t("Có lỗi xảy ra.")); }
    finally { inFlight.current = false; setBusy(false); }
  }

  function editRejectedRequest() {
    if (busy || !attempt || !canResetRequestAttempt(attempt, attemptFailure)) return;
    try {
      const stored = restoreRequestAttempt(sessionStorage.getItem(storageKey), type, user.id);
      if (stored.status !== 'valid' || stored.attempt.key !== attempt.key) throw new Error('Phiên yêu cầu đã thay đổi. Vui lòng tải lại trang để kiểm tra.');
      const payload = JSON.parse(attempt.body) as Record<string, unknown>;
      for (const control of Array.from(formRef.current?.elements ?? [])) {
        if (!(control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement || control instanceof HTMLSelectElement) || !control.name || !(control.name in payload)) continue;
        if (control instanceof HTMLInputElement && control.type === 'checkbox') control.checked = Boolean(payload[control.name]);
        else if (control instanceof HTMLInputElement && control.type === 'radio') control.checked = control.value === payload[control.name];
        else control.value = String(payload[control.name] ?? '');
      }
      if (typeof payload.voucher === 'string') setVoucher(payload.voucher);
      if (typeof payload.accountPlan === 'string') setAccountPlan(payload.accountPlan);
      setWarranty(payload.warranty === true); setAccountQuantity(Number(payload.quantity) || 1);
      forgetPendingKey();
      setMessage("Đã mở lại biểu mẫu sau khi máy chủ từ chối giữ kho. Kiểm tra lựa chọn trước khi gửi yêu cầu mới.");
      router.refresh();
    } catch (error) { setMessage(error instanceof Error ? error.message : t("Có lỗi xảy ra.")); }
  }

  if (receipt) return <div className="receipt" role="status">
    <span className="receipt-icon" aria-hidden="true">✓</span>
    <h3>{t("Đã nhận yêu cầu của bạn!")}</h3>
    <p>{t("Mã yêu cầu:")}{' '}<strong>{receipt.id}</strong></p>
    <p>{t("Truy cập")}{' '}<Link href="/khach-hang">{t("tài khoản của tôi")}</Link> {t("để theo dõi tiến độ.")}</p>
    {receipt.payment ? <>
      <div className={`payment-status ${receipt.paymentStatus === 'confirmed' ? 'is-confirmed' : ''}`} role="status">
        <strong>{receipt.paymentStatus === 'confirmed' ? t("Đã nhận thanh toán") : t("Đang chờ thanh toán")}</strong>
        <span>{receipt.paymentStatus === 'confirmed' ? t("Admin đã nhận thông báo tự động từ SePay.") : t("Sau khi chuyển khoản, hệ thống sẽ tự kiểm tra và báo về admin.")}</span>
      </div>
      <p>{t("Quét mã")}{' '}{receipt.payment.provider === 'SePay' ? 'SePay' : 'VietQR'} {t("để chuyển")}{' '}<strong>{type === 'account' ? t("phí mua tài khoản") : t("phí đặt hộ")}</strong>{t(". Trạng thái sẽ tự cập nhật sau khi tiền vào.")}</p>
      <div className="payment-card">
        <Image unoptimized src={receipt.payment.qrUrl} alt={commerceText(t, "VietQR chuyển {0} đồng cho yêu cầu {1}", receipt.payment.amount.toLocaleString(numberLocale), receipt.id)} width={280} height={330} />
        <div className="payment-details">
          <span>{t("SỐ TIỀN CẦN CHUYỂN")}</span><strong className="payment-amount">{receipt.payment.amount.toLocaleString(numberLocale)}{t("đ")}</strong>
          <span>{t("NỘI DUNG CHUYỂN KHOẢN")}</span><strong>{receipt.payment.transferCode}</strong>
          <span>{t("NGƯỜI NHẬN")}</span><strong>{receipt.payment.accountName} · {receipt.payment.bankName}</strong>
          <span>{t("SỐ TÀI KHOẢN")}</span><strong>{receipt.payment.accountNumber}</strong>
          <small>{t("Kiểm tra đúng người nhận, số tiền và nội dung chuyển khoản. SePay sẽ gửi thông báo về admin sau khi nhận đúng giao dịch.")}</small>
        </div>
      </div>
    </> : <p>{t("Chúng tôi sẽ liên hệ để báo giá tài khoản và xác nhận thông tin với bạn.")}</p>}
    <button className="secondary-button" type="button" onClick={() => { forgetPendingKey(); setReceipt(null); setConfirmOpen(false); setVoucher('40'); setAccountPlan(accountPlans[0].value); setAccountQuantity(1); setWarranty(false); }}>{t("Tạo yêu cầu khác")}</button>
  </div>;

  return <form ref={formRef} onSubmit={submit} className="request-form">
    {storageError && <div className={styles.pending} role="alert"><p>{storageError}</p><Link href="/don-hang">{t("Kiểm tra đơn hàng")}</Link>{' · '}<Link href="/ho-tro">{t("Yêu cầu hỗ trợ")}</Link></div>}
    {attempt && <section className={styles.pending} aria-labelledby="request-pending-title"><h3 id="request-pending-title">{canEditAttempt ? t("Yêu cầu chưa được tạo do không giữ được kho") : t("Có lần gửi yêu cầu cần kiểm tra lại")}</h3><p>{canEditAttempt ? t("Máy chủ đã từ chối giữ kho cho lần gửi này. Bạn có thể chỉnh lựa chọn rồi gửi lại.") : t("Nội dung và mã chống tạo trùng được giữ nguyên. Thử lại sẽ kiểm tra đúng lần gửi trước, kể cả khi bạn vừa tải lại trang.")}</p><dl><div><dt>{t("Loại yêu cầu")}</dt><dd>{type === 'order' ? t("Đặt hộ Shopee") : t("Mua tài khoản")}</dd></div><div><dt>{t("Số lượng")}</dt><dd>{String(frozenPayload?.quantity ?? '')}</dd></div>{type === 'order' ? <><div><dt>{t("Link sản phẩm Shopee")}</dt><dd>{String(frozenPayload?.productUrl ?? '')}</dd></div><div><dt>{t("Địa chỉ nhận hàng")}</dt><dd>{String(frozenPayload?.address ?? '')}</dd></div></> : <div><dt>{t("Gói đã chọn")}</dt><dd>{accountPlans.find(plan => plan.value === frozenPayload?.accountPlan)?.label ?? String(frozenPayload?.accountPlan ?? '')}</dd></div>}</dl><div className={styles.pendingActions}><button type="button" disabled={busy} onClick={() => void sendAttempt(attempt)}>{busy ? t("Đang gửi yêu cầu...") : t("Thử lại yêu cầu đang gửi")}</button>{canEditAttempt && <button type="button" disabled={busy} onClick={editRejectedRequest}>{t("Chỉnh lại yêu cầu")}</button>}<Link href="/don-hang">{t("Kiểm tra đơn hàng")}</Link></div></section>}
    <fieldset className={styles.fields} hidden={Boolean(attempt)} disabled={busy || Boolean(attempt) || !storageReady || Boolean(storageError)} inert={confirmOpen}>
    {type === 'order' && <div className="form-section">
      <h3>{t("01 / Thông tin sản phẩm")}</h3>
      <label>{t("Link sản phẩm Shopee")}<input name="productUrl" type="url" placeholder={t("https://shopee.vn/...")} autoComplete="url" required /></label>
      <label>{t("Chi tiết sản phẩm")}<textarea name="productDetails" maxLength={500} rows={2} placeholder={t("Màu sắc, kích cỡ, phân loại sản phẩm...")} /></label>
      <div className="form-fields-row">
        <label>{t("Voucher mong muốn")}<select name="voucher" value={voucher} onChange={event => setVoucher(event.target.value)} required>{voucherInventory.map(stock => { const v=stock.voucher; const unavailable = Boolean(stock?.tracked && (stock.availableCount ?? 0) === 0); return <option key={v} value={v} disabled={unavailable}>{t("Voucher")}{' '}{v}{stock?.tracked ? commerceText(t, " · còn {0} mã", stock.availableCount) : ''}</option>; })}</select></label>
        <label>{t("Số sản phẩm trong đơn")}<input name="quantity" type="number" min="1" max="20" defaultValue="1" required /></label>
      </div>
    </div>}
    {type === 'order' && <div className="form-section order-service-fee">
      <h3>{t("02 / Phí dịch vụ")}</h3>
      <div className="fee-box">
        <span>{t("Phí đặt hộ")}{' '}<strong>{orderFee(voucher, false,voucherInventory)?.toLocaleString(numberLocale)}{t("đ")}</strong></span>
        <label className="warranty-choice"><input type="checkbox" name="warranty" checked={warranty} onChange={event => setWarranty(event.target.checked)} /> {t("Thêm bảo hành (+5.000đ)")}</label>
        <span className="fee-total">{t("Tổng phí dịch vụ")}{' '}<strong>{orderFee(voucher, warranty,voucherInventory)?.toLocaleString(numberLocale)}{t("đ")}</strong></span>
        <small>{selectedVoucherStock?.tracked ? commerceText(t, "Kho hiện còn {0} mã voucher này.", selectedVoucherStock.availableCount) : t("Tiền hàng thanh toán khi nhận.")}</small>
      </div>
    </div>}
    {type === 'account' && <div className="form-section"><h3>{t("01 / Chọn gói tài khoản")}</h3><div className="account-plan-grid">{accountPlans.map(plan => { const stock = accountInventory.find(item => item.value === plan.value); const available = Boolean(stock?.managed && stock.availableCount > 0); return <label className={`account-plan-option${accountPlan === plan.value ? ' selected' : ''}${!available ? ' is-unavailable' : ''}`} key={plan.value}><input type="radio" name="accountPlan" value={plan.value} checked={accountPlan === plan.value} onChange={() => { setAccountPlan(plan.value); setAccountQuantity(1); }} disabled={!available} /><span><strong>{plan.label}</strong><small>{available ? commerceText(t, "Còn {0} tài khoản · Giao sau khi thanh toán", stock?.availableCount) : t("Hiện chưa có tài khoản sẵn sàng")}</small></span><b>{plan.fee.toLocaleString(numberLocale)}{t("đ")}</b></label>; })}</div>{!hasAvailableAccount && <p className="inventory-empty-note">{t("Kho tài khoản đang chờ admin cập nhật. Khi có tài khoản, gói sẽ tự xuất hiện để bạn thanh toán.")}</p>}<label>{t("Số tài khoản cần mua")}<input name="quantity" type="number" min="1" max={maxAccountQuantity} value={accountQuantity} onChange={event => setAccountQuantity(Math.min(maxAccountQuantity, Math.max(1, Number(event.target.value) || 1)))} disabled={!hasAvailableAccount} required /></label><p className="account-safe-note">{t("Bạn chỉ cần thanh toán; tài khoản sẽ được giao tự động trong lịch sử tài khoản sau khi hệ thống nhận đủ tiền.")}</p></div>}
    {type === 'account' && <div className="account-checkout-bar" aria-live="polite"><div><span className="eyebrow">{t("TỔNG THANH TOÁN")}</span><strong>{accountTotal.toLocaleString(numberLocale)}{t("đ")}</strong><small>{accountQuantity} {t("tài khoản ·")}{' '}{selectedAccountPlan.label}</small></div><button type="button" className="request-submit" disabled={busy || !hasAvailableAccount} onClick={openAccountConfirm}>{t("Thanh toán")}{' '}<span aria-hidden="true">→</span></button></div>}
    {type === 'order' && <div className="form-section">
      <h3>{t("03 / Thông tin nhận hàng")}</h3>
      <div className="form-fields-row">
        <label>{t("Họ và tên")}<input name="name" maxLength={100} autoComplete="name" defaultValue={user.name} readOnly required /></label>
        <label>{t("Số điện thoại nhận hàng")}<input name="phone" type="tel" maxLength={30} autoComplete="tel" defaultValue={user.phone || ''} readOnly={Boolean(user.phone)} placeholder={t("09xxxxxxxx")} required /></label>
      </div>
      <label>{t("Email để xác nhận")}<input name="email" type="email" autoComplete="email" defaultValue={user.email} readOnly={Boolean(user.email)} required /></label>
      {type === 'order' && <label>{t("Địa chỉ nhận hàng")}<textarea name="address" maxLength={300} rows={2} autoComplete="street-address" placeholder={t("Số nhà, đường, phường/xã, tỉnh/thành phố")} required /></label>}
      <label>{t("Ghi chú (tùy chọn)")}<textarea name="note" maxLength={1000} rows={3} placeholder={t("Thông tin bạn muốn chúng tôi lưu ý")} /></label>
    </div>}
    <label className="privacy-consent"><input name="privacyConsent" type="checkbox" required /><span>{t("Tôi đồng ý với")}{' '}<Link href="/quyen-rieng-tu" target="_blank" rel="noopener noreferrer">{t("Chính sách quyền riêng tư")}</Link> {t("để xử lý yêu cầu này.")}</span></label>
    {type === 'order' && <button type="submit" disabled={busy || !hasAvailableVoucher} className="request-submit">{busy ? t("Đang gửi yêu cầu...") : t("Gửi đơn & nhận mã thanh toán →")}</button>}
    </fieldset>
    <p role="alert" aria-live="polite" className="form-message">{t(message)}</p>
    {confirmOpen && type === 'account' && <div className="checkout-modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setConfirmOpen(false); }}><div ref={dialogRef} tabIndex={-1} className="checkout-modal" role="dialog" aria-modal="true" aria-labelledby="checkout-modal-title"><div className="checkout-modal-head"><div><span className="eyebrow">{t("XÁC NHẬN THANH TOÁN")}</span><h3 id="checkout-modal-title">{t("Kiểm tra đơn mua tài khoản")}</h3></div><button type="button" className="checkout-modal-close" onClick={() => setConfirmOpen(false)} aria-label={t("Đóng popup")}>{t("×")}</button></div><div className="checkout-modal-summary"><span><small>{t("Gói đã chọn")}</small><strong>{selectedAccountPlan.label}</strong></span><span><small>{t("Số lượng")}</small><strong>{accountQuantity} {t("tài khoản")}</strong></span><span><small>{t("Tổng cần chuyển")}</small><strong>{accountTotal.toLocaleString(numberLocale)}{t("đ")}</strong></span></div><p className="checkout-modal-note">{t("Sau khi thanh toán đúng số tiền, hệ thống sẽ tự giao tài khoản vào trang “Tài khoản của tôi”.")}</p><div className="checkout-modal-actions"><button type="button" className="secondary-button" onClick={() => setConfirmOpen(false)}>{t("Quay lại")}</button><button ref={confirmButtonRef} type="button" className="request-submit" onClick={confirmAccountPayment}>{t("Xác nhận & tiếp tục thanh toán")}</button></div></div></div>}
  </form>;
}
