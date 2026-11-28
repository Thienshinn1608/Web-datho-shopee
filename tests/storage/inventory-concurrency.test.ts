import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createStore } from '../../lib/storage/db.ts';

process.env.SESSION_SECRET = 'legacy-inventory-race-secret-at-least-32-characters';
process.env.PAYMENT_SANDBOX = 'true';
const account = { type: 'account' as const, accountPlan: 'phone_only' as const, quantity: 1, name: 'Synthetic concurrency', phone: '0900000000', email: '', address: '', note: '', productUrl: '', productDetails: '', voucher: '', warranty: false };

function worker(path: string, action: 'import' | 'payment', requestId = '', amount = 0, transactionId = '') {
  const child = spawn(process.execPath, ['--experimental-strip-types', fileURLToPath(new URL('./inventory-race-worker.ts', import.meta.url)), path, action, requestId, String(amount), transactionId], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  let buffer = ''; let errors = '';
  let readyResolve!: () => void; let readyReject!: (error: Error) => void;
  let resultResolve!: (value: { ok: boolean; result?: string }) => void; let resultReject!: (error: Error) => void;
  const ready = new Promise<void>((resolve, reject) => { readyResolve = resolve; readyReject = reject; });
  const result = new Promise<{ ok: boolean; result?: string }>((resolve, reject) => { resultResolve = resolve; resultReject = reject; });
  void result.catch(() => undefined);
  child.stderr.on('data', chunk => { errors += chunk.toString(); });
  child.stdout.on('data', chunk => {
    buffer += chunk.toString();
    for (;;) {
      const boundary = buffer.indexOf('\n'); if (boundary < 0) break;
      const line = buffer.slice(0, boundary).trim(); buffer = buffer.slice(boundary + 1);
      if (line === 'ready') readyResolve();
      else if (line.startsWith('{')) { try { resultResolve(JSON.parse(line)); } catch (error) { resultReject(error as Error); } }
    }
  });
  child.on('error', error => { readyReject(error); resultReject(error); });
  const exited = new Promise<void>(resolve => child.on('exit', code => { const error = new Error(`Inventory worker exited (${code}): ${errors}`); readyReject(error); resultReject(error); resolve(); }));
  return { child, ready, result, exited };
}

test('concurrent duplicate imports create one legacy unit and two paid requests cannot receive that credential twice', { timeout: 20_000 }, async t => {
  const directory = mkdtempSync(join(tmpdir(), 'webshopee-inventory-race-')); const path = join(directory, 'requests.sqlite');
  const db = new DatabaseSync(path); const store = createStore(db);
  const processes: ReturnType<typeof worker>[] = [];
  t.after(async () => { for (const process of processes) process.child.kill(); await Promise.all(processes.map(process => process.exited)); db.close(); rmSync(directory, { recursive: true, force: true }); });
  // A historical/manual order exists before this account plan is tracked.
  const manual = store.createRequest(account);
  const imports = [worker(path, 'import'), worker(path, 'import')]; processes.push(...imports);
  await Promise.all(imports.map(process => process.ready)); for (const process of imports) process.child.stdin.end('start\n');
  const importResults = await Promise.all(imports.map(process => process.result));
  assert.equal(importResults.filter(result => result.ok).length, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM account_inventory').get()!.n, 1);
  const reserved = store.createRequest(account);
  assert.throws(() => store.createRequest(account), /chỉ còn 0/);
  const payments = [worker(path, 'payment', manual.id, manual.feeAmount, 'legacy-race-manual'), worker(path, 'payment', reserved.id, reserved.feeAmount, 'legacy-race-reserved')]; processes.push(...payments);
  await Promise.all(payments.map(process => process.ready)); for (const process of payments) process.child.stdin.end('start\n');
  assert.ok((await Promise.all(payments.map(process => process.result))).every(result => result.ok && result.result === 'confirmed'));
  assert.equal(store.getDeliveredAccounts(manual.id), null);
  assert.deepEqual(store.getDeliveredAccounts(reserved.id), [{ email: 'race-inventory@example.test', password: 'synthetic-race-secret' }]);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM delivered_accounts').get()!.n, 1);
  assert.deepEqual({ ...db.prepare('SELECT status,requestId FROM account_inventory').get()! }, { status: 'sold', requestId: reserved.id });
  assert.equal(store.confirmSePayPayment('legacy-race-reserved', reserved.id, reserved.feeAmount, '{}'), 'duplicate');
  assert.equal(store.confirmSePayPayment('legacy-race-late', reserved.id, reserved.feeAmount, '{}'), 'ignored');
  assert.throws(() => store.addAccountInventory('phone_only', [{ email: 'race-inventory@example.test', password: 'synthetic-race-secret' }]), /tồn tại/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM delivered_accounts').get()!.n, 1);
  assert.equal(db.prepare('PRAGMA integrity_check').get()!.integrity_check, 'ok');
  assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
});
