import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { privacyNoticeVersion } from '../privacy/privacy.ts';
import { commerceTermsVersion } from './policies.ts';
import { isSalesFingerprintApproved, reviewProductSales } from './sales-policy.ts';
import { CommerceError, refundWindowDays, reservationMinutes, type CommerceAudit, type CommerceCart, type CommerceClaim, type CommerceDashboard, type CommerceDeliveryInput, type CommerceOrder, type CommerceOrderItem, type CommerceProduct, type CommerceSubscription } from './types.ts';

type Row = Record<string, string | number | null>;
const day = 86_400_000;
const maxMoney = 1_000_000_000;
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new CommerceError('Dữ liệu không hợp lệ.');
  return value as Record<string, unknown>;
}
function text(value: unknown, label: string, max: number, required = true): string {
  const result = typeof value === 'string' ? value.trim() : '';
  if ((required && !result) || result.length > max) throw new CommerceError(label + ' không hợp lệ.');
  return result;
}
function integer(value: unknown, label: string, min: number, max: number): number {
  if (!Number.isSafeInteger(value) || (value as number) < min || (value as number) > max) throw new CommerceError(label + ' không hợp lệ.');
  return value as number;
}
function secretKey(): Buffer {
  const secret = process.env.SESSION_SECRET ?? '';
  if (secret.length < 32) throw new CommerceError('Chưa cấu hình khóa mã hóa sản phẩm số.', 503);
  return createHash('sha256').update('commerce-payload-v1:' + secret).digest();
}
function encrypt(value: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', secretKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), ciphertext].map(part => part.toString('base64url')).join('.');
}
function decrypt(value: string): string {
  const parts = value.split('.');
  if (parts.length !== 3) throw new CommerceError('Dữ liệu giao hàng không hợp lệ.', 500);
  const decipher = createDecipheriv('aes-256-gcm', secretKey(), Buffer.from(parts[0], 'base64url'));
  decipher.setAuthTag(Buffer.from(parts[1], 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(parts[2], 'base64url')), decipher.final()]).toString('utf8');
}
function digest(value: string): string { return createHmac('sha256', secretKey()).update(value).digest('hex'); }
function checkConsent(value: string): string {
  let consent: Record<string, unknown>;
  try { consent = object(JSON.parse(value)); } catch { throw new CommerceError('Vui lòng đồng ý chính sách và điều khoản hiện hành.'); }
  if (consent.privacy !== privacyNoticeVersion || consent.terms !== commerceTermsVersion) throw new CommerceError('Vui lòng đồng ý chính sách và điều khoản hiện hành.');
  return value;
}

/** Uses the existing users database; migrations only add commerce-owned tables. */
export function createCommerceStore(db: DatabaseSync, clock: () => number = Date.now) {
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA busy_timeout = 5000');
  function run(sql: string, ...values: (string | number | null)[]) { return db.prepare(sql).run(...values); }
  function one(sql: string, ...values: (string | number | null)[]): Row | undefined { return db.prepare(sql).get(...values) as Row | undefined; }
  function all(sql: string, ...values: (string | number | null)[]): Row[] { return db.prepare(sql).all(...values) as Row[]; }
  function transaction<T>(fn: () => T): T {
    db.exec('BEGIN IMMEDIATE');
    try { const result = fn(); db.exec('COMMIT'); return result; }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  function now() { return new Date(clock()).toISOString(); }
  transaction(() => {
    db.exec('CREATE TABLE IF NOT EXISTS commerce_schema_migrations (version INTEGER PRIMARY KEY, appliedAt TEXT NOT NULL) STRICT');
    if (Number(one('SELECT COALESCE(max(version),0) AS version FROM commerce_schema_migrations')!.version) > 4) throw new CommerceError('Cơ sở dữ liệu thuộc phiên bản mới hơn; cần dùng ứng dụng tương ứng.', 503);
    db.exec('CREATE TABLE IF NOT EXISTS payment_transaction_registry (transactionId TEXT PRIMARY KEY, domain TEXT NOT NULL, orderId TEXT NOT NULL, createdAt TEXT NOT NULL) STRICT');
    db.exec("CREATE TABLE IF NOT EXISTS commerce_products (id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL, description TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('digital','subscription')), fulfillment TEXT NOT NULL CHECK(fulfillment IN ('instant','manual')), price INTEGER NOT NULL CHECK(price BETWEEN 1 AND 1000000000), durationDays INTEGER NOT NULL CHECK(durationDays BETWEEN 0 AND 3650), warrantyDays INTEGER NOT NULL CHECK(warrantyDays BETWEEN 0 AND 3650), active INTEGER NOT NULL CHECK(active IN (0,1)), createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL) STRICT");
    db.exec('CREATE TABLE IF NOT EXISTS commerce_cart_items (userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, productId TEXT NOT NULL REFERENCES commerce_products(id), quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 20), PRIMARY KEY(userId,productId)) STRICT');
    db.exec("CREATE TABLE IF NOT EXISTS commerce_orders (id TEXT PRIMARY KEY, userId TEXT REFERENCES users(id) ON DELETE SET NULL, totalAmount INTEGER NOT NULL CHECK(totalAmount > 0), transferCode TEXT NOT NULL UNIQUE, status TEXT NOT NULL CHECK(status IN ('pending_payment','paid','fulfilled','cancelled','expired','refunded')), paymentStatus TEXT NOT NULL CHECK(paymentStatus IN ('pending','confirmed','partially_refunded','refunded')), idempotencyKey TEXT NOT NULL, fingerprint TEXT NOT NULL, consentVersion TEXT NOT NULL, renewalSubscriptionId TEXT, expiresAt TEXT NOT NULL, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, UNIQUE(userId,idempotencyKey)) STRICT");
    db.exec('CREATE TABLE IF NOT EXISTS commerce_order_items (id TEXT PRIMARY KEY, orderId TEXT NOT NULL REFERENCES commerce_orders(id), productId TEXT NOT NULL REFERENCES commerce_products(id), productName TEXT NOT NULL, kind TEXT NOT NULL, fulfillment TEXT NOT NULL, quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 20), unitPrice INTEGER NOT NULL CHECK(unitPrice > 0), totalAmount INTEGER NOT NULL CHECK(totalAmount > 0), durationDays INTEGER NOT NULL, warrantyDays INTEGER NOT NULL, deliveredAt TEXT) STRICT');
    db.exec("CREATE TABLE IF NOT EXISTS commerce_inventory (id TEXT PRIMARY KEY, productId TEXT NOT NULL REFERENCES commerce_products(id), encrypted TEXT NOT NULL, digest TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('available','reserved','sold','retired')), itemId TEXT REFERENCES commerce_order_items(id), createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, UNIQUE(productId,digest)) STRICT");
    db.exec('CREATE INDEX IF NOT EXISTS commerce_inventory_available_idx ON commerce_inventory(productId,status,createdAt,id)');
    db.exec("CREATE TRIGGER IF NOT EXISTS commerce_inventory_no_recycle BEFORE UPDATE OF status ON commerce_inventory WHEN OLD.status IN ('sold','retired') AND NEW.status IN ('available','reserved') BEGIN SELECT RAISE(ABORT,'Delivered inventory cannot return to stock'); END");
    db.exec('CREATE TABLE IF NOT EXISTS commerce_payments (transactionId TEXT PRIMARY KEY, orderId TEXT NOT NULL UNIQUE REFERENCES commerce_orders(id), amount INTEGER NOT NULL CHECK(amount > 0), payload TEXT NOT NULL, createdAt TEXT NOT NULL) STRICT');
    db.exec('CREATE TABLE IF NOT EXISTS commerce_deliveries (id TEXT PRIMARY KEY, itemId TEXT NOT NULL REFERENCES commerce_order_items(id), inventoryId TEXT NOT NULL UNIQUE REFERENCES commerce_inventory(id), encrypted TEXT NOT NULL, claimId TEXT, createdAt TEXT NOT NULL) STRICT');
    db.exec("CREATE TABLE IF NOT EXISTS commerce_subscriptions (id TEXT PRIMARY KEY, userId TEXT REFERENCES users(id) ON DELETE SET NULL, orderId TEXT NOT NULL REFERENCES commerce_orders(id), itemId TEXT NOT NULL UNIQUE REFERENCES commerce_order_items(id), productId TEXT NOT NULL REFERENCES commerce_products(id), productName TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('active','cancelled','expired')), startsAt TEXT NOT NULL, endsAt TEXT NOT NULL, cancelledAt TEXT, createdAt TEXT NOT NULL) STRICT");
    db.exec('CREATE TABLE IF NOT EXISTS commerce_subscription_periods (itemId TEXT PRIMARY KEY REFERENCES commerce_order_items(id), subscriptionId TEXT NOT NULL REFERENCES commerce_subscriptions(id), durationDays INTEGER NOT NULL, startsAt TEXT NOT NULL, endsAt TEXT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0 CHECK(revoked IN (0,1))) STRICT');
    db.exec("CREATE TABLE IF NOT EXISTS commerce_claims (id TEXT PRIMARY KEY, userId TEXT REFERENCES users(id) ON DELETE SET NULL, orderId TEXT NOT NULL REFERENCES commerce_orders(id), itemId TEXT NOT NULL REFERENCES commerce_order_items(id), kind TEXT NOT NULL CHECK(kind IN ('warranty','refund')), reason TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('open','rejected','replaced','refund_approved','refunded')), note TEXT NOT NULL, approvedAmount INTEGER NOT NULL DEFAULT 0 CHECK(approvedAmount >= 0), refundedAmount INTEGER NOT NULL DEFAULT 0 CHECK(refundedAmount >= 0), createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL) STRICT");
    db.exec("CREATE UNIQUE INDEX IF NOT EXISTS commerce_claims_active_item_idx ON commerce_claims(itemId) WHERE status IN ('open','refund_approved')");
    db.exec('CREATE TABLE IF NOT EXISTS commerce_refunds (id TEXT PRIMARY KEY, claimId TEXT NOT NULL REFERENCES commerce_claims(id), reference TEXT NOT NULL UNIQUE, amount INTEGER NOT NULL CHECK(amount > 0), createdAt TEXT NOT NULL) STRICT');
    db.exec('CREATE TABLE IF NOT EXISTS commerce_audit (id TEXT PRIMARY KEY, action TEXT NOT NULL, targetId TEXT NOT NULL, details TEXT NOT NULL, createdAt TEXT NOT NULL) STRICT');
    db.exec("CREATE TRIGGER IF NOT EXISTS commerce_audit_no_update BEFORE UPDATE ON commerce_audit BEGIN SELECT RAISE(ABORT,'Commerce audit is immutable'); END");
    db.exec("CREATE TRIGGER IF NOT EXISTS commerce_audit_no_delete BEFORE DELETE ON commerce_audit BEGIN SELECT RAISE(ABORT,'Commerce audit is immutable'); END");
    db.exec('CREATE INDEX IF NOT EXISTS commerce_order_owner_idx ON commerce_orders(userId,createdAt DESC,id)');
    db.exec('CREATE INDEX IF NOT EXISTS commerce_item_order_idx ON commerce_order_items(orderId,id)');
    db.exec('CREATE INDEX IF NOT EXISTS commerce_claim_owner_idx ON commerce_claims(userId,createdAt DESC,id)');
    run('INSERT OR IGNORE INTO commerce_schema_migrations (version,appliedAt) VALUES (1,?)', now());
    const periodColumns = new Set(all('PRAGMA table_info(commerce_subscription_periods)').map(column => column.name));
    if (!periodColumns.has('startsAt')) db.exec("ALTER TABLE commerce_subscription_periods ADD COLUMN startsAt TEXT NOT NULL DEFAULT ''");
    if (!periodColumns.has('endsAt')) db.exec("ALTER TABLE commerce_subscription_periods ADD COLUMN endsAt TEXT NOT NULL DEFAULT ''");
    if (!periodColumns.has('startsAt') || !periodColumns.has('endsAt')) {
      for (const sub of all('SELECT * FROM commerce_subscriptions')) {
        let cursor = Date.parse(String(sub.startsAt));
        for (const period of all('SELECT p.itemId,p.durationDays,i.deliveredAt FROM commerce_subscription_periods p JOIN commerce_order_items i ON i.id=p.itemId WHERE p.subscriptionId=? ORDER BY i.deliveredAt,i.rowid', sub.id)) {
          const start = Math.max(cursor, Date.parse(String(period.deliveredAt)) || cursor);
          cursor = start + Number(period.durationDays) * day;
          run('UPDATE commerce_subscription_periods SET startsAt=?,endsAt=? WHERE itemId=?', new Date(start).toISOString(), new Date(cursor).toISOString(), period.itemId);
        }
      }
    }
    run('INSERT OR IGNORE INTO commerce_schema_migrations (version,appliedAt) VALUES (2,?)', now());
    const itemColumns = new Set(all('PRAGMA table_info(commerce_order_items)').map(column => column.name));
    if (!itemColumns.has('salesReviewFingerprint')) db.exec("ALTER TABLE commerce_order_items ADD COLUMN salesReviewFingerprint TEXT NOT NULL DEFAULT ''");
    // Historical offers cannot be reconstructed from a product edited later.
    // Leave their pending-order fingerprint empty and fail closed outside sandbox.
    run('INSERT OR IGNORE INTO commerce_schema_migrations (version,appliedAt) VALUES (3,?)', now());
    const orderColumns = new Set(all('PRAGMA table_info(commerce_orders)').map(column => column.name));
    if (!orderColumns.has('checkoutSelection')) db.exec("ALTER TABLE commerce_orders ADD COLUMN checkoutSelection TEXT NOT NULL DEFAULT 'all'");
    run('INSERT OR IGNORE INTO commerce_schema_migrations (version,appliedAt) VALUES (4,?)', now());
    // Backfill the shared replay guard for databases created before commerce existed.
    if (one("SELECT name FROM sqlite_master WHERE type='table' AND name='sepay_transactions'")) {
      db.exec("INSERT OR IGNORE INTO payment_transaction_registry (transactionId,domain,orderId,createdAt) SELECT transactionId,'legacy',requestId,createdAt FROM sepay_transactions");
    }
    db.exec("INSERT OR IGNORE INTO payment_transaction_registry (transactionId,domain,orderId,createdAt) SELECT transactionId,'commerce',orderId,createdAt FROM commerce_payments");
  });

  function audit(action: string, targetId: string, details: Record<string, unknown> = {}) {
    run('INSERT INTO commerce_audit (id,action,targetId,details,createdAt) VALUES (?,?,?,?,?)', randomUUID(), action, targetId, JSON.stringify(details), now());
  }
  function requireUser(userId: string) {
    if (!userId || !one('SELECT id FROM users WHERE id=?', userId)) throw new CommerceError('Vui lòng đăng nhập.', 401);
  }
  function expireInside() {
    const timestamp = now();
    const expired = all("SELECT id FROM commerce_orders WHERE status='pending_payment' AND expiresAt<=?", timestamp);
    for (const order of expired) {
      run("UPDATE commerce_inventory SET status='available',itemId=NULL,updatedAt=? WHERE status='reserved' AND itemId IN (SELECT id FROM commerce_order_items WHERE orderId=?)", timestamp, order.id);
      run("UPDATE commerce_orders SET status='expired',updatedAt=? WHERE id=? AND status='pending_payment'", timestamp, order.id);
      audit('order.expired', String(order.id));
    }
    run("UPDATE commerce_subscriptions SET status='expired' WHERE status IN ('active','cancelled') AND endsAt<=?", timestamp);
  }
  function expire() { transaction(expireInside); }
  function productRow(id: string) {
    return one("SELECT p.*, (SELECT count(*) FROM commerce_inventory i WHERE i.productId=p.id AND i.status='available') AS availableCount, (SELECT count(*) FROM commerce_inventory i WHERE i.productId=p.id AND i.status='reserved') AS reservedCount, (SELECT count(*) FROM commerce_inventory i WHERE i.productId=p.id AND i.status='sold') AS soldCount FROM commerce_products p WHERE p.id=? OR p.slug=? ORDER BY CASE WHEN p.id=? THEN 0 ELSE 1 END LIMIT 1", id, id, id);
  }
  function product(row: Row): CommerceProduct {
    const current = { id: String(row.id), slug: String(row.slug), name: String(row.name), description: String(row.description), kind: row.kind as CommerceProduct['kind'], fulfillment: row.fulfillment as CommerceProduct['fulfillment'], price: Number(row.price), durationDays: Number(row.durationDays), warrantyDays: Number(row.warrantyDays), active: row.active === 1, availableCount: Number(row.availableCount), reservedCount: Number(row.reservedCount), soldCount: Number(row.soldCount), createdAt: String(row.createdAt), updatedAt: String(row.updatedAt) };
    const review = reviewProductSales(current, { paymentSandbox: process.env.PAYMENT_SANDBOX, approvedProductHashes: process.env.COMMERCE_APPROVED_PRODUCT_HASHES });
    return { ...current, active: current.active && review.allowed, salesReviewStatus: review.salesReviewStatus, salesReviewFingerprint: review.salesReviewFingerprint };
  }
  function getProduct(id: string, admin = false): CommerceProduct | null {
    expire(); const row = productRow(id); const selected = row ? product(row) : null; return selected && (admin || selected.active) ? selected : null;
  }
  function listProducts(admin = false): CommerceProduct[] {
    expire(); return all('SELECT id FROM commerce_products' + (admin ? '' : ' WHERE active=1') + ' ORDER BY createdAt,id').map(row => product(productRow(String(row.id))!)).filter(selected => admin || selected.active);
  }
  function orderRow(id: string, userId?: string) {
    return userId === undefined ? one('SELECT * FROM commerce_orders WHERE id=?', id) : one('SELECT * FROM commerce_orders WHERE id=? AND userId=?', id, userId);
  }
  function isOrderSaleApproved(id: string): boolean {
    const selected = orderRow(id);
    if (!selected) return false;
    if (selected.paymentStatus !== 'pending') return true;
    const items = all('SELECT salesReviewFingerprint FROM commerce_order_items WHERE orderId=?', id);
    return items.length > 0 && items.every(item => isSalesFingerprintApproved(String(item.salesReviewFingerprint), { paymentSandbox: process.env.PAYMENT_SANDBOX, approvedProductHashes: process.env.COMMERCE_APPROVED_PRODUCT_HASHES }));
  }
  function order(row: Row, reveal = false): CommerceOrder {
    const items = all('SELECT * FROM commerce_order_items WHERE orderId=? ORDER BY rowid', row.id).map(item => {
      const refunded = Number(one('SELECT COALESCE(sum(refundedAmount),0) AS amount FROM commerce_claims WHERE itemId=?', item.id)?.amount ?? 0);
      const deliveries = reveal && item.deliveredAt && row.paymentStatus !== 'pending' && refunded === 0
        ? all("SELECT d.encrypted FROM commerce_deliveries d JOIN commerce_inventory i ON i.id=d.inventoryId WHERE d.itemId=? AND i.status='sold' ORDER BY d.rowid", item.id).map(delivery => decrypt(String(delivery.encrypted))) : [];
      return { id: String(item.id), productId: String(item.productId), productName: String(item.productName), kind: item.kind, fulfillment: item.fulfillment, quantity: Number(item.quantity), unitPrice: Number(item.unitPrice), totalAmount: Number(item.totalAmount), durationDays: Number(item.durationDays), warrantyDays: Number(item.warrantyDays), deliveredAt: item.deliveredAt, deliveries } as CommerceOrderItem;
    });
    return { id: String(row.id), userId: row.userId === null ? null : String(row.userId), totalAmount: Number(row.totalAmount), transferCode: String(row.transferCode), status: row.status as CommerceOrder['status'], paymentStatus: row.paymentStatus as CommerceOrder['paymentStatus'], consentVersion: String(row.consentVersion), expiresAt: String(row.expiresAt), createdAt: String(row.createdAt), updatedAt: String(row.updatedAt), items };
  }
  function getOrder(id: string, userId?: string): CommerceOrder | null { expire(); const row = orderRow(id, userId); return row ? order(row, true) : null; }
  function listOrders(userId?: string, page = 1, pageSize = 50): CommerceOrder[] {
    expire(); const size = Number.isSafeInteger(pageSize) ? Math.min(100, Math.max(1, pageSize)) : 50;
    const offset = ((Number.isSafeInteger(page) ? Math.min(1_000_000, Math.max(1, page)) : 1) - 1) * size;
    const rows = userId === undefined ? all('SELECT * FROM commerce_orders ORDER BY createdAt DESC,rowid DESC LIMIT ? OFFSET ?', size, offset) : all('SELECT * FROM commerce_orders WHERE userId=? ORDER BY createdAt DESC,rowid DESC LIMIT ? OFFSET ?', userId, size, offset);
    return rows.map(row => order(row));
  }

  function saveProduct(input: unknown, id?: string): CommerceProduct {
    const data = object(input);
    const name = text(data.name, 'Tên sản phẩm', 150);
    const slug = text(data.slug, 'Đường dẫn sản phẩm', 100);
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) throw new CommerceError('Đường dẫn chỉ gồm chữ thường, số và dấu gạch nối.');
    const description = text(data.description, 'Mô tả', 5000, false);
    if (data.kind !== 'digital' && data.kind !== 'subscription') throw new CommerceError('Loại sản phẩm không hợp lệ.');
    if (data.fulfillment !== 'instant' && data.fulfillment !== 'manual') throw new CommerceError('Cách giao hàng không hợp lệ.');
    const price = integer(data.price, 'Giá bán', 1, maxMoney);
    const durationDays = integer(data.durationDays ?? 0, 'Thời hạn', data.kind === 'subscription' ? 1 : 0, 3650);
    const warrantyDays = integer(data.warrantyDays ?? 0, 'Thời gian bảo hành', 0, 3650);
    if (data.kind === 'digital' && durationDays !== 0) throw new CommerceError('Sản phẩm số không phải thuê bao phải có thời hạn bằng 0.');
    if (data.active !== undefined && typeof data.active !== 'boolean') throw new CommerceError('Trạng thái sản phẩm không hợp lệ.');
    const review = reviewProductSales({ name, slug, description, kind: data.kind, fulfillment: data.fulfillment, price, durationDays, warrantyDays }, { paymentSandbox: process.env.PAYMENT_SANDBOX, approvedProductHashes: process.env.COMMERCE_APPROVED_PRODUCT_HASHES });
    const active = data.active !== false && review.allowed ? 1 : 0;
    return transaction(() => {
      const existing = id ? one('SELECT id,kind,fulfillment FROM commerce_products WHERE id=?', id) : undefined;
      if (id && !existing) throw new CommerceError('Không tìm thấy sản phẩm.', 404);
      if (existing && existing.kind !== data.kind && one('SELECT id FROM commerce_order_items WHERE productId=?', id!)) throw new CommerceError('Không thể đổi loại sản phẩm đã có đơn hàng.', 409);
      // Manual inventory contains capacity codes, while instant inventory holds
      // customer credentials. Historical orders and warranties share that pool.
      if (existing && existing.fulfillment !== data.fulfillment && (one('SELECT id FROM commerce_inventory WHERE productId=?', id!) || one('SELECT id FROM commerce_order_items WHERE productId=?', id!))) throw new CommerceError('Không thể đổi cách giao hàng sau khi sản phẩm đã có tồn kho hoặc đơn hàng. Vui lòng tạo sản phẩm mới.', 409);
      const duplicate = one('SELECT id FROM commerce_products WHERE slug=?', slug);
      if (duplicate && duplicate.id !== id) throw new CommerceError('Đường dẫn sản phẩm đã tồn tại.', 409);
      const productId = id ?? randomUUID();
      const timestamp = now();
      if (existing) run('UPDATE commerce_products SET slug=?,name=?,description=?,kind=?,fulfillment=?,price=?,durationDays=?,warrantyDays=?,active=?,updatedAt=? WHERE id=?', slug, name, description, data.kind as string, data.fulfillment as string, price, durationDays, warrantyDays, active, timestamp, productId);
      else run('INSERT INTO commerce_products (id,slug,name,description,kind,fulfillment,price,durationDays,warrantyDays,active,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)', productId, slug, name, description, data.kind as string, data.fulfillment as string, price, durationDays, warrantyDays, active, timestamp, timestamp);
      audit(existing ? 'product.updated' : 'product.created', productId);
      return product(productRow(productId)!);
    });
  }
  function payloadValues(value: unknown, count?: number): string[] {
    if (!Array.isArray(value) || value.length < 1 || value.length > 500 || (count !== undefined && value.length !== count)) throw new CommerceError('Số lượng nội dung giao hàng không hợp lệ.');
    const values = value.map(item => text(item, 'Nội dung giao hàng', 16_000));
    if (new Set(values).size !== values.length) throw new CommerceError('Nội dung giao hàng bị trùng.', 409);
    return values;
  }
  function addInventory(productId: string, input: string[]): CommerceProduct {
    const values = payloadValues(input);
    return transaction(() => {
      const selected = productRow(productId);
      if (!selected) throw new CommerceError('Không tìm thấy sản phẩm.', 404);
      productId = String(selected.id);
      const timestamp = now();
      for (const value of values) {
        const hash = digest(value);
        if (one('SELECT id FROM commerce_inventory WHERE productId=? AND digest=?', productId, hash)) throw new CommerceError('Nội dung này đã được nhập kho.', 409);
        run("INSERT INTO commerce_inventory (id,productId,encrypted,digest,status,itemId,createdAt,updatedAt) VALUES (?,?,?,?,'available',NULL,?,?)", randomUUID(), productId, encrypt(value), hash, timestamp, timestamp);
      }
      audit('inventory.imported', productId, { quantity: values.length });
      return product(productRow(productId)!);
    });
  }
  function cartInside(userId: string): CommerceCart {
    const items = all('SELECT productId,quantity FROM commerce_cart_items WHERE userId=? ORDER BY productId', userId).map(row => {
      const selected = product(productRow(String(row.productId))!);
      return { productId: selected.id, quantity: Number(row.quantity), product: selected, lineTotal: selected.price * Number(row.quantity) };
    });
    return { items, totalAmount: items.reduce((sum, item) => sum + item.lineTotal, 0) };
  }
  function getCart(userId: string): CommerceCart { requireUser(userId); expire(); return cartInside(userId); }
  function setCartItem(userId: string, productId: string, quantity: number): CommerceCart {
    integer(quantity, 'Số lượng', 0, 20);
    return transaction(() => {
      requireUser(userId); expireInside();
      if (quantity === 0) { run('DELETE FROM commerce_cart_items WHERE userId=? AND productId=?', userId, productId); return cartInside(userId); }
      const selected = productRow(productId);
      if (!selected || !product(selected).active) throw new CommerceError('Sản phẩm hiện không còn bán hoặc chưa được xác minh mở bán.', 404);
      productId = String(selected.id);
      if (selected.kind === 'subscription' && quantity !== 1) throw new CommerceError('Mỗi thuê bao được mua riêng để quản lý thời hạn.');
      if (Number(selected.availableCount) < quantity) throw new CommerceError('Sản phẩm không đủ tồn kho.', 409);
      if (!one('SELECT productId FROM commerce_cart_items WHERE userId=? AND productId=?', userId, productId) && Number(one('SELECT count(*) AS count FROM commerce_cart_items WHERE userId=?', userId)!.count) >= 50) throw new CommerceError('Giỏ hàng tối đa 50 sản phẩm.');
      run('INSERT INTO commerce_cart_items (userId,productId,quantity) VALUES (?,?,?) ON CONFLICT(userId,productId) DO UPDATE SET quantity=excluded.quantity', userId, productId, quantity);
      return cartInside(userId);
    });
  }
  function clearCart(userId: string): CommerceCart { return transaction(() => { requireUser(userId); run('DELETE FROM commerce_cart_items WHERE userId=?', userId); return cartInside(userId); }); }
  function fingerprint(items: CommerceCart['items'], renewalId = ''): string {
    return createHash('sha256').update(JSON.stringify({ renewalId, items: items.map(item => ({ productId: item.productId, quantity: item.quantity, price: item.product.price, kind: item.product.kind, fulfillment: item.product.fulfillment, durationDays: item.product.durationDays, warrantyDays: item.product.warrantyDays })).sort((a, b) => a.productId.localeCompare(b.productId)) })).digest('hex');
  }
  function uniqueIdentity(): { id: string; code: string } {
    for (let attempt = 0; attempt < 20; attempt++) {
      const id = randomUUID(); const part = id.replaceAll('-', '').slice(0, 12); const code = 'DATHO' + part.toUpperCase();
      if (one('SELECT id FROM commerce_orders WHERE transferCode=?', code)) continue;
      if (one("SELECT name FROM sqlite_master WHERE type='table' AND name='requests'") && one("SELECT id FROM requests WHERE lower(substr(replace(id,'-',''),1,12))=?", part)) continue;
      return { id, code };
    }
    throw new CommerceError('Chưa tạo được mã thanh toán. Vui lòng thử lại.', 503);
  }
  function createOrderInside(userId: string, key: string, consentVersion: string, cart: CommerceCart, renewalId = '', checkoutSelection = 'all'): CommerceOrder {
    checkConsent(consentVersion);
    if (!cart.items.length || !Number.isSafeInteger(cart.totalAmount) || cart.totalAmount < 1 || cart.totalAmount > 50 * 20 * maxMoney) throw new CommerceError('Giỏ hàng không hợp lệ.');
    const identity = uniqueIdentity(); const timestamp = now();
    run("INSERT INTO commerce_orders (id,userId,totalAmount,transferCode,status,paymentStatus,idempotencyKey,fingerprint,consentVersion,renewalSubscriptionId,expiresAt,createdAt,updatedAt,checkoutSelection) VALUES (?,?,?,?,'pending_payment','pending',?,?,?,?,?,?,?,?)", identity.id, userId, cart.totalAmount, identity.code, key, fingerprint(cart.items, renewalId), consentVersion, renewalId || null, new Date(clock() + reservationMinutes * 60_000).toISOString(), timestamp, timestamp, checkoutSelection);
    for (const line of cart.items) {
      const selected = productRow(line.productId);
      if (!selected || !product(selected).active) throw new CommerceError('Sản phẩm hiện không còn bán hoặc chưa được xác minh mở bán.', 409);
      if (selected.kind === 'subscription' && line.quantity !== 1) throw new CommerceError('Mỗi thuê bao được mua riêng để quản lý thời hạn.');
      const itemId = randomUUID(); const p = line.product;
      const units = renewalId ? [] : all("SELECT id FROM commerce_inventory WHERE productId=? AND status='available' ORDER BY createdAt,id LIMIT ?", p.id, line.quantity);
      if (!renewalId && units.length !== line.quantity) throw new CommerceError('Sản phẩm không đủ tồn kho.', 409);
      run('INSERT INTO commerce_order_items (id,orderId,productId,productName,kind,fulfillment,quantity,unitPrice,totalAmount,durationDays,warrantyDays,deliveredAt,salesReviewFingerprint) VALUES (?,?,?,?,?,?,?,?,?,?,?,NULL,?)', itemId, identity.id, p.id, p.name, p.kind, renewalId ? 'instant' : p.fulfillment, line.quantity, p.price, line.lineTotal, p.durationDays, p.warrantyDays, product(selected).salesReviewFingerprint);
      for (const unit of units) run("UPDATE commerce_inventory SET status='reserved',itemId=?,updatedAt=? WHERE id=? AND status='available'", itemId, timestamp, unit.id);
    }
    audit('order.created', identity.id, { totalAmount: cart.totalAmount, renewal: Boolean(renewalId) });
    return order(orderRow(identity.id)!);
  }
  function checkout(userId: string, idempotencyKey: string, consentVersion: string, productIds?: unknown): CommerceOrder {
    const key = text(idempotencyKey, 'Khóa chống tạo lặp', 128);
    if (productIds !== undefined && (!Array.isArray(productIds) || productIds.length < 1 || productIds.length > 50
      || productIds.some(id => typeof id !== 'string' || !id || id.length > 128 || id.includes(String.fromCharCode(0)))
      || new Set(productIds).size !== productIds.length)) throw new CommerceError('Vui lòng chọn từ 1 đến 50 sản phẩm khác nhau trong giỏ.');
    const selected = productIds === undefined ? null : [...productIds as string[]].sort();
    const selection = selected === null ? 'all' : JSON.stringify(selected);
    return transaction(() => {
      requireUser(userId); expireInside();
      const fullCart = cartInside(userId);
      const items = selected === null ? fullCart.items : fullCart.items.filter(item => selected.includes(item.productId));
      const cart = {items,totalAmount:items.reduce((sum,item) => sum + item.lineTotal,0)};
      const existing = one('SELECT * FROM commerce_orders WHERE userId=? AND idempotencyKey=?', userId, key);
      if (existing) {
        if (existing.renewalSubscriptionId || existing.checkoutSelection !== selection || (cart.items.length && existing.fingerprint !== fingerprint(cart.items))) throw new CommerceError('Khóa này đã dùng cho giỏ hàng khác.', 409);
        if (existing.paymentStatus === 'pending' && !isOrderSaleApproved(String(existing.id))) throw new CommerceError('Đơn hàng chưa được xác minh để nhận thanh toán.', 409);
        return order(existing);
      }
      if (selected !== null && cart.items.length !== selected.length) throw new CommerceError('Sản phẩm được chọn không còn trong giỏ hàng của bạn.', 409);
      const result = createOrderInside(userId, key, consentVersion, cart, '', selection);
      if (selected === null) run('DELETE FROM commerce_cart_items WHERE userId=?', userId);
      else run('DELETE FROM commerce_cart_items WHERE userId=? AND productId IN (' + selected.map(() => '?').join(',') + ')', userId,...selected);
      return result;
    });
  }
  function cancelOrder(id: string, userId: string): CommerceOrder {
    return transaction(() => {
      expireInside(); const existing = orderRow(id, userId);
      if (!existing) throw new CommerceError('Không tìm thấy đơn hàng.', 404);
      if (existing.status === 'cancelled' || existing.status === 'expired') return order(existing);
      if (existing.status !== 'pending_payment') throw new CommerceError('Đơn đã thanh toán phải được xử lý qua yêu cầu hoàn tiền.', 409);
      run("UPDATE commerce_inventory SET status='available',itemId=NULL,updatedAt=? WHERE status='reserved' AND itemId IN (SELECT id FROM commerce_order_items WHERE orderId=?)", now(), id);
      run("UPDATE commerce_orders SET status='cancelled',updatedAt=? WHERE id=?", now(), id);
      audit('order.cancelled', id);
      return order(orderRow(id)!);
    });
  }
  function findOrderByTransferCode(code: string): CommerceOrder | null {
    if (!/^DATHO[A-F0-9]{12}$/.test(code)) return null;
    expire(); const found = one('SELECT * FROM commerce_orders WHERE transferCode=?', code); return found ? order(found) : null;
  }

  function activateSubscription(item: Row, parent: Row) {
    if (item.kind !== 'subscription') return;
    const timestamp = now();
    if (parent.renewalSubscriptionId) {
      const subscription = one('SELECT * FROM commerce_subscriptions WHERE id=? AND userId=?', parent.renewalSubscriptionId, parent.userId);
      if (!subscription) throw new CommerceError('Không tìm thấy thuê bao cần gia hạn.', 409);
      requireRenewable(subscription);
      const start = new Date(Math.max(clock(), Date.parse(String(subscription.endsAt)))).toISOString();
      const end = new Date(Date.parse(start) + Number(item.durationDays) * day).toISOString();
      run("UPDATE commerce_subscriptions SET status='active',endsAt=?,cancelledAt=NULL WHERE id=?", end, subscription.id);
      run('INSERT INTO commerce_subscription_periods (itemId,subscriptionId,durationDays,startsAt,endsAt,revoked) VALUES (?,?,?,?,?,0)', item.id, subscription.id, Number(item.durationDays), start, end);
      audit('subscription.renewed', String(subscription.id), { orderId: parent.id, endsAt: end });
    } else {
      const id = randomUUID();
      run("INSERT INTO commerce_subscriptions (id,userId,orderId,itemId,productId,productName,status,startsAt,endsAt,cancelledAt,createdAt) VALUES (?,?,?,?,?,?,'active',?,?,NULL,?)", id, parent.userId, parent.id, item.id, item.productId, item.productName, timestamp, new Date(clock() + Number(item.durationDays) * day).toISOString(), timestamp);
      run('INSERT INTO commerce_subscription_periods (itemId,subscriptionId,durationDays,startsAt,endsAt,revoked) VALUES (?,?,?,?,?,0)', item.id, id, Number(item.durationDays), timestamp, new Date(clock() + Number(item.durationDays) * day).toISOString());
      audit('subscription.started', id, { orderId: parent.id });
    }
  }
  function deliverItem(item: Row, parent: Row, supplied?: string[]) {
    if (item.deliveredAt) return;
    if (!parent.renewalSubscriptionId) {
      const units = all("SELECT * FROM commerce_inventory WHERE itemId=? AND status='reserved' ORDER BY createdAt,id", item.id);
      if (units.length !== Number(item.quantity)) throw new CommerceError('Tồn kho giữ chỗ không đủ để giao hàng.', 409);
      if (item.fulfillment === 'manual' && supplied === undefined) throw new CommerceError('Vui lòng nhập nội dung bàn giao thực tế cho sản phẩm thủ công.');
      const values = supplied === undefined ? units.map(unit => decrypt(String(unit.encrypted))) : payloadValues(supplied, Number(item.quantity));
      for (let index = 0; index < units.length; index++) {
        const unit = units[index]; const value = values[index]; const hash = digest(value);
        if (one('SELECT id FROM commerce_inventory WHERE productId=? AND digest=? AND id<>?', item.productId, hash, unit.id)) throw new CommerceError('Nội dung giao hàng đã có trong kho hoặc đã được bán.', 409);
        const encrypted = supplied === undefined ? String(unit.encrypted) : encrypt(value);
        run("UPDATE commerce_inventory SET status='sold',encrypted=?,digest=?,updatedAt=? WHERE id=?", encrypted, hash, now(), unit.id);
        run('INSERT INTO commerce_deliveries (id,itemId,inventoryId,encrypted,claimId,createdAt) VALUES (?,?,?,?,NULL,?)', randomUUID(), item.id, unit.id, encrypted, now());
      }
    } else if (supplied && supplied.length) {
      throw new CommerceError('Gia hạn không yêu cầu giao lại thông tin đăng nhập.');
    }
    run('UPDATE commerce_order_items SET deliveredAt=? WHERE id=?', now(), item.id);
    activateSubscription(item, parent);
    audit('item.delivered', String(item.id), { orderId: parent.id, quantity: item.quantity });
  }
  function settleOrder(id: string) {
    if (!one('SELECT i.id FROM commerce_order_items i WHERE i.orderId=? AND i.deliveredAt IS NULL AND NOT EXISTS (SELECT 1 FROM commerce_claims c WHERE c.itemId=i.id AND c.refundedAmount>0)', id)) run("UPDATE commerce_orders SET status='fulfilled',updatedAt=? WHERE id=? AND status='paid'", now(), id);
  }
  function confirmPayment(txId: string, orderId: string, amount: number, payload: string): 'confirmed' | 'duplicate' | 'ignored' {
    if (typeof txId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(txId) || !Number.isSafeInteger(amount) || amount < 1 || typeof payload !== 'string' || payload.length > 64_000) return 'ignored';
    return transaction(() => {
      expireInside();
      if (one('SELECT transactionId FROM payment_transaction_registry WHERE transactionId=?', txId) || one('SELECT transactionId FROM commerce_payments WHERE transactionId=?', txId)) return 'duplicate';
      if (one("SELECT name FROM sqlite_master WHERE type='table' AND name='sepay_transactions'") && one('SELECT transactionId FROM sepay_transactions WHERE transactionId=?', txId)) return 'duplicate';
      const selected = orderRow(orderId);
      if (!selected || !selected.userId || selected.status !== 'pending_payment' || selected.paymentStatus !== 'pending' || Number(selected.totalAmount) !== amount || String(selected.expiresAt) <= now()) return 'ignored';
      if (!isOrderSaleApproved(orderId)) throw new CommerceError('Đơn hàng chưa được xác minh để nhận thanh toán.', 409);
      run("INSERT INTO payment_transaction_registry (transactionId,domain,orderId,createdAt) VALUES (?,'commerce',?,?)", txId, orderId, now());
      run('INSERT INTO commerce_payments (transactionId,orderId,amount,payload,createdAt) VALUES (?,?,?,?,?)', txId, orderId, amount, payload, now());
      run("UPDATE commerce_orders SET status='paid',paymentStatus='confirmed',updatedAt=? WHERE id=?", now(), orderId);
      const paid = orderRow(orderId)!;
      for (const item of all("SELECT * FROM commerce_order_items WHERE orderId=? AND fulfillment='instant' AND deliveredAt IS NULL ORDER BY rowid", orderId)) deliverItem(item, paid);
      settleOrder(orderId);
      audit('payment.confirmed', orderId, { transactionId: txId, amount });
      return 'confirmed';
    });
  }
  function fulfillOrder(orderId: string, deliveries: CommerceDeliveryInput[] = []): CommerceOrder {
    if (!Array.isArray(deliveries) || deliveries.length > 50) throw new CommerceError('Danh sách giao hàng không hợp lệ.');
    return transaction(() => {
      expireInside(); const selected = orderRow(orderId);
      if (!selected) throw new CommerceError('Không tìm thấy đơn hàng.', 404);
      if (selected.status === 'fulfilled' && deliveries.length === 0) return order(selected, true);
      if (selected.status !== 'paid' || !['confirmed','partially_refunded'].includes(String(selected.paymentStatus))) throw new CommerceError('Chỉ được giao đơn đã xác nhận thanh toán.', 409);
      const items = all('SELECT * FROM commerce_order_items WHERE orderId=? ORDER BY rowid', orderId);
      if (items.some(item => !item.deliveredAt && one("SELECT id FROM commerce_claims WHERE itemId=? AND status='refund_approved'", item.id))) throw new CommerceError('Đơn hàng có sản phẩm đang chờ đối soát hoàn tiền; chưa thể bàn giao thêm.', 409);
      const supplied = new Map<string, string[]>();
      for (const value of deliveries) {
        const entry = object(value); const itemId = text(entry.itemId, 'Mã dòng hàng', 100);
        const item = items.find(line => line.id === itemId);
        if (!item || item.deliveredAt || item.fulfillment !== 'manual' || supplied.has(itemId) || one('SELECT id FROM commerce_claims WHERE itemId=? AND refundedAmount>0', itemId)) throw new CommerceError('Dòng hàng giao thủ công không hợp lệ.', 409);
        if (!Array.isArray(entry.payloads)) throw new CommerceError('Nội dung giao hàng không hợp lệ.');
        supplied.set(itemId, entry.payloads as string[]);
      }
      for (const item of items) if (!item.deliveredAt && !one('SELECT id FROM commerce_claims WHERE itemId=? AND refundedAmount>0', item.id)) deliverItem(item, selected, supplied.get(String(item.id)));
      settleOrder(orderId);
      audit('order.fulfilled', orderId);
      return order(orderRow(orderId)!, true);
    });
  }
  function subscription(row: Row): CommerceSubscription {
    return { id: String(row.id), userId: row.userId === null ? null : String(row.userId), orderId: String(row.orderId), itemId: String(row.itemId), productId: String(row.productId), productName: String(row.productName), status: row.status as CommerceSubscription['status'], startsAt: String(row.startsAt), endsAt: String(row.endsAt), cancelledAt: row.cancelledAt === null ? null : String(row.cancelledAt), createdAt: String(row.createdAt) };
  }
  function listSubscriptions(userId?: string): CommerceSubscription[] {
    expire(); return (userId === undefined ? all('SELECT * FROM commerce_subscriptions ORDER BY createdAt DESC,rowid DESC') : all('SELECT * FROM commerce_subscriptions WHERE userId=? ORDER BY createdAt DESC,rowid DESC', userId)).map(subscription);
  }
  function cancelSubscription(id: string, userId: string): CommerceSubscription {
    return transaction(() => {
      expireInside(); const selected = one('SELECT * FROM commerce_subscriptions WHERE id=? AND userId=?', id, userId);
      if (!selected) throw new CommerceError('Không tìm thấy thuê bao.', 404);
      if (selected.status !== 'active') return subscription(selected);
      run("UPDATE commerce_subscriptions SET status='cancelled',cancelledAt=? WHERE id=?", now(), id);
      audit('subscription.cancelled', id);
      return subscription(one('SELECT * FROM commerce_subscriptions WHERE id=?', id)!);
    });
  }
  function renewSubscription(id: string, userId: string, idempotencyKey: string, consentVersion: string): CommerceOrder {
    const key = text(idempotencyKey, 'Khóa chống tạo lặp', 128);
    return transaction(() => {
      requireUser(userId); expireInside();
      const selected = one('SELECT * FROM commerce_subscriptions WHERE id=? AND userId=?', id, userId);
      if (!selected) throw new CommerceError('Không tìm thấy thuê bao.', 404);
      const existing = one('SELECT * FROM commerce_orders WHERE userId=? AND idempotencyKey=?', userId, key);
      if (existing) {
        if (existing.renewalSubscriptionId !== id) throw new CommerceError('Khóa này đã dùng cho đơn hàng khác.', 409);
        if (existing.paymentStatus === 'pending' && !isOrderSaleApproved(String(existing.id))) throw new CommerceError('Đơn gia hạn chưa được xác minh để nhận thanh toán.', 409);
        return order(existing);
      }
      requireRenewable(selected);
      const p = productRow(String(selected.productId));
      if (!p || !product(p).active || p.kind !== 'subscription') throw new CommerceError('Thuê bao này hiện không hỗ trợ gia hạn hoặc chưa được xác minh mở bán.', 409);
      const current = product(p);
      return createOrderInside(userId, key, consentVersion, { items: [{ productId: current.id, quantity: 1, product: current, lineTotal: current.price }], totalAmount: current.price }, id);
    });
  }
  function requireRenewable(selected: Row) {
    if (one("SELECT id FROM commerce_claims WHERE itemId=? AND (refundedAmount>0 OR status='refund_approved')", selected.itemId) || !one("SELECT id FROM commerce_inventory WHERE itemId=? AND status='sold'", selected.itemId)) throw new CommerceError('Thuê bao gốc đã bị thu hồi hoặc đang chờ hoàn tiền; vui lòng mua mới để nhận thông tin sử dụng mới.', 409);
    if (one("SELECT c.id FROM commerce_claims c JOIN commerce_subscription_periods p ON p.itemId=c.itemId WHERE p.subscriptionId=? AND c.status='refund_approved'", selected.id)) throw new CommerceError('Thuê bao có kỳ đang chờ hoàn tiền; vui lòng hoàn tất đối soát trước khi gia hạn.', 409);
  }
  function cancelPendingRenewals(subscriptionId: string) {
    for (const renewal of all("SELECT id FROM commerce_orders WHERE renewalSubscriptionId=? AND status='pending_payment'", subscriptionId)) {
      run("UPDATE commerce_orders SET status='cancelled',updatedAt=? WHERE id=?", now(), renewal.id);
      audit('renewal.cancelled_source_refund', String(renewal.id));
    }
  }

  function claim(row: Row): CommerceClaim {
    return { id: String(row.id), userId: row.userId === null ? null : String(row.userId), orderId: String(row.orderId), itemId: String(row.itemId), kind: row.kind as CommerceClaim['kind'], reason: String(row.reason), status: row.status as CommerceClaim['status'], note: String(row.note), approvedAmount: Number(row.approvedAmount), refundedAmount: Number(row.refundedAmount), createdAt: String(row.createdAt), updatedAt: String(row.updatedAt) };
  }
  function listClaims(userId?: string): CommerceClaim[] {
    return (userId === undefined ? all('SELECT * FROM commerce_claims ORDER BY createdAt DESC,rowid DESC') : all('SELECT * FROM commerce_claims WHERE userId=? ORDER BY createdAt DESC,rowid DESC', userId)).map(claim);
  }
  function createClaim(userId: string, orderId: string, input: { itemId: string; kind: 'warranty' | 'refund'; reason: string }): CommerceClaim {
    const data = object(input);
    const itemId = text(data.itemId, 'Mã dòng hàng', 100);
    const reason = text(data.reason, 'Lý do', 2000);
    if (data.kind !== 'warranty' && data.kind !== 'refund') throw new CommerceError('Loại yêu cầu không hợp lệ.');
    return transaction(() => {
      requireUser(userId); expireInside(); const parent = orderRow(orderId, userId);
      if (!parent) throw new CommerceError('Không tìm thấy đơn hàng.', 404);
      const item = one('SELECT * FROM commerce_order_items WHERE id=? AND orderId=?', itemId, orderId);
      if (!item) throw new CommerceError('Không tìm thấy sản phẩm trong đơn.', 404);
      if (parent.paymentStatus === 'pending' || parent.status === 'refunded' || ['cancelled','expired'].includes(String(parent.status))) throw new CommerceError('Đơn hàng chưa đủ điều kiện yêu cầu hỗ trợ.', 409);
      const refunded = Number(one('SELECT COALESCE(sum(refundedAmount),0) AS amount FROM commerce_claims WHERE itemId=?', itemId)!.amount);
      if (refunded >= Number(item.totalAmount) || (data.kind === 'warranty' && refunded > 0)) throw new CommerceError('Sản phẩm đã được xử lý hoàn tiền.', 409);
      if (one("SELECT id FROM commerce_claims WHERE itemId=? AND status IN ('open','refund_approved')", itemId)) throw new CommerceError('Sản phẩm đang có yêu cầu chờ xử lý.', 409);
      if (data.kind === 'warranty') {
        if (!item.deliveredAt || Number(item.warrantyDays) <= 0 || clock() > Date.parse(String(item.deliveredAt)) + Number(item.warrantyDays) * day) throw new CommerceError('Sản phẩm đã hết thời hạn hoặc chưa đủ điều kiện bảo hành.', 409);
        if (parent.renewalSubscriptionId) throw new CommerceError('Vui lòng tạo bảo hành từ đơn mua thuê bao ban đầu.', 409);
      } else if (item.deliveredAt && clock() > Date.parse(String(item.deliveredAt)) + refundWindowDays * day) {
        throw new CommerceError('Sản phẩm đã hết thời hạn yêu cầu hoàn tiền.', 409);
      }
      const id = randomUUID(); const timestamp = now();
      run("INSERT INTO commerce_claims (id,userId,orderId,itemId,kind,reason,status,note,approvedAmount,refundedAmount,createdAt,updatedAt) VALUES (?,?,?,?,?,?,'open','',0,0,?,?)", id, userId, orderId, itemId, data.kind as string, reason, timestamp, timestamp);
      audit('claim.created', id, { kind: data.kind, orderId });
      return claim(one('SELECT * FROM commerce_claims WHERE id=?', id)!);
    });
  }
  function resolveClaim(id: string, input: { action: 'reject' | 'replace' | 'approve_refund'; note: string; payloads?: string[] }): CommerceClaim {
    const data = object(input); const note = text(data.note, 'Ghi chú xử lý', 2000, false);
    if (!['reject','replace','approve_refund'].includes(String(data.action))) throw new CommerceError('Thao tác xử lý không hợp lệ.');
    return transaction(() => {
      const selected = one('SELECT * FROM commerce_claims WHERE id=?', id);
      if (!selected) throw new CommerceError('Không tìm thấy yêu cầu hỗ trợ.', 404);
      if (selected.status !== 'open') throw new CommerceError('Yêu cầu này đã được xử lý.', 409);
      const item = one('SELECT * FROM commerce_order_items WHERE id=?', selected.itemId)!;
      if (data.action === 'reject') run("UPDATE commerce_claims SET status='rejected',note=?,updatedAt=? WHERE id=?", note, now(), id);
      else if (data.action === 'approve_refund') {
        if (selected.kind !== 'refund') throw new CommerceError('Chỉ yêu cầu hoàn tiền mới được duyệt hoàn tiền.', 409);
        const sourcePeriod = one('SELECT subscriptionId,endsAt FROM commerce_subscription_periods WHERE itemId=?', item.id);
        if (sourcePeriod) {
          // A single entitlement end cannot represent a refunded gap between
          // paid periods. Refund extensions newest first, retaining exact dates.
          if (one("SELECT p.itemId FROM commerce_subscription_periods p JOIN commerce_order_items i ON i.id=p.itemId JOIN commerce_orders o ON o.id=i.orderId WHERE p.subscriptionId=? AND p.endsAt>? AND o.paymentStatus IN ('confirmed','partially_refunded')", sourcePeriod.subscriptionId, sourcePeriod.endsAt)) throw new CommerceError('Vui lòng hoàn tiền các kỳ gia hạn mới hơn trước khi hoàn kỳ này hoặc thu hồi thuê bao gốc.', 409);
          cancelPendingRenewals(String(sourcePeriod.subscriptionId));
        }
        const returned = Number(one('SELECT COALESCE(sum(refundedAmount),0) AS amount FROM commerce_claims WHERE itemId=?', item.id)!.amount);
        const amount = Number(item.totalAmount) - returned;
        if (amount <= 0) throw new CommerceError('Sản phẩm đã được hoàn tiền đầy đủ.', 409);
        run("UPDATE commerce_claims SET status='refund_approved',note=?,approvedAmount=?,updatedAt=? WHERE id=?", note, amount, now(), id);
      } else {
        if (selected.kind !== 'warranty' || !item.deliveredAt) throw new CommerceError('Chỉ yêu cầu bảo hành đã giao hàng mới được đổi sản phẩm.', 409);
        if (one('SELECT id FROM commerce_claims WHERE itemId=? AND refundedAmount>0', item.id)) throw new CommerceError('Không thể đổi sản phẩm đã hoàn tiền.', 409);
        const units = all("SELECT * FROM commerce_inventory WHERE productId=? AND status='available' ORDER BY createdAt,id LIMIT ?", item.productId, Number(item.quantity));
        if (units.length !== Number(item.quantity)) throw new CommerceError('Chưa đủ tồn kho thay thế. Yêu cầu vẫn chờ xử lý.', 409);
        // Manual stock holds capacity codes; only explicitly supplied final content may be delivered.
        const values = item.fulfillment === 'manual' ? payloadValues(data.payloads, Number(item.quantity)) : units.map(unit => decrypt(String(unit.encrypted)));
        for (let index = 0; index < units.length; index++) {
          if (one('SELECT id FROM commerce_inventory WHERE productId=? AND digest=? AND id<>?', item.productId, digest(values[index]), units[index].id)) throw new CommerceError('Nội dung thay thế đã có trong kho hoặc đã được bán.', 409);
        }
        run("UPDATE commerce_inventory SET status='retired',updatedAt=? WHERE itemId=? AND status='sold'", now(), item.id);
        for (let index = 0; index < units.length; index++) {
          const unit = units[index]; const encrypted = item.fulfillment === 'manual' ? encrypt(values[index]) : String(unit.encrypted);
          run("UPDATE commerce_inventory SET status='sold',itemId=?,encrypted=?,digest=?,updatedAt=? WHERE id=? AND status='available'", item.id, encrypted, digest(values[index]), now(), unit.id);
          run('INSERT INTO commerce_deliveries (id,itemId,inventoryId,encrypted,claimId,createdAt) VALUES (?,?,?,?,?,?)', randomUUID(), item.id, unit.id, encrypted, id, now());
        }
        run("UPDATE commerce_claims SET status='replaced',note=?,updatedAt=? WHERE id=?", note, now(), id);
      }
      audit('claim.' + String(data.action), id);
      return claim(one('SELECT * FROM commerce_claims WHERE id=?', id)!);
    });
  }
  /** Records an already performed refund; this function never transfers money. */
  function recordRefund(claimId: string, input: { reference: string; amount: number }): CommerceClaim {
    const data = object(input); const reference = text(data.reference, 'Mã đối soát hoàn tiền', 128);
    const amount = integer(data.amount, 'Số tiền hoàn', 1, maxMoney * 20);
    return transaction(() => {
      const selected = one('SELECT * FROM commerce_claims WHERE id=?', claimId);
      if (!selected) throw new CommerceError('Không tìm thấy yêu cầu hỗ trợ.', 404);
      const prior = one('SELECT * FROM commerce_refunds WHERE reference=?', reference);
      if (prior) {
        if (prior.claimId !== claimId || Number(prior.amount) !== amount) throw new CommerceError('Mã đối soát đã dùng cho lần hoàn tiền khác.', 409);
        return claim(selected);
      }
      if (one("SELECT name FROM sqlite_master WHERE type='table' AND name='legacy_support_refunds'") && one('SELECT id FROM legacy_support_refunds WHERE reference=?', reference)) {
        throw new CommerceError('Mã đối soát đã dùng cho lần hoàn tiền khác.', 409);
      }
      if (selected.status !== 'refund_approved' || selected.kind !== 'refund') throw new CommerceError('Yêu cầu chưa được phê duyệt hoàn tiền.', 409);
      const refundedAmount = Number(selected.refundedAmount) + amount;
      if (refundedAmount > Number(selected.approvedAmount)) throw new CommerceError('Số tiền vượt hạn mức được duyệt.', 409);
      run('INSERT INTO commerce_refunds (id,claimId,reference,amount,createdAt) VALUES (?,?,?,?,?)', randomUUID(), claimId, reference, amount, now());
      run('UPDATE commerce_claims SET refundedAmount=?,status=?,updatedAt=? WHERE id=?', refundedAmount, refundedAmount === Number(selected.approvedAmount) ? 'refunded' : 'refund_approved', now(), claimId);
      run("UPDATE commerce_inventory SET status='retired',updatedAt=? WHERE itemId=? AND status IN ('sold','reserved')", now(), selected.itemId);
      const period = one('SELECT * FROM commerce_subscription_periods WHERE itemId=?', selected.itemId);
      if (period) {
        const sub = one('SELECT * FROM commerce_subscriptions WHERE id=?', period.subscriptionId)!;
        const baseRevoked = selected.itemId === sub.itemId;
        if (baseRevoked) {
          run('UPDATE commerce_subscription_periods SET revoked=1 WHERE subscriptionId=?', period.subscriptionId);
          cancelPendingRenewals(String(period.subscriptionId));
        } else run('UPDATE commerce_subscription_periods SET revoked=1 WHERE itemId=?', selected.itemId);
        const remaining = one('SELECT max(endsAt) AS endsAt FROM commerce_subscription_periods WHERE subscriptionId=? AND revoked=0', period.subscriptionId);
        const end = remaining?.endsAt ? String(remaining.endsAt) : now();
        run('UPDATE commerce_subscriptions SET endsAt=?,status=? WHERE id=?', end, end <= now() ? 'expired' : String(sub.status), period.subscriptionId);
      }
      const parent = orderRow(String(selected.orderId))!;
      const totalRefunded = Number(one('SELECT COALESCE(sum(refundedAmount),0) AS amount FROM commerce_claims WHERE orderId=?', selected.orderId)!.amount);
      if (totalRefunded > Number(parent.totalAmount)) throw new CommerceError('Tổng tiền hoàn vượt giá trị đơn hàng.', 409);
      const full = totalRefunded === Number(parent.totalAmount);
      run('UPDATE commerce_orders SET paymentStatus=?,status=?,updatedAt=? WHERE id=?', full ? 'refunded' : 'partially_refunded', full ? 'refunded' : String(parent.status), now(), parent.id);
      if (!full) settleOrder(String(parent.id));
      audit('refund.recorded', claimId, { amount, reference });
      return claim(one('SELECT * FROM commerce_claims WHERE id=?', claimId)!);
    });
  }
  function dashboard(): CommerceDashboard {
    expire();
    const scalar = (sql: string, ...args: (string | number | null)[]) => Number(Object.values(one(sql, ...args) ?? { value: 0 })[0]);
    const grossRevenue = scalar('SELECT COALESCE(sum(amount),0) FROM commerce_payments');
    const refundedAmount = scalar('SELECT COALESCE(sum(amount),0) FROM commerce_refunds');
    return {
      products: scalar('SELECT count(*) FROM commerce_products'), activeProducts: listProducts().length,
      orders: scalar('SELECT count(*) FROM commerce_orders'), pendingOrders: scalar("SELECT count(*) FROM commerce_orders WHERE status='pending_payment'"),
      paidOrders: scalar("SELECT count(*) FROM commerce_orders WHERE status='paid'"), fulfilledOrders: scalar("SELECT count(*) FROM commerce_orders WHERE status='fulfilled'"),
      grossRevenue, refundedAmount, netRevenue: grossRevenue - refundedAmount,
      availableUnits: scalar("SELECT count(*) FROM commerce_inventory WHERE status='available'"), reservedUnits: scalar("SELECT count(*) FROM commerce_inventory WHERE status='reserved'"),
      openClaims: scalar("SELECT count(*) FROM commerce_claims WHERE status IN ('open','refund_approved')"),
      activeSubscriptions: scalar("SELECT count(*) FROM commerce_subscriptions WHERE status IN ('active','cancelled') AND endsAt>?", now()),
      recentOrders: listOrders(undefined, 1, 10), lowStockProducts: listProducts(true).filter(item => item.active && item.availableCount <= 3),
    };
  }
  function listAudit(page = 1, pageSize = 50): CommerceAudit[] {
    const size = Number.isSafeInteger(pageSize) ? Math.min(100, Math.max(1, pageSize)) : 50;
    const offset = ((Number.isSafeInteger(page) ? Math.min(1_000_000, Math.max(1, page)) : 1) - 1) * size;
    const keys = new Set(['quantity','totalAmount','renewal','orderId','endsAt','transactionId','amount','kind','reference','heldCount','mappedCount','releasedCount']);
    return all('SELECT * FROM commerce_audit ORDER BY createdAt DESC,rowid DESC LIMIT ? OFFSET ?', size, offset).map(row => {
      const details: CommerceAudit['details'] = {};
      try {
        for (const [key, value] of Object.entries(object(JSON.parse(String(row.details))))) {
          if (keys.has(key) && (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')) details[key] = value;
        }
      } catch { /* A historical malformed metadata row must not hide the audit entry. */ }
      return { id: String(row.id), action: String(row.action), targetId: String(row.targetId), details, createdAt: String(row.createdAt) };
    });
  }
  return { listProducts, getProduct, saveProduct, addInventory, getCart, setCartItem, clearCart, checkout, getOrder, isOrderSaleApproved, listOrders, cancelOrder, findOrderByTransferCode, confirmPayment, fulfillOrder, listSubscriptions, cancelSubscription, renewSubscription, createClaim, resolveClaim, recordRefund, listClaims, dashboard, listAudit };
}
