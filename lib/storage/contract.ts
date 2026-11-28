import type { createStore } from './db.ts';
import type { PostgresCustomer, PostgresAuthStore } from './postgres-auth.ts';
import type { PostgresTicketStore } from './postgres-tickets.ts';
import type { PostgresContentStore } from './postgres-content.ts';
import type { PostgresBackupStore } from './postgres-backup.ts';
import type { PostgresPromotionStore } from './postgres-promotions.ts';
import type { PostgresCommerceStore } from './postgres-commerce.ts';
import type { PostgresActivityStore } from './postgres-activity.ts';
import type { PostgresSettingsStore } from './postgres-settings.ts';
import type { PostgresReferralStore } from './postgres-referrals.ts';
import type { PostgresNotificationStore } from './postgres-notifications.ts';
import type { PostgresReportStore } from './postgres-reports.ts';
import type { PostgresMediaStore } from './postgres-media.ts';
import type { PostgresPaymentStore } from './postgres-payments.ts';
import type { PostgresCategoryStore } from './postgres-categories.ts';
import type { PostgresTranslationStore } from './postgres-translations.ts';
import type {createPostgresLegacyStore} from './postgres-legacy.ts';
import type { PostgresStaffPasswordResetStore } from './postgres-staff-password-reset.ts';

// The retained SQLite implementation defines the compatibility contract for
// regression fixtures. This import is erased; application runtime uses pg only.
export type LegacyStore = ReturnType<typeof createStore>;
export type AsyncRepository<T> = {
  [Key in keyof T]: T[Key] extends (...args: infer Args) => infer Result
    ? (...args: Args) => Promise<Awaited<Result>>
    : T[Key] extends object ? AsyncRepository<T[Key]> : T[Key]
};
export type ApplicationStore = Omit<AsyncRepository<LegacyStore>, 'createCustomer' | 'commerce' | 'startEmailOtp' | 'startEmailRegistration' | 'getVoucherInventory' | 'setVoucherInventory'> & Pick<PostgresAuthStore, 'startEmailOtp' | 'startEmailRegistration'> & {
  createCustomer(...args: Parameters<LegacyStore['createCustomer']>): Promise<PostgresCustomer>;
  tickets: PostgresTicketStore;
  content: PostgresContentStore;
  knowledge: PostgresContentStore;
  backups: PostgresBackupStore;
  promotions: PostgresPromotionStore;
  commerce: PostgresCommerceStore;
  activity: PostgresActivityStore;
  settings: PostgresSettingsStore;
  referrals: PostgresReferralStore;
  notifications: PostgresNotificationStore;
  reports: PostgresReportStore;
  media:PostgresMediaStore;
  payments:PostgresPaymentStore;
  categories:PostgresCategoryStore;
  translations:PostgresTranslationStore;
  staffPasswordReset: PostgresStaffPasswordResetStore;
  deleteVoucherInventory:ReturnType<typeof createPostgresLegacyStore>['deleteVoucherInventory'];
  getVoucherInventory:ReturnType<typeof createPostgresLegacyStore>['getVoucherInventory'];
  getVoucherCatalog:ReturnType<typeof createPostgresLegacyStore>['getVoucherCatalog'];
  setVoucherInventory:ReturnType<typeof createPostgresLegacyStore>['setVoucherInventory'];
  updateCustomerProfile: PostgresAuthStore['updateCustomerProfile'];
  updateCustomerAdmin:PostgresAuthStore['updateCustomerAdmin'];
  changeCustomerPassword: PostgresAuthStore['changeCustomerPassword'];
};
