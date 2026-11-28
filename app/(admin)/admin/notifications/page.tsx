import {localizeMetadata} from '@/lib/i18n/server';
import { requireAdminPage } from '@/lib/auth/admin-page';
import { hasAdminPermission } from '@/lib/auth/admin-principal';
import AdminFrame from '../AdminFrame';
import NotificationManager from './NotificationManager';
export async function generateMetadata() {
  return localizeMetadata({title:'Thông báo hệ thống | ThienStore Admin'});
}
export default async function NotificationsPage() {const principal=await requireAdminPage('notifications.read');return <AdminFrame title="Thông báo hệ thống" subtitle="Soạn, xác nhận và theo dõi thông báo trong tài khoản khách hàng."><NotificationManager canWrite={hasAdminPermission(principal,'notifications.write')}/></AdminFrame>;}
