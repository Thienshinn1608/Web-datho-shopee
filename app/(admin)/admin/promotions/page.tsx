import { requireAdminPage } from '@/lib/auth/admin-page';
import { hasAdminPermission } from '@/lib/auth/admin-principal';
import AdminFrame from '../AdminFrame';
import PromotionManager from './PromotionManager';

export default async function PromotionsPage() {
  const principal = await requireAdminPage('promotions.read');
  return <AdminFrame title="Voucher & khuyến mãi" subtitle="Quản lý mã ưu đãi, phạm vi áp dụng và hạn mức sử dụng."><PromotionManager canWrite={hasAdminPermission(principal, 'promotions.write')} canReadProducts={hasAdminPermission(principal, 'commerce.read')} /></AdminFrame>;
}
