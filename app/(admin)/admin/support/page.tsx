import { requireAdminPage } from '@/lib/auth/admin-page';
import { hasAdminPermission } from '@/lib/auth/admin-principal';
import AdminFrame from '../AdminFrame';
import SupportManager from './SupportManager';

export default async function SupportPage({ searchParams }: { searchParams: Promise<{ ticket?: string }> }) {
  const principal = await requireAdminPage('support.read');
  const ticket = (await searchParams).ticket || '';
  return <AdminFrame title="Hỗ trợ khách hàng" subtitle="Quản lý yêu cầu, trao đổi với khách hàng và theo dõi quá trình xử lý."><SupportManager initialTicket={/^[A-Za-z0-9_-]{1,128}$/.test(ticket) ? ticket : ''} canWrite={hasAdminPermission(principal, 'support.write')} /></AdminFrame>;
}
