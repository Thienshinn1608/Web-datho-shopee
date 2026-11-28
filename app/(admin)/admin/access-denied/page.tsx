import { redirect } from 'next/navigation';
import { getAdminPagePrincipal } from '@/lib/auth/admin-page';
import { adminLandingPath } from '@/lib/auth/admin-access';
import AdminFrame from '../AdminFrame';
import Link from 'next/link';
import { TranslatedText } from '@/app/_components/layout/PreferencesProvider';

export default async function AccessDeniedPage() {
  const principal = await getAdminPagePrincipal();
  if (!principal) redirect('/admin/login');
  const landing = adminLandingPath(principal);
  return <AdminFrame title="Không có quyền truy cập" subtitle="Tài khoản hiện tại chưa được cấp quyền cho khu vực này."><section className="admin-panel admin-detail-card"><h2><TranslatedText>Liên hệ quản trị viên</TranslatedText></h2><p><TranslatedText>Quản trị viên gốc có thể kiểm tra vai trò và cấp các quyền phù hợp với công việc của bạn. Khi quyền thay đổi, hãy đăng nhập lại để tạo phiên mới.</TranslatedText></p>{landing !== '/admin/access-denied' && <Link href={landing}><TranslatedText>Về khu vực được cấp quyền →</TranslatedText></Link>}</section></AdminFrame>;
}
