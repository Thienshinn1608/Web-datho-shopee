import { requireAdminPage } from '@/lib/auth/admin-page';
import { getStore } from '@/lib/storage/runtime';
import AdminFrame from '../AdminFrame';
import InventoryManager from '../InventoryManager';

export default async function ShopeeVouchersPage() {
  await requireAdminPage('inventory.write');
  const vouchers = await getStore().getVoucherInventory();
  return <AdminFrame title="Quản lý mã voucher đơn đặt hộ" subtitle="Cập nhật số lượng voucher Shopee, theo dõi mã khả dụng và số lượng đang giữ chỗ cho đơn hàng.">
    <InventoryManager vouchers={vouchers} accounts={[]} mode="vouchers" canWrite />
  </AdminFrame>;
}
