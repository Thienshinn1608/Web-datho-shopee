import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import CustomerAccountShell from '@/app/_components/layout/CustomerAccountShell';
import CustomerOrders from '@/app/_components/commerce/CustomerOrders';
import { customerTrackingPage } from '@/app/_components/commerce/tracking-data';
import { trackingView } from '@/app/_components/commerce/tracking-state';
import { customerCookie } from '@/lib/auth/customer-auth';
import { readAuthenticatedCustomerAsync as readAuthenticatedCustomer } from '@/lib/auth/customer-session';
import { getStore } from '@/lib/storage/runtime';

export const dynamic = 'force-dynamic';

export default async function OrdersPage({ searchParams }: { searchParams: Promise<{ selected?: string | string[]; batch?: string | string[]; type?: string | string[] }> }) {
  const store = getStore();
  const customer = (await readAuthenticatedCustomer((await cookies()).get(customerCookie)?.value, store));
  if (!customer) redirect('/dang-nhap?next=' + encodeURIComponent('/don-hang'));
  const { selected: rawSelected, batch, type } = await searchParams;
  const selected = Array.isArray(rawSelected) ? rawSelected[0] : rawSelected;
  const { items, history } = await customerTrackingPage(store, customer.id, batch, selected);

  return <CustomerAccountShell activeItem="don-hang"><CustomerOrders items={items} history={history} selectedId={selected} view={trackingView(type)} /></CustomerAccountShell>;
}
