'use client';
import {usePreferences} from '@/app/_components/layout/PreferencesProvider';
import { FormEvent, useState } from 'react';
import { commerceApi, dateTime, errorMessage } from './client';

export type LegacyReconciliation = { voucher: string; heldCount: number; candidates: { id: string; createdAt: string; status: string; paymentStatus: string }[] };
export default function AdminLegacyReconciliation({ reconciliations, onRefresh, canWrite = false }: { reconciliations: LegacyReconciliation[]; onRefresh: () => Promise<unknown>; canWrite?:boolean }) {
  const {t}=usePreferences();
  const [busy, setBusy] = useState(false); const [message, setMessage] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>, voucher: string) {
    event.preventDefault(); if (busy || !canWrite) return;
    const form = event.currentTarget; const data = new FormData(form); setBusy(true); setMessage('');
    try { await commerceApi('/api/admin/commerce', { method: 'POST', body: JSON.stringify({ action: 'reconcile_legacy_voucher', voucher, requestIds: data.getAll('requestIds'), reason: data.get('reason') }) }); setMessage("Đã đối chiếu khoản giữ kho cũ và ghi nhật ký."); await onRefresh(); }
    catch (cause) { setMessage(errorMessage(cause)); } finally { setBusy(false); }
  }
  if (!canWrite || !reconciliations.length) return null;
  return <section className="commerce-panel" id="doi-chieu-kho-cu"><span className="eyebrow">{t("ĐỐI CHIẾU MIGRATION")}</span><h2>{t("Kho cũ chưa xác định yêu cầu giữ chỗ")}</h2><p className="commerce-notice">{t("Dữ liệu cũ chỉ ghi tổng số giữ chỗ. Hệ thống không tự đoán chủ sở hữu và vẫn giữ phần kho này để tránh bán vượt tồn. Admin phải chọn rõ các yêu cầu còn cần giữ; phần giữ chỗ không được gán sẽ được giải phóng sau khi xác nhận.")}</p>{message && <p role="status" className="commerce-notice">{t(message)}</p>}{reconciliations.map(item => <form className="admin-operation-card commerce-form" key={item.voucher} onSubmit={event => void submit(event, item.voucher)}><h3 className="span-all">{t("Voucher")}{item.voucher} · {item.heldCount} {t("đơn vị đang cách ly")}</h3><fieldset className="span-all legacy-candidates"><legend>{t("Chọn đúng yêu cầu tiếp tục giữ hàng (tối đa")}{item.heldCount})</legend>{item.candidates.length ? item.candidates.map(candidate => <label className="commerce-consent" key={candidate.id}><input type="checkbox" name="requestIds" value={candidate.id} disabled={busy || !['new', 'processing'].includes(candidate.status)} /><span><strong>{candidate.id}</strong><br />{dateTime(candidate.createdAt)} · {candidate.status} · {candidate.paymentStatus}</span></label>) : <p>{t("Không có yêu cầu có thể gán. Xác nhận sẽ giải phóng toàn bộ phần giữ không còn chủ sở hữu.")}</p>}</fieldset><label className="span-all">{t("Lý do và bằng chứng đối chiếu")}<textarea name="reason" rows={3} minLength={8} maxLength={2000} required disabled={busy} placeholder={t("Ghi căn cứ xác nhận các yêu cầu được giữ và phần giữ chỗ được giải phóng.")} /></label><button type="submit" className="commerce-button" disabled={busy}>{busy ? t("Đang đối chiếu…") : t("Xác nhận gán & giải phóng phần còn lại")}</button></form>)}</section>;
}
