import {localizeMetadata} from '@/lib/i18n/server';
import CustomerAccountShell from '@/app/_components/layout/CustomerAccountShell';
import CustomerProfile from '@/app/_components/account/CustomerProfile';
export const dynamic = 'force-dynamic';
export async function generateMetadata() {
  return localizeMetadata({ title: 'Thông tin tài khoản | ThienStore' });
}
export default function ProfilePage() { return <CustomerAccountShell activeItem="profile"><CustomerProfile /></CustomerAccountShell>; }
