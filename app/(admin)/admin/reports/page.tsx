import {requireAdminPage} from '@/lib/auth/admin-page';
import AdminFrame from '../AdminFrame';
import AdminReports from '../AdminReports';
export default async function ReportsPage(){const principal=await requireAdminPage('dashboard.read');return <AdminFrame title="Doanh thu & Báo cáo" subtitle="Đối chiếu dòng tiền đã ghi nhận, đơn hàng và hoạt động dịch vụ theo khoảng ngày."><AdminReports permissions={principal.permissions} isBootstrap={principal.isBootstrap}/></AdminFrame>;}
