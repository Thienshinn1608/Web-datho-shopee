import { createHmac } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { decryptAccounts, type DeliveredAccount } from './account-delivery.ts';

// The identity deliberately matches the original legacy inventory digest. Never
// store the credential itself in this registry, including quarantine evidence.
export function inventoryAccountDigest(account: DeliveredAccount) {
  const secret = process.env.SESSION_SECRET || '';
  if (secret.length < 32) throw new Error('SESSION_SECRET must contain at least 32 characters');
  if (!account || typeof account.email !== 'string' || !account.email.trim() || typeof account.password !== 'string' || !account.password) throw new Error('Thông tin tài khoản không hợp lệ.');
  return createHmac('sha256', secret).update('legacy-inventory:').update(JSON.stringify([account.email.trim().toLowerCase(), account.password])).digest('hex');
}

type Unit = { id: string; encrypted: string; payloadDigest: string; status: string; requestId: string | null };
type Claim = { digest: string; inventoryId: string | null; requestId: string | null; quarantined: number };
type Source = { kind: 'inventory' | 'delivery'; id: string; requestId: string | null; invalid?: boolean };
const validDigest = (value: string) => /^[a-f0-9]{64}$/.test(value);

export function createLegacyCredentialRegistry(db: DatabaseSync, unavailable: (message: string) => Error) {
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS legacy_credential_registry (
      digest TEXT PRIMARY KEY, inventoryId TEXT, requestId TEXT, quarantined INTEGER NOT NULL CHECK(quarantined IN (0,1)), createdAt TEXT NOT NULL
    ) STRICT`);
    db.exec(`CREATE TABLE IF NOT EXISTS legacy_credential_quarantines (
      digest TEXT NOT NULL, sourceKind TEXT NOT NULL, sourceId TEXT NOT NULL, requestId TEXT, reason TEXT NOT NULL, createdAt TEXT NOT NULL,
      PRIMARY KEY(digest,sourceKind,sourceId)
    ) STRICT`);
    db.exec('CREATE INDEX IF NOT EXISTS legacy_credential_quarantine_source_idx ON legacy_credential_quarantines(sourceKind,sourceId)');
    db.exec('CREATE TABLE IF NOT EXISTS legacy_credential_migrations (version INTEGER PRIMARY KEY, appliedAt TEXT NOT NULL) STRICT');
    if (!db.prepare('SELECT 1 FROM legacy_credential_migrations WHERE version=1').get()) {
      const encryptedHistory = db.prepare("SELECT 1 FROM account_inventory WHERE encrypted<>'' UNION ALL SELECT 1 FROM delivered_accounts LIMIT 1").get();
      if (encryptedHistory && (process.env.SESSION_SECRET || '').length < 32) throw new Error('SESSION_SECRET must contain at least 32 characters before migrating encrypted legacy credentials');
      const now = new Date().toISOString();
      const groups = new Map<string, Source[]>();
      const add = (digest: string, source: Source) => {
        const sources = groups.get(digest) ?? []; sources.push(source); groups.set(digest, sources);
      };
      const quarantine = (digest: string, source: Source, reason: string) => {
        db.prepare('INSERT OR IGNORE INTO legacy_credential_quarantines VALUES (?,?,?,?,?,?)').run(digest, source.kind, source.id, source.requestId, reason, now);
      };
      for (const unit of db.prepare('SELECT id,encrypted,payloadDigest,status,requestId FROM account_inventory').all() as Unit[]) {
        const source: Source = { kind: 'inventory', id: unit.id, requestId: unit.requestId, invalid:
          !['available','reserved','sold','retired'].includes(unit.status) || (unit.status === 'available' && unit.requestId !== null) || (['reserved','sold'].includes(unit.status) && !unit.requestId) };
        let digest = validDigest(unit.payloadDigest) ? unit.payloadDigest : '';
        try {
          if (unit.encrypted) {
            const accounts = decryptAccounts(unit.encrypted);
            if (!Array.isArray(accounts) || accounts.length !== 1) throw new Error('Invalid inventory payload');
            const actual = inventoryAccountDigest(accounts[0]);
            if (unit.payloadDigest && unit.payloadDigest !== actual) {
              // Deny both the stored identity and ciphertext identity; neither
              // can safely be selected as the historical source of truth.
              source.invalid = true;
              if (digest) add(digest, { ...source });
              digest = actual;
            } else digest = actual;
            if (!source.invalid) db.prepare('UPDATE account_inventory SET payloadDigest=? WHERE id=?').run(digest, unit.id);
          } else if (!digest || unit.status !== 'retired') source.invalid = true;
        } catch { source.invalid = true; }
        if (digest) add(digest, source);
        else quarantine('', source, 'identity_unrecoverable');
      }
      for (const row of db.prepare('SELECT requestId,encrypted FROM delivered_accounts').all() as {requestId:string;encrypted:string}[]) {
        try {
          const accounts = decryptAccounts(row.encrypted);
          if (!Array.isArray(accounts) || !accounts.length) throw new Error('Invalid delivery payload');
          // Each occurrence is evidence: duplicates in one old batch are also
          // ambiguous even though the request owner is the same.
          accounts.forEach((account, index) => add(inventoryAccountDigest(account), { kind: 'delivery', id: row.requestId + ':' + index, requestId: row.requestId }));
        } catch { quarantine('', { kind: 'delivery', id: row.requestId, requestId: row.requestId }, 'identity_unrecoverable'); }
      }
      for (const [digest, sources] of groups) {
        const inventory = sources.filter(source => source.kind === 'inventory');
        const deliveries = sources.filter(source => source.kind === 'delivery');
        const owners = new Set(deliveries.map(source => source.requestId));
        const owner = deliveries[0]?.requestId ?? inventory[0]?.requestId ?? null;
        const conflict = sources.some(source => source.invalid) || inventory.length > 1 || deliveries.length > 1 || owners.size > 1 ||
          (inventory.length === 1 && deliveries.length === 1 && (inventory[0].requestId !== owner || !owner));
        const existing = db.prepare('SELECT digest FROM legacy_credential_registry WHERE digest=?').get(digest);
        if (existing) {
          // A surviving tombstone must never be overwritten by a re-run.
          db.prepare('UPDATE legacy_credential_registry SET quarantined=1 WHERE digest=?').run(digest);
        } else db.prepare('INSERT INTO legacy_credential_registry VALUES (?,?,?,?,?)').run(digest, inventory.length === 1 ? inventory[0].id : null, owner, conflict ? 1 : 0, now);
        if (conflict || existing) for (const source of sources) quarantine(digest, source, source.invalid ? 'identity_mismatch' : 'duplicate_identity');
      }
      db.prepare('INSERT INTO legacy_credential_migrations VALUES (1,?)').run(now);
    }
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }

  const claim = (digest: string) => db.prepare('SELECT digest,inventoryId,requestId,quarantined FROM legacy_credential_registry WHERE digest=?').get(digest) as Claim | undefined;
  const unitUsable = (unit: Unit) => {
    const current = claim(unit.payloadDigest);
    return Boolean(current && !current.quarantined && current.inventoryId === unit.id && (!current.requestId || current.requestId === unit.requestId) && !db.prepare(
      "SELECT 1 FROM legacy_credential_quarantines WHERE sourceKind='inventory' AND sourceId=?"
    ).get(unit.id));
  };
  const assertRecoverable = () => {
    // An old erased delivery without a digest cannot be reconstructed. Fail
    // closed instead of pretending its identity is available for resale.
    if (db.prepare("SELECT 1 FROM legacy_credential_quarantines WHERE digest='' LIMIT 1").get()) throw unavailable('Có thông tin tài khoản cũ không thể khôi phục định danh; cần Admin đối soát trước khi nhập hoặc giao tài khoản.');
  };
  const heldUnits = (requestId: string) => db.prepare("SELECT id,encrypted,payloadDigest,status,requestId FROM account_inventory WHERE requestId=? AND status='reserved' ORDER BY createdAt,id").all(requestId) as Unit[];
  return {
    assertRecoverable,
    listQuarantines() {
      return (db.prepare('SELECT sourceKind,sourceId,requestId,reason,min(createdAt) AS createdAt FROM legacy_credential_quarantines GROUP BY sourceKind,sourceId,requestId,reason ORDER BY createdAt,sourceKind,sourceId').all() as {sourceKind:string;sourceId:string;requestId:string|null;reason:string;createdAt:string}[]).map(row => ({ ...row }));
    },
    registerImport(inventoryId: string, account: DeliveredAccount) {
      assertRecoverable();
      const digest = inventoryAccountDigest(account);
      if (claim(digest)) throw unavailable('Tài khoản bị trùng, đã tồn tại hoặc được dùng trong kho hay đơn giao trước đó.');
      db.prepare('INSERT INTO legacy_credential_registry VALUES (?,?,NULL,0,?)').run(digest, inventoryId, new Date().toISOString());
      return digest;
    },
    reservedAccounts(requestId: string): DeliveredAccount[] {
      assertRecoverable();
      const units = heldUnits(requestId);
      if (!units.length) return [];
      return units.map(unit => {
        if (!unitUsable(unit)) throw unavailable('Tài khoản giữ chỗ bị trùng hoặc chưa rõ định danh; cần giao tài khoản mới để đối soát.');
        try {
          const accounts = decryptAccounts(unit.encrypted);
          if (accounts.length !== 1 || inventoryAccountDigest(accounts[0]) !== unit.payloadDigest) throw new Error('Identity mismatch');
          return accounts[0];
        } catch { throw unavailable('Thông tin tài khoản giữ chỗ không khớp định danh; cần Admin đối soát.'); }
      });
    },
    registerDelivery(requestId: string, accounts: DeliveredAccount[]) {
      assertRecoverable();
      const digests = accounts.map(inventoryAccountDigest);
      if (new Set(digests).size !== digests.length) throw unavailable('Thông tin tài khoản bị trùng trong lần giao này.');
      const units = heldUnits(requestId);
      for (const unit of units) {
        if (unitUsable(unit) && !digests.includes(unit.payloadDigest)) throw unavailable('Phải giao đủ tài khoản đang giữ chỗ của đơn, không thay bằng tài khoản khác.');
      }
      for (const digest of digests) {
        const current = claim(digest);
        if (current) {
          if (current.quarantined) throw unavailable('Tài khoản bị trùng hoặc đã được dùng; không thể giao lại.');
          if (current.inventoryId) {
            const unit = db.prepare('SELECT id,encrypted,payloadDigest,status,requestId FROM account_inventory WHERE id=?').get(current.inventoryId) as Unit | undefined;
            if (!unit || !unitUsable(unit) || unit.requestId !== requestId || !['reserved','sold'].includes(unit.status)) throw unavailable('Tài khoản đang được giữ hoặc đã được dùng cho đơn khác.');
            // Never trust a digest if its live ciphertext was changed out of band.
            try {
              const stored = decryptAccounts(unit.encrypted);
              if (stored.length !== 1 || inventoryAccountDigest(stored[0]) !== digest) throw new Error('Identity mismatch');
            } catch { throw unavailable('Thông tin tài khoản giữ chỗ không khớp định danh; cần Admin đối soát.'); }
          } else if (current.requestId !== requestId) throw unavailable('Tài khoản đã được dùng trong một đơn giao trước đó.');
          db.prepare('UPDATE legacy_credential_registry SET requestId=? WHERE digest=?').run(requestId, digest);
        } else db.prepare('INSERT INTO legacy_credential_registry VALUES (?,NULL,?,0,?)').run(digest, requestId, new Date().toISOString());
      }
      // A fresh manual replacement may remedy ambiguous holds, but may never
      // release another customer's row or recycle the conflicting credential.
      for (const unit of units) if (!unitUsable(unit)) db.prepare("UPDATE account_inventory SET status='retired',updatedAt=? WHERE id=? AND requestId=? AND status='reserved'").run(new Date().toISOString(), unit.id, requestId);
    },
  };
}
