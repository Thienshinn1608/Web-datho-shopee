import { requireAdminPage } from '@/lib/auth/admin-page';
import { hasAdminPermission } from '@/lib/auth/admin-principal';
import AdminFrame from '../AdminFrame';
import CustomerManager from './CustomerManager';

export default async function CustomersPage() {
  const principal = await requireAdminPage('customers.read');
  return <AdminFrame title="Quản lý tài khoản khách hàng" subtitle="Quản lý thông tin khách hàng, lịch sử mua hàng và thuê bao tại một nơi."><CustomerManager canWrite={hasAdminPermission(principal, 'customers.write')} canReadCommerce={hasAdminPermission(principal, 'commerce.read')} canReadSupport={hasAdminPermission(principal, 'support.read')} /></AdminFrame>;
}
