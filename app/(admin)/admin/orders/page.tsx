import {requireAdminPage} from '@/lib/auth/admin-page';
import AdminFrame from '../AdminFrame';
import AdminCommerce from '@/app/_components/commerce/AdminCommerce';
export default async function OrdersPage({searchParams}:{searchParams:Promise<{order?:string|string[];page?:string|string[]}>}){
  const principal=await requireAdminPage('commerce.read');
  const query=await searchParams;
  const requestedPage=typeof query.page==='string'?Number(query.page):1;
  const page=Number.isSafeInteger(requestedPage)&&requestedPage>0?requestedPage:1;
  const order=typeof query.order==='string'?query.order:'';
  return <AdminFrame title="Quản lý đơn sản phẩm số" subtitle="Theo dõi thanh toán, kiểm tra nội dung đơn và bàn giao sản phẩm."><AdminCommerce mode="orders" permissions={principal.permissions} initialOrder={order} initialPage={page}/></AdminFrame>;
}
