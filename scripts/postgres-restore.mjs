import './load-local-env.mjs';
import { restorePostgresBackup } from '../lib/storage/postgres-backup.ts';
import { PostgresBackupError } from '../lib/admin/backups.ts';

const [archive,confirmation,...extra] = process.argv.slice(2);
if (!archive || !confirmation || extra.length) {
  console.error('Usage: node --experimental-strip-types scripts/postgres-restore.mjs <backup.dump> <exact-new-empty-database-name>');
  console.error('Set RESTORE_DATABASE_URL separately. Existing databases are never cleaned or overwritten.'); process.exitCode = 2;
} else {
  try { console.log(JSON.stringify(await restorePostgresBackup(archive,confirmation))); }
  catch (error) { console.error(error instanceof PostgresBackupError ? error.message : 'PostgreSQL restore failed. Connection details were withheld.'); process.exitCode = 1; }
}
