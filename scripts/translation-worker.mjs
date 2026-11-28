import nextEnv from '@next/env';
import { createPostgresPool } from '../lib/storage/postgres.ts';
import { createPostgresTranslationStore } from '../lib/storage/postgres-translations.ts';
import { translationOptions } from '../lib/commerce/translation-provider.ts';

// Explicit one-shot worker. It never creates migrations or prints configuration.
nextEnv.loadEnvConfig(process.cwd(), process.env.NODE_ENV !== 'production', { info() {}, error() {} });
let pool;
try {
  if (!translationOptions().configured) {
    console.log(JSON.stringify({ enabled: false, reason: 'translation_provider_not_configured' }));
  } else {
    pool = createPostgresPool();
    const ready = await pool.query('SELECT version FROM schema_migrations WHERE version=22');
    if (!ready.rowCount) throw new Error('Translation migration is required.');
    const result = await createPostgresTranslationStore(pool).processQueue(6);
    console.log(JSON.stringify({ enabled: true, ...result }));
  }
} catch {
  console.error('Catalog translation worker failed. Check configuration and database readiness.');
  process.exitCode = 1;
} finally { if (pool) await pool.end(); }
