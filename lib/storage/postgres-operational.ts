import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient, QueryResultRow } from 'pg';
import { hashCustomerPassword, verifyCustomerPassword } from '../auth/customer-auth.ts';
import { CommerceError } from '../commerce/types.ts';
import { carrierVersion, validateCarrier, type Carrier, type CarrierAudit, type CarrierFilters, type CarrierPage } from '../admin/carriers.ts';
import { adminPermissions, staffVersion, validateRole, validateStaff, validateStaffPassword, type AdminPermission, type StaffAudit, type StaffPage, type StaffRole, type StaffSessionIdentity, type StaffStatus, type StaffUser } from '../admin/rbac.ts';
import { withPostgresTransaction } from './postgres.ts';
import { postgresBounds, postgresIso, postgresLock, postgresNumber, postgresUuid } from './postgres-values.ts';

type Queryable = Pool | PoolClient;
type Row = QueryResultRow;
const conflict = () => new CommerceError('Dữ liệu đã được cập nhật ở nơi khác. Vui lòng tải lại.',409);
const dummyHash = '6578616d706c652d64756d6d792d73616c:' + '0'.repeat(128);

function actorName(actor: string) {
  if (typeof actor !== 'string' || !actor || actor.length > 150 || /[\p{Cc}\p{Cf}]/u.test(actor)) throw new CommerceError('Danh tính người thực hiện không hợp lệ.');
  return actor;
}
function unchanged(actual: number, expected: number) { if (actual !== expected) throw conflict(); }
function auditPage(page: number, pageSize: number, fallback: number) {
  const size = Number.isSafeInteger(pageSize) ? Math.max(1,Math.min(pageSize,50)) : fallback;
  const current = Number.isSafeInteger(page) ? Math.max(1,Math.min(page,1_000_000)) : 1;
  return { size,offset: (current - 1) * size };
}
function permissionList(value: unknown): AdminPermission[] {
  let parsed = value;
  if (typeof value === 'string') { try { parsed = JSON.parse(value); } catch { return []; } }
  return Array.isArray(parsed) ? [...new Set(parsed.filter((key): key is AdminPermission => typeof key === 'string' && adminPermissions.includes(key as AdminPermission)))] : [];
}
function staffDto(row: Row): StaffUser {
  return { id: String(row.id),username: String(row.username),name: String(row.name),email: String(row.email),roleId: String(row.role_id),roleName: String(row.role_name),status: row.status,version: postgresNumber(row.version),createdAt: postgresIso(row.created_at),updatedAt: postgresIso(row.updated_at),lastLoginAt: row.last_login_at ? postgresIso(row.last_login_at) : null };
}
function roleDto(row: Row): StaffRole {
  return { id: String(row.id),name: String(row.name),description: String(row.description),permissions: permissionList(row.permissions),status: row.status,version: postgresNumber(row.version),staffCount: postgresNumber(row.staff_count),createdAt: postgresIso(row.created_at),updatedAt: postgresIso(row.updated_at) };
}
function identityDto(row: Row): StaffSessionIdentity {
  return { id: String(row.id),username: String(row.username),name: String(row.name),passwordHash: String(row.password_hash),credentialVersion: postgresNumber(row.credential_version),roleId: String(row.role_id),roleVersion: postgresNumber(row.role_version),status: row.status,roleStatus: row.role_status,permissions: permissionList(row.permissions) };
}
function carrierDto(row: Row): Carrier {
  return { id: String(row.id),code: String(row.code),name: String(row.name),region: String(row.region),trackingUrl: String(row.tracking_url),baseFee: row.base_fee === null ? null : postgresNumber(row.base_fee),deliveryEstimate: String(row.delivery_estimate),status: row.status,version: postgresNumber(row.version),createdAt: postgresIso(row.created_at),updatedAt: postgresIso(row.updated_at) };
}

/** Async counterpart of createStaffStore. Migrations are run by the runtime owner. */
export function createPostgresStaffStore(pool: Pool) {
  const staffSelect = 'SELECT s.id,s.username,s.name,s.email,s.role_id,r.name AS role_name,s.status,s.version,s.created_at,s.updated_at,s.last_login_at FROM staff_users s JOIN staff_roles r ON r.id=s.role_id';
  const roleSelect = "SELECT r.*,(SELECT COUNT(*) FROM staff_users s WHERE s.role_id=r.id AND s.status<>'archived') AS staff_count FROM staff_roles r";
  async function role(query: Queryable, id: string): Promise<StaffRole | null> {
    if (!postgresUuid.test(id)) return null;
    const row = (await query.query(roleSelect + ' WHERE r.id=$1',[id])).rows[0];
    return row ? roleDto(row) : null;
  }
  async function staff(query: Queryable, id: string): Promise<StaffUser | null> {
    if (!postgresUuid.test(id)) return null;
    const row = (await query.query(staffSelect + ' WHERE s.id=$1',[id])).rows[0];
    return row ? staffDto(row) : null;
  }
  async function identity(query: Queryable, id: string): Promise<StaffSessionIdentity | null> {
    if (!postgresUuid.test(id)) return null;
    const row = (await query.query('SELECT s.id,s.username,s.name,s.password_hash,s.credential_version,s.role_id,s.status,r.version AS role_version,r.status AS role_status,r.permissions FROM staff_users s JOIN staff_roles r ON r.id=s.role_id WHERE s.id=$1',[id])).rows[0];
    return row ? identityDto(row) : null;
  }
  async function audit(client: PoolClient, actor: string, action: string, target: string) {
    await client.query('INSERT INTO staff_audit(id,actor,action,target_id) VALUES($1,$2,$3,$4)',[randomUUID(),actorName(actor),action,target]);
  }
  async function transaction<T>(action: (client: PoolClient) => Promise<T>): Promise<T> {
    try {
      return await withPostgresTransaction(pool,async client => {
        // Serialize configuration with login rechecks so a concurrent role
        // archive cannot leave a newly assigned staff member on that role.
        await postgresLock(client,1_414_021_717,'staff-configuration');
        return action(client);
      });
    } catch (error) {
      if ((error as { code?: string })?.code === '23505') throw new CommerceError('Tên đăng nhập, email hoặc tên vai trò đã tồn tại.',409);
      throw error;
    }
  }
  async function activeRole(client: PoolClient, id: string) {
    const selected = await role(client,id);
    if (!selected || selected.status !== 'active') throw new CommerceError('Vai trò không còn hoạt động.',409);
    return selected;
  }
  return {
    getStaff: (id: string) => staff(pool,id),
    getSessionIdentity: (id: string) => identity(pool,id),
    async listRoles(): Promise<StaffRole[]> {
      return (await pool.query(roleSelect + ' ORDER BY r.created_at,r.id LIMIT 200')).rows.map(roleDto);
    },
    async listStaff(filters: { query?: string; status?: StaffStatus | 'all'; roleId?: string } = {}, page = 1, pageSize = 8): Promise<StaffPage> {
      return withPostgresTransaction(pool,async client => {
        const clauses: string[] = []; const params: unknown[] = [];
        if (filters.query) { params.push(filters.query); clauses.push('(strpos(lower(s.username),lower($' + params.length + '))>0 OR strpos(lower(s.name),lower($' + params.length + '))>0 OR strpos(lower(s.email),lower($' + params.length + '))>0)'); }
        if (filters.status && filters.status !== 'all') { params.push(filters.status); clauses.push('s.status=$' + params.length); }
        if (filters.roleId) { if (!postgresUuid.test(filters.roleId)) clauses.push('false'); else { params.push(filters.roleId); clauses.push('s.role_id=$' + params.length); } }
        const where = clauses.length ? ' WHERE ' + clauses.join(' AND ') : '';
        const total = postgresNumber((await client.query('SELECT COUNT(*) AS total FROM staff_users s' + where,params)).rows[0].total);
        const bounds = postgresBounds(total,page,Number.isSafeInteger(pageSize) ? pageSize : 8,50);
        const items = (await client.query(staffSelect + where + ' ORDER BY s.created_at DESC,s.id DESC LIMIT $' + (params.length + 1) + ' OFFSET $' + (params.length + 2),[...params,bounds.pageSize,bounds.offset])).rows.map(staffDto);
        const summary = (await client.query("SELECT COUNT(*) AS total,COUNT(*) FILTER(WHERE status='active') AS active,COUNT(*) FILTER(WHERE status='locked') AS locked,COUNT(*) FILTER(WHERE status='archived') AS archived,(SELECT COUNT(*) FROM staff_roles WHERE status='active') AS roles FROM staff_users")).rows[0];
        return { items,total,page: bounds.page,pageSize: bounds.pageSize,pageCount: bounds.pageCount,summary: { total: postgresNumber(summary.total),active: postgresNumber(summary.active),locked: postgresNumber(summary.locked),archived: postgresNumber(summary.archived),roles: postgresNumber(summary.roles) } };
      },{ isolation: 'repeatable read',readOnly: true });
    },
    async saveRole(input: unknown, id: string | undefined, actor: string): Promise<StaffRole> {
      const value = validateRole(input,id !== undefined);
      return transaction(async client => {
        const nameKey = value.name.normalize('NFKC').toLowerCase();
        if (id) {
          const previous = await role(client,id);
          if (!previous) throw new CommerceError('Không tìm thấy vai trò.',404);
          if (previous.status === 'archived') throw new CommerceError('Vai trò đã lưu trữ.',409);
          unchanged(previous.version,value.expectedVersion!);
          const changed = await client.query('UPDATE staff_roles SET name=$1,name_key=$2,description=$3,permissions=$4,version=version+1,updated_at=clock_timestamp() WHERE id=$5 AND version=$6',[value.name,nameKey,value.description,JSON.stringify(value.permissions),id,value.expectedVersion]);
          if (changed.rowCount !== 1) throw conflict();
          await audit(client,actor,'role.updated',id);
          return (await role(client,id))!;
        }
        if (postgresNumber((await client.query('SELECT COUNT(*) AS total FROM staff_roles')).rows[0].total) >= 200) throw new CommerceError('Đã đạt giới hạn 200 vai trò.',409);
        const created = randomUUID();
        await client.query("INSERT INTO staff_roles(id,name,name_key,description,permissions,status,version) VALUES($1,$2,$3,$4,$5,'active',1)",[created,value.name,nameKey,value.description,JSON.stringify(value.permissions)]);
        await audit(client,actor,'role.created',created);
        return (await role(client,created))!;
      });
    },
    async archiveRole(id: string, expectedVersion: number, actor: string): Promise<StaffRole> {
      staffVersion(expectedVersion);
      return transaction(async client => {
        const selected = await role(client,id);
        if (!selected) throw new CommerceError('Không tìm thấy vai trò.',404);
        unchanged(selected.version,expectedVersion);
        if (selected.status === 'archived') return selected;
        if (selected.staffCount) throw new CommerceError('Cần chuyển vai trò hoặc lưu trữ nhân sự đang được gán trước.',409);
        const changed = await client.query("UPDATE staff_roles SET status='archived',version=version+1,updated_at=clock_timestamp() WHERE id=$1 AND version=$2",[id,expectedVersion]);
        if (changed.rowCount !== 1) throw conflict();
        await audit(client,actor,'role.archived',id);
        return (await role(client,id))!;
      });
    },
    async saveStaff(input: unknown, id: string | undefined, actor: string): Promise<StaffUser> {
      const value = validateStaff(input,id !== undefined);
      if (value.username === (process.env.ADMIN_USERNAME || 'admin').toLowerCase()) throw new CommerceError('Tên đăng nhập này dành cho tài khoản quản trị gốc.');
      const hash = value.password ? hashCustomerPassword(value.password) : undefined;
      return transaction(async client => {
        await activeRole(client,value.roleId);
        if (id) {
          const previous = await staff(client,id);
          if (!previous) throw new CommerceError('Không tìm thấy nhân sự.',404);
          if (previous.status === 'archived') throw new CommerceError('Tài khoản nhân sự đã lưu trữ.',409);
          unchanged(previous.version,value.expectedVersion!);
          const revoke = previous.roleId !== value.roleId || previous.status !== value.status || previous.username !== value.username ? 1 : 0;
          const changed = await client.query('UPDATE staff_users SET username=$1,name=$2,email=$3,role_id=$4,status=$5,credential_version=credential_version+$6,version=version+1,updated_at=clock_timestamp() WHERE id=$7 AND version=$8',[value.username,value.name,value.email,value.roleId,value.status,revoke,id,value.expectedVersion]);
          if (changed.rowCount !== 1) throw conflict();
          await audit(client,actor,'staff.updated',id);
          return (await staff(client,id))!;
        }
        const created = randomUUID();
        await client.query('INSERT INTO staff_users(id,username,name,email,password_hash,role_id,status,credential_version,version) VALUES($1,$2,$3,$4,$5,$6,$7,1,1)',[created,value.username,value.name,value.email,hash,value.roleId,value.status]);
        await audit(client,actor,'staff.created',created);
        return (await staff(client,created))!;
      });
    },
    async setStaffStatus(id: string, status: StaffStatus, expectedVersion: number, actor: string): Promise<StaffUser> {
      staffVersion(expectedVersion);
      if (!['active','locked','archived'].includes(status)) throw new CommerceError('Trạng thái nhân sự không hợp lệ.');
      return transaction(async client => {
        const previous = await staff(client,id);
        if (!previous) throw new CommerceError('Không tìm thấy nhân sự.',404);
        unchanged(previous.version,expectedVersion);
        if (previous.status === status) return previous;
        if (previous.status === 'archived') throw new CommerceError('Tài khoản đã lưu trữ, không thể kích hoạt lại.',409);
        if (status === 'active') await activeRole(client,previous.roleId);
        const changed = await client.query('UPDATE staff_users SET status=$1,credential_version=credential_version+1,version=version+1,updated_at=clock_timestamp() WHERE id=$2 AND version=$3',[status,id,expectedVersion]);
        if (changed.rowCount !== 1) throw conflict();
        await audit(client,actor,'staff.' + (status === 'active' ? 'unlocked' : status),id);
        return (await staff(client,id))!;
      });
    },
    async resetPassword(id: string, password: string, expectedVersion: number, actor: string): Promise<StaffUser> {
      staffVersion(expectedVersion);
      const hash = hashCustomerPassword(validateStaffPassword(password));
      return transaction(async client => {
        const previous = await staff(client,id);
        if (!previous) throw new CommerceError('Không tìm thấy nhân sự.',404);
        unchanged(previous.version,expectedVersion);
        if (previous.status === 'archived') throw new CommerceError('Tài khoản nhân sự đã lưu trữ.',409);
        const changed = await client.query('UPDATE staff_users SET password_hash=$1,credential_version=credential_version+1,version=version+1,updated_at=clock_timestamp() WHERE id=$2 AND version=$3',[hash,id,expectedVersion]);
        if (changed.rowCount !== 1) throw conflict();
        await audit(client,actor,'staff.password_reset',id);
        return (await staff(client,id))!;
      });
    },
    async authenticate(username: string, password: string): Promise<StaffSessionIdentity | null> {
      if (typeof username !== 'string' || typeof password !== 'string' || username.length > 100 || password.length > 200) return null;
      const row = (await pool.query('SELECT id FROM staff_users WHERE username=$1',[username.trim().toLowerCase()])).rows[0];
      const selected = row ? await identity(pool,String(row.id)) : null;
      const hash = selected?.passwordHash || dummyHash;
      const valid = /^[a-f0-9]{32}:[a-f0-9]{128}$/.test(hash) && verifyCustomerPassword(password,hash);
      if (!valid || !selected || selected.status !== 'active' || selected.roleStatus !== 'active') return null;
      return transaction(async client => {
        const current = await identity(client,selected.id);
        if (!current || current.status !== 'active' || current.roleStatus !== 'active' || current.credentialVersion !== selected.credentialVersion || current.roleVersion !== selected.roleVersion || current.passwordHash !== selected.passwordHash) return null;
        await client.query('UPDATE staff_users SET last_login_at=clock_timestamp() WHERE id=$1',[selected.id]);
        await audit(client,'staff:' + selected.id,'staff.login',selected.id);
        return current;
      });
    },
    async listAudit(page = 1, pageSize = 10): Promise<StaffAudit[]> {
      const { size,offset } = auditPage(page,pageSize,10);
      return (await pool.query('SELECT id,actor,action,target_id,created_at FROM staff_audit ORDER BY created_at DESC,sequence DESC LIMIT $1 OFFSET $2',[size,offset])).rows.map(row => ({ id: String(row.id),actor: String(row.actor),action: String(row.action),targetId: String(row.target_id),createdAt: postgresIso(row.created_at) }));
    },
  };
}

/** Async counterpart of createCarrierStore, including atomic actor audit. */
export function createPostgresCarrierStore(pool: Pool) {
  async function get(query: Queryable, id: string, lock = false): Promise<Carrier | null> {
    if (!postgresUuid.test(id)) return null;
    const row = (await query.query('SELECT * FROM shipping_carriers WHERE id=$1' + (lock ? ' FOR UPDATE' : ''),[id])).rows[0];
    return row ? carrierDto(row) : null;
  }
  async function transaction<T>(action: (client: PoolClient) => Promise<T>): Promise<T> {
    try { return await withPostgresTransaction(pool,action); }
    catch (error) { if ((error as { code?: string })?.code === '23505') throw new CommerceError('Mã nhà vận chuyển đã tồn tại.',409); throw error; }
  }
  async function audit(client: PoolClient, id: string, action: CarrierAudit['action'], version: number, actor = process.env.ADMIN_USERNAME || 'admin') {
    await client.query('INSERT INTO shipping_carrier_audit(id,carrier_id,actor,action,version) VALUES($1,$2,$3,$4,$5)',[randomUUID(),id,actorName(actor),action,version]);
  }
  return {
    get: (id: string) => get(pool,id),
    async list(filters: CarrierFilters = {}, page = 1, pageSize = 8): Promise<CarrierPage> {
      return withPostgresTransaction(pool,async client => {
        const clauses: string[] = []; const params: unknown[] = [];
        if (filters.query) { params.push(filters.query); clauses.push('(strpos(lower(code),lower($' + params.length + '))>0 OR strpos(lower(name),lower($' + params.length + '))>0)'); }
        if (filters.status && filters.status !== 'all') { params.push(filters.status); clauses.push('status=$' + params.length); }
        if (filters.region) { params.push(filters.region); clauses.push('region=$' + params.length); }
        const where = clauses.length ? ' WHERE ' + clauses.join(' AND ') : '';
        const total = postgresNumber((await client.query('SELECT COUNT(*) AS total FROM shipping_carriers' + where,params)).rows[0].total);
        const bounds = postgresBounds(total,page,Number.isSafeInteger(pageSize) ? pageSize : 8,50);
        const items = (await client.query('SELECT * FROM shipping_carriers' + where + ' ORDER BY created_at DESC,id DESC LIMIT $' + (params.length + 1) + ' OFFSET $' + (params.length + 2),[...params,bounds.pageSize,bounds.offset])).rows.map(carrierDto);
        const totals = (await client.query("SELECT COUNT(*) AS total,COUNT(*) FILTER(WHERE status='active') AS active,COUNT(*) FILTER(WHERE status='inactive') AS inactive,COUNT(*) FILTER(WHERE status='archived') AS archived,COUNT(*) FILTER(WHERE tracking_url<>'' AND status<>'archived') AS with_tracking FROM shipping_carriers")).rows[0];
        const regions = (await client.query("SELECT DISTINCT region FROM shipping_carriers WHERE region<>'' ORDER BY region LIMIT 100")).rows.map(row => String(row.region));
        return { items,total,page: bounds.page,pageSize: bounds.pageSize,pageCount: bounds.pageCount,regions,summary: { total: postgresNumber(totals.total),active: postgresNumber(totals.active),inactive: postgresNumber(totals.inactive),archived: postgresNumber(totals.archived),withTracking: postgresNumber(totals.with_tracking) } };
      },{ isolation: 'repeatable read',readOnly: true });
    },
    async save(input: unknown, id?: string, actor?: string): Promise<Carrier> {
      const value = validateCarrier(input,id !== undefined);
      return transaction(async client => {
        if (id) {
          const previous = await get(client,id,true);
          if (!previous) throw new CommerceError('Không tìm thấy nhà vận chuyển.',404);
          if (previous.status === 'archived') throw new CommerceError('Nhà vận chuyển đã lưu trữ; không thể chỉnh sửa.',409);
          unchanged(previous.version,value.expectedVersion!);
          const changed = await client.query('UPDATE shipping_carriers SET code=$1,name=$2,region=$3,tracking_url=$4,base_fee=$5,delivery_estimate=$6,status=$7,version=version+1,updated_at=clock_timestamp() WHERE id=$8 AND version=$9',[value.code,value.name,value.region,value.trackingUrl,value.baseFee,value.deliveryEstimate,value.status,id,value.expectedVersion]);
          if (changed.rowCount !== 1) throw conflict();
          await audit(client,id,'updated',previous.version + 1,actor);
          return (await get(client,id))!;
        }
        const created = randomUUID();
        await client.query('INSERT INTO shipping_carriers(id,code,name,region,tracking_url,base_fee,delivery_estimate,status,version) VALUES($1,$2,$3,$4,$5,$6,$7,$8,1)',[created,value.code,value.name,value.region,value.trackingUrl,value.baseFee,value.deliveryEstimate,value.status]);
        await audit(client,created,'created',1,actor);
        return (await get(client,created))!;
      });
    },
    async archive(id: string, expectedVersion: number, actor?: string): Promise<Carrier> {
      carrierVersion(expectedVersion);
      return transaction(async client => {
        const previous = await get(client,id,true);
        if (!previous) throw new CommerceError('Không tìm thấy nhà vận chuyển.',404);
        unchanged(previous.version,expectedVersion);
        if (previous.status === 'archived') return previous;
        const changed = await client.query("UPDATE shipping_carriers SET status='archived',version=version+1,updated_at=clock_timestamp() WHERE id=$1 AND version=$2",[id,expectedVersion]);
        if (changed.rowCount !== 1) throw conflict();
        await audit(client,id,'archived',previous.version + 1,actor);
        return (await get(client,id))!;
      });
    },
    async listAudit(carrierId: string, page = 1, pageSize = 10): Promise<CarrierAudit[]> {
      if (!postgresUuid.test(carrierId)) return [];
      const { size,offset } = auditPage(page,pageSize,10);
      return (await pool.query('SELECT id,carrier_id,actor,action,version,created_at FROM shipping_carrier_audit WHERE carrier_id=$1 ORDER BY version DESC,id DESC LIMIT $2 OFFSET $3',[carrierId,size,offset])).rows.map(row => ({ id: String(row.id),carrierId: String(row.carrier_id),actor: String(row.actor),action: row.action,version: postgresNumber(row.version),createdAt: postgresIso(row.created_at) }));
    },
  };
}

export type PostgresStaffStore = ReturnType<typeof createPostgresStaffStore>;
export type PostgresCarrierStore = ReturnType<typeof createPostgresCarrierStore>;
