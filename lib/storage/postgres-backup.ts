import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { link, lstat, mkdir, mkdtemp, open, readFile, realpath, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Pool, PoolClient } from 'pg';
import { PostgresBackupError, type PostgresBackupCapabilities, type PostgresBackupFilters, type PostgresBackupJob, type PostgresBackupList } from '../admin/backups.ts';
import { createPostgresPool, postgresIdentifier, postgresSettings, readPostgresMigrations } from './postgres.ts';
import { postgresBounds, postgresIso, postgresNumber, postgresUuid } from './postgres-values.ts';

type Environment = Readonly<Record<string,string | undefined>>;
type Row = Record<string,unknown>;
type Manifest = { format: 'thienstore-postgres-backup-v1'; id: string; fileName: string; schema: string; sourceFingerprint: string; migrationVersion: number; migrations: { version: number; name: string; checksum: string }[]; sizeBytes: number; sha256: string; createdAt: string };
const lockNamespace = 1_414_021_718;
const safeId = (id: string) => { if (!postgresUuid.test(id)) throw new PostgresBackupError('Không tìm thấy bản sao lưu.',404,'not_found'); return id; };
function actorName(actor: string) { if (typeof actor !== 'string' || !actor.trim() || actor.length > 150 || /[\u0000-\u001f\u007f]/.test(actor)) throw new PostgresBackupError('Người thực hiện không hợp lệ.',400,'invalid_actor'); return actor.trim(); }
function bounded(environment: Environment,key: string,fallback: number,min: number,max: number) { const raw = environment[key]; if (raw === undefined) return fallback; const value = Number(raw); if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value < min || value > max) throw new PostgresBackupError('Cấu hình sao lưu không hợp lệ.',503,'configuration'); return value; }
function config(environment: Environment) {
  const settings = postgresSettings(environment);
  if (!/^[A-Za-z_][A-Za-z0-9_-]{0,62}$/.test(String(settings.pool.database))) throw new PostgresBackupError('Tên database không phù hợp với công cụ sao lưu an toàn.',503,'configuration');
  const dump = environment.PG_DUMP_PATH || 'pg_dump'; const restore = environment.PG_RESTORE_PATH || 'pg_restore';
  if ([dump,restore].some(value => /[\u0000-\u001f\u007f]/.test(value)) || ((environment.NODE_ENV === 'production' || environment.APP_ENV === 'production') && (!isAbsolute(dump) || !isAbsolute(restore)))) throw new PostgresBackupError('Production cần đường dẫn tuyệt đối tới công cụ PostgreSQL đã cài đặt.',503,'configuration');
  return { settings,dump,restore,directory: resolve(environment.POSTGRES_BACKUP_DIR || join(environment.DATA_DIR || './data','postgres-backups')),timeout: bounded(environment,'POSTGRES_BACKUP_TIMEOUT_MS',120_000,1000,600_000),maxBytes: bounded(environment,'POSTGRES_BACKUP_MAX_BYTES',1_073_741_824,1024,2_199_023_255_552) };
}
function baseEnvironment(): NodeJS.ProcessEnv {
  const result: NodeJS.ProcessEnv = { LANG: 'C',LC_ALL: 'C',NODE_ENV: process.env.NODE_ENV || 'development' };
  for (const key of ['PATH','Path','SystemRoot','SYSTEMROOT','WINDIR','TEMP','TMP','TMPDIR']) if (process.env[key]) result[key] = process.env[key];
  return result;
}
async function commandEnvironment<T>(environment: Environment,action: (env: NodeJS.ProcessEnv) => Promise<T>): Promise<T> {
  const { pool } = postgresSettings(environment); const child = baseEnvironment();
  Object.assign(child,{ PGHOST: String(pool.host),PGPORT: String(pool.port),PGUSER: String(pool.user),PGPASSWORD: String(pool.password),PGDATABASE: String(pool.database),PGCONNECT_TIMEOUT: '10',PGAPPNAME: 'thienstore-backup',PGOPTIONS: '-c lock_timeout=5000',PGSSLMINPROTOCOLVERSION: 'TLSv1.2' });
  let temporary: string | undefined;
  try {
    if (pool.ssl === false) child.PGSSLMODE = 'disable';
    else {
      child.PGSSLMODE = 'verify-full';
      if (environment.POSTGRES_CA_CERT?.trim()) {
        temporary = await mkdtemp(join(tmpdir(),'thienstore-pg-backup-ca-'));
        const certificate = join(temporary,'root.crt');
        await writeFile(certificate,environment.POSTGRES_CA_CERT.trim(),{ flag: 'wx',mode: 0o600 }); child.PGSSLROOTCERT = certificate;
      } else child.PGSSLROOTCERT = 'system';
    }
    return await action(child);
  } finally { if (temporary) { await unlink(join(temporary,'root.crt')).catch(() => {}); await rmdir(temporary).catch(() => {}); } delete child.PGPASSWORD; }
}
async function command(executable: string,args: string[],environment: NodeJS.ProcessEnv,timeout: number,output?: { path: string; maximum: number }): Promise<string> {
  const child = spawn(executable,args,{ env: environment,shell: false,windowsHide: true,stdio: ['ignore','pipe','pipe'] });
  let reason: PostgresBackupError | null = null; let captured = ''; let written = 0;
  const timer = setTimeout(() => { reason = new PostgresBackupError('Thao tác PostgreSQL vượt quá thời gian cho phép.',503,'command_timeout'); child.kill(); },timeout);
  child.stderr.on('data',() => {}); // Do not log raw tool stderr or connection details.
  const exited = new Promise<void>((yes,no) => {
    child.once('error',() => no(new PostgresBackupError('Không thể khởi chạy công cụ PostgreSQL.',503,'tools_unavailable')));
    child.once('close',code => code === 0 && !reason ? yes() : no(reason || new PostgresBackupError('Công cụ PostgreSQL không hoàn thành. Kiểm tra cấu hình và quyền của dịch vụ.',503,'command_failed')));
  });
  const outputDone = output ? pipeline(child.stdout,new Transform({ transform(chunk: Buffer,_encoding,done) { written += chunk.length; if (written > output.maximum) { reason = new PostgresBackupError('Bản sao lưu vượt quá giới hạn dung lượng đã cấu hình.',413,'storage_limit'); done(reason); } else done(null,chunk); } }),createWriteStream(output.path,{ flags: 'wx',mode: 0o600 })).catch(error => { child.kill(); throw error; }) : new Promise<void>((yes,no) => {
    child.stdout.on('data',(chunk: Buffer) => { if (captured.length + chunk.length > 8_388_608) { reason = new PostgresBackupError('Kết quả công cụ vượt giới hạn.',503,'tool_output_limit'); child.kill(); } else captured += chunk.toString('utf8'); });
    child.stdout.once('end',yes); child.stdout.once('close',yes); child.stdout.once('error',no);
  });
  try {
    const results = await Promise.allSettled([exited,outputDone]);
    for (const result of results) if (result.status === 'rejected') { if (result.reason instanceof PostgresBackupError) throw result.reason; throw new PostgresBackupError('Không thể ghi hoặc đọc bản sao lưu.',503,'file_io'); }
    return captured;
  } finally { clearTimeout(timer); }
}
function contained(parent: string,path: string) { const part = relative(parent,path); return part === '' || (!part.startsWith('..' + sep) && part !== '..' && !isAbsolute(part)); }
async function privateDirectory(path: string) {
  await mkdir(path,{ recursive: true,mode: 0o700 });
  if ((await lstat(path)).isSymbolicLink()) throw new PostgresBackupError('Thư mục sao lưu không được là liên kết tượng trưng.',503,'unsafe_path');
  const actual = await realpath(path); const publicPath = await realpath(resolve('public')).catch(() => resolve('public'));
  if (contained(publicPath,actual)) throw new PostgresBackupError('Không được lưu bản sao lưu trong thư mục công khai.',503,'unsafe_path');
  return actual;
}
async function archiveDigest(path: string,maximum: number): Promise<{ sizeBytes: number; sha256: string }> {
  const info = await lstat(path);
  if (!info.isFile() || info.isSymbolicLink() || info.size < 6 || info.size > maximum) throw new PostgresBackupError('Tệp sao lưu không hợp lệ hoặc vượt giới hạn.',400,'invalid_archive');
  const file = await open(path,'r');
  try {
    const actual = await file.stat();
    if (actual.ino !== info.ino || actual.dev !== info.dev || actual.size !== info.size) throw new PostgresBackupError('Tệp sao lưu đã thay đổi trong lúc kiểm tra.',409,'archive_changed');
    const signature = Buffer.alloc(5); await file.read(signature,0,5,0);
    if (signature.toString('ascii') !== 'PGDMP') throw new PostgresBackupError('Chỉ hỗ trợ bản sao lưu PostgreSQL custom-format.',400,'invalid_archive');
    const hash = createHash('sha256');
    for await (const chunk of file.createReadStream({ start: 0,autoClose: false })) hash.update(chunk);
    const final = await file.stat();
    if (final.size !== actual.size || final.mtimeMs !== actual.mtimeMs) throw new PostgresBackupError('Tệp sao lưu đã thay đổi trong lúc kiểm tra.',409,'archive_changed');
    return { sizeBytes: actual.size,sha256: hash.digest('hex') };
  } finally { await file.close(); }
}
function job(row: Row): PostgresBackupJob { return { id: String(row.id),fileName: String(row.file_name),status: row.status as PostgresBackupJob['status'],migrationVersion: postgresNumber(row.migration_version),sizeBytes: postgresNumber(row.size_bytes),sha256: row.sha256 === null ? null : String(row.sha256),createdBy: String(row.created_by),createdAt: postgresIso(row.created_at),verifiedAt: row.verified_at ? postgresIso(row.verified_at) : null,errorCode: row.error_code === null ? null : String(row.error_code) }; }
async function audit(client: Pick<PoolClient,'query'>,id: string,actor: string,action: string,details: Record<string,unknown> = {}) { await client.query('INSERT INTO postgres_backup_audit(id,job_id,actor,action,details) VALUES($1,$2,$3,$4,$5)',[randomUUID(),id,actor,action,JSON.stringify(details)]); }
function toolMajor(value: string) { const match = value.match(/PostgreSQL\) (\d+)\./); return match ? Number(match[1]) : null; }

export function createPostgresBackupStore(pool: Pool,environment: Environment = process.env) {
  async function capabilities(connection: Pick<PoolClient,'query'> = pool): Promise<PostgresBackupCapabilities> {
    let options: ReturnType<typeof config>;
    try { options = config(environment); } catch { return { available: false,dumpMajor: null,restoreMajor: null,reason: 'tools_unavailable',restoreMode: 'offline_fresh_database' }; }
    const versions = await Promise.allSettled([command(options.dump,['--version'],baseEnvironment(),5000),command(options.restore,['--version'],baseEnvironment(),5000)]);
    const dumpMajor = versions[0].status === 'fulfilled' ? toolMajor(versions[0].value) : null; const restoreMajor = versions[1].status === 'fulfilled' ? toolMajor(versions[1].value) : null;
    const server = Number((await connection.query('SHOW server_version_num')).rows[0].server_version_num);
    const available = dumpMajor !== null && restoreMajor !== null && dumpMajor >= Math.floor(server / 10000) && restoreMajor >= dumpMajor && restoreMajor >= 17;
    return { available,dumpMajor,restoreMajor,reason: !dumpMajor || !restoreMajor ? 'tools_unavailable' : available ? 'ready' : 'tools_incompatible',restoreMode: 'offline_fresh_database' };
  }
  async function exclusive<T>(actor: string,action: (client: PoolClient) => Promise<T>): Promise<T> {
    actorName(actor); const client = await pool.connect(); let acquired = false; let destroy = false;
    try { acquired = Boolean((await client.query('SELECT pg_try_advisory_lock($1,hashtext(current_schema()::text || $2)) AS acquired',[lockNamespace,':postgres-backups'])).rows[0]?.acquired); if (!acquired) throw new PostgresBackupError('Một thao tác sao lưu khác đang chạy. Vui lòng thử lại sau.',409,'busy'); return await action(client); }
    finally { if (acquired) try { await client.query('SELECT pg_advisory_unlock($1,hashtext(current_schema()::text || $2))',[lockNamespace,':postgres-backups']); } catch { destroy = true; } client.release(destroy); }
  }
  async function readJob(client: Pick<PoolClient,'query'>,id: string) { const selected = (await client.query('SELECT * FROM postgres_backup_jobs WHERE id=$1',[safeId(id)])).rows[0]; if (!selected) throw new PostgresBackupError('Không tìm thấy bản sao lưu.',404,'not_found'); return selected; }
  return {
    capabilities,
    async listBackups(filters: PostgresBackupFilters = {}): Promise<PostgresBackupList> {
      if (filters.status && !['all','creating','verified','failed'].includes(filters.status)) throw new PostgresBackupError('Bộ lọc sao lưu không hợp lệ.',400,'invalid_filter');
      const args: string[] = []; const where = filters.status && filters.status !== 'all' ? (args.push(filters.status),' WHERE status=$1') : '';
      const total = postgresNumber((await pool.query('SELECT count(*) AS total FROM postgres_backup_jobs' + where,args)).rows[0].total); const bounds = postgresBounds(total,filters.page ?? 1,filters.pageSize ?? 20);
      const rows = (await pool.query('SELECT * FROM postgres_backup_jobs' + where + ' ORDER BY created_at DESC,id LIMIT $' + (args.length + 1) + ' OFFSET $' + (args.length + 2),[...args,bounds.pageSize,bounds.offset])).rows;
      const history = (await pool.query('SELECT id,job_id,actor,action,created_at FROM postgres_backup_audit ORDER BY sequence DESC LIMIT 20')).rows;
      return { items: rows.map(job),total,page: bounds.page,pageSize: bounds.pageSize,pageCount: bounds.pageCount,audit: history.map(row => ({ id: String(row.id),jobId: String(row.job_id),actor: String(row.actor),action: String(row.action),createdAt: postgresIso(row.created_at) })),capabilities: await capabilities() };
    },
    async createBackup(actor: string): Promise<PostgresBackupJob> {
      return exclusive(actor,async client => {
        const options = config(environment); const available = await capabilities(client); if (!available.available) throw new PostgresBackupError('Công cụ PostgreSQL chưa khả dụng hoặc không tương thích phiên bản.',503,available.reason);
        const directory = await privateDirectory(options.directory);
        await client.query('BEGIN');
        try { const interrupted = (await client.query("UPDATE postgres_backup_jobs SET status='failed',error_code='interrupted' WHERE status='creating' RETURNING id")).rows; for (const row of interrupted) await audit(client,String(row.id),actor,'interrupted'); await client.query('COMMIT'); } catch (error) { await client.query('ROLLBACK'); throw error; }
        const migrations = (await client.query('SELECT version,name,checksum FROM schema_migrations ORDER BY version')).rows.map(row => ({ version: Number(row.version),name: String(row.name),checksum: String(row.checksum) }));
        const source = (await client.query('SELECT current_database() AS database,inet_server_addr()::text AS host,inet_server_port() AS port')).rows[0];
        const fingerprint = createHash('sha256').update(JSON.stringify(source)).digest('hex');
        const id = randomUUID(); const fileName = id + '.dump'; const finalPath = join(directory,fileName); const temporary = finalPath + '.partial'; const manifestPath = finalPath + '.json'; const createdAt = new Date().toISOString();
        await client.query('BEGIN');
        try { await client.query("INSERT INTO postgres_backup_jobs(id,file_name,status,schema_name,source_fingerprint,migration_version,created_by,created_at) VALUES($1,$2,'creating',$3,$4,$5,$6,$7)",[id,fileName,options.settings.schema,fingerprint,migrations.at(-1)?.version || 1,actorName(actor),createdAt]); await audit(client,id,actor,'started'); await client.query('COMMIT'); } catch (error) { await client.query('ROLLBACK'); throw error; }
        let published = false;
        try {
          await commandEnvironment(environment,env => command(options.dump,['--format=custom','--no-owner','--no-acl','--strict-names','--schema=' + options.settings.schema,'--lock-wait-timeout=5000'],env,options.timeout,{ path: temporary,maximum: options.maxBytes }));
          const digest = await archiveDigest(temporary,options.maxBytes);
          await command(options.restore,['--list',temporary],baseEnvironment(),options.timeout);
          await link(temporary,finalPath); published = true; await unlink(temporary);
          const manifest: Manifest = { format: 'thienstore-postgres-backup-v1',id,fileName,schema: options.settings.schema,sourceFingerprint: fingerprint,migrationVersion: migrations.at(-1)?.version || 1,migrations,...digest,createdAt };
          await writeFile(manifestPath,JSON.stringify(manifest,null,2) + '\n',{ flag: 'wx',mode: 0o600 });
          await client.query('BEGIN');
          try { await client.query("UPDATE postgres_backup_jobs SET status='verified',size_bytes=$2,sha256=$3,verified_at=clock_timestamp(),error_code=NULL WHERE id=$1",[id,digest.sizeBytes,digest.sha256]); await audit(client,id,actor,'created',{ sizeBytes: digest.sizeBytes }); await client.query('COMMIT'); } catch (error) { await client.query('ROLLBACK'); throw error; }
          return job(await readJob(client,id));
        } catch (error) {
          await unlink(temporary).catch(() => {}); if (published) { await unlink(finalPath).catch(() => {}); await unlink(manifestPath).catch(() => {}); }
          const code = error instanceof PostgresBackupError ? error.code : 'operation_failed';
          await client.query('BEGIN'); try { await client.query("UPDATE postgres_backup_jobs SET status='failed',error_code=$2 WHERE id=$1",[id,code]); await audit(client,id,actor,'failed',{ code }); await client.query('COMMIT'); } catch { await client.query('ROLLBACK').catch(() => {}); }
          if (error instanceof PostgresBackupError) throw error; const failure = new PostgresBackupError('Không thể tạo bản sao lưu PostgreSQL.',503,code); Object.defineProperty(failure,'cause',{ value: error }); throw failure;
        }
      });
    },
    async verifyBackup(id: string,actor: string): Promise<PostgresBackupJob> {
      return exclusive(actor,async client => {
        const options = config(environment); const selected = await readJob(client,id); if (selected.status !== 'verified') throw new PostgresBackupError('Chỉ kiểm tra bản sao lưu đã tạo thành công.',409,'not_verified');
        const directory = await privateDirectory(options.directory);
        try {
          const archive = join(directory,String(selected.file_name)); const actual = await archiveDigest(archive,options.maxBytes);
          if (actual.sizeBytes !== Number(selected.size_bytes) || actual.sha256 !== selected.sha256) throw new PostgresBackupError('Checksum bản sao lưu không khớp. Không được dùng tệp này để phục hồi.',409,'checksum_mismatch');
          await command(options.restore,['--list',archive],baseEnvironment(),options.timeout);
          const manifest = await readManifest(archive,options.maxBytes);
          if (manifest.id !== id || manifest.sha256 !== selected.sha256 || manifest.schema !== selected.schema_name) throw new PostgresBackupError('Manifest không khớp metadata.',409,'manifest_mismatch');
          await client.query('BEGIN'); try { await client.query('UPDATE postgres_backup_jobs SET verified_at=clock_timestamp(),error_code=NULL WHERE id=$1',[id]); await audit(client,id,actor,'verified'); await client.query('COMMIT'); } catch (error) { await client.query('ROLLBACK'); throw error; }
          return job(await readJob(client,id));
        } catch (error) {
          const code = error instanceof PostgresBackupError ? error.code : 'file_io';
          await client.query('BEGIN'); try { await client.query("UPDATE postgres_backup_jobs SET status='failed',error_code=$2 WHERE id=$1",[id,code]); await audit(client,id,actor,'verification_failed',{ code }); await client.query('COMMIT'); } catch { await client.query('ROLLBACK').catch(() => {}); }
          if (error instanceof PostgresBackupError) throw error; throw new PostgresBackupError('Không thể kiểm tra bản sao lưu.',503,code);
        }
      });
    },
  };
}
export type PostgresBackupStore = ReturnType<typeof createPostgresBackupStore>;

async function readManifest(archive: string,maximum: number): Promise<Manifest> {
  const path = archive + '.json'; const info = await lstat(path);
  if (!info.isFile() || info.isSymbolicLink() || info.size > 1_048_576) throw new PostgresBackupError('Manifest không hợp lệ.',400,'invalid_manifest');
  let input: unknown; try { input = JSON.parse(await readFile(path,'utf8')); } catch { throw new PostgresBackupError('Không đọc được manifest.',400,'invalid_manifest'); }
  const value = input as Manifest;
  if (!value || value.format !== 'thienstore-postgres-backup-v1' || !postgresUuid.test(value.id) || value.fileName !== value.id + '.dump' || value.fileName !== basename(archive) || !/^[a-f0-9]{64}$/.test(value.sha256) || !/^[a-f0-9]{64}$/.test(value.sourceFingerprint) || !Number.isSafeInteger(value.sizeBytes) || value.sizeBytes < 6 || value.sizeBytes > maximum || !Array.isArray(value.migrations) || value.migrations.length < 1 || value.migrations.length > 9999 || value.migrationVersion !== value.migrations.at(-1)?.version) throw new PostgresBackupError('Manifest không hợp lệ.',400,'invalid_manifest');
  postgresIdentifier(value.schema);
  const digest = await archiveDigest(archive,maximum); if (digest.sizeBytes !== value.sizeBytes || digest.sha256 !== value.sha256) throw new PostgresBackupError('Checksum bản sao lưu không khớp.',409,'checksum_mismatch');
  const migrations = await readPostgresMigrations();
  for (const [index,entry] of value.migrations.entries()) if (entry.version !== index + 1 || entry.name !== migrations[index]?.name || entry.checksum !== migrations[index]?.checksum) throw new PostgresBackupError('Lịch sử migration bản sao lưu không tương thích với mã nguồn.',409,'migration_mismatch');
  return value;
}

/** Offline-only: never cleans or overwrites an existing schema/database. */
export async function restorePostgresBackup(archivePath: string,confirmation: string,environment: Environment = process.env): Promise<{ restored: true; id: string; migrationVersion: number }> {
  if (!environment.RESTORE_DATABASE_URL) throw new PostgresBackupError('RESTORE_DATABASE_URL cần trỏ tới database mới, trống.',400,'restore_target_required');
  const source = postgresSettings(environment); const targetEnvironment = { ...environment,DATABASE_URL: environment.RESTORE_DATABASE_URL,POSTGRES_CA_CERT: environment.RESTORE_POSTGRES_CA_CERT ?? environment.POSTGRES_CA_CERT };
  const options = config(targetEnvironment);
  if (confirmation !== options.settings.pool.database) throw new PostgresBackupError('Tên database xác nhận không khớp.',400,'confirmation_required');
  if (source.pool.database === options.settings.pool.database && source.pool.host === options.settings.pool.host && source.pool.port === options.settings.pool.port) throw new PostgresBackupError('Database phục hồi phải khác database ứng dụng.',409,'same_database');
  const archive = resolve(archivePath); const manifest = await readManifest(archive,options.maxBytes);
  if (manifest.schema !== options.settings.schema) throw new PostgresBackupError('POSTGRES_SCHEMA không khớp bản sao lưu.',409,'schema_mismatch');
  const pool = createPostgresPool({ ...targetEnvironment,POSTGRES_POOL_MAX: '1' }); let client: PoolClient | undefined; let acquired = false;
  try {
    client = await pool.connect();
    acquired = Boolean((await client.query('SELECT pg_try_advisory_lock($1,hashtext(current_database() || $2)) AS acquired',[lockNamespace,':offline-restore'])).rows[0]?.acquired); if (!acquired) throw new PostgresBackupError('Database đích đang có thao tác phục hồi.',409,'busy');
    const context = (await client.query('SELECT current_database() AS database,inet_server_addr()::text AS host,inet_server_port() AS port')).rows[0];
    if (createHash('sha256').update(JSON.stringify(context)).digest('hex') === manifest.sourceFingerprint) throw new PostgresBackupError('Không được phục hồi vào database nguồn.',409,'same_database');
    const occupied = (await client.query("SELECT EXISTS(SELECT 1 FROM pg_namespace WHERE nspname NOT IN ('pg_catalog','information_schema','public') AND nspname NOT LIKE 'pg_toast%' AND nspname NOT LIKE 'pg_temp_%' AND nspname NOT LIKE 'pg_toast_temp_%') OR EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public') OR EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public') AS occupied")).rows[0]?.occupied;
    if (occupied) throw new PostgresBackupError('Database đích không trống. Không có dữ liệu nào bị ghi đè.',409,'target_not_empty');
    if ((await client.query("SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND backend_type='client backend' LIMIT 1")).rowCount) throw new PostgresBackupError('Database đích đang được một phiên khác sử dụng.',409,'target_in_use');
    await command(options.restore,['--list',archive],baseEnvironment(),options.timeout);
    await commandEnvironment(targetEnvironment,env => command(options.restore,['--single-transaction','--exit-on-error','--no-owner','--no-acl','--dbname=' + String(options.settings.pool.database),archive],env,options.timeout));
    const history = (await client.query('SELECT version,name,checksum FROM ' + postgresIdentifier(manifest.schema) + '.schema_migrations ORDER BY version')).rows;
    if (history.length !== manifest.migrations.length || history.some((row,index) => Number(row.version) !== manifest.migrations[index].version || row.checksum !== manifest.migrations[index].checksum)) throw new PostgresBackupError('Kiểm tra migration sau phục hồi không đạt.',500,'migration_mismatch');
    const invalid = await client.query('SELECT 1 FROM pg_constraint WHERE connamespace=$1::regnamespace AND NOT convalidated LIMIT 1',[manifest.schema]);
    if (invalid.rowCount) throw new PostgresBackupError('Có ràng buộc dữ liệu chưa được xác thực.',500,'integrity_failed');
    await client.query('BEGIN');
    try { await client.query("UPDATE postgres_backup_jobs SET status='verified',size_bytes=$2,sha256=$3,verified_at=clock_timestamp(),error_code=NULL WHERE id=$1",[manifest.id,manifest.sizeBytes,manifest.sha256]); await audit(client,manifest.id,'offline-cli','restored'); await client.query('COMMIT'); } catch (error) { await client.query('ROLLBACK'); throw error; }
    return { restored: true,id: manifest.id,migrationVersion: manifest.migrationVersion };
  } finally { if (client) { if (acquired) await client.query('SELECT pg_advisory_unlock($1,hashtext(current_database() || $2))',[lockNamespace,':offline-restore']).catch(() => {}); client.release(); } await pool.end(); }
}
