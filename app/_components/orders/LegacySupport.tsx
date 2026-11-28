'use client';

import { usePreferences } from '@/app/_components/layout/PreferencesProvider';

import { FormEvent, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { LegacySupportClaim } from '@/lib/orders/support';
import type { RequestRecord } from '@/lib/orders/requests';
import { commerceApi, dateTime, errorMessage, money, useCommerceData } from '@/app/_components/commerce/client';

export const legacySupportStatus: Record<LegacySupportClaim['status'], string> = {
  open: 'Đang xem xét', resolved: 'Đã xử lý', rejected: 'Đã từ chối',
  refund_approved: 'Đã duyệt hoàn phí', refunded: 'Đã ghi nhận hoàn phí',
};

type Props = { requestId: string; paid: boolean; feeAmount: number; type: RequestRecord['type']; warranty: boolean; status: RequestRecord['status']; initialClaims: LegacySupportClaim[] };

export default function LegacySupport({ requestId, paid, feeAmount, type, warranty, status, initialClaims }: Props) {
  const { t, locale } = usePreferences();
  const router = useRouter();
  const { data, error, loading, refresh } = useCommerceData<{ claims: LegacySupportClaim[] }>('/api/requests/' + encodeURIComponent(requestId) + '/support');
  const [kind, setKind] = useState<'warranty' | 'refund'>('refund');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  const pending = useRef(false);
  const claims = data?.claims || initialClaims;
  const active = claims.some(claim => claim.status === 'open' || claim.status === 'refund_approved');
  const refundedAmount = claims.reduce((total, claim) => total + claim.refundedAmount, 0);
  const canRefund = paid && feeAmount > refundedAmount;
  const canWarranty = paid && type === 'order' && warranty && status === 'completed' && refundedAmount === 0;
  const selectedKind = canWarranty && (!canRefund || kind === 'warranty') ? 'warranty' : 'refund';

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || active || (!canRefund && !canWarranty)) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    pending.current = true; setBusy(true); setMessage(''); setFailed(false);
    try {
      await commerceApi('/api/requests/' + encodeURIComponent(requestId) + '/support', { method: 'POST', body: JSON.stringify({ kind: selectedKind, reason: fields.get('reason') }) });
      form.reset();
      setMessage("Đã gửi đề nghị xem xét. Theo dõi phản hồi và số tiền thực hoàn trong mục này.");
      await refresh();
      router.refresh();
    } catch (cause) { setFailed(true); setMessage(errorMessage(cause)); await refresh(); }
    finally { pending.current = false; setBusy(false); }
  }

  return <section className="legacy-support" aria-label={t("Hỗ trợ yêu cầu cũ")} data-request-id={requestId}>
    <h4>{t("Hỗ trợ & hoàn phí dịch vụ")}</h4>
    <p className="legacy-support-note">{t("Đề nghị được quản trị viên xem xét theo yêu cầu đã gửi. Hoàn phí chỉ áp dụng cho phí dịch vụ")}{' '}{money(feeAmount, locale)}{t(", không phải giá hàng mua trên Shopee. Gửi đề nghị không tự tạo quyền bảo hành hoặc chuyển tiền.")}</p>
    {loading && <p role="status">{t("Đang cập nhật yêu cầu hỗ trợ…")}</p>}
    {error && <p className="commerce-notice error" role="alert">{t(error)} <button type="button" className="commerce-text-button" onClick={() => void refresh()}>{t("Thử lại")}</button></p>}
    {message && <p className={'commerce-notice' + (failed ? ' error' : '')} role={failed ? 'alert' : 'status'}>{t(message)}</p>}
    <>
      {active && <p className="commerce-notice" role="status">{t("Yêu cầu đang được xem xét hoặc chờ đối soát hoàn phí. Hãy theo dõi kết quả trước khi gửi đề nghị mới.")}</p>}
      {refundedAmount > 0 && <p className="commerce-notice">{t("Đã ghi nhận hoàn phí:")}{' '}<strong>{money(refundedAmount, locale)}</strong>{t(". Quyền xem thông tin tài khoản được cấp trên website bị thu hồi sau khi ghi nhận hoàn phí.")}</p>}
      {!active && (canRefund || canWarranty) && <form className="commerce-form legacy-support-form" onSubmit={submit}>
        <label>{t("Loại đề nghị")}<select name="kind" value={selectedKind} onChange={event => setKind(event.target.value as 'warranty' | 'refund')} disabled={busy}>{canRefund && <option value="refund">{t("Đề nghị xem xét hoàn phí dịch vụ")}</option>}{canWarranty && <option value="warranty">{t("Đề nghị xem xét bảo hành đặt hộ")}</option>}</select></label>
        <label className="span-all">{t("Nội dung cần xem xét")}<textarea name="reason" required minLength={8} maxLength={2000} rows={3} disabled={busy} placeholder={t("Mô tả vấn đề và thời điểm xảy ra. Không gửi mật khẩu hoặc mã OTP ngân hàng.")} /></label>
        <button type="submit" className="commerce-button" disabled={busy}>{busy ? t("Đang gửi…") : t("Gửi đề nghị xem xét")}</button>
      </form>}
      {!active && !canRefund && !canWarranty && <p className="legacy-support-note">{t("Chưa có đề nghị mới phù hợp với trạng thái thanh toán và dịch vụ của yêu cầu này. Liên hệ quản trị viên và cung cấp mã yêu cầu để được kiểm tra.")}</p>}
      <div className="legacy-support-history">{claims.map(claim => <article className="legacy-support-claim" key={claim.id} data-claim-id={claim.id}>
        <div className="legacy-support-claim-heading"><strong>{claim.kind === 'warranty' ? t("Đề nghị bảo hành") : t("Đề nghị hoàn phí dịch vụ")}</strong><span className="commerce-tag">{t(legacySupportStatus[claim.status])}</span></div>
        <p>{claim.reason}</p>{claim.note && <p><strong>{t("Phản hồi:")}</strong> {claim.note}</p>}
        {claim.kind === 'refund' && <p>{t("Đã duyệt:")}{' '}<strong>{money(claim.approvedAmount, locale)}</strong> {t("· Đã ghi nhận thực hoàn:")}{' '}<strong>{money(claim.refundedAmount, locale)}</strong></p>}
        {claim.status === 'refund_approved' && <p className="legacy-support-note">{t("Khoản phí đã được duyệt để hoàn và đang chờ đối soát giao dịch bên ngoài. Website không thực hiện lệnh chuyển tiền.")}</p>}
        <small>{t("Cập nhật:")}{' '}{dateTime(claim.updatedAt, locale)}</small>
      </article>)}</div>
    </>
  </section>;
}
