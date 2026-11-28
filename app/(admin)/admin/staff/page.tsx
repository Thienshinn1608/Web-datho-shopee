import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { readSession, sessionCookie } from '@/lib/auth/auth';
import AdminFrame from '../AdminFrame';
import StaffManager from './StaffManager';

export default async function StaffPage() {
  if (!readSession((await cookies()).get(sessionCookie)?.value)) redirect('/admin/login');
  return <AdminFrame title="Tài khoản & phân quyền" subtitle="Quản lý tài khoản nội bộ, vai trò và quyền truy cập các chức năng trong hệ thống."><StaffManager /></AdminFrame>;
}
