import { randomUUID } from 'node:crypto';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import { hashCustomerPassword, verifyCustomerPassword } from '../auth/customer-auth.ts';
import { CommerceError } from '../commerce/types.ts';
import { adminPermissions, staffVersion, validateRole, validateStaff, validateStaffPassword, type AdminPermission, type StaffAudit, type StaffRepository, type StaffRole, type StaffSessionIdentity, type StaffStatus, type StaffUser } from '../admin/rbac.ts';

type RoleRow = Omit<StaffRole, 'permissions'> & { permissions: string };
type IdentityRow = Omit<StaffSessionIdentity, 'permissions'> & { permissions: string };
const dummyHash = '6578616d706c652d64756d6d792d73616c:' + '0'.repeat(128);
const safeStaffSelect = 'SELECT s.id,s.username,s.name,s.email,s.roleId,r.name AS roleName,s.status,s.version,s.createdAt,s.updatedAt,s.lastLoginAt FROM staff_users s JOIN staff_roles r ON r.id=s.roleId';
function permissions(value: string): AdminPermission[] {
  try { const parsed: unknown = JSON.parse(value); return Array.isArray(parsed) ? [...new Set(parsed.filter((key): key is AdminPermission => typeof key === 'string' && adminPermissions.includes(key as AdminPermission)))] : []; } catch { return []; }
}
function verifyPassword(password: string, hash: string) { return /^[a-f0-9]{32}:[a-f0-9]{128}$/.test(hash) && verifyCustomerPassword(password, hash); }

export function createStaffStore(db: DatabaseSync): StaffRepository {
  db.exec(`CREATE TABLE IF NOT EXISTS staff_schema_migrations(version INTEGER PRIMARY KEY,appliedAt TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS staff_roles(id TEXT PRIMARY KEY,name TEXT NOT NULL,nameKey TEXT NOT NULL UNIQUE,description TEXT NOT NULL DEFAULT '',permissions TEXT NOT NULL CHECK(json_valid(permissions)),status TEXT NOT NULL CHECK(status IN ('active','archived')),version INTEGER NOT NULL CHECK(version>=1),createdAt TEXT NOT NULL,updatedAt TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS staff_users(id TEXT PRIMARY KEY,username TEXT NOT NULL UNIQUE,name TEXT NOT NULL,email TEXT NOT NULL UNIQUE,passwordHash TEXT NOT NULL,roleId TEXT NOT NULL REFERENCES staff_roles(id) ON DELETE RESTRICT,status TEXT NOT NULL CHECK(status IN ('active','locked','archived')),credentialVersion INTEGER NOT NULL CHECK(credentialVersion>=1),version INTEGER NOT NULL CHECK(version>=1),createdAt TEXT NOT NULL,updatedAt TEXT NOT NULL,lastLoginAt TEXT) STRICT;
    CREATE INDEX IF NOT EXISTS staff_users_role_status_idx ON staff_users(roleId,status,createdAt DESC,id);
    CREATE TABLE IF NOT EXISTS staff_audit(id TEXT PRIMARY KEY,actor TEXT NOT NULL,action TEXT NOT NULL,targetId TEXT NOT NULL,createdAt TEXT NOT NULL) STRICT;
    CREATE INDEX IF NOT EXISTS staff_audit_created_idx ON staff_audit(createdAt DESC,id);`);
  db.prepare('INSERT OR IGNORE INTO staff_schema_migrations(version,appliedAt) VALUES(1,?)').run(new Date().toISOString());
  function audit(actor: string, action: string, targetId: string) {
    if (!actor || actor.length > 150 || /[\p{Cc}\p{Cf}]/u.test(actor)) throw new CommerceError('Danh tính người thực hiện không hợp lệ.');
    db.prepare('INSERT INTO staff_audit(id,actor,action,targetId,createdAt) VALUES(?,?,?,?,?)').run(randomUUID(),actor,action,targetId,new Date().toISOString());
  }
  function transaction<T>(operation: () => T): T {
    db.exec('BEGIN IMMEDIATE');
    try { const result = operation(); db.exec('COMMIT'); return result; }
    catch (error) { db.exec('ROLLBACK'); if (error instanceof Error && error.message.includes('UNIQUE constraint failed')) throw new CommerceError('Tên đăng nhập, email hoặc tên vai trò đã tồn tại.',409); throw error; }
  }
  function role(id: string): StaffRole | null {
    const row = db.prepare("SELECT r.*,(SELECT COUNT(*) FROM staff_users s WHERE s.roleId=r.id AND s.status<>'archived') AS staffCount FROM staff_roles r WHERE r.id=?").get(id) as RoleRow | undefined;
    return row ? { id:row.id,name:row.name,description:row.description,permissions:permissions(row.permissions),status:row.status,version:row.version,staffCount:row.staffCount,createdAt:row.createdAt,updatedAt:row.updatedAt } : null;
  }
  function getStaff(id: string): StaffUser | null { return (db.prepare(safeStaffSelect + ' WHERE s.id=?').get(id) as StaffUser | undefined) || null; }
  function getSessionIdentity(id: string): StaffSessionIdentity | null {
    const row = db.prepare('SELECT s.id,s.username,s.name,s.passwordHash,s.credentialVersion,s.roleId,s.status,r.version AS roleVersion,r.status AS roleStatus,r.permissions FROM staff_users s JOIN staff_roles r ON r.id=s.roleId WHERE s.id=?').get(id) as IdentityRow | undefined;
    return row ? { ...row, permissions:permissions(row.permissions) } : null;
  }
  function unchanged(actual: number, expected: number) { if (actual !== expected) throw new CommerceError('Dữ liệu đã được cập nhật ở nơi khác. Vui lòng tải lại.',409); }
  function activeRole(id: string) { const selected = role(id); if (!selected || selected.status !== 'active') throw new CommerceError('Vai trò không còn hoạt động.',409); return selected; }
  return {
    getStaff, getSessionIdentity,
    listRoles() { return (db.prepare('SELECT id FROM staff_roles ORDER BY createdAt,id LIMIT 200').all() as {id:string}[]).map(row => role(row.id)!); },
    listStaff(filters = {}, page = 1, pageSize = 8) {
      const clauses: string[] = []; const params: SQLInputValue[] = [];
      if (filters.query) { clauses.push('(instr(lower(s.username),lower(?))>0 OR instr(lower(s.name),lower(?))>0 OR instr(lower(s.email),lower(?))>0)'); params.push(filters.query,filters.query,filters.query); }
      if (filters.status && filters.status !== 'all') { clauses.push('s.status=?'); params.push(filters.status); }
      if (filters.roleId) { clauses.push('s.roleId=?'); params.push(filters.roleId); }
      const where = clauses.length ? ' WHERE ' + clauses.join(' AND ') : '';
      const total = Number(db.prepare('SELECT COUNT(*) AS total FROM staff_users s' + where).get(...params)!.total);
      const size = Number.isSafeInteger(pageSize) ? Math.max(1,Math.min(pageSize,50)) : 8;
      const pageCount = Math.max(1,Math.ceil(total/size)); const current = Number.isSafeInteger(page) ? Math.max(1,Math.min(page,pageCount)) : 1;
      const items = db.prepare(safeStaffSelect + where + ' ORDER BY s.createdAt DESC,s.id DESC LIMIT ? OFFSET ?').all(...params,size,(current-1)*size) as StaffUser[];
      const summary = db.prepare("SELECT COUNT(*) AS total,COALESCE(SUM(status='active'),0) AS active,COALESCE(SUM(status='locked'),0) AS locked,COALESCE(SUM(status='archived'),0) AS archived,(SELECT COUNT(*) FROM staff_roles WHERE status='active') AS roles FROM staff_users").get()!;
      return { items,total,page:current,pageSize:size,pageCount,summary:{total:Number(summary.total),active:Number(summary.active),locked:Number(summary.locked),archived:Number(summary.archived),roles:Number(summary.roles)} };
    },
    saveRole(input: unknown, id: string | undefined, actor: string) {
      const value = validateRole(input,id !== undefined);
      return transaction(() => {
        const at = new Date().toISOString(); const nameKey = value.name.normalize('NFKC').toLowerCase();
        if (id) {
          const previous = role(id); if (!previous) throw new CommerceError('Không tìm thấy vai trò.',404);
          if (previous.status === 'archived') throw new CommerceError('Vai trò đã lưu trữ.',409);
          unchanged(previous.version,value.expectedVersion!);
          db.prepare('UPDATE staff_roles SET name=?,nameKey=?,description=?,permissions=?,version=version+1,updatedAt=? WHERE id=? AND version=?').run(value.name,nameKey,value.description,JSON.stringify(value.permissions),at,id,value.expectedVersion!);
          audit(actor,'role.updated',id); return role(id)!;
        }
        if (Number(db.prepare('SELECT COUNT(*) AS total FROM staff_roles').get()!.total) >= 200) throw new CommerceError('Đã đạt giới hạn 200 vai trò.',409);
        const createdId = randomUUID();
        db.prepare("INSERT INTO staff_roles(id,name,nameKey,description,permissions,status,version,createdAt,updatedAt) VALUES(?,?,?,?,?,'active',1,?,?)").run(createdId,value.name,nameKey,value.description,JSON.stringify(value.permissions),at,at);
        audit(actor,'role.created',createdId); return role(createdId)!;
      });
    },
    archiveRole(id: string, expectedVersion: number, actor: string) {
      staffVersion(expectedVersion);
      return transaction(() => {
        const selected = role(id); if (!selected) throw new CommerceError('Không tìm thấy vai trò.',404); unchanged(selected.version,expectedVersion);
        if (selected.status === 'archived') return selected;
        if (selected.staffCount) throw new CommerceError('Cần chuyển vai trò hoặc lưu trữ nhân sự đang được gán trước.',409);
        db.prepare("UPDATE staff_roles SET status='archived',version=version+1,updatedAt=? WHERE id=? AND version=?").run(new Date().toISOString(),id,expectedVersion);
        audit(actor,'role.archived',id); return role(id)!;
      });
    },
    saveStaff(input: unknown, id: string | undefined, actor: string) {
      const value = validateStaff(input,id !== undefined);
      if (value.username === (process.env.ADMIN_USERNAME || 'admin').toLowerCase()) throw new CommerceError('Tên đăng nhập này dành cho tài khoản quản trị gốc.');
      const passwordHash = value.password ? hashCustomerPassword(value.password) : undefined;
      return transaction(() => {
        activeRole(value.roleId); const at = new Date().toISOString();
        if (id) {
          const previous = getStaff(id); if (!previous) throw new CommerceError('Không tìm thấy nhân sự.',404);
          if (previous.status === 'archived') throw new CommerceError('Tài khoản nhân sự đã lưu trữ.',409);
          unchanged(previous.version,value.expectedVersion!);
          const revoke = previous.roleId !== value.roleId || previous.status !== value.status || previous.username !== value.username ? 1 : 0;
          db.prepare('UPDATE staff_users SET username=?,name=?,email=?,roleId=?,status=?,credentialVersion=credentialVersion+?,version=version+1,updatedAt=? WHERE id=? AND version=?').run(value.username,value.name,value.email,value.roleId,value.status,revoke,at,id,value.expectedVersion!);
          audit(actor,'staff.updated',id); return getStaff(id)!;
        }
        const createdId = randomUUID();
        db.prepare('INSERT INTO staff_users(id,username,name,email,passwordHash,roleId,status,credentialVersion,version,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?,1,1,?,?)').run(createdId,value.username,value.name,value.email,passwordHash!,value.roleId,value.status,at,at);
        audit(actor,'staff.created',createdId); return getStaff(createdId)!;
      });
    },
    setStaffStatus(id: string, status: StaffStatus, expectedVersion: number, actor: string) {
      staffVersion(expectedVersion); if (!['active','locked','archived'].includes(status)) throw new CommerceError('Trạng thái nhân sự không hợp lệ.');
      return transaction(() => {
        const previous = getStaff(id); if (!previous) throw new CommerceError('Không tìm thấy nhân sự.',404); unchanged(previous.version,expectedVersion);
        if (previous.status === status) return previous;
        if (previous.status === 'archived') throw new CommerceError('Tài khoản đã lưu trữ, không thể kích hoạt lại.',409);
        if (status === 'active') activeRole(previous.roleId);
        db.prepare('UPDATE staff_users SET status=?,credentialVersion=credentialVersion+1,version=version+1,updatedAt=? WHERE id=? AND version=?').run(status,new Date().toISOString(),id,expectedVersion);
        audit(actor,'staff.' + (status === 'active' ? 'unlocked' : status),id); return getStaff(id)!;
      });
    },
    resetPassword(id: string, password: string, expectedVersion: number, actor: string) {
      staffVersion(expectedVersion); const hash = hashCustomerPassword(validateStaffPassword(password));
      return transaction(() => {
        const previous = getStaff(id); if (!previous) throw new CommerceError('Không tìm thấy nhân sự.',404); unchanged(previous.version,expectedVersion);
        if (previous.status === 'archived') throw new CommerceError('Tài khoản nhân sự đã lưu trữ.',409);
        db.prepare('UPDATE staff_users SET passwordHash=?,credentialVersion=credentialVersion+1,version=version+1,updatedAt=? WHERE id=? AND version=?').run(hash,new Date().toISOString(),id,expectedVersion);
        audit(actor,'staff.password_reset',id); return getStaff(id)!;
      });
    },
    authenticate(username: string, password: string) {
      if (typeof username !== 'string' || typeof password !== 'string' || username.length > 100 || password.length > 200) return null;
      const row = db.prepare('SELECT id FROM staff_users WHERE username=?').get(username.trim().toLowerCase()) as {id:string} | undefined;
      const identity = row ? getSessionIdentity(row.id) : null;
      const valid = verifyPassword(password,identity?.passwordHash || dummyHash);
      if (!valid || !identity || identity.status !== 'active' || identity.roleStatus !== 'active') return null;
      return transaction(() => {
        const current = getSessionIdentity(identity.id);
        if (!current || current.status !== 'active' || current.roleStatus !== 'active' || current.credentialVersion !== identity.credentialVersion || current.roleVersion !== identity.roleVersion || current.passwordHash !== identity.passwordHash) return null;
        db.prepare('UPDATE staff_users SET lastLoginAt=? WHERE id=?').run(new Date().toISOString(),identity.id);
        audit('staff:' + identity.id,'staff.login',identity.id); return current;
      });
    },
    listAudit(page = 1,pageSize = 10) {
      const size = Number.isSafeInteger(pageSize) ? Math.max(1,Math.min(pageSize,50)) : 10; const current = Number.isSafeInteger(page) ? Math.max(1,Math.min(page,1_000_000)) : 1;
      return db.prepare('SELECT id,actor,action,targetId,createdAt FROM staff_audit ORDER BY createdAt DESC,rowid DESC LIMIT ? OFFSET ?').all(size,(current-1)*size) as StaffAudit[];
    },
  };
}
