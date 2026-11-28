import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { getStore } from '../storage/runtime';
import { sessionCookie } from './auth';
import { readAdminPrincipalAsync, staffSessionCookie } from './admin-principal';
import { AdminAccessError, requireAdminPermission, type AdminRequirement } from './admin-access';

export async function getAdminPagePrincipal() {
  const jar = await cookies();
  return readAdminPrincipalAsync(jar.get(sessionCookie)?.value, jar.get(staffSessionCookie)?.value, getStore().staff);
}

export async function requireAdminPage(requirement?: AdminRequirement) {
  const principal = await getAdminPagePrincipal();
  try { return requireAdminPermission(principal, requirement); }
  catch (error) {
    if (error instanceof AdminAccessError) redirect(error.status === 401 ? '/admin/login' : '/admin/access-denied');
    throw error;
  }
}
