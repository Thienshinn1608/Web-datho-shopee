'use client';
import {usePreferences} from '@/app/_components/layout/PreferencesProvider';
import { FormEvent, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { PaymentStatus, Status } from '@/lib/orders/requests';

export default function UpdateForm({ id, type, status, paymentStatus, internalNote, accountsText, shipmentManaged = false, deliveryBlockedReason }: { id: string; type: 'order' | 'account'; status: Status; paymentStatus: PaymentStatus; internalNote: string; accountsText?: string; shipmentManaged?: boolean; deliveryBlockedReason?: string }) {
  const {t}=usePreferences();
  const router = useRouter();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage('');
    const fields = new FormData(event.currentTarget);
    try {
      const response = await fetch(`/api/admin/requests/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: fields.get('status'), internalNote: fields.get('internalNote'), paymentStatus: fields.get('paymentStatus') || paymentStatus, ...(type === 'account' && !deliveryBlockedReason ? { accountsText: fields.get('accountsText') } : {}) }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setMessage("Đã lưu thay đổi.");
      router.refresh();
    } catch (reason) { setMessage(reason instanceof Error ? reason.message : t("Không thể lưu.")); }
    finally { setBusy(false); }
  }
  return <form onSubmit={submit} className="admin-form">
    {deliveryBlockedReason && <p className="admin-payment-note" role="status">{t(deliveryBlockedReason)} {t("Bạn vẫn có thể lưu ghi chú nội bộ.")}</p>}
    {paymentStatus !== 'not_required' && <label>{t("Thanh toán")}<select name="paymentStatus" defaultValue={paymentStatus} disabled={Boolean(deliveryBlockedReason)}><option value="pending">{t("Chờ xác nhận")}</option><option value="confirmed">{t("Đã nhận tiền")}</option></select><small>{t("SePay sẽ tự chuyển sang “Đã nhận tiền” khi webhook hợp lệ. Chỉ cập nhật tay sau khi đối soát giao dịch.")}</small></label>}
    <label>{t("Trạng thái xử lý")}<select name="status" defaultValue={status} disabled={shipmentManaged || Boolean(deliveryBlockedReason)}><option value="new">{t("Mới")}</option><option value="processing">{t("Đang xử lý")}</option><option value="completed">{t("Hoàn tất")}</option><option value="cancelled">{t("Đã hủy")}</option></select>{shipmentManaged && !deliveryBlockedReason && <small>{t("Trạng thái đơn được cập nhật theo mục Vận chuyển bên dưới.")}</small>}</label>
    {(shipmentManaged || deliveryBlockedReason) && <input type="hidden" name="status" value={status} />}
    {type === 'account' && !deliveryBlockedReason && <label>{t("Tài khoản giao cho khách")}<textarea name="accountsText" rows={5} maxLength={10000} defaultValue={accountsText} placeholder={t("email@example.com | mật khẩu\nemail2@example.com | mật khẩu")} /><small>{t("Mỗi dòng một tài khoản. Khách chỉ xem được khi trạng thái là “Hoàn tất”.")}</small></label>}
    <label>{t("Ghi chú nội bộ")}<textarea name="internalNote" rows={5} maxLength={2000} defaultValue={internalNote} placeholder={t("Ghi lại thông tin cần theo dõi...")} /></label>
    <button className="primary-button" disabled={busy}>{busy ? t("Đang lưu...") : t("Lưu thay đổi")}</button>
    <p role="status" className="admin-save-message">{t(message)}</p>
  </form>;
}
