import { randomUUID } from 'node:crypto';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import { CommerceError } from '../commerce/types.ts';
import { carrierVersion, validateCarrier, type Carrier, type CarrierAudit, type CarrierFilters, type CarrierRepository } from '../admin/carriers.ts';

export function createCarrierStore(db: DatabaseSync): CarrierRepository {
  db.exec(`CREATE TABLE IF NOT EXISTS carrier_schema_migrations (version INTEGER PRIMARY KEY,appliedAt TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS shipping_carriers (
      id TEXT PRIMARY KEY,code TEXT NOT NULL UNIQUE,name TEXT NOT NULL,region TEXT NOT NULL DEFAULT '',trackingUrl TEXT NOT NULL DEFAULT '',
      baseFee INTEGER CHECK(baseFee IS NULL OR (baseFee>=0 AND baseFee<=1000000000)),deliveryEstimate TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL CHECK(status IN ('active','inactive','archived')),version INTEGER NOT NULL CHECK(version>=1),createdAt TEXT NOT NULL,updatedAt TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS shipping_carriers_status_idx ON shipping_carriers(status,createdAt DESC,id);
    CREATE TABLE IF NOT EXISTS shipping_carrier_audit (id TEXT PRIMARY KEY,carrierId TEXT NOT NULL REFERENCES shipping_carriers(id) ON DELETE RESTRICT,actor TEXT NOT NULL,action TEXT NOT NULL CHECK(action IN ('created','updated','archived')),version INTEGER NOT NULL CHECK(version>=1),createdAt TEXT NOT NULL) STRICT;
    CREATE INDEX IF NOT EXISTS shipping_carrier_audit_carrier_idx ON shipping_carrier_audit(carrierId,createdAt DESC,id);`);
  db.prepare('INSERT OR IGNORE INTO carrier_schema_migrations(version,appliedAt) VALUES(1,?)').run(new Date().toISOString());
  const auditColumns = new Set((db.prepare('PRAGMA table_info(shipping_carrier_audit)').all() as { name: string }[]).map(column => column.name));
  if (!auditColumns.has('actor')) db.exec("ALTER TABLE shipping_carrier_audit ADD COLUMN actor TEXT NOT NULL DEFAULT 'admin'");
  db.prepare('INSERT OR IGNORE INTO carrier_schema_migrations(version,appliedAt) VALUES(2,?)').run(new Date().toISOString());
  function get(id: string): Carrier | null { return (db.prepare('SELECT * FROM shipping_carriers WHERE id=?').get(id) as Carrier | undefined) || null; }
  function transaction<T>(action: () => T): T {
    db.exec('BEGIN IMMEDIATE');
    try { const result = action(); db.exec('COMMIT'); return result; }
    catch (error) { db.exec('ROLLBACK'); if (error instanceof Error && error.message.includes('UNIQUE constraint failed: shipping_carriers.code')) throw new CommerceError('Mã nhà vận chuyển đã tồn tại.', 409); throw error; }
  }
  function audit(id: string, action: CarrierAudit['action'], version: number, at: string, actor = process.env.ADMIN_USERNAME || 'admin') {
    if (!actor || actor.length > 150 || /[\p{Cc}\p{Cf}]/u.test(actor)) throw new CommerceError('Danh tính người thực hiện không hợp lệ.');
    db.prepare('INSERT INTO shipping_carrier_audit(id,carrierId,actor,action,version,createdAt) VALUES(?,?,?,?,?,?)').run(randomUUID(), id, actor, action, version, at);
  }
  return {
    get,
    list(filters: CarrierFilters = {}, page = 1, pageSize = 8) {
      const clauses: string[] = []; const params: SQLInputValue[] = [];
      if (filters.query) { clauses.push('(instr(lower(code),lower(?))>0 OR instr(lower(name),lower(?))>0)'); params.push(filters.query, filters.query); }
      if (filters.status && filters.status !== 'all') { clauses.push('status=?'); params.push(filters.status); }
      if (filters.region) { clauses.push('region=?'); params.push(filters.region); }
      const where = clauses.length ? ' WHERE ' + clauses.join(' AND ') : '';
      const total = Number(db.prepare('SELECT COUNT(*) AS total FROM shipping_carriers' + where).get(...params)!.total);
      const size = Number.isSafeInteger(pageSize) ? Math.max(1, Math.min(pageSize, 50)) : 8;
      const pageCount = Math.max(1, Math.ceil(total / size));
      const current = Number.isSafeInteger(page) ? Math.max(1, Math.min(page, pageCount)) : 1;
      const items = db.prepare('SELECT * FROM shipping_carriers' + where + ' ORDER BY createdAt DESC,id DESC LIMIT ? OFFSET ?').all(...params, size, (current - 1) * size) as Carrier[];
      const totals = db.prepare(`SELECT COUNT(*) AS total,COALESCE(SUM(status='active'),0) AS active,COALESCE(SUM(status='inactive'),0) AS inactive,COALESCE(SUM(status='archived'),0) AS archived,COALESCE(SUM(trackingUrl<>'' AND status<>'archived'),0) AS withTracking FROM shipping_carriers`).get()!;
      const regions = (db.prepare("SELECT DISTINCT region FROM shipping_carriers WHERE region<>'' ORDER BY region LIMIT 100").all() as {region:string}[]).map(row => row.region);
      return { items, total, page: current, pageSize: size, pageCount, regions, summary: { total: Number(totals.total), active: Number(totals.active), inactive: Number(totals.inactive), archived: Number(totals.archived), withTracking: Number(totals.withTracking) } };
    },
    save(input: unknown, id?: string, actor?: string) {
      const value = validateCarrier(input, id !== undefined);
      return transaction(() => {
        const at = new Date().toISOString();
        if (id) {
          const previous = get(id);
          if (!previous) throw new CommerceError('Không tìm thấy nhà vận chuyển.', 404);
          if (previous.status === 'archived') throw new CommerceError('Nhà vận chuyển đã lưu trữ; không thể chỉnh sửa.', 409);
          if (previous.version !== value.expectedVersion) throw new CommerceError('Dữ liệu đã được cập nhật ở nơi khác. Vui lòng tải lại.', 409);
          const changed = db.prepare('UPDATE shipping_carriers SET code=?,name=?,region=?,trackingUrl=?,baseFee=?,deliveryEstimate=?,status=?,version=version+1,updatedAt=? WHERE id=? AND version=?').run(value.code,value.name,value.region,value.trackingUrl,value.baseFee,value.deliveryEstimate,value.status,at,id,value.expectedVersion!);
          if (Number(changed.changes) !== 1) throw new CommerceError('Dữ liệu đã được cập nhật ở nơi khác. Vui lòng tải lại.', 409);
          audit(id, 'updated', previous.version + 1, at, actor);
          return get(id)!;
        }
        const createdId = randomUUID();
        db.prepare('INSERT INTO shipping_carriers(id,code,name,region,trackingUrl,baseFee,deliveryEstimate,status,version,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?,?,1,?,?)').run(createdId,value.code,value.name,value.region,value.trackingUrl,value.baseFee,value.deliveryEstimate,value.status,at,at);
        audit(createdId, 'created', 1, at, actor);
        return get(createdId)!;
      });
    },
    archive(id: string, expectedVersion: number, actor?: string) {
      carrierVersion(expectedVersion);
      return transaction(() => {
        const previous = get(id);
        if (!previous) throw new CommerceError('Không tìm thấy nhà vận chuyển.', 404);
        if (previous.version !== expectedVersion) throw new CommerceError('Dữ liệu đã được cập nhật ở nơi khác. Vui lòng tải lại.', 409);
        if (previous.status === 'archived') return previous;
        const at = new Date().toISOString();
        const changed = db.prepare("UPDATE shipping_carriers SET status='archived',version=version+1,updatedAt=? WHERE id=? AND version=?").run(at,id,expectedVersion);
        if (Number(changed.changes) !== 1) throw new CommerceError('Dữ liệu đã được cập nhật ở nơi khác. Vui lòng tải lại.', 409);
        audit(id, 'archived', previous.version + 1, at, actor);
        return get(id)!;
      });
    },
    listAudit(carrierId: string, page = 1, pageSize = 10) {
      const size = Number.isSafeInteger(pageSize) ? Math.max(1, Math.min(pageSize, 50)) : 10;
      const current = Number.isSafeInteger(page) ? Math.max(1, Math.min(page, 1_000_000)) : 1;
      return db.prepare('SELECT * FROM shipping_carrier_audit WHERE carrierId=? ORDER BY version DESC,id DESC LIMIT ? OFFSET ?').all(carrierId,size,(current-1)*size) as CarrierAudit[];
    },
  };
}
