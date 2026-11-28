import { requireAdminPage } from '@/lib/auth/admin-page';
import AdminFrame from '../AdminFrame';
import BackupManager from './BackupManager';

export default async function BackupsPage() {
  await requireAdminPage();
  return <AdminFrame title="Sao lưu & Khôi phục" subtitle="Tạo, kiểm tra bản sao lưu PostgreSQL và phục hồi có kiểm soát khi cần thiết."><BackupManager /></AdminFrame>;
}
