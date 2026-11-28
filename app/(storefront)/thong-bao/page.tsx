import {localizeMetadata} from '@/lib/i18n/server';
import CustomerAccountShell from '@/app/_components/layout/CustomerAccountShell';
import CustomerNotifications from './CustomerNotifications';
export async function generateMetadata() {
  return localizeMetadata({title:'Thông báo | ThienStore'});
}
export const dynamic='force-dynamic';
export default function NotificationsPage(){return <CustomerAccountShell activeItem="notifications"><CustomerNotifications/></CustomerAccountShell>;}
