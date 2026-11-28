import {requireAdminPage} from '@/lib/auth/admin-page';
import {hasAdminPermission} from '@/lib/auth/admin-principal';
import {getStore} from '@/lib/storage/runtime';
import AdminFrame from '../AdminFrame';
import InventoryManager from '../InventoryManager';
import AdminCommerce from '@/app/_components/commerce/AdminCommerce';
import LegacyInventoryQuarantine from './LegacyInventoryQuarantine';
import CommerceText from '@/app/_components/commerce/CommerceText';
import styles from './page.module.css';

export default async function InventoryPage() {
  const principal = await requireAdminPage('inventory.write');
  const store = getStore();
  const [accounts, quarantines] = await Promise.all([store.getAccountInventory(), store.getLegacyCredentialQuarantines()]);
  return <AdminFrame title="Kho chi tiết" subtitle="Theo dõi tồn kho theo sản phẩm. Kho tài khoản dùng cho đơn Shopee được quản lý riêng bên dưới.">
    {hasAdminPermission(principal, 'commerce.read') && <AdminCommerce mode="inventory" permissions={principal.permissions} />}
    <details className={styles.shopeeStock}>
      <summary><CommerceText>Kho tài khoản dành cho đơn Shopee</CommerceText></summary>
      <p><CommerceText>Chỉ dùng cho gói tài khoản đặt sẵn trong đơn Shopee. Không cộng vào tồn kho sản phẩm ở trên.</CommerceText></p>
      <InventoryManager canWrite vouchers={[]} accounts={accounts} mode="accounts" />
    </details>
    <LegacyInventoryQuarantine entries={quarantines} />
  </AdminFrame>;
}
