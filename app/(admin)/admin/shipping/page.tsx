import { requireAdminPage } from '@/lib/auth/admin-page';
import { hasAdminPermission } from '@/lib/auth/admin-principal';
import AdminFrame from '../AdminFrame';
import CarrierManager from './CarrierManager';

export default async function ShippingPage() {
  const principal = await requireAdminPage('carriers.read');
  return <AdminFrame title="Quản lý nhà vận chuyển" subtitle="Quản lý đối tác và cấu hình đường dẫn tra cứu vận đơn thủ công."><CarrierManager canWrite={hasAdminPermission(principal, 'carriers.write')} /></AdminFrame>;
}
