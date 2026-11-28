import {localizeMetadata} from '@/lib/i18n/server';
import { requireAdminPage } from '@/lib/auth/admin-page';
import { hasAdminPermission } from '@/lib/auth/admin-principal';
import AdminReferrals from '@/app/_components/referrals/AdminReferrals';
import AdminFrame from '../AdminFrame';

export async function generateMetadata() {
  return localizeMetadata({ title: 'Hoa hồng giới thiệu | ThienStore Admin' });
}

export default async function ReferralsAdminPage() {
  const principal = await requireAdminPage('referrals.read');
  return <AdminFrame title="Quản lý hoa hồng giới thiệu" subtitle="Quản lý chương trình giới thiệu, hoa hồng và số dư mua hàng của người dùng ThienStore."><AdminReferrals canWrite={hasAdminPermission(principal, 'referrals.write')} /></AdminFrame>;
}
