import {requireAdminPage} from '@/lib/auth/admin-page';
import AdminFrame from '../AdminFrame';
import AdminCommerce from '@/app/_components/commerce/AdminCommerce';
export default async function SubscriptionsPage({searchParams}:{searchParams:Promise<{customer?:string}>}){const query=await searchParams;const principal=await requireAdminPage('commerce.read');return <AdminFrame title="Theo dõi thời hạn tài khoản" subtitle="Theo dõi thời hạn và trạng thái tài khoản từ các đơn hàng đã bàn giao."><AdminCommerce mode="subscriptions" initialCustomer={query.customer||''} permissions={principal.permissions}/></AdminFrame>;}
