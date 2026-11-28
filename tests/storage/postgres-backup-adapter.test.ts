import assert from 'node:assert/strict';
import test from 'node:test';
import { mutateAdminBackups, PostgresBackupError, readAdminBackups, type PostgresBackupRepository } from '../../lib/admin/backups.ts';
import { AdminAccessError, requireAdminPermission } from '../../lib/auth/admin-access.ts';
import type { AdminPrincipal } from '../../lib/auth/admin-principal.ts';
import { adminPermissions } from '../../lib/admin/rbac.ts';

const id = 'b5913c31-cf86-4374-ad09-6dc3e8362b2d';
const error = (code: string) => (failure: unknown) => failure instanceof PostgresBackupError && failure.code === code;
function fixture() {
  const calls: unknown[][] = [];
  const repository = {
    async listBackups(filters) { calls.push(['list',filters]); return { items: [],audit: [],total: 0,page: 1,pageSize: filters?.pageSize || 10,pageCount: 1,capabilities: { available: true,dumpMajor: 18,restoreMajor: 18,reason: 'ready',restoreMode: 'offline_fresh_database' } }; },
    async createBackup(actor) { calls.push(['create',actor]); throw new PostgresBackupError('Synthetic create marker',503,'synthetic'); },
    async verifyBackup(backupId,actor) { calls.push(['verify',backupId,actor]); throw new PostgresBackupError('Synthetic verify marker',503,'synthetic'); },
  } satisfies PostgresBackupRepository;
  return { repository,calls };
}
test('backup endpoint adapters enforce bounded filters and delegate only approved actions',async () => {
  const { repository,calls } = fixture();
  await readAdminBackups(repository,new URLSearchParams('page=2&pageSize=50&status=verified'));
  assert.deepEqual(calls,[['list',{ page: 2,pageSize: 50,status: 'verified' }]]);
  for (const query of ['page=-1','page=1.2','pageSize=101','status=deleted',"status=' OR 1=1 --",'page=1000001','pageSize=0']) assert.throws(() => readAdminBackups(repository,new URLSearchParams(query)),error('invalid_filter'));
  assert.throws(() => mutateAdminBackups(repository,{ action: 'create' },'server-actor'),error('confirmation_required'));
  await assert.rejects(mutateAdminBackups(repository,{ action: 'create',confirmation: 'CREATE_POSTGRES_BACKUP',actor: 'forged-client' },'server-actor'),error('synthetic'));
  await assert.rejects(mutateAdminBackups(repository,{ action: 'verify',id,actor: 'forged-client' },'server-actor'),error('synthetic'));
  for (const input of [{ action: 'restore',id },{ action: 'delete',id },{ action: 'download',id },{ action: 'verify',id: '../outside' },{ action: 'verify',id: 7 },{ action: 'verify' }]) assert.throws(() => mutateAdminBackups(repository,input,'server-actor'),error('invalid_action'));
  assert.deepEqual(calls.slice(1),[['create','server-actor'],['verify',id,'server-actor']]);
});
test('omitted permission requirement denies every staff principal and requires bootstrap',() => {
  const staff: AdminPrincipal = { id: 'synthetic',username: 'synthetic',name: 'Synthetic staff',source: 'staff',isBootstrap: false,permissions: adminPermissions };
  assert.throws(() => requireAdminPermission(null),failure => failure instanceof AdminAccessError && failure.status === 401);
  assert.throws(() => requireAdminPermission(staff),failure => failure instanceof AdminAccessError && failure.status === 403);
  const bootstrap: AdminPrincipal = { ...staff,id: 'bootstrap',source: 'bootstrap',isBootstrap: true };
  assert.equal(requireAdminPermission(bootstrap),bootstrap);
});
