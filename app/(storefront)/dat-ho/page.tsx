import Link from 'next/link';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { customerCookie } from '@/lib/auth/customer-auth';
import { readAuthenticatedCustomerAsync as readAuthenticatedCustomer } from '@/lib/auth/customer-session';
import { getStore } from '@/lib/storage/runtime';
import ShopeeOrderContent from '@/app/_components/commerce/ShopeeOrderContent';
import CustomerAccountShell from '@/app/_components/layout/CustomerAccountShell';
import { LegacySalesUnavailable } from '@/app/_components/orders/LegacySalesReview';
import { reviewLegacySales } from '@/lib/orders/sales-policy';
import styles from './order-page.module.css';

export default async function OrderPage() {
  const store = getStore();
  const user = (await readAuthenticatedCustomer((await cookies()).get(customerCookie)?.value, store));
  if (!user) redirect('/dang-nhap?next=%2Fdat-ho');
  const voucherCatalog = (await store.getVoucherCatalog()).filter(item=>!item.deleted);
  const salesReview = reviewLegacySales({ paymentSandbox: process.env.PAYMENT_SANDBOX, approvedSalesFingerprint: process.env.LEGACY_APPROVED_SALES_FINGERPRINT,voucherCatalog });
  const voucherInventory = salesReview.allowed ? (await store.getVoucherInventory()).filter(item=>!item.deleted) : voucherCatalog;

  return <CustomerAccountShell activeItem="dat-ho"><ShopeeOrderContent user={{ id: user.id, name: user.name, phone: user.phone, email: user.email }} voucherInventory={voucherInventory} allowed={salesReview.allowed} unavailable={<LegacySalesUnavailable />} /></CustomerAccountShell>;
}
