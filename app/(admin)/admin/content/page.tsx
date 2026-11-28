import { requireAdminPage } from '@/lib/auth/admin-page';
import { hasAdminPermission } from '@/lib/auth/admin-principal';
import AdminFrame from '../AdminFrame';
import ContentManager from './ContentManager';

export default async function ContentPage() {
  const principal = await requireAdminPage('content.read');
  return <AdminFrame title="Quản lý nội dung" subtitle="Biên tập banner, hướng dẫn, FAQ, chính sách và thông báo."><ContentManager canWrite={hasAdminPermission(principal,'content.write')} /></AdminFrame>;
}
