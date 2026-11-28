import {localizeMetadata} from '@/lib/i18n/server';
import { requireAdminPage } from '@/lib/auth/admin-page';
import AdminFrame from '../AdminFrame';
import PaymentManager from './PaymentManager';

export async function generateMetadata() {
  return localizeMetadata({ title: 'Thanh toán & đối soát | ThienStore Admin' });
}

export default async function PaymentsPage() {
  await requireAdminPage(['commerce.read', 'requests.read']);
  return <AdminFrame title="Thanh toán & đối soát" subtitle="Tra cứu tiền đã nhận, khoản hoàn đã ghi nhận và đơn đang chờ thanh toán."><PaymentManager /></AdminFrame>;
}
