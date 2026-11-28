import { createPostgresPool } from '../lib/storage/postgres.ts';
import { createPostgresReferralStore } from '../lib/storage/postgres-referrals.ts';
import { referralWorkerOptions } from '../lib/referrals/worker.ts';

// Explicit one-shot invocation only. No migration, timer, deployment, email or
// cash transfer occurs here. Startup/deployment owns versioned DB migrations.
let pool;
try {
  const options = referralWorkerOptions();
  if (!options.enabled) console.log(JSON.stringify({ enabled: false }));
  else {
    pool = createPostgresPool();
    const ready = await pool.query('SELECT version FROM schema_migrations WHERE version=14');
    if (!ready.rowCount) throw new Error('Referral migration is required.');
    const result = await createPostgresReferralStore(pool).settlePending('system:referral-worker', options.batchSize);
    console.log(JSON.stringify({ enabled: true, ...result }));
  }
} catch {
  // Never log database URLs, SQL, member identities or financial payloads.
  console.error('Referral settlement worker failed. Check configuration and database readiness.');
  process.exitCode = 1;
} finally { if (pool) await pool.end(); }
