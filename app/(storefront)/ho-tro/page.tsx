import {localizeMetadata} from '@/lib/i18n/server';
import CustomerAccountShell from '@/app/_components/layout/CustomerAccountShell';
import CustomerSupport from '@/app/_components/support/CustomerSupport';

export async function generateMetadata() {
  return localizeMetadata({ title: 'Yêu cầu hỗ trợ | ThienStore' });
}
export const dynamic = 'force-dynamic';

export default function SupportPage() {
  return <CustomerAccountShell activeItem="support"><CustomerSupport /></CustomerAccountShell>;
}
