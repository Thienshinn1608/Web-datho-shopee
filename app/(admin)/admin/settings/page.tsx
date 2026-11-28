import { requireAdminPage } from '@/lib/auth/admin-page';
import { hasAdminPermission } from '@/lib/auth/admin-principal';
import { getStore } from '@/lib/storage/runtime';
import AdminFrame from '../AdminFrame';
import SettingsManager from './SettingsManager';

export default async function SettingsPage() {
  const principal = await requireAdminPage('settings.read');
  const initial = await getStore().settings.readSettings();
  return <AdminFrame title="Cài đặt hệ thống" subtitle="Thông tin công khai và các kênh liên hệ đã được cấu hình."><SettingsManager initial={initial} canWrite={hasAdminPermission(principal, 'settings.write')} /></AdminFrame>;
}
