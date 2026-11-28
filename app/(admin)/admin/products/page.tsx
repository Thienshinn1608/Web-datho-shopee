import {requireAdminPage} from '@/lib/auth/admin-page';
import AdminFrame from '../AdminFrame';
import AdminCommerce from '@/app/_components/commerce/AdminCommerce';
export default async function ProductsPage({searchParams}:{searchParams:Promise<{tab?:string}>}){const query=await searchParams;const principal=await requireAdminPage('commerce.read');return <AdminFrame title="Quản lý sản phẩm" subtitle="Quản lý sản phẩm, giá bán và hình ảnh. Bổ sung số lượng bằng nút Nhập kho tại từng sản phẩm."><AdminCommerce mode="products" tab={query.tab==='categories'?'categories':'products'} permissions={principal.permissions} sandbox={process.env.PAYMENT_SANDBOX==='true'}/></AdminFrame>;}
