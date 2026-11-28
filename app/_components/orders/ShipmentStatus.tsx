'use client';
import {usePreferences} from '@/app/_components/layout/PreferencesProvider';
export type ShipmentSummary = {
  requestId: string;
  status: 'preparing' | 'shipped' | 'delivered' | 'returned';
  carrier: string;
  trackingNumber: string;
  version: number;
  updatedAt: string;
  events: { status: 'preparing' | 'shipped' | 'delivered' | 'returned'; createdAt: string }[];
};

export const shipmentLabels = {
  preparing: 'Đang chuẩn bị hàng',
  shipped: 'Đã giao đơn vị vận chuyển',
  delivered: 'Đã giao đến khách',
  returned: 'Đã hoàn về',
};

export default function ShipmentStatus({ shipment }: { shipment: ShipmentSummary }) {
  const {t,locale}=usePreferences();
  return <div className="shipment-summary">
    <strong>{t(shipmentLabels[shipment.status])}</strong>
    <dl>
      <div><dt>{t("Đơn vị vận chuyển")}</dt><dd>{shipment.carrier || t('Chưa cập nhật')}</dd></div>
      <div><dt>{t("Mã vận đơn")}</dt><dd>{shipment.trackingNumber || t('Chưa cập nhật')}</dd></div>
    </dl>
    <p>{t("Trạng thái do quản trị viên cập nhật sau khi đối soát với đơn vị vận chuyển.")}</p>
    <ol aria-label={t("Lịch sử vận chuyển")} className="shipment-timeline">
      {shipment.events.map((event, index) => <li key={`${event.createdAt}-${index}`}>
        <span>{t(shipmentLabels[event.status])}</span>
        <time dateTime={event.createdAt}>{new Date(event.createdAt).toLocaleString(locale==='en'?'en-US':'vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}</time>
      </li>)}
    </ol>
  </div>;
}
