import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { readSession } from './auth.ts';
import { adminPermissions, type AdminPermission, type StaffSessionIdentity } from '../admin/rbac.ts';

export const staffSessionCookie = 'thienstore_staff';
export const staffSessionMaxAge = 8 * 60 * 60;
type StaffSessionReader = { getSessionIdentity(id: string): StaffSessionIdentity | null };
type AsyncStaffSessionReader = { getSessionIdentity(id: string): StaffSessionIdentity | null | Promise<StaffSessionIdentity | null> };
export type AdminPrincipal = { id: string; username: string; name: string; source: 'bootstrap' | 'staff'; isBootstrap: boolean; permissions: readonly AdminPermission[] };
function secret() { const value = process.env.SESSION_SECRET; if (!value || value.length < 32) throw new Error('SESSION_SECRET must contain at least 32 characters'); return value; }
function sign(payload: string, identity: StaffSessionIdentity) {
  return createHmac('sha256',secret()).update('staff:' + createHash('sha256').update(identity.passwordHash).digest('hex') + ':' + payload).digest('hex');
}
function usable(identity: StaffSessionIdentity) { return identity.status === 'active' && identity.roleStatus === 'active'; }
export function createStaffSession(identity: StaffSessionIdentity, now = Date.now()) {
  if (!usable(identity)) throw new Error('Staff session is not available');
  const payload = Buffer.from(JSON.stringify([identity.id,identity.credentialVersion,identity.roleId,identity.roleVersion,now + staffSessionMaxAge * 1000])).toString('base64url');
  return payload + '.' + sign(payload,identity);
}
function parseStaffSession(token: string | undefined, now: number) {
  if (!token || token.length > 1024) return null;
  const [payload,signature,extra] = token.split('.');
  if (extra !== undefined || !/^[A-Za-z0-9_-]+$/.test(payload || '') || !/^[a-f0-9]{64}$/.test(signature || '')) return null;
  let data: unknown; try { data = JSON.parse(Buffer.from(payload,'base64url').toString('utf8')); } catch { return null; }
  if (!Array.isArray(data) || data.length !== 5) return null;
  const [id,credentialVersion,roleId,roleVersion,expires] = data;
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(id) || typeof roleId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(roleId) || !Number.isSafeInteger(credentialVersion) || credentialVersion < 1 || !Number.isSafeInteger(roleVersion) || roleVersion < 1 || !Number.isSafeInteger(expires) || expires <= now || expires > now + staffSessionMaxAge * 1000) return null;
  return { id, credentialVersion: credentialVersion as number, roleId, roleVersion: roleVersion as number, payload, signature };
}
function verifyStaffIdentity(session: NonNullable<ReturnType<typeof parseStaffSession>>, identity: StaffSessionIdentity | null): AdminPrincipal | null {
  const { credentialVersion, roleId, roleVersion, payload, signature } = session;
  if (!identity || identity.id !== session.id || !usable(identity) || identity.credentialVersion !== credentialVersion || identity.roleId !== roleId || identity.roleVersion !== roleVersion) return null;
  if (!timingSafeEqual(Buffer.from(sign(payload,identity),'hex'),Buffer.from(signature,'hex'))) return null;
  return { id:identity.id,username:identity.username,name:identity.name,source:'staff',isBootstrap:false,permissions:identity.permissions.filter(permission => adminPermissions.includes(permission)) };
}
export function readStaffSession(token: string | undefined, repository: StaffSessionReader, now = Date.now()): AdminPrincipal | null {
  const session = parseStaffSession(token, now);
  return session ? verifyStaffIdentity(session, repository.getSessionIdentity(session.id)) : null;
}
export async function readStaffSessionAsync(token: string | undefined, repository: AsyncStaffSessionReader, now = Date.now()): Promise<AdminPrincipal | null> {
  const session = parseStaffSession(token, now);
  return session ? verifyStaffIdentity(session, await repository.getSessionIdentity(session.id)) : null;
}
export function readAdminPrincipal(bootstrapToken: string | undefined, staffToken: string | undefined, repository: StaffSessionReader, now = Date.now()): AdminPrincipal | null {
  if (readSession(bootstrapToken,now)) return { id:'bootstrap',username:process.env.ADMIN_USERNAME || 'admin',name:'Quản trị viên gốc',source:'bootstrap',isBootstrap:true,permissions:adminPermissions };
  return readStaffSession(staffToken,repository,now);
}
export async function readAdminPrincipalAsync(bootstrapToken: string | undefined, staffToken: string | undefined, repository: AsyncStaffSessionReader, now = Date.now()): Promise<AdminPrincipal | null> {
  if (readSession(bootstrapToken,now)) return { id:'bootstrap',username:process.env.ADMIN_USERNAME || 'admin',name:'Quản trị viên gốc',source:'bootstrap',isBootstrap:true,permissions:adminPermissions };
  return readStaffSessionAsync(staffToken,repository,now);
}
export function hasAdminPermission(principal: AdminPrincipal | null | undefined, permission: AdminPermission) { return Boolean(principal && adminPermissions.includes(permission) && (principal.isBootstrap || principal.permissions.includes(permission))); }
