import {localizeMetadata} from '@/lib/i18n/server';
import CustomerAccountShell from '@/app/_components/layout/CustomerAccountShell';
import CustomerReferrals from '@/app/_components/referrals/CustomerReferrals';

export async function generateMetadata() {
  return localizeMetadata({ title: 'Giới thiệu bạn bè & hoàn tiền | ThienStore' });
}
export const dynamic = 'force-dynamic';

export default function ReferralsPage() {
  return <CustomerAccountShell activeItem="referrals"><CustomerReferrals /></CustomerAccountShell>;
}
