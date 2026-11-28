import type { Pool } from 'pg';
import type { ApplicationStore } from './contract.ts';
import { createPostgresPool, migratePostgres, postgresSettings, readPostgresMigrations } from './postgres.ts';
import { join } from 'node:path';
import { createPostgresAuthStore } from './postgres-auth.ts';
import { createPostgresLegacyStore } from './postgres-legacy.ts';
import { createPostgresLegacySupportStore } from './postgres-support.ts';
import { createPostgresPrivacyStore } from './postgres-privacy.ts';
import { createPostgresReconciliationStore } from './postgres-reconciliation.ts';
import { createPostgresStaffStore, createPostgresCarrierStore } from './postgres-operational.ts';
import { createPostgresCommerceStore } from './postgres-commerce.ts';
import { createPostgresTicketStore } from './postgres-tickets.ts';
import { createPostgresContentStore } from './postgres-content.ts';
import { createPostgresBackupStore } from './postgres-backup.ts';
import { createPostgresPromotionStore } from './postgres-promotions.ts';
import { createPostgresActivityStore } from './postgres-activity.ts';
import { createPostgresSettingsStore } from './postgres-settings.ts';
import { createPostgresReferralStore } from './postgres-referrals.ts';
import { createPostgresNotificationStore } from './postgres-notifications.ts';
import { createPostgresReportStore } from './postgres-reports.ts';
import { createPostgresMediaStore } from './postgres-media.ts';
import { createPostgresPaymentStore } from './postgres-payments.ts';
import { createPostgresCategoryStore } from './postgres-categories.ts';
import { createPostgresTranslationStore } from './postgres-translations.ts';
import { createPostgresStaffPasswordResetStore } from './postgres-staff-password-reset.ts';
export { IdempotencyConflictError, RegistrationCooldownError, EmailVerificationError, InventoryUnavailableError } from './errors.ts';

export function createApplicationStore(pool: Pool): ApplicationStore {
  const auth = createPostgresAuthStore(pool);
  const legacy = createPostgresLegacyStore(pool);
  const commerce = createPostgresCommerceStore(pool);
  return {
    ...auth, ...legacy, ...createPostgresPrivacyStore(pool), ...createPostgresReconciliationStore(pool),
    commerce, legacySupport: createPostgresLegacySupportStore(pool),
    staff: createPostgresStaffStore(pool), carriers: createPostgresCarrierStore(pool), tickets: createPostgresTicketStore(pool), content: createPostgresContentStore(pool),
    knowledge: createPostgresContentStore(pool, 'knowledge'),
    backups: createPostgresBackupStore(pool), promotions: createPostgresPromotionStore(pool),
    activity: createPostgresActivityStore(pool),
    settings: createPostgresSettingsStore(pool),
    referrals: createPostgresReferralStore(pool),
    notifications: createPostgresNotificationStore(pool),
    reports: createPostgresReportStore(pool),
    media:createPostgresMediaStore(pool),
    payments:createPostgresPaymentStore(pool),
    categories:createPostgresCategoryStore(pool),
    translations:createPostgresTranslationStore(pool),
    staffPasswordReset: createPostgresStaffPasswordResetStore(pool),
    async confirmIncomingPayment(transactionId, transferCode, amount, payload) {
      if (!/^DATHO[A-F0-9]{12}$/.test(transferCode)) return 'ignored';
      const [oldOrder,newOrder] = await Promise.all([legacy.findRequestByTransferCode(transferCode),commerce.findOrderByTransferCode(transferCode)]);
      if (oldOrder && newOrder) return 'ignored';
      if (oldOrder) return legacy.confirmSePayPayment(transactionId,oldOrder.id,amount,payload);
      if (newOrder) return commerce.confirmPayment(transactionId,newOrder.id,amount,payload);
      return 'ignored';
    },
  };
}

type RuntimeState = { facade?: ApplicationStore; ready?: Promise<ApplicationStore>; pool?: Pool };
const runtimeKey = Symbol.for('thienstore.postgresql.runtime.v1');
const globalRuntime = globalThis as typeof globalThis & { [runtimeKey]?: RuntimeState };
const state = globalRuntime[runtimeKey] ??= {};
// Reuse the pool while refreshing repository methods after a development HMR edit.
if (process.env.NODE_ENV === 'development' && state.pool) {
  const pool = state.pool;
  state.ready = (async () => {
    const migrations = await readPostgresMigrations(join(process.cwd(),'lib/storage/postgres-migrations'));
    await migratePostgres(pool,{ schema: postgresSettings().schema,migrations });
    return createApplicationStore(pool);
  })();
  state.ready.catch(() => { state.ready = undefined; });
  state.facade = undefined;
}

async function initialize(): Promise<ApplicationStore> {
  if (!state.ready) {
    state.ready = (async () => {
      const settings = postgresSettings();
      const pool = createPostgresPool();
      try {
        const migrations = await readPostgresMigrations(join(process.cwd(),'lib/storage/postgres-migrations'));
        await migratePostgres(pool,{ schema: settings.schema, migrations });
        const store = createApplicationStore(pool);
        state.pool = pool;
        return store;
      } catch (error) { await pool.end(); throw error; }
    })();
    state.ready.catch(() => { state.ready = undefined; });
  }
  return state.ready;
}

// Stable, lazy facade avoids opening a connection during module import/build.
// Each method awaits migration and the actual pg repository. There is no SQLite
// fallback, and a connection/migration failure cannot silently use another DB.
export function getStore(): ApplicationStore {
  if (!state.facade) {
    const groups = new Set(['commerce','legacySupport','staff','staffPasswordReset','carriers','tickets','content','knowledge','backups','promotions','activity','settings','referrals','notifications','reports','media','payments','categories','translations']);
    function deferred(path: string[]): object {
      return new Proxy({}, { get(_target, property) {
        if (typeof property !== 'string' || property === 'then') return undefined;
        if (path.length === 0 && groups.has(property)) return deferred([property]);
        return async (...args: unknown[]) => {
          let repository: object = await initialize();
          for (const key of path) repository = (repository as Record<string,object>)[key];
          const method = (repository as Record<string,unknown>)[property];
          if (typeof method !== 'function') throw new Error('Unknown application storage operation.');
          return Reflect.apply(method,repository,args);
        };
      } });
    }
    state.facade = deferred([]) as ApplicationStore;
  }
  return state.facade;
}

export async function closeApplicationStore() {
  try { await state.ready; } catch { /* Failed initialization already closed its pool. */ }
  const pool = state.pool;
  state.ready = undefined; state.pool = undefined;
  if (pool) await pool.end();
}
