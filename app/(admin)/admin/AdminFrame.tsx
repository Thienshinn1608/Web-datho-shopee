import type { ReactNode } from 'react';
import { getAdminPagePrincipal } from '@/lib/auth/admin-page';
import AdminShell from './AdminShell';

export default async function AdminFrame({ children, title, subtitle }: { children: ReactNode; title: string; subtitle: string }) {
  const principal = await getAdminPagePrincipal();
  return <AdminShell title={title} subtitle={subtitle} name={principal?.name || ''} permissions={principal?.permissions || []} isBootstrap={Boolean(principal?.isBootstrap)}>{children}</AdminShell>;
}
