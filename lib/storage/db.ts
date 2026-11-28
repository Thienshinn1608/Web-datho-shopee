import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { accountFee, accountPlans, orderFee, vouchers, type PaymentStatus, type RequestInput, type RequestRecord, type Status } from '../orders/requests.ts';
import { decryptAccounts, encryptAccounts, type DeliveredAccount } from '../orders/account-delivery.ts';
import type { PrivacyRequestRecord, PrivacyRequestStatus, PrivacyRequestType } from '../privacy/privacy.ts';
import { createCommerceStore } from '../commerce/store.ts';
import { ShippingError, validateShipmentUpdate, type RequestShipment, type ShipmentUpdateInput } from '../orders/shipping.ts';
import { isLegacySalesFingerprintApproved, LegacySalesPolicyError, reviewLegacySales } from '../orders/sales-policy.ts';
import { createLegacyCredentialRegistry, inventoryAccountDigest } from '../orders/credential-registry.ts';
import { createLegacySupportStore } from '../orders/support.ts';
import { createCarrierStore } from './carriers.ts';
import { createStaffStore } from './staff.ts';

import { IdempotencyConflictError, RegistrationCooldownError, EmailVerificationError, InventoryUnavailableError } from './errors.ts';
export { IdempotencyConflictError, RegistrationCooldownError, EmailVerificationError, InventoryUnavailableError } from './errors.ts';

type Customer = {
  id: string; name: string; email: string; phone: string | null; passwordHash: string;
  privacyConsentVersion: string; privacyConsentedAt: string; createdAt: string;
};
function pagination(total: number, page: number, pageSize: number) {
  const size = Number.isSafeInteger(pageSize) ? Math.min(100, Math.max(1, pageSize)) : 25;
  const pageCount = Math.max(1, Math.ceil(total / size));
  const currentPage = Number.isSafeInteger(page) ? Math.min(pageCount, Math.max(1, page)) : 1;
  return { page: currentPage, pageSize: size, pageCount, offset: (currentPage - 1) * size };
}

export function createStore(db: DatabaseSync) {
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA journal_mode = WAL');
  db.exec("CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL DEFAULT '', phone TEXT UNIQUE, passwordHash TEXT NOT NULL, privacyConsentVersion TEXT NOT NULL DEFAULT '', privacyConsentedAt TEXT NOT NULL DEFAULT '', createdAt TEXT NOT NULL) STRICT");
  db.exec(`CREATE TABLE IF NOT EXISTS requests (
    id TEXT PRIMARY KEY, type TEXT NOT NULL, accountPlan TEXT NOT NULL DEFAULT '', productUrl TEXT NOT NULL, productDetails TEXT NOT NULL DEFAULT '', voucher TEXT NOT NULL, warranty INTEGER NOT NULL DEFAULT 0,
    quantity INTEGER NOT NULL, name TEXT NOT NULL, phone TEXT NOT NULL, email TEXT NOT NULL, address TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL, status TEXT NOT NULL, internalNote TEXT NOT NULL, feeAmount INTEGER NOT NULL DEFAULT 0, paymentStatus TEXT NOT NULL DEFAULT 'not_required',
    privacyConsentVersion TEXT NOT NULL DEFAULT '', privacyConsentedAt TEXT NOT NULL DEFAULT '',
    createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
  ) STRICT`);
  db.exec('CREATE TABLE IF NOT EXISTS delivered_accounts (requestId TEXT PRIMARY KEY REFERENCES requests(id), encrypted TEXT NOT NULL) STRICT');
  db.exec('CREATE TABLE IF NOT EXISTS sepay_transactions (transactionId TEXT PRIMARY KEY, requestId TEXT NOT NULL, amount INTEGER NOT NULL, payload TEXT NOT NULL, createdAt TEXT NOT NULL) STRICT');
  db.exec('CREATE INDEX IF NOT EXISTS sepay_transactions_request_idx ON sepay_transactions(requestId, createdAt DESC)');
  db.exec(`CREATE TABLE IF NOT EXISTS voucher_inventory (
    voucher TEXT PRIMARY KEY, tracked INTEGER NOT NULL DEFAULT 0, stockCount INTEGER NOT NULL DEFAULT 0,
    reservedCount INTEGER NOT NULL DEFAULT 0, updatedAt TEXT NOT NULL
  ) STRICT`);
  db.exec(`CREATE TABLE IF NOT EXISTS account_inventory (
    id TEXT PRIMARY KEY, plan TEXT NOT NULL, encrypted TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'available',
    requestId TEXT REFERENCES requests(id), createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
  ) STRICT`);
  db.exec('CREATE INDEX IF NOT EXISTS account_inventory_available_idx ON account_inventory(plan, status, createdAt, id)');
  db.exec('CREATE INDEX IF NOT EXISTS account_inventory_request_idx ON account_inventory(requestId, status)');
  const accountInventoryColumns = new Set((db.prepare('PRAGMA table_info(account_inventory)').all() as {name:string}[]).map(column => column.name));
  if (!accountInventoryColumns.has('payloadDigest')) db.exec("ALTER TABLE account_inventory ADD COLUMN payloadDigest TEXT NOT NULL DEFAULT ''");
  const now = new Date().toISOString();
  for (const voucher of vouchers) {
    db.prepare('INSERT OR IGNORE INTO voucher_inventory (voucher, tracked, stockCount, reservedCount, updatedAt) VALUES (?, 0, 0, 0, ?)').run(voucher, now);
  }
  db.exec(`CREATE TABLE IF NOT EXISTS privacy_requests (
    id TEXT PRIMARY KEY, userId TEXT, requestId TEXT, phone TEXT NOT NULL, type TEXT NOT NULL, message TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'new', internalNote TEXT NOT NULL DEFAULT '', createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
  ) STRICT`);
  db.exec('CREATE TABLE IF NOT EXISTS submission_keys (key TEXT NOT NULL, actorHash TEXT NOT NULL, fingerprint TEXT NOT NULL, requestId TEXT NOT NULL, createdAt TEXT NOT NULL, PRIMARY KEY (key, actorHash)) STRICT');
  db.exec('CREATE INDEX IF NOT EXISTS submission_keys_createdAt_idx ON submission_keys(createdAt)');
  const existingUsers = new Set((db.prepare('PRAGMA table_info(users)').all() as { name: string }[]).map(column => column.name));
  if (!existingUsers.has('privacyConsentVersion')) db.exec("ALTER TABLE users ADD COLUMN privacyConsentVersion TEXT NOT NULL DEFAULT ''");
  if (!existingUsers.has('privacyConsentedAt')) db.exec("ALTER TABLE users ADD COLUMN privacyConsentedAt TEXT NOT NULL DEFAULT ''");
  const userColumns = db.prepare('PRAGMA table_info(users)').all() as { name: string; notnull: number }[];
  if (!userColumns.some(column => column.name === 'email') || userColumns.some(column => column.name === 'phone' && column.notnull === 1)) {
    // SQLite DROP TABLE executes referential actions even during a table swap.
    // Disable them before BEGIN, preserve every ID, then verify before commit.
    db.exec('PRAGMA foreign_keys = OFF');
    try {
      if (Number(db.prepare('PRAGMA foreign_keys').get()!.foreign_keys) !== 0) throw new Error('Users schema migration must run outside an existing transaction.');
      db.exec('BEGIN IMMEDIATE');
      try {
        // Another initializer may have completed the swap while this one waited.
        const freshColumns = db.prepare('PRAGMA table_info(users)').all() as { name: string; notnull: number }[];
        if (!freshColumns.some(column => column.name === 'email') || freshColumns.some(column => column.name === 'phone' && column.notnull === 1)) {
          db.exec("CREATE TABLE users_migrating (id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL DEFAULT '', phone TEXT UNIQUE, passwordHash TEXT NOT NULL, privacyConsentVersion TEXT NOT NULL DEFAULT '', privacyConsentedAt TEXT NOT NULL DEFAULT '', createdAt TEXT NOT NULL) STRICT");
          const emailColumn = freshColumns.some(column => column.name === 'email') ? 'email' : "''";
          db.exec(`INSERT INTO users_migrating (id,name,email,phone,passwordHash,privacyConsentVersion,privacyConsentedAt,createdAt)
            SELECT id,name,${emailColumn},phone,passwordHash,privacyConsentVersion,privacyConsentedAt,createdAt FROM users`);
          db.exec('DROP TABLE users');
          db.exec('ALTER TABLE users_migrating RENAME TO users');
        }
        db.exec("CREATE UNIQUE INDEX IF NOT EXISTS users_email_unique ON users(email) WHERE email <> ''");
        if (db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('Users schema migration foreign-key check failed.');
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    } finally { db.exec('PRAGMA foreign_keys = ON'); }
  }
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS users_email_unique ON users(email) WHERE email <> ''");
  db.exec(`CREATE TABLE IF NOT EXISTS pending_registrations (
    email TEXT PRIMARY KEY, name TEXT NOT NULL, passwordHash TEXT NOT NULL, privacyConsentVersion TEXT NOT NULL,
    otpHash TEXT NOT NULL, expiresAt INTEGER NOT NULL, attempts INTEGER NOT NULL, lastSentAt INTEGER NOT NULL
  ) STRICT`);
  db.exec(`CREATE TABLE IF NOT EXISTS password_resets (
    email TEXT PRIMARY KEY, otpHash TEXT NOT NULL, expiresAt INTEGER NOT NULL,
    attempts INTEGER NOT NULL, lastSentAt INTEGER NOT NULL
  ) STRICT`);
  const existing = new Set((db.prepare('PRAGMA table_info(requests)').all() as { name: string }[]).map(column => column.name));
  if (!existing.has('productDetails')) db.exec("ALTER TABLE requests ADD COLUMN productDetails TEXT NOT NULL DEFAULT ''");
  if (!existing.has('accountPlan')) db.exec("ALTER TABLE requests ADD COLUMN accountPlan TEXT NOT NULL DEFAULT ''");
  if (!existing.has('warranty')) db.exec('ALTER TABLE requests ADD COLUMN warranty INTEGER NOT NULL DEFAULT 0');
  if (!existing.has('address')) db.exec("ALTER TABLE requests ADD COLUMN address TEXT NOT NULL DEFAULT ''");
  if (!existing.has('feeAmount')) db.exec('ALTER TABLE requests ADD COLUMN feeAmount INTEGER NOT NULL DEFAULT 0');
  if (!existing.has('paymentStatus')) db.exec("ALTER TABLE requests ADD COLUMN paymentStatus TEXT NOT NULL DEFAULT 'not_required'");
  if (!existing.has('userId')) db.exec('ALTER TABLE requests ADD COLUMN userId TEXT');
  if (!existing.has('privacyConsentVersion')) db.exec("ALTER TABLE requests ADD COLUMN privacyConsentVersion TEXT NOT NULL DEFAULT ''");
  if (!existing.has('privacyConsentedAt')) db.exec("ALTER TABLE requests ADD COLUMN privacyConsentedAt TEXT NOT NULL DEFAULT ''");
  if (!existing.has('salesReviewFingerprint')) db.exec("ALTER TABLE requests ADD COLUMN salesReviewFingerprint TEXT NOT NULL DEFAULT ''");
  db.exec('CREATE INDEX IF NOT EXISTS requests_created_id_idx ON requests(createdAt DESC, id DESC)');
  db.exec('CREATE INDEX IF NOT EXISTS requests_user_created_id_idx ON requests(userId, createdAt DESC, id DESC)');
  db.exec('CREATE INDEX IF NOT EXISTS requests_type_created_id_idx ON requests(type, createdAt DESC, id DESC)');
  db.exec('CREATE INDEX IF NOT EXISTS requests_status_created_id_idx ON requests(status, createdAt DESC, id DESC)');
  db.exec('CREATE INDEX IF NOT EXISTS requests_payment_created_id_idx ON requests(paymentStatus, createdAt DESC, id DESC)');
  db.exec('CREATE INDEX IF NOT EXISTS privacy_requests_created_id_idx ON privacy_requests(createdAt DESC, id DESC)');
  db.exec(`CREATE TABLE IF NOT EXISTS payment_transaction_registry (
    transactionId TEXT PRIMARY KEY, domain TEXT NOT NULL, orderId TEXT NOT NULL, createdAt TEXT NOT NULL
  ) STRICT`);
  db.exec(`CREATE TABLE IF NOT EXISTS request_reservations (
    requestId TEXT PRIMARY KEY REFERENCES requests(id), kind TEXT NOT NULL, resource TEXT NOT NULL,
    quantity INTEGER NOT NULL CHECK(quantity > 0), state TEXT NOT NULL CHECK(state IN ('reserved','released','consumed')), expiresAt TEXT NOT NULL
  ) STRICT`);
  db.exec(`CREATE TABLE IF NOT EXISTS request_shipments (
    requestId TEXT PRIMARY KEY REFERENCES requests(id),
    status TEXT NOT NULL CHECK(status IN ('preparing','shipped','delivered','returned')),
    carrier TEXT NOT NULL, trackingNumber TEXT NOT NULL,
    version INTEGER NOT NULL CHECK(version > 0), updatedAt TEXT NOT NULL
  ) STRICT`);
  db.exec(`CREATE TABLE IF NOT EXISTS request_shipment_events (
    requestId TEXT NOT NULL REFERENCES request_shipments(requestId),
    version INTEGER NOT NULL CHECK(version > 0),
    status TEXT NOT NULL CHECK(status IN ('preparing','shipped','delivered','returned')),
    carrier TEXT NOT NULL, trackingNumber TEXT NOT NULL, createdAt TEXT NOT NULL,
    PRIMARY KEY(requestId, version)
  ) STRICT`);
  db.exec('CREATE TABLE IF NOT EXISTS legacy_migrations (version INTEGER PRIMARY KEY, appliedAt TEXT NOT NULL) STRICT');
  db.exec('CREATE TABLE IF NOT EXISTS legacy_voucher_quarantines (voucher TEXT PRIMARY KEY REFERENCES voucher_inventory(voucher),heldCount INTEGER NOT NULL CHECK(heldCount>0),createdAt TEXT NOT NULL,resolvedAt TEXT) STRICT');
  db.exec('CREATE TABLE IF NOT EXISTS legacy_voucher_candidates (requestId TEXT PRIMARY KEY REFERENCES requests(id),voucher TEXT NOT NULL REFERENCES legacy_voucher_quarantines(voucher)) STRICT');
  db.exec('CREATE TABLE IF NOT EXISTS legacy_voucher_reconciliation_audit (id TEXT PRIMARY KEY,voucher TEXT NOT NULL REFERENCES voucher_inventory(voucher),heldCount INTEGER NOT NULL,mappedCount INTEGER NOT NULL,releasedCount INTEGER NOT NULL,requestIds TEXT NOT NULL,reason TEXT NOT NULL,createdAt TEXT NOT NULL) STRICT');
  db.exec("CREATE TRIGGER IF NOT EXISTS legacy_reconciliation_no_update BEFORE UPDATE ON legacy_voucher_reconciliation_audit BEGIN SELECT RAISE(ABORT,'Legacy reconciliation audit is immutable'); END");
  db.exec("CREATE TRIGGER IF NOT EXISTS legacy_reconciliation_no_delete BEFORE DELETE ON legacy_voucher_reconciliation_audit BEGIN SELECT RAISE(ABORT,'Legacy reconciliation audit is immutable'); END");
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec("INSERT OR IGNORE INTO payment_transaction_registry SELECT transactionId, 'legacy', requestId, createdAt FROM sepay_transactions");
    if (!db.prepare('SELECT 1 FROM legacy_migrations WHERE version = 2').get()) {
      const v1 = db.prepare('SELECT appliedAt FROM legacy_migrations WHERE version=1').get() as { appliedAt: string } | undefined;
      // A previous development migration used oldest-first attribution. Quarantine
      // only its ambiguous pre-migration rows; exact newer per-order holds survive.
      if (v1) {
        for (const row of db.prepare('SELECT voucher FROM voucher_inventory WHERE tracked=1').all() as {voucher:string}[]) {
          const suspects = db.prepare("SELECT h.requestId FROM request_reservations h JOIN requests r ON r.id=h.requestId WHERE h.kind='voucher' AND h.resource=? AND h.state='reserved' AND r.createdAt<=?").all(row.voucher, v1.appliedAt) as {requestId:string}[];
          const historicalCount = Number((db.prepare("SELECT count(*) AS count FROM requests WHERE type='order' AND voucher=? AND status IN ('new','processing') AND createdAt<=?").get(row.voucher, v1.appliedAt) as {count:number}).count);
          if (suspects.length && suspects.length !== historicalCount) {
            for (const item of suspects) db.prepare('DELETE FROM request_reservations WHERE requestId=?').run(item.requestId);
          }
        }
      }
      for (const row of db.prepare('SELECT voucher, reservedCount FROM voucher_inventory WHERE tracked = 1').all() as {voucher:string;reservedCount:number}[]) {
        const known = Number((db.prepare("SELECT COALESCE(sum(quantity),0) AS count FROM request_reservations WHERE kind='voucher' AND resource=? AND state='reserved'").get(row.voucher) as {count:number}).count);
        const heldCount = row.reservedCount - known;
        if (heldCount < 0) throw new InventoryUnavailableError('Dữ liệu giữ chỗ cũ không khớp; cần đối soát trước khi mở bán.');
        if (!heldCount) continue;
        const candidates = db.prepare("SELECT r.id,r.createdAt FROM requests r WHERE r.type='order' AND r.voucher=? AND r.status IN ('new','processing') AND NOT EXISTS (SELECT 1 FROM request_reservations h WHERE h.requestId=r.id) ORDER BY r.createdAt,r.id").all(row.voucher) as {id:string;createdAt:string}[];
        const stock = db.prepare('SELECT stockCount FROM voucher_inventory WHERE voucher=?').get(row.voucher) as {stockCount:number};
        if (candidates.length === heldCount && row.reservedCount <= stock.stockCount) {
          for (const candidate of candidates) db.prepare("INSERT INTO request_reservations VALUES (?, 'voucher', ?, 1, 'reserved', ?)").run(candidate.id, row.voucher, new Date(Date.parse(candidate.createdAt) + 30 * 60_000).toISOString());
        } else {
          // Never guess an owner or silently release aggregate stock. It remains
          // unavailable to new customers until an administrator reconciles it.
          db.prepare('INSERT INTO legacy_voucher_quarantines (voucher,heldCount,createdAt,resolvedAt) VALUES (?,?,?,NULL)').run(row.voucher, heldCount, now);
          for (const candidate of candidates) db.prepare('INSERT INTO legacy_voucher_candidates (requestId,voucher) VALUES (?,?)').run(candidate.id, row.voucher);
        }
      }
      for (const row of db.prepare("SELECT a.requestId, a.plan, COUNT(*) AS quantity, r.createdAt FROM account_inventory a JOIN requests r ON r.id=a.requestId WHERE a.status='reserved' GROUP BY a.requestId,a.plan").all() as {requestId:string;plan:string;quantity:number;createdAt:string}[]) {
        db.prepare("INSERT OR IGNORE INTO request_reservations VALUES (?, 'account', ?, ?, 'reserved', ?)").run(row.requestId, row.plan, row.quantity, new Date(Date.parse(row.createdAt) + 30 * 60_000).toISOString());
      }
      db.prepare('INSERT OR IGNORE INTO legacy_migrations VALUES (1, ?)').run(now);
      db.prepare('INSERT INTO legacy_migrations VALUES (2, ?)').run(now);
    }
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
  const credentials = createLegacyCredentialRegistry(db, message => new InventoryUnavailableError(message));
  const commerce = createCommerceStore(db);
  const carriers = createCarrierStore(db);
  const staff = createStaffStore(db);
  const columns = 'id, type, accountPlan, productUrl, productDetails, voucher, warranty, quantity, name, phone, email, address, note, status, internalNote, feeAmount, paymentStatus, privacyConsentVersion, privacyConsentedAt, userId, createdAt, updatedAt, salesReviewFingerprint';
  const salesConfiguration = () => ({ paymentSandbox: process.env.PAYMENT_SANDBOX, approvedSalesFingerprint: process.env.LEGACY_APPROVED_SALES_FINGERPRINT });
  const record = (row: unknown): RequestRecord | null => row ? { ...(row as RequestRecord), warranty: Boolean((row as { warranty: number }).warranty) } : null;
  const isQuarantinedRequest = (requestId: string) => Boolean(db.prepare('SELECT 1 FROM legacy_voucher_candidates c JOIN legacy_voucher_quarantines q ON q.voucher=c.voucher WHERE c.requestId=? AND q.resolvedAt IS NULL').get(requestId));
  const getLegacyReconciliations = () => (db.prepare('SELECT voucher,heldCount FROM legacy_voucher_quarantines WHERE resolvedAt IS NULL ORDER BY voucher').all() as {voucher:string;heldCount:number}[]).map(row => ({
    ...row,
    candidates: db.prepare('SELECT r.id,r.createdAt,r.status,r.paymentStatus FROM legacy_voucher_candidates c JOIN requests r ON r.id=c.requestId WHERE c.voucher=? ORDER BY r.createdAt,r.id').all(row.voucher) as {id:string;createdAt:string;status:Status;paymentStatus:PaymentStatus}[],
  }));
  const getVoucherInventory = () => vouchers.map(voucher => {
    const row = db.prepare('SELECT tracked, stockCount, reservedCount FROM voucher_inventory WHERE voucher = ?').get(voucher) as { tracked: number; stockCount: number; reservedCount: number } | undefined;
    const tracked = Boolean(row?.tracked);
    const stockCount = Number(row?.stockCount || 0);
    const reservedCount = Number(row?.reservedCount || 0);
    return { voucher, tracked, stockCount, reservedCount, availableCount: tracked ? Math.max(0, stockCount - reservedCount) : null };
  });
  const getAccountInventory = () => accountPlans.map(plan => {
    const row = db.prepare(`SELECT
      COUNT(*) AS totalCount,
      SUM(CASE WHEN status = 'available' AND requestId IS NULL AND EXISTS (
        SELECT 1 FROM legacy_credential_registry c WHERE c.digest=account_inventory.payloadDigest AND c.inventoryId=account_inventory.id AND c.requestId IS NULL AND c.quarantined=0
      ) AND NOT EXISTS (SELECT 1 FROM legacy_credential_quarantines q WHERE (q.sourceKind='inventory' AND q.sourceId=account_inventory.id) OR q.digest='') THEN 1 ELSE 0 END) AS availableCount,
      SUM(CASE WHEN status = 'reserved' THEN 1 ELSE 0 END) AS reservedCount,
      SUM(CASE WHEN status = 'sold' THEN 1 ELSE 0 END) AS soldCount
      FROM account_inventory WHERE plan = ?`).get(plan.value) as Record<string, number | null>;
    return { ...plan, totalCount: Number(row.totalCount || 0), availableCount: Number(row.availableCount || 0), reservedCount: Number(row.reservedCount || 0), soldCount: Number(row.soldCount || 0), managed: Number(row.totalCount || 0) > 0 };
  });
  const reserveVoucher = (voucher: string, requestId: string) => {
    const row = db.prepare('SELECT tracked, stockCount, reservedCount FROM voucher_inventory WHERE voucher = ?').get(voucher) as { tracked: number; stockCount: number; reservedCount: number } | undefined;
    if (!row?.tracked) return;
    if (row.stockCount - row.reservedCount < 1) throw new InventoryUnavailableError(`Voucher ${voucher} hiện đã hết mã.`);
    db.prepare('UPDATE voucher_inventory SET reservedCount = reservedCount + 1, updatedAt = ? WHERE voucher = ?').run(new Date().toISOString(), voucher);
    db.prepare("INSERT INTO request_reservations VALUES (?, 'voucher', ?, 1, 'reserved', ?)").run(requestId, voucher, new Date(Date.now() + 30 * 60_000).toISOString());
  };
  const reserveAccounts = (plan: string, requestId: string, quantity: number) => {
    credentials.assertRecoverable();
    const total = Number((db.prepare('SELECT COUNT(*) AS total FROM account_inventory WHERE plan = ?').get(plan) as { total: number }).total);
    if (!total) return false;
    const rows = db.prepare("SELECT a.id FROM account_inventory a JOIN legacy_credential_registry c ON c.digest=a.payloadDigest AND c.inventoryId=a.id AND c.quarantined=0 AND c.requestId IS NULL WHERE a.plan=? AND a.status='available' AND a.requestId IS NULL AND NOT EXISTS (SELECT 1 FROM legacy_credential_quarantines q WHERE (q.sourceKind='inventory' AND q.sourceId=a.id) OR q.digest='') ORDER BY a.createdAt,a.id LIMIT ?").all(plan, quantity) as { id: string }[];
    if (rows.length !== quantity) throw new InventoryUnavailableError(`Gói tài khoản hiện chỉ còn ${rows.length} tài khoản.`);
    const now = new Date().toISOString();
    for (const row of rows) db.prepare("UPDATE account_inventory SET status = 'reserved', requestId = ?, updatedAt = ? WHERE id = ? AND status = 'available'").run(requestId, now, row.id);
    db.prepare("INSERT INTO request_reservations VALUES (?, 'account', ?, ?, 'reserved', ?)").run(requestId, plan, quantity, new Date(Date.now() + 30 * 60_000).toISOString());
    return true;
  };
  const releaseReservations = (request: RequestRecord) => {
    const now = new Date().toISOString();
    const held = db.prepare("SELECT kind, resource, quantity FROM request_reservations WHERE requestId = ? AND state = 'reserved'").get(request.id) as {kind:string;resource:string;quantity:number} | undefined;
    if (!held) return;
    if (request.type === 'order') {
      db.prepare('UPDATE voucher_inventory SET reservedCount = MAX(0, reservedCount - ?), updatedAt = ? WHERE voucher = ? AND tracked = 1').run(held.quantity, now, held.resource);
    } else {
      db.prepare("UPDATE account_inventory SET status = 'available', requestId = NULL, updatedAt = ? WHERE requestId = ? AND status = 'reserved'").run(now, request.id);
    }
    db.prepare("UPDATE request_reservations SET state = 'released' WHERE requestId = ? AND state = 'reserved'").run(request.id);
  };
  const legacySupport = createLegacySupportStore(db, {
    onFullUndeliveredRefund(request) {
      if (request.status === 'completed' || request.status === 'cancelled') return;
      const shipment = db.prepare('SELECT status FROM request_shipments WHERE requestId=?').get(request.id) as { status: string } | undefined;
      if (shipment && ['shipped', 'delivered', 'returned'].includes(shipment.status)) return;
      // A saved manual delivery may already have exposed the reserved secret.
      // Retire it before releasing the hold; identity tombstones remain intact.
      if (request.type === 'account' && db.prepare('SELECT 1 FROM delivered_accounts WHERE requestId=?').get(request.id)) {
        db.prepare("UPDATE account_inventory SET status='retired',updatedAt=? WHERE requestId=? AND status='reserved'").run(new Date().toISOString(), request.id);
      }
      releaseReservations(request);
      db.prepare("UPDATE requests SET status='cancelled',updatedAt=? WHERE id=?").run(new Date().toISOString(), request.id);
    },
  });
  const consumeVoucherReservation = (request: RequestRecord) => {
    if (request.type !== 'order') return;
    const held = db.prepare("SELECT quantity FROM request_reservations WHERE requestId = ? AND state = 'reserved'").get(request.id) as {quantity:number} | undefined;
    if (!held) return;
    const changed = db.prepare('UPDATE voucher_inventory SET stockCount = stockCount - ?, reservedCount = reservedCount - ?, updatedAt = ? WHERE voucher = ? AND stockCount >= ? AND reservedCount >= ?').run(held.quantity, held.quantity, new Date().toISOString(), request.voucher, held.quantity, held.quantity);
    if (changed.changes !== 1) throw new InventoryUnavailableError('Dữ liệu tồn kho không khớp với giữ chỗ; cần đối soát trước khi hoàn tất.');
    db.prepare("UPDATE request_reservations SET state = 'consumed' WHERE requestId = ?").run(request.id);
  };
  // Invoke inside an existing write transaction; paid holds never expire.
  const expireLegacyReservations = (at = Date.now()) => {
    const expired = db.prepare("SELECT r.* FROM requests r JOIN request_reservations h ON h.requestId=r.id WHERE h.state='reserved' AND h.expiresAt<=? AND r.paymentStatus='pending' AND r.status IN ('new','processing')").all(new Date(at).toISOString());
    for (const row of expired) {
      const item = record(row)!; releaseReservations(item);
      db.prepare("UPDATE requests SET status='cancelled', internalNote=internalNote || ?, updatedAt=? WHERE id=?").run('\nHết thời gian giữ chỗ thanh toán.', new Date(at).toISOString(), item.id);
    }
    return expired.length;
  };
  const reservedAccounts = (requestId: string) => credentials.reservedAccounts(requestId);
  const startEmailRegistration = (input: { email: string; name: string; passwordHash: string; privacyConsentVersion: string; otpHash: string }, now = Date.now()) => {
    db.exec('BEGIN IMMEDIATE');
    try {
    const previous = db.prepare('SELECT lastSentAt FROM pending_registrations WHERE email = ?').get(input.email) as { lastSentAt: number } | undefined;
    if (previous && now - previous.lastSentAt < 60_000) throw new RegistrationCooldownError('Vui lòng đợi 60 giây trước khi gửi lại mã.');
    db.prepare('DELETE FROM pending_registrations WHERE expiresAt < ?').run(now);
    db.prepare(`INSERT INTO pending_registrations (email,name,passwordHash,privacyConsentVersion,otpHash,expiresAt,attempts,lastSentAt)
      VALUES (?,?,?,?,?,?,0,?) ON CONFLICT(email) DO UPDATE SET
      name=excluded.name,passwordHash=excluded.passwordHash,privacyConsentVersion=excluded.privacyConsentVersion,
      otpHash=excluded.otpHash,expiresAt=excluded.expiresAt,attempts=0,lastSentAt=excluded.lastSentAt`
    ).run(input.email, input.name, input.passwordHash, input.privacyConsentVersion, input.otpHash, now + 10 * 60_000, now);
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  };
  const startEmailOtp = (input: { email: string; otpHash: string }, now = Date.now()) => startEmailRegistration({ ...input, name: '', passwordHash: '', privacyConsentVersion: '' }, now);
  const startPasswordReset = (input: { email: string; otpHash: string }, now = Date.now()) => {
    db.exec('BEGIN IMMEDIATE');
    try {
    const previous = db.prepare('SELECT lastSentAt FROM password_resets WHERE email = ?').get(input.email) as { lastSentAt: number } | undefined;
    if (previous && now - previous.lastSentAt < 60_000) throw new RegistrationCooldownError('Vui lòng đợi 60 giây trước khi gửi lại mã.');
    db.prepare('DELETE FROM password_resets WHERE expiresAt < ?').run(now);
    db.prepare(`INSERT INTO password_resets (email,otpHash,expiresAt,attempts,lastSentAt)
      VALUES (?,?,?,0,?) ON CONFLICT(email) DO UPDATE SET
      otpHash=excluded.otpHash,expiresAt=excluded.expiresAt,attempts=0,lastSentAt=excluded.lastSentAt`
    ).run(input.email, input.otpHash, now + 10 * 60_000, now);
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  };
  const updatePendingEmailRegistration = (input: { email: string; name: string; passwordHash: string; privacyConsentVersion: string }) => {
    const result = db.prepare('UPDATE pending_registrations SET name = ?, passwordHash = ?, privacyConsentVersion = ? WHERE email = ?')
      .run(input.name, input.passwordHash, input.privacyConsentVersion, input.email);
    if (!result.changes) throw new EmailVerificationError('Mã OTP không còn hiệu lực. Vui lòng gửi lại mã.');
  };
  return {
    commerce,
    legacySupport,
    carriers,
    staff,
    getLegacyCredentialQuarantines: credentials.listQuarantines,
    getLegacyReconciliations,
    reconcileLegacyVoucher(voucher: string, requestIds: string[], reason: string): {voucher:string;mappedCount:number;releasedCount:number} {
      if (!vouchers.includes(voucher as typeof vouchers[number]) || !Array.isArray(requestIds) || requestIds.length > 100_000 || requestIds.some(id => typeof id !== 'string' || !id || id.length > 100) || new Set(requestIds).size !== requestIds.length) throw new InventoryUnavailableError('Danh sách đơn đối soát không hợp lệ.');
      const note = typeof reason === 'string' ? reason.trim() : '';
      if (!note || note.length > 2000) throw new InventoryUnavailableError('Vui lòng ghi rõ lý do đối soát, tối đa 2000 ký tự.');
      const selectedIds = [...requestIds].sort(); const serialized = JSON.stringify(selectedIds);
      db.exec('BEGIN IMMEDIATE');
      try {
        const quarantine = db.prepare('SELECT heldCount,resolvedAt FROM legacy_voucher_quarantines WHERE voucher=?').get(voucher) as {heldCount:number;resolvedAt:string|null} | undefined;
        if (!quarantine) throw new InventoryUnavailableError('Voucher không có giữ chỗ cũ cần đối soát.');
        if (quarantine.resolvedAt) {
          const previous = db.prepare('SELECT requestIds,reason,mappedCount,releasedCount FROM legacy_voucher_reconciliation_audit WHERE voucher=? ORDER BY createdAt DESC,id DESC LIMIT 1').get(voucher) as {requestIds:string;reason:string;mappedCount:number;releasedCount:number} | undefined;
          if (previous?.requestIds !== serialized || previous.reason !== note) throw new InventoryUnavailableError('Giữ chỗ cũ đã được đối soát bằng nội dung khác.');
          db.exec('COMMIT'); return {voucher,mappedCount:previous.mappedCount,releasedCount:previous.releasedCount};
        }
        if (selectedIds.length > quarantine.heldCount) throw new InventoryUnavailableError('Số đơn được gắn vượt số giữ chỗ đang khóa.');
        for (const id of selectedIds) {
          const candidate = db.prepare("SELECT r.id FROM legacy_voucher_candidates c JOIN requests r ON r.id=c.requestId WHERE c.voucher=? AND r.id=? AND r.type='order' AND r.voucher=? AND r.status IN ('new','processing') AND NOT EXISTS (SELECT 1 FROM request_reservations h WHERE h.requestId=r.id)").get(voucher, id, voucher);
          if (!candidate) throw new InventoryUnavailableError('Đơn được chọn không còn đủ điều kiện đối soát.');
        }
        const inventory = db.prepare('SELECT stockCount,reservedCount FROM voucher_inventory WHERE voucher=? AND tracked=1').get(voucher) as {stockCount:number;reservedCount:number} | undefined;
        const newReserved = (inventory?.reservedCount ?? 0) - quarantine.heldCount + selectedIds.length;
        if (!inventory || inventory.reservedCount < quarantine.heldCount || newReserved < 0 || newReserved > inventory.stockCount) throw new InventoryUnavailableError('Tồn kho hiện tại không đủ hoặc không khớp để gắn các đơn được chọn.');
        const timestamp = new Date().toISOString(); const expiresAt = new Date(Date.now() + 30 * 60_000).toISOString();
        for (const id of selectedIds) db.prepare("INSERT INTO request_reservations VALUES (?,'voucher',?,1,'reserved',?)").run(id, voucher, expiresAt);
        const mappedCount = selectedIds.length; const releasedCount = quarantine.heldCount - mappedCount;
        db.prepare('UPDATE voucher_inventory SET reservedCount=?,updatedAt=? WHERE voucher=?').run(newReserved, timestamp, voucher);
        db.prepare('UPDATE legacy_voucher_quarantines SET resolvedAt=? WHERE voucher=? AND resolvedAt IS NULL').run(timestamp, voucher);
        db.prepare('INSERT INTO legacy_voucher_reconciliation_audit (id,voucher,heldCount,mappedCount,releasedCount,requestIds,reason,createdAt) VALUES (?,?,?,?,?,?,?,?)').run(randomUUID(), voucher, quarantine.heldCount, mappedCount, releasedCount, serialized, note, timestamp);
        db.prepare('INSERT INTO commerce_audit (id,action,targetId,details,createdAt) VALUES (?,?,?,?,?)').run(randomUUID(), 'legacy.reservation_reconciled', voucher, JSON.stringify({heldCount:quarantine.heldCount,mappedCount,releasedCount}), timestamp);
        db.exec('COMMIT'); return {voucher,mappedCount,releasedCount};
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    },
    expireReservations(at = Date.now()) {
      db.exec('BEGIN IMMEDIATE');
      try { const count = expireLegacyReservations(at); db.exec('COMMIT'); return count; }
      catch (error) { db.exec('ROLLBACK'); throw error; }
    },
    createCustomer(name: string, phone: string, passwordHash: string, privacyConsentVersion = '') {
      const createdAt = new Date().toISOString();
      const customer = { id: randomUUID(), name, email: '', phone, passwordHash, privacyConsentVersion, privacyConsentedAt: privacyConsentVersion ? createdAt : '', createdAt };
      db.prepare('INSERT INTO users (id, name, email, phone, passwordHash, privacyConsentVersion, privacyConsentedAt, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(customer.id, customer.name, customer.email, customer.phone, customer.passwordHash, customer.privacyConsentVersion, customer.privacyConsentedAt, customer.createdAt);
      return customer;
    },
    getCustomerByPhone(phone: string) {
      return (db.prepare('SELECT * FROM users WHERE phone = ?').get(phone) as Customer | undefined) ?? null;
    },
    getCustomerByEmail(email: string) {
      return (db.prepare('SELECT * FROM users WHERE email = ?').get(email) as Customer | undefined) ?? null;
    },
    getCustomer(id: string) {
      return (db.prepare('SELECT * FROM users WHERE id = ?').get(id) as Customer | undefined) ?? null;
    },
    listAdminCustomers(filters: { query?: string; contact?: 'all' | 'email' | 'phone'; orders?: 'all' | 'with' | 'without'; id?: string }, page = 1, pageSize = 12) {
      // Aggregate each order domain before joining, so multiple refunds/orders do not multiply totals.
      // This query deliberately never selects credential, password, address or internal-note columns.
      const aggregates = `WITH order_totals AS (
        SELECT userId, COUNT(*) AS orderCount, MAX(createdAt) AS lastOrderAt,
          SUM(CASE WHEN paymentStatus='confirmed' THEN feeAmount ELSE 0 END)
          - COALESCE((SELECT SUM(f.amount) FROM legacy_support_refunds f JOIN requests r ON r.id=f.requestId WHERE r.userId=requests.userId),0) AS paidAmount
        FROM requests WHERE userId IS NOT NULL GROUP BY userId
        UNION ALL
        SELECT userId, COUNT(*), MAX(createdAt),
          SUM(CASE WHEN paymentStatus IN ('confirmed','partially_refunded') THEN totalAmount ELSE 0 END)
          - COALESCE((SELECT SUM(f.amount) FROM commerce_refunds f JOIN commerce_claims c ON c.id=f.claimId JOIN commerce_orders o ON o.id=c.orderId
            WHERE o.userId=commerce_orders.userId AND o.paymentStatus IN ('confirmed','partially_refunded')),0)
        FROM commerce_orders WHERE userId IS NOT NULL GROUP BY userId
      ), customer_orders AS (
        SELECT userId,SUM(orderCount) AS orderCount,SUM(paidAmount) AS paidAmount,MAX(lastOrderAt) AS lastOrderAt FROM order_totals GROUP BY userId
      ), active_subscriptions AS (
        SELECT userId,COUNT(*) AS activeSubscriptionCount FROM commerce_subscriptions
        WHERE status IN ('active','cancelled') AND endsAt>? AND userId IS NOT NULL GROUP BY userId
      ), customer_rows AS (
        SELECT u.id,u.name,u.email,u.phone,u.createdAt,COALESCE(o.orderCount,0) AS orderCount,
          MAX(COALESCE(o.paidAmount,0),0) AS paidAmount,COALESCE(s.activeSubscriptionCount,0) AS activeSubscriptionCount,o.lastOrderAt
        FROM users u LEFT JOIN customer_orders o ON o.userId=u.id LEFT JOIN active_subscriptions s ON s.userId=u.id
      ) `;
      const clauses: string[] = []; const parameters: string[] = [new Date().toISOString()];
      const query = typeof filters.query === 'string' ? filters.query.trim().slice(0,100) : '';
      if (query) {
        // instr is a literal substring search: SQL syntax, '%' and '_' cannot alter its meaning.
        clauses.push(`(instr(lower(name),lower(?))>0 OR instr(lower(email),lower(?))>0 OR instr(COALESCE(phone,''),?)>0 OR instr(lower(id),lower(?))>0)`);
        parameters.push(query,query,query,query);
      }
      if (filters.id) { clauses.push('id=?'); parameters.push(filters.id); }
      if (filters.contact === 'email') clauses.push("email<>''");
      if (filters.contact === 'phone') clauses.push("COALESCE(phone,'')<>''");
      if (filters.orders === 'with') clauses.push('orderCount>0');
      if (filters.orders === 'without') clauses.push('orderCount=0');
      const where = clauses.length ? ' WHERE ' + clauses.join(' AND ') : '';
      const total = Number(db.prepare(aggregates + 'SELECT COUNT(*) AS total FROM customer_rows' + where).get(...parameters)!.total);
      const bounds = pagination(total,page,Math.min(50,pageSize));
      const items = db.prepare(aggregates + 'SELECT * FROM customer_rows' + where + ' ORDER BY createdAt DESC,id DESC LIMIT ? OFFSET ?')
        .all(...parameters,bounds.pageSize,bounds.offset) as {id:string;name:string;email:string;phone:string|null;createdAt:string;orderCount:number;paidAmount:number;activeSubscriptionCount:number;lastOrderAt:string|null}[];
      const totals = db.prepare(aggregates + `SELECT COUNT(*) AS customers,COALESCE(SUM(CASE WHEN orderCount>0 THEN 1 ELSE 0 END),0) AS withOrders,
        COALESCE(SUM(activeSubscriptionCount),0) AS activeSubscriptions,COALESCE(SUM(paidAmount),0) AS totalPaid FROM customer_rows`).get(parameters[0])!;
      return {items,total,page:bounds.page,pageSize:bounds.pageSize,pageCount:bounds.pageCount,summary:{
        customers:Number(totals.customers),withOrders:Number(totals.withOrders),activeSubscriptions:Number(totals.activeSubscriptions),totalPaid:Number(totals.totalPaid),
      }};
    },
    startEmailOtp,
    startEmailRegistration,
    startPasswordReset,
    updatePendingEmailRegistration,
    cancelEmailRegistration(email: string, otpHash: string) {
      db.prepare('DELETE FROM pending_registrations WHERE email = ? AND otpHash = ?').run(email, otpHash);
    },
    cancelPasswordReset(email: string, otpHash: string) {
      db.prepare('DELETE FROM password_resets WHERE email = ? AND otpHash = ?').run(email, otpHash);
    },
    completePasswordReset(email: string, otpHash: string, passwordHash: string, now = Date.now()) {
      db.exec('BEGIN IMMEDIATE');
      let active = true;
      try {
        const pending = db.prepare('SELECT * FROM password_resets WHERE email = ?').get(email) as {
          otpHash: string; expiresAt: number; attempts: number;
        } | undefined;
        if (!pending || pending.expiresAt <= now) {
          db.prepare('DELETE FROM password_resets WHERE email = ?').run(email);
          db.exec('COMMIT'); active = false;
          throw new EmailVerificationError('Mã đã hết hạn. Vui lòng gửi lại mã mới.');
        }
        const correct = /^[a-f0-9]{64}$/.test(otpHash) && /^[a-f0-9]{64}$/.test(pending.otpHash) &&
          timingSafeEqual(Buffer.from(otpHash, 'hex'), Buffer.from(pending.otpHash, 'hex'));
        if (!correct) {
          if (pending.attempts >= 4) db.prepare('DELETE FROM password_resets WHERE email = ?').run(email);
          else db.prepare('UPDATE password_resets SET attempts = attempts + 1 WHERE email = ?').run(email);
          db.exec('COMMIT'); active = false;
          throw new EmailVerificationError('Mã OTP không đúng hoặc đã vượt quá số lần thử.');
        }
        const result = db.prepare('UPDATE users SET passwordHash = ? WHERE email = ?').run(passwordHash, email);
        if (!result.changes) throw new EmailVerificationError('Email chưa được đăng ký.');
        db.prepare('DELETE FROM password_resets WHERE email = ?').run(email);
        db.exec('COMMIT'); active = false;
      } catch (error) { if (active) db.exec('ROLLBACK'); throw error; }
    },
    completeEmailRegistration(email: string, otpHash: string, now = Date.now(), details?: { name: string; passwordHash: string; privacyConsentVersion: string }) {
      db.exec('BEGIN IMMEDIATE');
      let active = true;
      try {
        const pending = db.prepare('SELECT * FROM pending_registrations WHERE email = ?').get(email) as {
          name: string; passwordHash: string; privacyConsentVersion: string; otpHash: string; expiresAt: number; attempts: number;
        } | undefined;
        if (!pending || pending.expiresAt <= now) {
          db.prepare('DELETE FROM pending_registrations WHERE email = ?').run(email);
          db.exec('COMMIT'); active = false;
          throw new EmailVerificationError('Mã đã hết hạn. Vui lòng đăng ký lại để nhận mã mới.');
        }
        const correct = /^[a-f0-9]{64}$/.test(otpHash) && /^[a-f0-9]{64}$/.test(pending.otpHash) &&
          timingSafeEqual(Buffer.from(otpHash, 'hex'), Buffer.from(pending.otpHash, 'hex'));
        if (!correct) {
          if (pending.attempts >= 4) db.prepare('DELETE FROM pending_registrations WHERE email = ?').run(email);
          else db.prepare('UPDATE pending_registrations SET attempts = attempts + 1 WHERE email = ?').run(email);
          db.exec('COMMIT'); active = false;
          throw new EmailVerificationError('Mã OTP không đúng hoặc đã vượt quá số lần thử.');
        }
        const registration = details ?? pending;
        if (!registration.name || !registration.passwordHash || !registration.privacyConsentVersion) {
          throw new EmailVerificationError('Vui lòng hoàn tất thông tin đăng ký trước khi xác minh.');
        }
        if (this.getCustomerByEmail(email)) throw new EmailVerificationError('Email đã được đăng ký.');
        const createdAt = new Date(now).toISOString();
        const customer: Customer = { id: randomUUID(), name: registration.name, email, phone: null, passwordHash: registration.passwordHash, privacyConsentVersion: registration.privacyConsentVersion, privacyConsentedAt: createdAt, createdAt };
        db.prepare('INSERT INTO users (id,name,email,phone,passwordHash,privacyConsentVersion,privacyConsentedAt,createdAt) VALUES (?,?,?,?,?,?,?,?)')
          .run(customer.id, customer.name, email, null, customer.passwordHash, customer.privacyConsentVersion, createdAt, createdAt);
        db.prepare('DELETE FROM pending_registrations WHERE email = ?').run(email);
        db.exec('COMMIT'); active = false;
        return customer;
      } catch (error) { if (active) db.exec('ROLLBACK'); throw error; }
    },
    createRequest(input: RequestInput, userId?: string, privacyConsentVersion = '', idempotencyKey?: string): RequestRecord {
      const user = userId ? this.getCustomer(userId) : null;
      if (userId && !user) throw new Error('Vui lòng đăng nhập lại.');
      if (user?.phone && input.phone && user.phone !== input.phone) throw new Error('Số điện thoại không khớp tài khoản đăng nhập.');
      if (user) input = { ...input, name: user.name || input.name, phone: user.phone || input.phone, email: user.email || input.email };
      const insert = () => {
        const review = reviewLegacySales(salesConfiguration());
        if (!review.allowed) throw new LegacySalesPolicyError();
        expireLegacyReservations();
        const id = randomUUID();
        const now = new Date().toISOString();
        const feeAmount = input.type === 'order' ? orderFee(input.voucher, input.warranty) ?? 0 : accountFee(input.accountPlan, input.quantity) ?? 0;
        const paymentStatus = feeAmount > 0 ? 'pending' : 'not_required';
        db.prepare(`INSERT INTO requests (${columns}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, input.type, input.accountPlan ?? '', input.productUrl, input.productDetails, input.voucher, Number(input.warranty), input.quantity, input.name, input.phone, input.email, input.address, input.note, 'new', '', feeAmount, paymentStatus, privacyConsentVersion, privacyConsentVersion ? now : '', userId ?? null, now, now, review.salesReviewFingerprint);
        const saved = this.getRequest(id)!;
        if (input.type === 'order') reserveVoucher(input.voucher, id);
        else reserveAccounts(input.accountPlan ?? '', id, input.quantity);
        return saved;
      };
      if (!idempotencyKey) {
        db.exec('BEGIN IMMEDIATE');
        try {
          const saved = insert();
          db.exec('COMMIT');
          return saved;
        } catch (error) {
          db.exec('ROLLBACK');
          throw error;
        }
      }
      const secret = process.env.SESSION_SECRET;
      if (!secret || secret.length < 32) throw new Error('SESSION_SECRET must contain at least 32 characters');
      const keyedHash = (value: string) => createHmac('sha256', secret).update(value).digest('hex');
      const actorHash = keyedHash(userId ? `user:${userId}` : `phone:${input.phone}`);
      const fingerprint = keyedHash(JSON.stringify({ input, userId: userId ?? null, privacyConsentVersion }));
      db.exec('BEGIN IMMEDIATE');
      try {
        const previous = db.prepare('SELECT fingerprint, requestId FROM submission_keys WHERE key = ? AND actorHash = ?').get(idempotencyKey, actorHash) as { fingerprint: string; requestId: string } | undefined;
        if (previous && previous.fingerprint !== fingerprint) throw new IdempotencyConflictError('Khóa gửi đã dùng cho nội dung khác. Hãy gửi lại để tạo yêu cầu mới.');
        if (previous) {
          const saved = this.getRequest(previous.requestId);
          if (saved) {
            if (saved.paymentStatus !== 'confirmed' && !this.isRequestSaleApproved(saved.id)) throw new LegacySalesPolicyError();
            db.exec('COMMIT'); return saved;
          }
          db.prepare('DELETE FROM submission_keys WHERE key = ? AND actorHash = ?').run(idempotencyKey, actorHash);
        }
        db.prepare("DELETE FROM submission_keys WHERE createdAt < ?").run(new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString());
        const saved = insert();
        db.prepare('INSERT INTO submission_keys (key, actorHash, fingerprint, requestId, createdAt) VALUES (?, ?, ?, ?, ?)').run(idempotencyKey, actorHash, fingerprint, saved.id, new Date().toISOString());
        db.exec('COMMIT');
        return saved;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    listCustomerRequestsPage(userId: string, page = 1, pageSize = 20) {
      const total = Number((db.prepare('SELECT COUNT(*) AS total FROM requests WHERE userId = ?').get(userId) as { total: number }).total);
      const bounds = pagination(total, page, pageSize);
      const items = db.prepare('SELECT * FROM requests WHERE userId = ? ORDER BY createdAt DESC, id DESC LIMIT ? OFFSET ?').all(userId, bounds.pageSize, bounds.offset).map(row => record(row)!);
      return { items, total, page: bounds.page, pageSize: bounds.pageSize, pageCount: bounds.pageCount };
    },
    claimRequest(id: string, userId: string): boolean {
      const user = this.getCustomer(userId);
      if (!user?.phone?.trim()) return false;
      return db.prepare('UPDATE requests SET userId = ? WHERE id = ? AND userId IS NULL AND phone = ?').run(userId, id, user.phone).changes === 1;
    },
    listRequestsPage(filters: { type?: string; status?: string; paymentStatus?: string }, page = 1, pageSize = 25) {
      let sql = 'SELECT * FROM requests WHERE 1=1';
      const params: string[] = [];
      if (filters.type) { sql += ' AND type = ?'; params.push(filters.type); }
      if (filters.status) { sql += ' AND status = ?'; params.push(filters.status); }
      if (filters.paymentStatus) { sql += ' AND paymentStatus = ?'; params.push(filters.paymentStatus); }
      const count = Number((db.prepare(sql.replace('SELECT *', 'SELECT COUNT(*) AS total')).get(...params) as { total: number }).total);
      const bounds = pagination(count, page, pageSize);
      const items = db.prepare(`${sql} ORDER BY createdAt DESC, id DESC LIMIT ? OFFSET ?`).all(...params, bounds.pageSize, bounds.offset).map(row => record(row)!);
      return { items, total: count, page: bounds.page, pageSize: bounds.pageSize, pageCount: bounds.pageCount };
    },
    getRequestStats() {
      const row = db.prepare(`SELECT COUNT(*) AS total,
        SUM(CASE WHEN status = 'new' THEN 1 ELSE 0 END) AS newCount,
        SUM(CASE WHEN status = 'processing' THEN 1 ELSE 0 END) AS processingCount,
        SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completedCount,
        SUM(CASE WHEN paymentStatus = 'pending' THEN 1 ELSE 0 END) AS pendingPaymentCount,
        SUM(CASE WHEN paymentStatus = 'confirmed' THEN 1 ELSE 0 END) AS confirmedPaymentCount
        FROM requests`).get() as Record<string, number | null>;
      return { total: Number(row.total), new: Number(row.newCount || 0), processing: Number(row.processingCount || 0), completed: Number(row.completedCount || 0), pendingPayment: Number(row.pendingPaymentCount || 0), confirmedPayment: Number(row.confirmedPaymentCount || 0) };
    },
    checkHealth() {
      return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'requests'").get());
    },
    getRequest(id: string): RequestRecord | null {
      return record(db.prepare('SELECT * FROM requests WHERE id = ?').get(id));
    },
    isRequestSaleApproved(id: string): boolean {
      const current = this.getRequest(id);
      return Boolean(current && (current.paymentStatus === 'confirmed' || isLegacySalesFingerprintApproved(current.salesReviewFingerprint, salesConfiguration())));
    },
    findRequestByTransferCode(code: string): RequestRecord | null {
      const normalized = code.trim().toUpperCase();
      if (!/^DATHO[A-F0-9]{12}$/.test(normalized)) return null;
      return record(db.prepare("SELECT * FROM requests WHERE upper(substr(replace(id, '-', ''), 1, 12)) = ?").get(normalized.slice(5)));
    },
    confirmSePayPayment(transactionId: string, requestId: string, amount: number, payload: string): 'confirmed' | 'duplicate' | 'ignored' {
      if (!transactionId || transactionId.length > 128 || !Number.isSafeInteger(amount) || amount <= 0) return 'ignored';
      db.exec('BEGIN IMMEDIATE');
      try {
        expireLegacyReservations();
        const existing = db.prepare('SELECT transactionId FROM payment_transaction_registry WHERE transactionId = ?').get(transactionId);
        if (existing) { db.exec('COMMIT'); return 'duplicate'; }
        const current = this.getRequest(requestId);
        if (!current || current.status === 'cancelled' || current.status === 'completed' || current.paymentStatus !== 'pending' || current.feeAmount <= 0 || amount !== current.feeAmount) { db.exec('COMMIT'); return 'ignored'; }
        if (isQuarantinedRequest(requestId)) throw new InventoryUnavailableError('Đơn có giữ chỗ cũ chưa rõ chủ sở hữu; cần Admin đối soát trước khi xác nhận thanh toán.');
        if (!this.isRequestSaleApproved(requestId)) throw new LegacySalesPolicyError();
        const inventoryAccounts = current.type === 'account' ? reservedAccounts(requestId) : [];
        const autoDelivered = current.type === 'account' && inventoryAccounts.length === current.quantity;
        if (autoDelivered) credentials.registerDelivery(requestId, inventoryAccounts);
        const now = new Date().toISOString();
        db.prepare("INSERT INTO payment_transaction_registry VALUES (?, 'legacy', ?, ?)").run(transactionId, requestId, now);
        db.prepare('INSERT INTO sepay_transactions (transactionId, requestId, amount, payload, createdAt) VALUES (?, ?, ?, ?, ?)').run(transactionId, requestId, amount, payload, now);
        if (autoDelivered) {
          db.prepare('INSERT INTO delivered_accounts (requestId, encrypted) VALUES (?, ?) ON CONFLICT(requestId) DO UPDATE SET encrypted = excluded.encrypted').run(requestId, encryptAccounts(inventoryAccounts));
          db.prepare("UPDATE account_inventory SET status = 'sold', updatedAt = ? WHERE requestId = ? AND status = 'reserved'").run(now, requestId);
          db.prepare("UPDATE request_reservations SET state = 'consumed' WHERE requestId = ? AND state = 'reserved'").run(requestId);
        }
        const noteText = autoDelivered ? ' Tài khoản đã được giao tự động vào lịch sử tài khoản.' : '';
        const note = current.internalNote ? `${current.internalNote}\nSePay đã xác nhận thanh toán ${amount.toLocaleString('vi-VN')}đ.${noteText}` : `SePay đã xác nhận thanh toán ${amount.toLocaleString('vi-VN')}đ.${noteText}`;
        db.prepare(`UPDATE requests SET paymentStatus = 'confirmed', status = ?, internalNote = ?, updatedAt = ? WHERE id = ?`).run(autoDelivered ? 'completed' : current.status, note, now, requestId);
        db.exec('COMMIT');
        return 'confirmed';
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    confirmIncomingPayment(transactionId: string, transferCode: string, amount: number, payload: string): 'confirmed' | 'duplicate' | 'ignored' {
      if (!/^DATHO[A-F0-9]{12}$/.test(transferCode)) return 'ignored';
      const legacy = this.findRequestByTransferCode(transferCode);
      const modern = commerce.findOrderByTransferCode(transferCode);
      // Fail closed even in the extremely unlikely event of a truncated UUID collision.
      if (legacy && modern) return 'ignored';
      if (legacy) return this.confirmSePayPayment(transactionId, legacy.id, amount, payload);
      if (modern) return commerce.confirmPayment(transactionId, modern.id, amount, payload);
      return 'ignored';
    },
    updateRequest(id: string, status: Status, internalNote: string, paymentStatus?: PaymentStatus, accounts?: DeliveredAccount[]): RequestRecord | null {
      db.exec('BEGIN IMMEDIATE');
      try {
        expireLegacyReservations();
        const current = this.getRequest(id);
        if (!current) { db.exec('COMMIT'); return null; }
        const nextPaymentStatus = paymentStatus ?? current.paymentStatus;
        if ((accounts || (status === 'completed' && current.status !== 'completed')) && legacySupport.hasFulfillmentHold(id)) throw new Error('Yêu cầu đã được duyệt hoặc ghi nhận hoàn phí; không thể bàn giao thêm.');
        if (current.paymentStatus !== 'confirmed' && nextPaymentStatus === 'confirmed' && !this.isRequestSaleApproved(id)) throw new LegacySalesPolicyError();
        if (status !== current.status && db.prepare('SELECT 1 FROM request_shipments WHERE requestId=?').get(id)) throw new ShippingError('Vui lòng cập nhật trạng thái đơn qua luồng vận chuyển.');
        if (isQuarantinedRequest(id) && (status === 'completed' || (nextPaymentStatus === 'confirmed' && current.paymentStatus !== 'confirmed'))) throw new InventoryUnavailableError('Đơn có giữ chỗ cũ chưa rõ chủ sở hữu; cần Admin đối soát trước khi xác nhận hoặc hoàn tất.');
        if (['completed','cancelled'].includes(current.status) && status !== current.status) throw new Error('Không thể mở lại hoặc đổi trạng thái đơn đã kết thúc.');
        if (current.paymentStatus === 'confirmed' && nextPaymentStatus !== 'confirmed') throw new Error('Không thể đảo ngược thanh toán đã xác nhận.');
        if (current.feeAmount > 0 && nextPaymentStatus === 'not_required') throw new Error('Đơn có phí phải được thanh toán.');
        if (status === 'cancelled' && current.status !== 'cancelled' && nextPaymentStatus === 'confirmed') throw new Error('Đơn đã thanh toán cần được đối soát hoàn tiền, không hủy trực tiếp.');
        if (current.feeAmount > 0 && status === 'completed' && nextPaymentStatus !== 'confirmed') throw new Error('Chỉ hoàn tất sau khi xác nhận thanh toán phí công.');
        if (accounts) {
          if (current.type !== 'account' || accounts.length !== current.quantity || current.status === 'cancelled' || current.status === 'completed' || (current.feeAmount > 0 && nextPaymentStatus !== 'confirmed')) throw new Error('Chỉ giao tài khoản cho đơn hợp lệ đã thanh toán.');
          credentials.registerDelivery(id, accounts);
          db.prepare('INSERT INTO delivered_accounts (requestId, encrypted) VALUES (?, ?) ON CONFLICT(requestId) DO UPDATE SET encrypted = excluded.encrypted').run(id, encryptAccounts(accounts));
        } else if (current.type === 'account' && current.paymentStatus !== 'confirmed' && nextPaymentStatus === 'confirmed') {
          reservedAccounts(id);
        }
        if (status === 'completed' && current.status !== 'completed' && current.type === 'account') {
          const saved = db.prepare('SELECT encrypted FROM delivered_accounts WHERE requestId=?').get(id) as {encrypted:string} | undefined;
          // Historical no-fee service records may predate digital delivery.
          // Preserve them while validating every actual saved or paid delivery.
          if (saved || current.feeAmount > 0) {
            const delivered = saved ? decryptAccounts(saved.encrypted) : reservedAccounts(id);
            if (delivered.length !== current.quantity) throw new Error('Hãy nhập đủ tài khoản trước khi hoàn tất.');
            credentials.registerDelivery(id, delivered);
            if (!saved) db.prepare('INSERT INTO delivered_accounts VALUES (?, ?)').run(id, encryptAccounts(delivered));
          }
        }
        if (status === 'cancelled' && current.status !== 'cancelled') releaseReservations(current);
        if (status === 'completed' && current.status !== 'completed') {
          consumeVoucherReservation(current);
          if (current.type === 'account') {
            db.prepare("UPDATE account_inventory SET status = 'sold', updatedAt = ? WHERE requestId = ? AND status = 'reserved'").run(new Date().toISOString(), id);
            db.prepare("UPDATE request_reservations SET state = 'consumed' WHERE requestId = ? AND state = 'reserved'").run(id);
          }
        }
        db.prepare('UPDATE requests SET status = ?, internalNote = ?, paymentStatus = ?, updatedAt = ? WHERE id = ?').run(status, internalNote, nextPaymentStatus, new Date().toISOString(), id);
        db.exec('COMMIT');
        return this.getRequest(id);
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    },
    getShipment(id: string): RequestShipment | null {
      const shipment = db.prepare('SELECT requestId,status,carrier,trackingNumber,version,updatedAt FROM request_shipments WHERE requestId=?').get(id) as Omit<RequestShipment, 'events'> | undefined;
      if (!shipment) return null;
      const events = db.prepare('SELECT status,createdAt FROM request_shipment_events WHERE requestId=? ORDER BY version').all(id) as RequestShipment['events'];
      return { ...shipment, events: events.map(event => ({ ...event })) };
    },
    updateShipment(id: string, input: ShipmentUpdateInput): RequestShipment | null {
      const update = validateShipmentUpdate(input);
      db.exec('BEGIN IMMEDIATE');
      try {
        const request = this.getRequest(id);
        if (!request) { db.exec('COMMIT'); return null; }
        if (request.type !== 'order' || request.feeAmount <= 0 || request.paymentStatus !== 'confirmed') throw new ShippingError('Chỉ vận chuyển đơn đặt hộ đã thanh toán phí công.');
        if (request.status === 'cancelled' || !request.name.trim()) throw new ShippingError('Không thể vận chuyển đơn đã hủy hoặc ẩn danh.');
        if (isQuarantinedRequest(id)) throw new ShippingError('Đơn có giữ chỗ cũ chưa rõ chủ sở hữu; cần Admin đối soát trước khi vận chuyển.');
        const current = this.getShipment(id);
        if (legacySupport.hasFulfillmentHold(id) && !(current && ['shipped', 'delivered', 'returned'].includes(current.status) && ['delivered', 'returned'].includes(update.status))) throw new ShippingError('Yêu cầu đã được duyệt hoặc ghi nhận hoàn phí; không thể chuẩn bị hoặc gửi hàng mới.');
        if (!current && request.status === 'completed') throw new ShippingError('Không thể mở vận chuyển cho đơn đã kết thúc.');
        if (current && current.status === update.status && current.carrier === update.carrier && current.trackingNumber === update.trackingNumber && (update.expectedVersion === current.version || update.expectedVersion === current.version - 1)) {
          db.exec('COMMIT'); return current;
        }
        if (update.expectedVersion !== (current?.version ?? 0)) throw new ShippingError('Vận chuyển đã được cập nhật. Vui lòng tải lại đơn.');
        if (!current && update.status !== 'preparing') throw new ShippingError('Vận chuyển phải bắt đầu từ trạng thái chuẩn bị.');
        if (current && update.status !== current.status && !(
          (current.status === 'preparing' && update.status === 'shipped') ||
          (current.status === 'shipped' && (update.status === 'delivered' || update.status === 'returned')) ||
          (current.status === 'delivered' && update.status === 'returned')
        )) throw new ShippingError('Không thể chuyển trạng thái vận chuyển này.');
        const now = new Date().toISOString();
        const version = (current?.version ?? 0) + 1;
        const terminal = update.status === 'delivered' || update.status === 'returned';
        if (terminal) consumeVoucherReservation(request);
        db.prepare(`INSERT INTO request_shipments (requestId,status,carrier,trackingNumber,version,updatedAt) VALUES (?,?,?,?,?,?)
          ON CONFLICT(requestId) DO UPDATE SET status=excluded.status,carrier=excluded.carrier,trackingNumber=excluded.trackingNumber,version=excluded.version,updatedAt=excluded.updatedAt`)
          .run(id, update.status, update.carrier, update.trackingNumber, version, now);
        db.prepare('INSERT INTO request_shipment_events (requestId,version,status,carrier,trackingNumber,createdAt) VALUES (?,?,?,?,?,?)')
          .run(id, version, update.status, update.carrier, update.trackingNumber, now);
        db.prepare('UPDATE requests SET status=?,updatedAt=? WHERE id=?').run(terminal ? 'completed' : 'processing', now, id);
        const result = this.getShipment(id)!;
        db.exec('COMMIT');
        return result;
      } catch (error) {
        db.exec('ROLLBACK');
        if (error instanceof InventoryUnavailableError) throw new ShippingError(error.message);
        throw error;
      }
    },
    getVoucherInventory() { this.expireReservations(); return getVoucherInventory(); },
    getAccountInventory() { this.expireReservations(); return getAccountInventory(); },
    setVoucherInventory(voucher: string, stockCount: number) {
      if (!vouchers.includes(voucher as typeof vouchers[number]) || !Number.isInteger(stockCount) || stockCount < 0 || stockCount > 100_000) throw new Error('Số lượng mã voucher không hợp lệ.');
      const row = db.prepare('SELECT reservedCount FROM voucher_inventory WHERE voucher = ?').get(voucher) as { reservedCount: number } | undefined;
      if (!row || stockCount < row.reservedCount) throw new Error('Số lượng mới không thể thấp hơn số mã đang giữ chỗ.');
      const changed = db.prepare('UPDATE voucher_inventory SET tracked = 1, stockCount = ?, updatedAt = ? WHERE voucher = ? AND reservedCount <= ?').run(stockCount, new Date().toISOString(), voucher, stockCount);
      if (changed.changes !== 1) throw new Error('Số lượng mới không thể thấp hơn số mã đang giữ chỗ.');
      return getVoucherInventory();
    },
    addAccountInventory(plan: string, accounts: DeliveredAccount[]) {
      if (!accountPlans.some(item => item.value === plan)) throw new Error('Gói tài khoản không hợp lệ.');
      if (!accounts.length || accounts.length > 100) throw new Error('Số lượng tài khoản phải từ 1 đến 100.');
      const now = new Date().toISOString();
      db.exec('BEGIN IMMEDIATE');
      try {
        for (const account of accounts) {
          const id = randomUUID();
          const digest = credentials.registerImport(id, account);
          db.prepare("INSERT INTO account_inventory (id, plan, encrypted, status, requestId, createdAt, updatedAt,payloadDigest) VALUES (?, ?, ?, 'available', NULL, ?, ?, ?)").run(id, plan, encryptAccounts([account]), now, now, digest);
        }
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      return getAccountInventory();
    },
    saveDeliveredAccounts(id: string, accounts: DeliveredAccount[]) {
      db.exec('BEGIN IMMEDIATE');
      try {
      const item = this.getRequest(id);
      if (!item || item.type !== 'account' || accounts.length !== item.quantity) throw new Error('Yêu cầu tài khoản không hợp lệ.');
      if (legacySupport.hasFulfillmentHold(id)) throw new Error('Yêu cầu đã được duyệt hoặc ghi nhận hoàn phí; không thể bàn giao thêm.');
      if (item.status === 'cancelled' || item.status === 'completed' || (item.feeAmount > 0 && item.paymentStatus !== 'confirmed')) throw new Error('Chỉ giao tài khoản cho đơn hợp lệ đã thanh toán.');
      credentials.registerDelivery(id, accounts);
      db.prepare('INSERT INTO delivered_accounts (requestId, encrypted) VALUES (?, ?) ON CONFLICT(requestId) DO UPDATE SET encrypted = excluded.encrypted').run(id, encryptAccounts(accounts));
      db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    },
    getDeliveredAccounts(id: string): DeliveredAccount[] | null {
      const item = this.getRequest(id);
      if (!item || item.status === 'cancelled' || (item.feeAmount > 0 && item.paymentStatus !== 'confirmed')) return null;
      if (legacySupport.hasRecordedRefund(id)) return null;
      const row = db.prepare('SELECT encrypted FROM delivered_accounts WHERE requestId = ?').get(id) as { encrypted: string } | undefined;
      return row ? decryptAccounts(row.encrypted) : null;
    },
    lookupDeliveredAccounts(id: string, phone: string, userId?: string): DeliveredAccount[] | null {
      const item = this.getRequest(id);
      if (!item || item.type !== 'account' || item.status !== 'completed') return null;
      if (item.userId ? item.userId !== userId : !phone.trim() || item.phone !== phone) return null;
      return this.getDeliveredAccounts(id);
    },
    createPrivacyRequest(input: { type: PrivacyRequestType; userId?: string; requestId?: string; phone: string; message: string }): PrivacyRequestRecord {
      const id = randomUUID();
      const now = new Date().toISOString();
      db.prepare('INSERT INTO privacy_requests (id, userId, requestId, phone, type, message, status, internalNote, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(id, input.userId ?? null, input.requestId ?? null, input.phone, input.type, input.message, 'new', '', now, now);
      return this.getPrivacyRequest(id)!;
    },
    getPrivacyRequest(id: string): PrivacyRequestRecord | null {
      return (db.prepare('SELECT * FROM privacy_requests WHERE id = ?').get(id) as PrivacyRequestRecord | undefined) ?? null;
    },
    listPrivacyRequestsPage(page = 1, pageSize = 20) {
      const total = Number((db.prepare('SELECT COUNT(*) AS total FROM privacy_requests').get() as { total: number }).total);
      const bounds = pagination(total, page, pageSize);
      const items = db.prepare('SELECT * FROM privacy_requests ORDER BY createdAt DESC, id DESC LIMIT ? OFFSET ?').all(bounds.pageSize, bounds.offset) as PrivacyRequestRecord[];
      return { items, total, page: bounds.page, pageSize: bounds.pageSize, pageCount: bounds.pageCount };
    },
    updatePrivacyRequest(id: string, status: PrivacyRequestStatus, internalNote: string, erase = false): PrivacyRequestRecord | null {
      const privacyRequest = this.getPrivacyRequest(id);
      if (!privacyRequest) return null;
      if (privacyRequest.type === 'deletion' && status === 'completed' && !erase) throw new Error('Phải xóa hoặc ẩn danh dữ liệu trước khi hoàn tất yêu cầu xóa.');
      if (erase && (privacyRequest.type !== 'deletion' || status !== 'completed')) throw new Error('Chỉ có thể xóa dữ liệu khi hoàn tất yêu cầu xóa.');
      const now = new Date().toISOString();
      if (erase) {
        db.exec('BEGIN IMMEDIATE');
        try {
          let requestIds: string[] = [];
          if (privacyRequest.userId) {
            const activeCommerce = db.prepare("SELECT id FROM commerce_orders WHERE userId=? AND status IN ('pending_payment','paid') LIMIT 1").get(privacyRequest.userId);
            const activeClaim = db.prepare("SELECT id FROM commerce_claims WHERE userId=? AND status IN ('open','refund_approved') LIMIT 1").get(privacyRequest.userId);
            const activeSubscription = db.prepare("SELECT id FROM commerce_subscriptions WHERE userId=? AND endsAt>? LIMIT 1").get(privacyRequest.userId, now);
            if (activeCommerce || activeClaim || activeSubscription || legacySupport.hasActiveClaims(undefined, privacyRequest.userId)) throw new Error('Chưa thể xóa khi còn đơn hàng, hỗ trợ hoặc thuê bao đang xử lý.');
            const rows = db.prepare('SELECT id, status FROM requests WHERE userId = ?').all(privacyRequest.userId) as { id: string; status: Status }[];
            if (rows.some(row => row.status === 'new' || row.status === 'processing')) throw new Error('Chưa thể xóa khi còn yêu cầu đang xử lý.');
            requestIds = rows.map(row => row.id);
          } else if (privacyRequest.requestId) {
            const request = this.getRequest(privacyRequest.requestId);
            if (legacySupport.hasActiveClaims(privacyRequest.requestId)) throw new Error('Chưa thể xóa khi còn hỗ trợ đang xử lý.');
            if (request?.status === 'new' || request?.status === 'processing') throw new Error('Chưa thể xóa khi yêu cầu đang xử lý.');
            if (request) requestIds = [request.id];
          }
          for (const requestId of requestIds) {
            if (legacySupport.hasActiveClaims(requestId)) throw new Error('Chưa thể xóa khi còn hỗ trợ đang xử lý.');
            for (const unit of db.prepare('SELECT id,encrypted,payloadDigest FROM account_inventory WHERE requestId=?').all(requestId) as {id:string;encrypted:string;payloadDigest:string}[]) {
              const digest = unit.payloadDigest || (unit.encrypted ? inventoryAccountDigest(decryptAccounts(unit.encrypted)[0]) : '');
              db.prepare("UPDATE account_inventory SET encrypted='',status='retired',payloadDigest=?,updatedAt=? WHERE id=?").run(digest,now,unit.id);
            }
            db.prepare('DELETE FROM submission_keys WHERE requestId = ?').run(requestId);
            db.prepare('DELETE FROM delivered_accounts WHERE requestId = ?').run(requestId);
            db.prepare("UPDATE legacy_support_claims SET userId=NULL,reason='',note='' WHERE requestId=?").run(requestId);
            // Guest-filed privacy tickets link to an owned request, not its user.
            db.prepare("UPDATE privacy_requests SET userId=NULL,requestId=NULL,phone='',message='' WHERE requestId=?").run(requestId);
            db.prepare("UPDATE request_shipments SET carrier='',trackingNumber='' WHERE requestId=?").run(requestId);
            db.prepare('DELETE FROM request_shipment_events WHERE requestId=?').run(requestId);
            db.prepare("UPDATE sepay_transactions SET payload='{}' WHERE requestId=?").run(requestId);
            db.prepare("UPDATE requests SET userId = NULL, name = '', phone = '', email = '', address = '', note = '', productUrl = '', productDetails = '', internalNote = '', privacyConsentVersion = '', privacyConsentedAt = '' WHERE id = ?").run(requestId);
          }
          if (privacyRequest.userId) {
            db.prepare("UPDATE privacy_requests SET userId = NULL, requestId = NULL, phone = '', message = '' WHERE userId = ?").run(privacyRequest.userId);
          } else if (privacyRequest.requestId) {
            db.prepare("UPDATE privacy_requests SET userId = NULL, requestId = NULL, phone = '', message = '' WHERE requestId = ?").run(privacyRequest.requestId);
          }
          if (privacyRequest.userId) {
            // Keep amounts/references for reconciliation, remove customer text and
            // decrypted fulfillment material once all active obligations are closed.
            const erasedUser = this.getCustomer(privacyRequest.userId);
            if (erasedUser?.email) {
              db.prepare('DELETE FROM password_resets WHERE email=?').run(erasedUser.email);
              db.prepare('DELETE FROM pending_registrations WHERE email=?').run(erasedUser.email);
            }
            db.prepare("UPDATE commerce_inventory SET encrypted='',status='retired' WHERE itemId IN (SELECT i.id FROM commerce_order_items i JOIN commerce_orders o ON o.id=i.orderId WHERE o.userId=?)").run(privacyRequest.userId);
            db.prepare('DELETE FROM commerce_deliveries WHERE itemId IN (SELECT i.id FROM commerce_order_items i JOIN commerce_orders o ON o.id=i.orderId WHERE o.userId=?)').run(privacyRequest.userId);
            db.prepare("UPDATE commerce_claims SET reason='',note='' WHERE userId=?").run(privacyRequest.userId);
            db.prepare("UPDATE commerce_payments SET payload='{}' WHERE orderId IN (SELECT id FROM commerce_orders WHERE userId=?)").run(privacyRequest.userId);
            db.prepare('DELETE FROM users WHERE id = ?').run(privacyRequest.userId);
          }
          db.prepare("UPDATE privacy_requests SET userId = NULL, requestId = NULL, phone = '', message = '', status = ?, internalNote = ?, updatedAt = ? WHERE id = ?").run(status, internalNote, now, id);
          db.exec('COMMIT');
        } catch (error) {
          db.exec('ROLLBACK');
          throw error;
        }
      } else {
        const resolved = status === 'completed' || status === 'rejected';
        db.prepare('UPDATE privacy_requests SET userId = ?, requestId = ?, phone = ?, message = ?, status = ?, internalNote = ?, updatedAt = ? WHERE id = ?').run(resolved ? null : privacyRequest.userId, resolved ? null : privacyRequest.requestId, resolved ? '' : privacyRequest.phone, resolved ? '' : privacyRequest.message, status, internalNote, now, id);
      }
      return this.getPrivacyRequest(id);
    },
  };
}

let store: ReturnType<typeof createStore> | undefined;
export function getStore() {
  if (!store) {
    const dir = process.env.DATA_DIR || join(process.cwd(), 'data');
    mkdirSync(dir, { recursive: true });
    store = createStore(new DatabaseSync(join(dir, 'requests.sqlite')));
  }
  return store;
}
