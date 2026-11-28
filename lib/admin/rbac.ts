import { CommerceError } from '../commerce/types.ts';

export const permissionGroups = [
  { label: 'Tổng quan', permissions: [{ key: 'dashboard.read', label: 'Xem tổng quan' }, { key: 'audit.read', label: 'Xem nhật ký hoạt động' }] },
  { label: 'Đơn đặt hộ', permissions: [{ key: 'requests.read', label: 'Xem đơn đặt hộ' }, { key: 'requests.write', label: 'Xử lý đơn và vận chuyển' }, { key: 'inventory.write', label: 'Quản lý kho tài khoản và voucher' }] },
  { label: 'Sản phẩm số', permissions: [{ key: 'commerce.read', label: 'Xem vận hành thương mại' }, { key: 'products.write', label: 'Quản lý sản phẩm và kho số' }, { key: 'orders.write', label: 'Xử lý đơn sản phẩm số' }] },
  { label: 'Dịch vụ sau bán', permissions: [{ key: 'claims.write', label: 'Xử lý bảo hành và hoàn tiền' }, { key: 'subscriptions.write', label: 'Quản lý thuê bao' }] },
  { label: 'Khách hàng', permissions: [{ key: 'customers.read', label: 'Xem tài khoản khách hàng' }, { key: 'customers.write', label: 'Sửa hồ sơ và khóa tài khoản khách hàng' }, { key: 'privacy.read', label: 'Xem yêu cầu quyền dữ liệu' }, { key: 'privacy.write', label: 'Xử lý yêu cầu quyền dữ liệu' }] },
  { label: 'Nhà vận chuyển', permissions: [{ key: 'carriers.read', label: 'Xem cấu hình nhà vận chuyển' }, { key: 'carriers.write', label: 'Quản lý cấu hình nhà vận chuyển' }] },
  { label: 'Hỗ trợ khách hàng', permissions: [{ key: 'support.read', label: 'Xem yêu cầu hỗ trợ' }, { key: 'support.write', label: 'Xử lý và phản hồi yêu cầu hỗ trợ' }] },
  { label: 'Nội dung', permissions: [{ key: 'content.read', label: 'Xem nội dung và lịch sử xuất bản' }, { key: 'content.write', label: 'Biên tập và xuất bản nội dung' }] },
  { label: 'Khuyến mãi', permissions: [{ key: 'promotions.read', label: 'Xem mã giảm giá' }, { key: 'promotions.write', label: 'Quản lý mã giảm giá' }] },
  { label: 'Giới thiệu bạn bè', permissions: [{ key: 'referrals.read', label: 'Xem giới thiệu và sổ hoa hồng' }, { key: 'referrals.write', label: 'Quản lý chính sách và số dư giới thiệu' }] },
  { label: 'Thông báo', permissions: [{ key: 'notifications.read', label: 'Xem thông báo hệ thống' }, { key: 'notifications.write', label: 'Quản lý thông báo hệ thống' }] },
  { label: 'Cài đặt', permissions: [{ key: 'settings.read', label: 'Xem cài đặt cửa hàng' }, { key: 'settings.write', label: 'Cập nhật thông tin công khai' }] },
] as const;
export type AdminPermission = typeof permissionGroups[number]['permissions'][number]['key'];
export const adminPermissions: readonly AdminPermission[] = permissionGroups.flatMap(group => group.permissions.map(permission => permission.key));
export type StaffStatus = 'active' | 'locked' | 'archived';
export type StaffRole = { id: string; name: string; description: string; permissions: AdminPermission[]; status: 'active' | 'archived'; version: number; staffCount: number; createdAt: string; updatedAt: string };
export type StaffUser = { id: string; username: string; name: string; email: string; roleId: string; roleName: string; status: StaffStatus; version: number; createdAt: string; updatedAt: string; lastLoginAt: string | null };
export type StaffSessionIdentity = { id: string; username: string; name: string; passwordHash: string; credentialVersion: number; roleId: string; roleVersion: number; status: StaffStatus; roleStatus: 'active' | 'archived'; permissions: AdminPermission[] };
export type StaffAudit = { id: string; actor: string; action: string; targetId: string; createdAt: string };
export type StaffRoleInput = { name: string; description: string; permissions: AdminPermission[]; expectedVersion?: number };
export type StaffInput = { username: string; name: string; email: string; roleId: string; status: 'active' | 'locked'; password?: string; expectedVersion?: number };
export type StaffPage = { items: StaffUser[]; total: number; page: number; pageSize: number; pageCount: number; summary: { total: number; active: number; locked: number; archived: number; roles: number } };
export type StaffRepository = {
  listStaff(filters: { query?: string; status?: StaffStatus | 'all'; roleId?: string }, page?: number, pageSize?: number): StaffPage;
  listRoles(): StaffRole[]; getStaff(id: string): StaffUser | null;
  saveRole(input: unknown, id: string | undefined, actor: string): StaffRole; archiveRole(id: string, expectedVersion: number, actor: string): StaffRole;
  saveStaff(input: unknown, id: string | undefined, actor: string): StaffUser; setStaffStatus(id: string, status: StaffStatus, expectedVersion: number, actor: string): StaffUser;
  resetPassword(id: string, password: string, expectedVersion: number, actor: string): StaffUser; listAudit(page?: number, pageSize?: number): StaffAudit[];
  authenticate(username: string, password: string): StaffSessionIdentity | null; getSessionIdentity(id: string): StaffSessionIdentity | null;
};
/** Allows service adapters to use either the legacy sync store or PostgreSQL. */
export type AsyncStaffRepository = { [Key in keyof StaffRepository]: (...args: Parameters<StaffRepository[Key]>) => ReturnType<StaffRepository[Key]> | Promise<ReturnType<StaffRepository[Key]>> };
export type AdminStaffResponse = StaffPage & { roles: StaffRole[]; audit: StaffAudit[] };

function text(input: Record<string, unknown>, key: string, max: number, required = true) {
  const value = input[key] ?? '';
  if (typeof value !== 'string' || value.length > max || /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value) || (required && !value.trim())) throw new CommerceError('Thông tin không hợp lệ: ' + key + '.');
  return value.trim();
}
export function staffId(value: unknown) { if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) throw new CommerceError('Mã tài khoản hoặc vai trò không hợp lệ.'); return value; }
export function staffVersion(value: unknown) { if (!Number.isSafeInteger(value) || (value as number) < 1 || (value as number) >= Number.MAX_SAFE_INTEGER) throw new CommerceError('Phiên bản không hợp lệ. Vui lòng tải lại dữ liệu.'); return value as number; }
export function validateStaffPassword(value: unknown) {
  if (typeof value !== 'string' || value.length < 10 || value.length > 200 || !/[a-z]/.test(value) || !/[A-Z]/.test(value) || !/\d/.test(value) || !/[^A-Za-z0-9]/.test(value)) throw new CommerceError('Mật khẩu cần từ 10 ký tự, gồm chữ hoa, chữ thường, số và ký tự đặc biệt.');
  return value;
}
export function validateRole(input: unknown, update = false): StaffRoleInput {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new CommerceError('Vai trò không hợp lệ.');
  const value = input as Record<string, unknown>;
  if (!Array.isArray(value.permissions) || value.permissions.length > adminPermissions.length || value.permissions.some(permission => typeof permission !== 'string' || !adminPermissions.includes(permission as AdminPermission))) throw new CommerceError('Danh sách quyền không được hỗ trợ.');
  const permissions = [...new Set(value.permissions as AdminPermission[])].sort();
  return { name: text(value, 'name', 80), description: text(value, 'description', 300, false), permissions, ...(update ? { expectedVersion: staffVersion(value.expectedVersion) } : {}) };
}
export function validateStaff(input: unknown, update = false): StaffInput {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new CommerceError('Tài khoản nhân sự không hợp lệ.');
  const value = input as Record<string, unknown>;
  const username = text(value, 'username', 100).toLowerCase();
  const email = text(value, 'email', 254).toLowerCase();
  if (!/^[a-z0-9][a-z0-9._@-]{2,99}$/.test(username)) throw new CommerceError('Tên đăng nhập gồm 3–100 chữ thường, số, dấu chấm, @, gạch ngang hoặc gạch dưới.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new CommerceError('Email nhân sự không hợp lệ.');
  if (value.status !== 'active' && value.status !== 'locked') throw new CommerceError('Trạng thái tài khoản không hợp lệ.');
  return { username, email, name: text(value, 'name', 100), roleId: staffId(value.roleId), status: value.status, ...(!update ? { password: validateStaffPassword(value.password) } : { expectedVersion: staffVersion(value.expectedVersion) }) };
}
function staffReadParameters(params: URLSearchParams) {
  const query = (params.get('q') || '').trim(); const status = params.get('status') || 'all'; const roleId = params.get('role') || '';
  if (query.length > 100 || !['all','active','locked','archived'].includes(status)) throw new CommerceError('Bộ lọc nhân sự không hợp lệ.');
  if (roleId) staffId(roleId);
  const number = (value: string | null, fallback: number, max: number) => value && /^\d{1,7}$/.test(value) && Number(value) > 0 ? Math.min(Number(value),max) : fallback;
  return { filters: { query,status: status as StaffStatus | 'all',roleId },page: number(params.get('page'),1,1_000_000),pageSize: number(params.get('pageSize'),8,50) };
}
export function readAdminStaff(repository: StaffRepository, params: URLSearchParams): AdminStaffResponse {
  const input = staffReadParameters(params);
  return { ...repository.listStaff(input.filters,input.page,input.pageSize),roles: repository.listRoles(),audit: repository.listAudit(1,10) };
}
export async function readAdminStaffAsync(repository: AsyncStaffRepository, params: URLSearchParams): Promise<AdminStaffResponse> {
  const input = staffReadParameters(params);
  const [page,roles,audit] = await Promise.all([repository.listStaff(input.filters,input.page,input.pageSize),repository.listRoles(),repository.listAudit(1,10)]);
  return { ...page,roles,audit };
}
function staffMutation(repository: StaffRepository, value: Record<string, unknown>, actor: string): { role: StaffRole } | { staff: StaffUser };
function staffMutation(repository: AsyncStaffRepository, value: Record<string, unknown>, actor: string): { role: StaffRole | Promise<StaffRole> } | { staff: StaffUser | Promise<StaffUser> };
function staffMutation(repository: AsyncStaffRepository, value: Record<string, unknown>, actor: string) {
  const id = value.id === undefined ? undefined : staffId(value.id);
  if (value.action === 'saveRole') return { role: repository.saveRole(value,id,actor) };
  if (value.action === 'saveStaff') return { staff: repository.saveStaff(value,id,actor) };
  if (!id) throw new CommerceError('Vui lòng chọn tài khoản hoặc vai trò.');
  const version = staffVersion(value.expectedVersion);
  if (value.action === 'archiveRole') return { role: repository.archiveRole(id,version,actor) };
  if (value.action === 'status' && ['active','locked','archived'].includes(String(value.status))) return { staff: repository.setStaffStatus(id,value.status as StaffStatus,version,actor) };
  if (value.action === 'resetPassword') return { staff: repository.resetPassword(id,validateStaffPassword(value.password),version,actor) };
  throw new CommerceError('Thao tác nhân sự không hợp lệ.');
}
export function mutateAdminStaff(repository: StaffRepository, value: Record<string, unknown>, actor: string) {
  return staffMutation(repository,value,actor);
}
export async function mutateAdminStaffAsync(repository: AsyncStaffRepository, value: Record<string, unknown>, actor: string) {
  const result = staffMutation(repository,value,actor);
  return 'role' in result ? { role: await result.role } : { staff: await result.staff };
}
