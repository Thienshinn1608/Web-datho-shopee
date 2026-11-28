import {createPostgresPool} from '../lib/storage/postgres.ts';
import {createPostgresNotificationStore} from '../lib/storage/postgres-notifications.ts';
import {notificationWorkerOptions} from '../lib/notifications/worker.ts';

// Explicit one-shot invocation only. No scheduler, migration, provider or email
// transport is installed. Application startup owns versioned DB migration.
let pool;
try {
  const options=notificationWorkerOptions();
  if(!options.enabled)console.log(JSON.stringify({enabled:false,emailEnabled:false}));
  else {
    pool=createPostgresPool();
    const ready=await pool.query('SELECT version FROM schema_migrations WHERE version=15');
    if(!ready.rowCount)throw new Error('Notification migration is required.');
    const result=await createPostgresNotificationStore(pool).processOutbox(options.batchSize);
    console.log(JSON.stringify({enabled:true,channel:'in_app',emailEnabled:false,...result}));
  }
}catch {
  // No SQL parameters, connection URLs, payloads or provider responses in logs.
  console.error('Notification worker failed. Check configuration and database readiness.');process.exitCode=1;
}finally {if(pool)await pool.end();}
