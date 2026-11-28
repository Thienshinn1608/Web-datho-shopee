import { redirect } from 'next/navigation';
import { requireAdminPage } from '@/lib/auth/admin-page';
import AdminFrame from './AdminFrame';
import AdminReports from './AdminReports';
import AdminLegacyRedirect from './AdminLegacyRedirect';

export default async function AdminPage({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}) {
  const query=await searchParams;
  if(['type','status','payment','page'].some(key=>typeof query[key]==='string')) {const params=new URLSearchParams();for(const key of ['type','status','payment','page'])if(typeof query[key]==='string')params.set(key,query[key] as string);redirect('/admin/requests?'+params);}
  const principal=await requireAdminPage('dashboard.read');
  return <AdminFrame title="Tổng quan hệ thống" subtitle="Theo dõi doanh thu, đơn hàng, kho tài khoản và hoạt động của ThienStore."><AdminLegacyRedirect/><AdminReports overview permissions={principal.permissions} isBootstrap={principal.isBootstrap}/></AdminFrame>;
}
