import CommerceText from '@/app/_components/commerce/CommerceText';
import Link from 'next/link';
import { cookies } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import CustomerAccountShell from '@/app/_components/layout/CustomerAccountShell';
import CustomerOrders from '@/app/_components/commerce/CustomerOrders';
import OrderDetail from '@/app/_components/commerce/OrderDetail';
import detailStyles from '@/app/_components/commerce/OrderDetail.module.css';
import { customerTrackingPage } from '@/app/_components/commerce/tracking-data';
import { customerCookie } from '@/lib/auth/customer-auth';
import { readAuthenticatedCustomerAsync as readAuthenticatedCustomer } from '@/lib/auth/customer-session';
import { getStore } from '@/lib/storage/runtime';
import { getServerPreferences } from '@/lib/i18n/server';
import { translator } from '@/lib/i18n';

export const dynamic = 'force-dynamic';

export default async function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { locale } = await getServerPreferences();
  const t = translator(locale);
  const { id } = await params;
  const store = getStore();
  const customer = (await readAuthenticatedCustomer((await cookies()).get(customerCookie)?.value, store));
  if (!customer) redirect('/dang-nhap?next=' + encodeURIComponent('/don-hang/' + id));

  const legacyRequest = (await store.getRequest(id));
  if (legacyRequest?.userId === customer.id) {
    const { items, history } = await customerTrackingPage(store, customer.id, undefined, id, legacyRequest);
    return <CustomerAccountShell activeItem="don-hang"><CustomerOrders items={items} history={history} selectedId={id} /></CustomerAccountShell>;
  }

  const order = (await store.commerce.getOrder(id, customer.id));
  if (!order) notFound();
  return <CustomerAccountShell activeItem="don-hang"><div className={detailStyles.page}>
    <header className={detailStyles.intro}><nav className={detailStyles.breadcrumb} aria-label={t('Điều hướng vị trí')}><Link href="/khach-hang"><CommerceText>Tài khoản của tôi</CommerceText></Link><span aria-hidden="true">›</span><Link href="/don-hang"><CommerceText>Đơn hàng &amp; Bảo hành</CommerceText></Link><span aria-hidden="true">›</span><span>{id.slice(0, 8).toUpperCase()}</span></nav><h1><CommerceText>Chi tiết đơn hàng</CommerceText></h1><p><CommerceText>Thông tin thanh toán và bàn giao chỉ hiển thị trong tài khoản sở hữu đơn.</CommerceText></p></header>
    <OrderDetail orderId={id} />
  </div></CustomerAccountShell>;
}
