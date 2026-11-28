import './load-local-env.mjs';
import { createPostgresBackupStore } from '../lib/storage/postgres-backup.ts';
import { PostgresBackupError } from '../lib/admin/backups.ts';
import { createPostgresPool, migratePostgres, postgresSettings } from '../lib/storage/postgres.ts';

const [action = 'create',id,...extra] = process.argv.slice(2);
if (!['create','list','verify'].includes(action) || extra.length || (action === 'verify' ? !id : Boolean(id))) {
  console.error('Usage: node --experimental-strip-types scripts/postgres-backup.mjs [create | list | verify <backup-id>]');
  process.exitCode = 2;
} else {
  let pool;
  try {
    const settings = postgresSettings(); pool = createPostgresPool();
    await migratePostgres(pool,{ schema: settings.schema });
    const backups = createPostgresBackupStore(pool);
    const result = action === 'create' ? await backups.createBackup('offline-cli') : action === 'verify' ? await backups.verifyBackup(id,'offline-cli') : await backups.listBackups();
    console.log(JSON.stringify(result));
  } catch (error) {
    console.error(error instanceof PostgresBackupError ? error.message : 'PostgreSQL backup failed. Connection details were withheld.'); process.exitCode = 1;
  } finally { await pool?.end(); }
}
