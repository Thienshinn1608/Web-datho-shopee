import { requireAdminPage } from '@/lib/auth/admin-page';
import { hasAdminPermission } from '@/lib/auth/admin-principal';
import AdminFrame from '../AdminFrame';
import KnowledgeManager from './KnowledgeManager';

export default async function KnowledgePage() {
  const principal = await requireAdminPage('content.read');
  return <AdminFrame title="Quản lý kho tri thức" subtitle="Biên soạn và quản lý nguồn tài liệu phục vụ trợ lý ThienStore.">
    <KnowledgeManager canWrite={hasAdminPermission(principal, 'content.write')} />
  </AdminFrame>;
}
