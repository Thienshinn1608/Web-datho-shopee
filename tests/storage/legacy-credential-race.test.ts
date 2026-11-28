import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createStore } from '../../lib/storage/db.ts';

process.env.SESSION_SECRET = 'synthetic-global-legacy-race-secret-at-least-32-characters';
process.env.PAYMENT_SANDBOX = 'true';
const input = { type: 'account' as const, accountPlan: 'phone_only', quantity: 1, name: 'Synthetic global race', phone: '0900000000', email: '', address: '', note: '', productUrl: '', productDetails: '', voucher: '', warranty: false };

function worker(path: string, action: 'import' | 'deliver', plan: string, requestId = '') {
  const child = spawn(process.execPath, ['--experimental-strip-types', fileURLToPath(new URL('./legacy-credential-race-worker.ts', import.meta.url)), path, action, plan, requestId], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  let buffer = ''; let errors = '';
  let readyResolve!: () => void; let readyReject!: (error: Error) => void;
  let resultResolve!: (value: {ok:boolean}) => void; let resultReject!: (error: Error) => void;
  const ready = new Promise<void>((resolve, reject) => { readyResolve = resolve; readyReject = reject; });
  const result = new Promise<{ok:boolean}>((resolve, reject) => { resultResolve = resolve; resultReject = reject; });
  void result.catch(() => undefined);
  child.stderr.on('data', chunk => { errors += chunk.toString(); });
  child.stdout.on('data', chunk => {
    buffer += chunk.toString();
    for (;;) {
      const end = buffer.indexOf('\n'); if (end < 0) break;
      const line = buffer.slice(0, end).trim(); buffer = buffer.slice(end + 1);
      if (line === 'ready') readyResolve();
      else if (line.startsWith('{')) { try { resultResolve(JSON.parse(line)); } catch (error) { resultReject(error as Error); } }
    }
  });
  child.on('error', error => { readyReject(error); resultReject(error); });
  const exited = new Promise<void>(resolve => child.on('exit', code => { const error = new Error('Credential worker exited (' + code + '): ' + errors); readyReject(error); resultReject(error); resolve(); }));
  return { child, ready, result, exited };
}

for (const scenario of ['cross-plan imports', 'manual deliveries', 'import versus manual delivery'] as const) {
  test('global credential registry serializes concurrent ' + scenario, { timeout: 20_000 }, async t => {
    const directory = mkdtempSync(join(tmpdir(), 'webshopee-global-credential-race-')); const path = join(directory, 'requests.sqlite');
    const db = new DatabaseSync(path); const store = createStore(db);
    const processes: ReturnType<typeof worker>[] = [];
    t.after(async () => { for (const process of processes) process.child.kill(); await Promise.all(processes.map(process => process.exited)); db.close(); rmSync(directory, { recursive: true, force: true }); });
    // Untracked historical/manual requests deliberately predate stock import.
    const first = store.createRequest(input); const second = store.createRequest({ ...input, accountPlan: 'email_phone_voucher' });
    processes.push(scenario === 'cross-plan imports' ? worker(path, 'import', 'phone_only') : worker(path, 'deliver', '', first.id));
    processes.push(scenario === 'manual deliveries' ? worker(path, 'deliver', '', second.id) : worker(path, 'import', 'email_phone_voucher'));
    await Promise.all(processes.map(process => process.ready));
    for (const process of processes) process.child.stdin.end('start\n');
    const results = await Promise.all(processes.map(process => process.result));
    assert.equal(results.filter(result => result.ok).length, 1);
    const inventory = Number(db.prepare('SELECT count(*) AS n FROM account_inventory').get()!.n);
    const deliveries = Number(db.prepare('SELECT count(*) AS n FROM delivered_accounts').get()!.n);
    assert.equal(inventory + deliveries, 1);
    assert.equal(db.prepare('SELECT count(*) AS n FROM legacy_credential_registry').get()!.n, 1);
    assert.equal(db.prepare('PRAGMA integrity_check').get()!.integrity_check, 'ok');
    assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
  });
}
