import { requireAdminPage } from '@/lib/auth/admin-page';
import AdminFrame from '../AdminFrame';
import ActivityManager from './ActivityManager';

export default async function AuditPage() {
  await requireAdminPage('audit.read');
  return <AdminFrame title="Nhật ký hoạt động" subtitle="Theo dõi người thực hiện, thao tác và thời gian từ các phân hệ vận hành."><ActivityManager /></AdminFrame>;
}
