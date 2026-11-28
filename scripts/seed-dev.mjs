// Local development seed: sample categories, products, stock and one customer.
// Idempotent and loopback-only. Also repairs UTF-8 Vietnamese strings if previously mojibake'd.
import './load-local-env.mjs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createPostgresPool, migratePostgres, postgresSettings, readPostgresMigrations } from '../lib/storage/postgres.ts';
import { createPostgresAuthStore } from '../lib/storage/postgres-auth.ts';
import { createPostgresCommerceStore } from '../lib/storage/postgres-commerce.ts';
import { createPostgresCategoryStore } from '../lib/storage/postgres-categories.ts';
import { hashCustomerPassword, hashEmailOtp } from '../lib/auth/customer-auth.ts';
import { privacyNoticeVersion } from '../lib/privacy/privacy.ts';
import { commerceTermsVersion } from '../lib/commerce/policies.ts';

const url = process.env.DATABASE_URL || '';
if (!/@(127\.0\.0\.1|localhost|\[::1\]):/.test(url) || process.env.NODE_ENV === 'production') {
  throw new Error('Seed only runs against a loopback database.');
}

export const DEV_CUSTOMER = { email: 'user@thienstore.test', name: 'Khách hàng mẫu', password: 'ThienStore-User-2026!' };

const categories = [
  { slug: 'giai-tri', name: 'Giải trí', description: 'Xem phim, nghe nhạc bản quyền', sortOrder: 1 },
  { slug: 'hoc-tap-lam-viec', name: 'Học tập & làm việc', description: 'Công cụ AI, thiết kế và văn phòng', sortOrder: 2 },
];

const products = [
  { slug: 'netflix-premium-1-thang', name: 'Netflix Premium', category: 'giai-tri', price: 79000, durationDays: 30, description: 'Gói 1 tháng, chất lượng 4K Ultra HD, đầy đủ tính năng.' },
  { slug: 'spotify-premium-1-thang', name: 'Spotify Premium', category: 'giai-tri', price: 49000, durationDays: 30, description: 'Gói 1 tháng, nghe nhạc offline không quảng cáo.' },
  { slug: 'youtube-premium-1-thang', name: 'YouTube Premium', category: 'giai-tri', price: 59000, durationDays: 30, description: 'Gói 1 tháng, xem không quảng cáo và phát trong nền.' },
  { slug: 'chatgpt-plus-1-thang', name: 'ChatGPT Plus', category: 'hoc-tap-lam-viec', price: 159000, durationDays: 30, description: 'Gói 1 tháng, truy cập mô hình mới và ưu tiên tốc độ.' },
  { slug: 'canva-pro-1-nam', name: 'Canva Pro', category: 'hoc-tap-lam-viec', price: 299000, durationDays: 365, description: 'Gói 1 năm, kho mẫu và công cụ thiết kế đầy đủ tính năng.' },
  { slug: 'chatgpt-plus-3-thang', name: 'ChatGPT Plus 3 tháng', category: 'hoc-tap-lam-viec', price: 439000, durationDays: 90, description: 'Gói 3 tháng ổn định cho học tập và công việc.' },
  { slug: 'netflix-premium-3-thang', name: 'Netflix Premium 3 tháng', category: 'giai-tri', price: 219000, durationDays: 90, description: 'Gói 3 tháng, xem phim 4K đầy đủ tính năng.' },
  { slug: 'spotify-premium-6-thang', name: 'Spotify Premium 6 tháng', category: 'giai-tri', price: 269000, durationDays: 180, description: 'Gói 6 tháng, nghe nhạc chất lượng cao và tải offline.' },
  { slug: 'microsoft-365-1-nam', name: 'Microsoft 365', category: 'hoc-tap-lam-viec', price: 249000, durationDays: 365, description: 'Gói 1 năm đầy đủ ứng dụng Office cho một người dùng.' },
];

const settings = postgresSettings();
const pool = createPostgresPool();
try {
  const migrations = await readPostgresMigrations(join(process.cwd(), 'lib/storage/postgres-migrations'));
  await migratePostgres(pool, { schema: settings.schema, migrations });
  const categoryStore = createPostgresCategoryStore(pool);
  const commerce = createPostgresCommerceStore(pool);
  const auth = createPostgresAuthStore(pool);

  const existingCategories = await categoryStore.listCategories();
  const categoryIds = new Map(existingCategories.map((c) => [c.slug, c.id]));
  for (const c of categories) {
    if (categoryIds.has(c.slug)) {
      await pool.query('UPDATE commerce_categories SET name=$1, description=$2 WHERE slug=$3', [c.name, c.description, c.slug]);
      continue;
    }
    const saved = await categoryStore.saveCategory({ ...c, active: true });
    categoryIds.set(c.slug, saved.id);
  }

  const existingProducts = new Map((await commerce.listProducts({ includeInactive: true }).catch(() => commerce.listProducts())).map((p) => [p.slug, p]));
  for (const p of products) {
    if (existingProducts.has(p.slug)) {
      await pool.query('UPDATE commerce_products SET name=$1, description=$2 WHERE slug=$3', [p.name, p.description, p.slug]);
      continue;
    }
    const saved = await commerce.saveProduct({
      slug: p.slug, name: p.name, description: p.description, kind: 'subscription', fulfillment: 'instant',
      price: p.price, durationDays: p.durationDays, warrantyDays: 7, active: true, categoryId: categoryIds.get(p.category),
    });
    await commerce.addInventory(saved.id, Array.from({ length: 5 }, (_, i) => `dev-sample-${p.slug}-${i + 1}@example.test | dev-only-password`));
  }

  if (!(await auth.getCustomerByEmail(DEV_CUSTOMER.email))) {
    const otpHash = hashEmailOtp(DEV_CUSTOMER.email, '123456');
    await auth.startEmailRegistration({ email: DEV_CUSTOMER.email, name: DEV_CUSTOMER.name, passwordHash: hashCustomerPassword(DEV_CUSTOMER.password), privacyConsentVersion: privacyNoticeVersion, otpHash });
    await auth.completeEmailRegistration(DEV_CUSTOMER.email, otpHash);
  } else {
    await pool.query('UPDATE users SET name=$1 WHERE email=$2', [DEV_CUSTOMER.name, DEV_CUSTOMER.email]);
  }

  const customer = await auth.getCustomerByEmail(DEV_CUSTOMER.email);
  const consent = JSON.stringify({ privacy: privacyNoticeVersion, terms: commerceTermsVersion });
  if (customer && !(await commerce.listOrders(customer.id)).length) {
    const all = await commerce.listProducts();
    for (const [i, slug] of ['netflix-premium-1-thang', 'spotify-premium-1-thang', 'canva-pro-1-nam'].entries()) {
      const product = all.find((p) => p.slug === slug);
      if (!product) continue;
      await commerce.setCartItem(customer.id, product.id, 1);
      const order = await commerce.checkout(customer.id, randomUUID(), consent);
      if (i < 2) await commerce.confirmPayment('dev-sample-tx-' + order.id, order.id, order.totalAmount, '{"dev":true}');
    }
  }

  const sampleVoucherStock = [
    ['40', 24],
    ['50', 18],
    ['60', 15],
    ['80', 10],
    ['100', 6],
  ];
  for (const [voucher, stockCount] of sampleVoucherStock) {
    await pool.query(
      'UPDATE voucher_inventory SET tracked=true, stock_count=$1 WHERE voucher=$2 AND tracked=false AND deleted_at IS NULL',
      [stockCount, voucher],
    );
  }

  const listed = await commerce.listProducts();
  console.log(`Seed OK: ${categoryIds.size} categories, ${listed.length} products, customer ${DEV_CUSTOMER.email}`);
} finally {
  await pool.end();
}
