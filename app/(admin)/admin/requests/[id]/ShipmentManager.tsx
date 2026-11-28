'use client';
import {usePreferences} from '@/app/_components/layout/PreferencesProvider';

import { FormEvent, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import ShipmentStatus, { shipmentLabels, type ShipmentSummary } from '@/app/_components/orders/ShipmentStatus';

const transitions: Record<ShipmentSummary['status'], ShipmentSummary['status'][]> = {
  preparing: ['preparing', 'shipped'],
  shipped: ['shipped', 'delivered', 'returned'],
  delivered: ['delivered', 'returned'],
  returned: ['returned'],
};

export default function ShipmentManager({ id, shipment, blockedReason, refundTerminalOnly = false }: { id: string; shipment: ShipmentSummary | null; blockedReason?: string; refundTerminalOnly?: boolean }) {
  const {t}=usePreferences();
  const router = useRouter();
  const [current, setCurrent] = useState(shipment);
  const [status, setStatus] = useState<ShipmentSummary['status']>(shipment?.status ?? 'preparing');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  const pending = useRef(false);
  const availableStatuses = (current ? transitions[current.status] : ['preparing'] as const).filter(value => !refundTerminalOnly || value === 'delivered' || value === 'returned');
  const selectedStatus = availableStatuses.includes(status) ? status : availableStatuses[0] || status;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const fields = new FormData(event.currentTarget);
    pending.current = true;
    setBusy(true);
    setMessage('');
    setFailed(false);
    try {
      const response = await fetch(`/api/admin/requests/${id}/shipment`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: selectedStatus, carrier: fields.get('carrier'), trackingNumber: fields.get('trackingNumber'), expectedVersion: current?.version ?? 0 }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || t("Không thể lưu vận chuyển."));
      setCurrent(data.shipment);
      setStatus(data.shipment.status);
      setMessage("Đã lưu thông tin vận chuyển.");
      router.refresh();
    } catch (error) {
      setFailed(true);
      setMessage(error instanceof Error ? error.message : t("Không thể lưu vận chuyển."));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return <>
    {current && <ShipmentStatus shipment={current} />}
    {blockedReason ? <p className="admin-payment-note">{t(blockedReason)}</p> : current?.status === 'returned' ? <p className="admin-payment-note">{t("Đơn đã hoàn về. Lịch sử vận chuyển được lưu để đối soát.")}</p> : <form className="admin-shipment-form" onSubmit={submit}>
      {refundTerminalOnly && <p className="admin-payment-note">{t("Đơn đã có khoản hoàn được duyệt hoặc ghi nhận. Chỉ ghi nhận thực tế đã giao đến khách hoặc hoàn về cho kiện hàng đã gửi; không tạo lượt gửi hàng mới.")}</p>}
      <label>{t("Trạng thái vận chuyển")}<select name="shipmentStatus" value={selectedStatus} onChange={event => setStatus(event.target.value as ShipmentSummary['status'])} disabled={busy}>
        {availableStatuses.map(value => <option key={value} value={value}>{t(shipmentLabels[value])}</option>)}
      </select></label>
      <label>{t("Đơn vị vận chuyển")}<input name="carrier" maxLength={80} defaultValue={current?.carrier ?? ''} required={selectedStatus !== 'preparing'} disabled={busy} placeholder={t("Tên đơn vị vận chuyển")} /></label>
      <label>{t("Mã vận đơn")}<input name="trackingNumber" maxLength={120} pattern={'[A-Za-z0-9_\\-]+'} title={t("Chỉ dùng chữ cái không dấu, chữ số, dấu gạch ngang hoặc gạch dưới.")} defaultValue={current?.trackingNumber ?? ''} required={selectedStatus !== 'preparing'} disabled={busy} placeholder={t("Mã được đơn vị vận chuyển cấp")} /></label>
      <small>{t("Chỉ đánh dấu đã gửi hoặc đã giao sau khi kiểm tra thực tế. Website chưa tự đồng bộ với đơn vị vận chuyển.")}</small>
      <button className="primary-button" disabled={busy}>{busy ? t("Đang lưu...") : t("Lưu vận chuyển")}</button>
      <p role={failed ? 'alert' : 'status'} className={failed ? 'admin-save-message shipment-error' : 'admin-save-message'}>{t(message)}</p>
      {failed && <button type="button" className="secondary-button" onClick={() => router.refresh()}>{t("Tải lại thông tin vận chuyển")}</button>}
    </form>}
  </>;
}
