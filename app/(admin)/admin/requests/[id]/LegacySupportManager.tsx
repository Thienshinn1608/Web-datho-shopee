'use client';


import { usePreferences } from '@/app/_components/layout/PreferencesProvider';
import { FormEvent, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { LegacySupportClaim } from '@/lib/orders/support';
import type { RequestRecord } from '@/lib/orders/requests';
import { commerceApi, dateTime, errorMessage, money, useCommerceData } from '@/app/_components/commerce/client';
import { legacySupportStatus } from '@/app/_components/orders/LegacySupport';
import { legacyRefundPayload } from './legacy-refund-state';
import refundStyles from '@/app/_components/commerce/AdminRefundForm.module.css';

type Mutation = { action: 'resolve' | 'reject' | 'approve_refund' | 'record_refund'; claimId: string; expectedVersion: number; note?: string; amount?: number; reference?: string };
type Mutate = (body: Mutation) => Promise<boolean>;

function ReviewForm({ claim, feeAmount, remainingFee, completed, busy, mutate }: { claim: LegacySupportClaim; feeAmount: number; remainingFee: number; completed: boolean; busy: boolean; mutate: Mutate }) {
  const { t } = usePreferences();
  const [action, setAction] = useState<'resolve' | 'reject' | 'approve_refund'>(claim.kind === 'warranty' ? 'resolve' : 'reject');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    await mutate({ action, claimId: claim.id, expectedVersion: claim.version, note: String(fields.get('note') || ''), ...(action === 'approve_refund' ? { amount: completed ? Number(fields.get('amount')) : feeAmount } : {}) });
  }
  return <form className="commerce-form legacy-support-review-form" onSubmit={submit}>
    <label>{t("Kết quả xem xét")}<select name="action" value={action} onChange={event => setAction(event.target.value as typeof action)} disabled={busy}>{claim.kind === 'warranty' && <option value="resolve">{t("Đã xử lý bảo hành")}</option>}<option value="reject">{t("Từ chối có phản hồi")}</option>{claim.kind === 'refund' && <option value="approve_refund">{t("Duyệt hoàn phí dịch vụ")}</option>}</select></label>
    {action === 'approve_refund' && <><label>{t("Phí dịch vụ được duyệt hoàn (VND)")}<input name="amount" type="number" min={1} max={completed ? remainingFee : feeAmount} step={1} required defaultValue={completed ? remainingFee : feeAmount} readOnly={!completed} disabled={busy} /></label><p className="legacy-support-note span-all">{completed ? t("Yêu cầu đã hoàn tất có thể được xem xét hoàn một phần phí dịch vụ còn lại.") : t("Yêu cầu chưa hoàn tất phải được duyệt hoàn toàn bộ phí dịch vụ.")} {t("Đây là bước phê duyệt; chưa ghi nhận tiền đã hoàn.")}</p></>}
    <label className="span-all">{t("Phản hồi cho khách")}<textarea name="note" required minLength={3} maxLength={2000} rows={3} disabled={busy} /></label>
    <button type="submit" className="commerce-button" disabled={busy}>{t("Lưu kết quả xem xét")}</button>
  </form>;
}

function RefundForm({ claim, busy, mutate }: { claim: LegacySupportClaim; busy: boolean; mutate: Mutate }) {
  const { t, locale } = usePreferences();
  const [amount, setAmount] = useState(String(claim.approvedAmount - claim.refundedAmount)), [reference, setReference] = useState(''), [acknowledged, setAcknowledged] = useState(false), [error, setError] = useState('');
  const [reviewed, setReviewed] = useState<ReturnType<typeof legacyRefundPayload> | null>(null);
  const dialog = useRef<HTMLDialogElement>(null), submitting = useRef(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || submitting.current) return;
    try { setReviewed(legacyRefundPayload(claim.id, claim.version, amount, claim.approvedAmount - claim.refundedAmount, reference, acknowledged)); setError(''); dialog.current?.showModal(); }
    catch (cause) { setError(errorMessage(cause)); }
  }
  async function confirm() {
    if (busy || submitting.current || !reviewed) return;
    try {
      const current = legacyRefundPayload(claim.id, claim.version, amount, claim.approvedAmount - claim.refundedAmount, reference, acknowledged);
      if (JSON.stringify(current) !== JSON.stringify(reviewed)) throw new Error(t("Thông tin đã thay đổi. Vui lòng kiểm tra và xác nhận lại."));
      submitting.current = true;
      if (await mutate(current)) { dialog.current?.close(); setAcknowledged(false); }
      else { dialog.current?.close(); setError("Chưa xác định ghi nhận thành công. Kiểm tra lịch sử và giữ nguyên mã tham chiếu khi thử lại cùng khoản hoàn."); }
    } catch (cause) { dialog.current?.close(); setError(errorMessage(cause)); } finally { submitting.current = false; }
  }
  return <><form className="commerce-form legacy-support-refund-form" onSubmit={submit}>
    <p className="commerce-notice span-all">{t("Chỉ ghi nhận khoản phí đã hoàn thành công qua kênh bên ngoài. Website không thực hiện chuyển tiền. Ghi nhận hoàn phí sẽ thu hồi quyền xem thông tin tài khoản đã cấp.")}</p>
    <label>{t("Mã tham chiếu hoàn phí")}<input name="reference" autoComplete="off" value={reference} onChange={event => { setReference(event.target.value); setAcknowledged(false); }} required minLength={3} maxLength={128} disabled={busy} /></label>
    <label>{t("Phí dịch vụ thực hoàn (VND)")}<input name="amount" inputMode="numeric" pattern="[1-9][0-9]*" value={amount} onChange={event => { setAmount(event.target.value); setAcknowledged(false); }} required disabled={busy} /></label>
    <label className={refundStyles.confirm}><input type="checkbox" required checked={acknowledged} onChange={event => setAcknowledged(event.target.checked)} disabled={busy} /><span>{t("Tôi đã hoàn tiền bên ngoài, kiểm tra số tiền và mã tham chiếu với chứng từ thực tế.")}</span></label>
    {error && <p className={refundStyles.error} role="alert">{t(error)}</p>}
    <button type="submit" className="commerce-button" disabled={busy || !acknowledged}>{t("Kiểm tra & ghi nhận hoàn phí")}</button>
  </form><dialog ref={dialog} className={refundStyles.dialog} aria-labelledby={'legacy-refund-' + claim.id} onCancel={event => { if (busy || submitting.current) event.preventDefault(); }}><h3 id={'legacy-refund-' + claim.id}>{t("Xác nhận ghi nhận hoàn phí")}</h3><p>{t("Thao tác chỉ cập nhật sổ đối soát, không chuyển tiền ngân hàng. Quyền xem tài khoản đã cấp sẽ bị thu hồi.")}</p>{reviewed && <dl><div><dt>{t("Phí đã hoàn ngoài hệ thống")}</dt><dd>{money(reviewed.amount, locale)}</dd></div><div><dt>{t("Mã tham chiếu")}</dt><dd>{reviewed.reference}</dd></div></dl>}<div className={refundStyles.actions}><button type="button" className="commerce-button secondary" disabled={busy} onClick={() => dialog.current?.close()}>{t("Quay lại kiểm tra")}</button><button type="button" className="commerce-button" disabled={busy || !reviewed} onClick={() => void confirm()}>{busy ? t("Đang ghi nhận…") : t("Xác nhận ghi nhận")}</button></div></dialog></>;
}

export default function LegacySupportManager({ requestId, feeAmount, status, initialClaims }: { requestId: string; feeAmount: number; status: RequestRecord['status']; initialClaims: LegacySupportClaim[] }) {
  const { t, locale } = usePreferences();
  const router = useRouter();
  const { data, error, loading, refresh } = useCommerceData<{ claims: LegacySupportClaim[] }>('/api/admin/requests/' + encodeURIComponent(requestId) + '/support');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  const pending = useRef(false);
  const claims = data?.claims || initialClaims;
  const remainingFee = Math.max(0, feeAmount - claims.reduce((total, claim) => total + claim.refundedAmount, 0));
  async function mutate(body: Mutation) {
    if (pending.current) return false;
    pending.current = true; setBusy(true); setMessage(''); setFailed(false);
    try {
      await commerceApi('/api/admin/requests/' + encodeURIComponent(requestId) + '/support', { method: 'PATCH', body: JSON.stringify(body) });
      setMessage("Đã lưu kết quả hỗ trợ.");
      await refresh();
      router.refresh();
      return true;
    } catch (cause) { setFailed(true); setMessage(errorMessage(cause)); await refresh(); return false; }
    finally { pending.current = false; setBusy(false); }
  }
  return <div className="legacy-support-manager" data-request-id={requestId}>
    <p className="legacy-support-note">{t("Chỉ xem xét phí dịch vụ")}{" "}{money(feeAmount, locale)} {t("của website; không ghi nhận giá hàng mua trên Shopee. Duyệt hoàn phí chưa có nghĩa tiền đã được hoàn.")}</p>
    {loading && <p role="status">{t("Đang tải hỗ trợ…")}</p>}
    {error && <p className="commerce-notice error" role="alert">{t(error)} <button type="button" className="commerce-text-button" onClick={() => void refresh()}>{t("Thử lại")}</button></p>}
    {message && <p className={'commerce-notice' + (failed ? ' error' : '')} role={failed ? 'alert' : 'status'}>{t(message)}</p>}
    {!claims.length && <p className="legacy-support-note">{t("Khách chưa gửi đề nghị hỗ trợ cho yêu cầu này.")}</p>}
    <div className="legacy-support-history">{claims.map(claim => <article className="legacy-support-claim" key={claim.id} data-claim-id={claim.id}>
      <div className="legacy-support-claim-heading"><h3>{claim.kind === 'warranty' ? t("Đề nghị bảo hành") : t("Đề nghị hoàn phí dịch vụ")}</h3><span className="commerce-tag">{t(legacySupportStatus[claim.status])}</span></div>
      <p className="legacy-support-id">{t("Mã hỗ trợ:")}{" "}{claim.id}</p><p>{claim.reason}</p>
      {claim.note && <p><strong>{t("Phản hồi:")}</strong> {claim.note}</p>}
      {claim.kind === 'refund' && <p>{t("Đã duyệt:")}{" "}<strong>{money(claim.approvedAmount, locale)}</strong> {t("· Đã ghi nhận thực hoàn:")}{" "}<strong>{money(claim.refundedAmount, locale)}</strong></p>}
      <small>{t("Cập nhật:")}{" "}{dateTime(claim.updatedAt, locale)} {t("· Phiên bản")}{" "}{claim.version}</small>
      {claim.status === 'open' && <ReviewForm claim={claim} feeAmount={feeAmount} remainingFee={remainingFee} completed={status === 'completed'} busy={busy} mutate={mutate} />}
      {claim.status === 'refund_approved' && <RefundForm key={claim.version} claim={claim} busy={busy} mutate={mutate} />}
    </article>)}</div>
  </div>;
}
