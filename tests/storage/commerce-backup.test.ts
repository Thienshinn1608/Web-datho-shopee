import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
process.env.PAYMENT_SANDBOX = 'true';
import { spawnSync } from 'node:child_process';
import { createStore } from '../../lib/storage/db.ts';
import { privacyNoticeVersion } from '../../lib/privacy/privacy.ts';
import { commerceTermsVersion } from '../../lib/commerce/policies.ts';

test('online WAL backup and restore preserve commerce payments, encrypted delivery and replay guards', async () => {
  process.env.SESSION_SECRET='commerce-backup-fixture-at-least-32-characters';
  const root=mkdtempSync(join(process.cwd(),'.commerce-backup-'));
  const source=join(root,'requests.sqlite'); const db=new DatabaseSync(source);
  try {
    const store=createStore(db); const user=store.createCustomer('Synthetic','0900000000','hash');
    const p=store.commerce.saveProduct({slug:'backup-fixture',name:'Fixture',description:'',kind:'digital',fulfillment:'instant',price:10000,durationDays:0,warrantyDays:7,active:true});
    store.commerce.addInventory(p.id,['backup-credential-synthetic']); store.commerce.setCartItem(user.id,p.id,1);
    const order=store.commerce.checkout(user.id,'backup-fixture-idempotency',JSON.stringify({privacy:privacyNoticeVersion,terms:commerceTermsVersion}));
    store.confirmIncomingPayment('backup-fixture-tx',order.transferCode,order.totalAmount,'{}');
    // Run operational commands in separate processes, as production does.
    // The live source remains open in WAL mode throughout the snapshot.
    const snapshot=join(root,'snapshot.sqlite');
    const backup=spawnSync(process.execPath,['--experimental-strip-types','scripts/backup-db.mjs',snapshot],{encoding:'utf8',timeout:20_000,env:{...process.env,DATA_DIR:root}});
    // The command resolves requests.sqlite in DATA_DIR. Use the same operational name.
    assert.equal(backup.status,0,backup.stderr);
    const restore=spawnSync(process.execPath,['--experimental-strip-types','scripts/restore-db.mjs',snapshot,join(root,'restored')],{encoding:'utf8',timeout:20_000,env:{...process.env}});
    assert.equal(restore.status,0,restore.stderr);
    const copy=new DatabaseSync(join(root,'restored','requests.sqlite'));
    try {
      const read=createStore(copy);
      assert.deepEqual(read.commerce.getOrder(order.id,user.id)!.items[0].deliveries,['backup-credential-synthetic']);
      assert.equal(read.commerce.dashboard().grossRevenue,10000);
      assert.equal(read.confirmIncomingPayment('backup-fixture-tx',order.transferCode,order.totalAmount,'{}'),'duplicate');
      assert.equal(copy.prepare('SELECT count(*) AS n FROM commerce_payments').get()!.n,1);
      assert.ok(!String(copy.prepare('SELECT encrypted FROM commerce_inventory').get()!.encrypted).includes('backup-credential'));
      assert.deepEqual(copy.prepare('PRAGMA foreign_key_check').all(),[]);
      assert.equal(copy.prepare('PRAGMA integrity_check').get()!.integrity_check,'ok');
    } finally { copy.close(); }
  } finally { db.close(); rmSync(root,{recursive:true,force:true}); }
});
