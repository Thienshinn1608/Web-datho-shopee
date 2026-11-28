'use client';


import { usePreferences } from '@/app/_components/layout/PreferencesProvider';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import type { CommerceClaim } from '@/lib/commerce/types';
import { errorMessage, money } from './client';
import { parseRefundQuote, refundAmount, refundRecordPayload, type RefundQuote } from './refund-form-state';
import styles from './AdminRefundForm.module.css';

class RefundRequestError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

async function refundRequest(body: unknown, signal?: AbortSignal) {
  const response = await fetch('/api/admin/commerce', { method: 'POST', cache: 'no-store', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new RefundRequestError(typeof data.error === 'string' ? data.error : 'Không thể xử lý hoàn tiền. Vui lòng thử lại.', response.status);
  return data;
}

type RecordPayload = ReturnType<typeof refundRecordPayload>;
type Props = { claim: CommerceClaim; busy: boolean; onBusyChange: (busy: boolean) => void; onRefresh: () => Promise<unknown>; onMessage: (message: string) => void };

export default function AdminRefundForm({ claim, busy, onBusyChange, onRefresh, onMessage }: Props) {
  const { t, locale } = usePreferences();
  const router = useRouter();
  const remaining = claim.approvedAmount - claim.refundedAmount;
  const [rawAmount, setRawAmount] = useState(String(remaining));
  const [reference, setReference] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ key: string; quote: RefundQuote | null; error: string }>({ key: '', quote: null, error: '' });
  const [message, setMessage] = useState('');
  const [reviewed, setReviewed] = useState<RecordPayload | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const sending = useRef(false);
  const titleId = useId();
  const amount = refundAmount(rawAmount, remaining);
  const quoteKey = JSON.stringify([claim.id, claim.approvedAmount, claim.refundedAmount, amount, revision]);
  const quote = result.key === quoteKey ? result.quote : null;
  const quoteError = result.key === quoteKey ? result.error : '';
  const loading = amount !== null && result.key !== quoteKey;

  useEffect(() => {
    if (amount === null) return;
    const controller = new AbortController();
    let active = true;
    const timer = window.setTimeout(() => {
      void refundRequest({ action: 'quote_refund', claimId: claim.id, amount }, controller.signal)
        .then(data => { if (active) setResult({ key: quoteKey, quote: parseRefundQuote(data.quote, amount), error: '' }); })
        .catch(cause => { if (active) { if (cause instanceof RefundRequestError && cause.status === 401) router.push('/admin/login'); setResult({ key: quoteKey, quote: null, error: errorMessage(cause) }); } });
    }, 180);
    return () => { active = false; controller.abort(); window.clearTimeout(timer); };
  }, [amount, claim.id, quoteKey, router]);

  function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || sending.current) return;
    try {
      const payload = refundRecordPayload(claim.id, amount, quote, reference, acknowledged);
      setMessage(''); setReviewed(payload); dialog.current?.showModal();
    } catch (cause) { setMessage(errorMessage(cause)); }
  }

  async function confirm() {
    if (busy || sending.current || !reviewed) return;
    let payload: RecordPayload;
    try {
      payload = refundRecordPayload(claim.id, amount, quote, reference, acknowledged);
      if (JSON.stringify(payload) !== JSON.stringify(reviewed)) throw new Error(t("Thông tin đã thay đổi. Vui lòng kiểm tra và xác nhận lại."));
    } catch (cause) { dialog.current?.close(); setMessage(errorMessage(cause)); return; }
    sending.current = true; onBusyChange(true); setMessage('');
    try {
      await refundRequest(payload);
      dialog.current?.close(); setAcknowledged(false);
      onMessage(t("Đã ghi nhận hoàn tiền theo đúng phân bổ. Vui lòng kiểm tra lịch sử đối soát."));
      await onRefresh();
    } catch (cause) {
      dialog.current?.close();
      if (cause instanceof RefundRequestError && cause.status === 401) router.push('/admin/login');
      if (cause instanceof RefundRequestError && cause.status === 409) {
        setAcknowledged(false); setRevision(value => value + 1);
        setMessage(errorMessage(cause) + t(" Dữ liệu có thể đã thay đổi; hãy kiểm tra lịch sử và lấy lại báo giá trước khi xác nhận."));
        await onRefresh();
      } else {
        setMessage(errorMessage(cause) + t(" Nếu chưa rõ kết quả, giữ nguyên mã tham chiếu và làm mới lịch sử trước khi thử lại để tránh ghi nhận trùng."));
      }
    } finally { sending.current = false; onBusyChange(false); }
  }

  return <>
    <form className={styles.form} onSubmit={review}>
      <div className={styles.notice}>{t("Hệ thống tính khoản hoàn từ nguồn thanh toán ban đầu. Phần số dư được cộng khi ghi nhận; phần ngoài hệ thống cần được chuyển và đối soát trước. Thao tác này không gửi lệnh chuyển khoản.")}</div>
      <label>{t("Số tiền cần hoàn (VND)")}<input value={rawAmount} onChange={event => { setRawAmount(event.target.value); setAcknowledged(false); setMessage(''); }} inputMode="numeric" pattern="[1-9][0-9]*" required disabled={busy} aria-invalid={amount === null} /><small>{t("Còn có thể hoàn:")}{" "}{money(Math.max(0, remaining), locale)}</small></label>
      <label>{t("Mã tham chiếu duy nhất")}<input value={reference} onChange={event => { setReference(event.target.value); setAcknowledged(false); setMessage(''); }} minLength={3} maxLength={128} autoComplete="off" required disabled={busy} /><small>{t("Dùng mã giao dịch đã đối soát hoặc mã đối soát nội bộ cho khoản chỉ hoàn số dư. Giữ nguyên mã khi thử lại cùng khoản hoàn.")}</small></label>
      {amount === null && <p className={styles.error} role="alert">{t("Nhập số tiền nguyên dương, không vượt khoản được duyệt còn lại.")}</p>}
      {loading && <p className={styles.full} role="status">{t("Đang lấy phân bổ hoàn tiền từ hệ thống…")}</p>}
      {quoteError && <div className={styles.error} role="alert">{t(quoteError)}<button type="button" className={styles.retry} onClick={() => { setAcknowledged(false); setRevision(value => value + 1); }} disabled={busy || loading}>{t("Lấy lại báo giá")}</button></div>}
      {quote && <>
        <div className={styles.split} aria-live="polite"><div><span>{t("Hệ thống hoàn về số dư")}</span><strong>{money(quote.walletAmount, locale)}</strong></div><div><span>{t("Đã hoàn ngoài hệ thống")}</span><strong>{money(quote.externalAmount, locale)}</strong></div></div>
        <label className={styles.confirm}><input type="checkbox" checked={acknowledged} onChange={event => setAcknowledged(event.target.checked)} disabled={busy} required /><span>{quote.externalAmount > 0 ? <>{t("Tôi đã đối soát khoản hoàn ngoài hệ thống")}<strong>{money(quote.externalAmount, locale)}</strong> {t("và đồng ý ghi nhận hoàn về số dư")}<strong>{money(quote.walletAmount, locale)}</strong>.</> : <>{t("Tôi xác nhận hoàn")}<strong>{money(quote.walletAmount, locale)}</strong> {t("về số dư; khoản này không yêu cầu chuyển tiền bên ngoài.")}</>}</span></label>
      </>}
      {message && <p className={styles.error} role="alert">{t(message)}</p>}
      <button type="submit" className="commerce-button" disabled={busy || !quote || !acknowledged || !reference.trim()}>{t("Kiểm tra & ghi nhận hoàn tiền")}</button>
    </form>
    <dialog className={styles.dialog} ref={dialog} aria-labelledby={titleId} onCancel={event => { if (sending.current) event.preventDefault(); }} onClose={() => setReviewed(null)}>
      <h3 id={titleId}>{t("Xác nhận ghi nhận hoàn tiền")}</h3><p>{t("Kiểm tra thông tin cuối cùng trước khi cập nhật sổ đối soát.")}</p>
      {reviewed && <dl><div><dt>{t("Tổng khoản hoàn")}</dt><dd>{money(reviewed.amount, locale)}</dd></div><div><dt>{t("Hệ thống hoàn về số dư")}</dt><dd>{money(reviewed.walletAmount, locale)}</dd></div><div><dt>{t("Đã hoàn ngoài hệ thống")}</dt><dd>{money(reviewed.externalAmount, locale)}</dd></div><div><dt>{t("Mã tham chiếu")}</dt><dd>{reviewed.reference}</dd></div></dl>}
      <p className={styles.dialogNote}>{t("Chỉ xác nhận khi phần hoàn ngoài hệ thống đã hoàn tất. Mã tham chiếu này dùng để đối soát và ngăn ghi nhận lại cùng giao dịch.")}</p>
      <div className={styles.actions}><button type="button" className="commerce-button secondary" disabled={busy} onClick={() => dialog.current?.close()}>{t("Quay lại kiểm tra")}</button><button type="button" className="commerce-button" disabled={busy || !reviewed} onClick={() => void confirm()}>{busy ? t("Đang ghi nhận…") : t("Xác nhận ghi nhận")}</button></div>
    </dialog>
  </>;
}
