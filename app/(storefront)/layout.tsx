import { cookies } from 'next/headers';
import StorefrontFrame from '@/app/_components/layout/StorefrontFrame';
import SiteFooter from '@/app/_components/layout/SiteFooter';
import HomeSupport from '@/app/_components/layout/HomeSupport';
import { voucherWarrantyFee } from '@/lib/orders/requests';
import { getStore } from '@/lib/storage/runtime';
import { reportServerError } from '@/lib/shared/log';
import { customerCookie } from '@/lib/auth/customer-auth';
import { readAuthenticatedCustomerAsync } from '@/lib/auth/customer-session';

export default async function StorefrontLayout({ children }: { children: React.ReactNode }) {
  const token = (await cookies()).get(customerCookie)?.value;
  const user = await readAuthenticatedCustomerAsync(token);
  const voucherCatalog=await getStore().getVoucherCatalog().then(items=>items.filter(item=>!item.deleted)).catch(error=>{reportServerError('Support voucher pricing unavailable',error);return [];});
  return <StorefrontFrame
    user={user ? { name: user.name } : null}
    footer={<SiteFooter />}
    support={<HomeSupport fees={voucherCatalog.map(item => ({ voucher:item.voucher, amount:item.serviceFee }))} warrantyFee={voucherWarrantyFee} />}
  >{children}</StorefrontFrame>;
}
