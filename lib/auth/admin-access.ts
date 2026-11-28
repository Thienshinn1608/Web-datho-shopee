import type { AdminPermission, StaffRepository } from '../admin/rbac.ts';
import { hasAdminPermission, readAdminPrincipal, readAdminPrincipalAsync, type AdminPrincipal } from './admin-principal.ts';

export type AdminRequirement = AdminPermission | readonly AdminPermission[];
export class AdminAccessError extends Error {
  readonly status: 401 | 403;
  constructor(message: string, status: 401 | 403) { super(message); this.name = 'AdminAccessError'; this.status = status; }
}

// An omitted requirement deliberately means bootstrap-only. New endpoints must
// opt in to a named permission; a valid staff cookie alone never grants access.
export function requireAdminPermission(principal: AdminPrincipal | null, requirement?: AdminRequirement): AdminPrincipal {
  if (!principal) throw new AdminAccessError('Cần đăng nhập quản trị.', 401);
  const allowed = requirement === undefined ? principal.isBootstrap
    : typeof requirement === 'string' ? hasAdminPermission(principal, requirement)
    : requirement.some(permission => hasAdminPermission(principal, permission));
  if (!allowed) throw new AdminAccessError('Tài khoản không có quyền thực hiện thao tác này.', 403);
  return principal;
}

export function authorizeAdmin(bootstrapToken: string | undefined, staffToken: string | undefined, repository: Pick<StaffRepository, 'getSessionIdentity'>, requirement?: AdminRequirement) {
  return requireAdminPermission(readAdminPrincipal(bootstrapToken, staffToken, repository), requirement);
}
export async function authorizeAdminAsync(bootstrapToken: string | undefined, staffToken: string | undefined, repository: Parameters<typeof readAdminPrincipalAsync>[2], requirement?: AdminRequirement) {
  return requireAdminPermission(await readAdminPrincipalAsync(bootstrapToken, staffToken, repository), requirement);
}

export function adminLandingPath(principal: AdminPrincipal): string {
  if (hasAdminPermission(principal, 'dashboard.read')) return '/admin';
  if (hasAdminPermission(principal, 'requests.read')) return '/admin/requests';
  if (hasAdminPermission(principal, 'inventory.write')) return '/admin/inventory';
  if (hasAdminPermission(principal, 'commerce.read')) return '/admin/commerce';
  if (hasAdminPermission(principal, 'customers.read')) return '/admin/customers';
  if (hasAdminPermission(principal, 'carriers.read')) return '/admin/shipping';
  if (hasAdminPermission(principal, 'privacy.read')) return '/admin/privacy';
  if (hasAdminPermission(principal, 'support.read')) return '/admin/support';
  if (hasAdminPermission(principal, 'content.read')) return '/admin/content';
  if (hasAdminPermission(principal, 'promotions.read')) return '/admin/promotions';
  if (hasAdminPermission(principal, 'audit.read')) return '/admin/audit';
  if (hasAdminPermission(principal, 'settings.read')) return '/admin/settings';
  if (hasAdminPermission(principal, 'referrals.read')) return '/admin/referrals';
  if (hasAdminPermission(principal, 'notifications.read')) return '/admin/notifications';
  return '/admin/access-denied';
}
