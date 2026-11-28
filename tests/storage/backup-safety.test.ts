import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { mkdtempSync,mkdirSync,writeFileSync,readFileSync,readdirSync,rmSync,existsSync } from 'node:fs';
import { basename,dirname,join,resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { backupDatabase,restoreDatabase } from '../../lib/storage/sqlite-backup.ts';

function fixture(t: TestContext) {
  const parent=resolve(process.cwd()); const root=mkdtempSync(join(parent,'.backup-safety-'));
  t.after(()=>{ if(dirname(resolve(root))!==parent || !basename(root).startsWith('.backup-safety-'))throw new Error('Unsafe fixture cleanup target'); rmSync(root,{recursive:true,force:true}); });
  const source=join(root,'source.sqlite'); const db=new DatabaseSync(source);
  db.exec('PRAGMA journal_mode=WAL; CREATE TABLE fixture (value TEXT NOT NULL) STRICT');
  db.prepare('INSERT INTO fixture VALUES (?)').run('verified-backup-value'); db.close();
  return {root,source};
}

test('restore refuses every existing sidecar and arbitrary file in its required empty directory', async t=>{
  const {root,source}=fixture(t);
  for(const name of ['requests.sqlite-wal','requests.sqlite-shm','requests.sqlite-journal','unrelated-existing-file.txt']) {
    const target=join(root,name.replaceAll('.','-')); mkdirSync(target); const existing=join(target,name); writeFileSync(existing,'synthetic-existing-material');
    await assert.rejects(restoreDatabase(source,target),/empty|sidecar/i);
    assert.equal(existsSync(join(target,'requests.sqlite')),false);
    assert.equal(readFileSync(existing,'utf8'),'synthetic-existing-material');
    assert.deepEqual(readdirSync(target),[name]);
  }
});

test('backup refuses orphan destination sidecars without altering them', async t=>{
  const {root,source}=fixture(t);
  for(const suffix of ['-wal','-shm','-journal']) {
    const destination=join(root,'backup'+suffix+'.sqlite'); const existing=destination+suffix; writeFileSync(existing,'synthetic-existing-sidecar');
    await assert.rejects(backupDatabase(source,destination),/exists|sidecar/i);
    assert.equal(existsSync(destination),false); assert.equal(readFileSync(existing,'utf8'),'synthetic-existing-sidecar');
  }
});

test('restore rechecks its directory after the asynchronous snapshot before publishing', async t=>{
  const {root,source}=fixture(t); const target=join(root,'concurrent-restore');
  const pending=restoreDatabase(source,target);
  const sidecar=join(target,'requests.sqlite-wal'); writeFileSync(sidecar,'synthetic-concurrent-sidecar');
  await assert.rejects(pending,/empty|sidecar/i);
  assert.equal(existsSync(join(target,'requests.sqlite')),false);
  assert.equal(readFileSync(sidecar,'utf8'),'synthetic-concurrent-sidecar');
  assert.deepEqual(readdirSync(target),['requests.sqlite-wal']);
});

test('backup rechecks destination sidecars before publishing the verified file', async t=>{
  const {root,source}=fixture(t); const destination=join(root,'concurrent-backup.sqlite');
  const pending=backupDatabase(source,destination); writeFileSync(destination+'-wal','synthetic-concurrent-sidecar');
  await assert.rejects(pending,/exists|sidecar/i);
  assert.equal(existsSync(destination),false);
  assert.equal(readFileSync(destination+'-wal','utf8'),'synthetic-concurrent-sidecar');
  assert.equal(readdirSync(root).some(name=>name.includes('.partial-')),false);
});
