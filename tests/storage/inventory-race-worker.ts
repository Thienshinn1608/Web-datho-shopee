import { DatabaseSync } from 'node:sqlite';
import { createStore } from '../../lib/storage/db.ts';

const [, , path, action, requestId, amount, transactionId] = process.argv;
process.env.PAYMENT_SANDBOX = 'true';
for (const name of Object.keys(process.env)) if (name.startsWith('LEGACY_')) process.env[name] = '';
const db = new DatabaseSync(path);
const store = createStore(db);
process.stdout.write('ready\n');
await new Promise<void>(resolve => process.stdin.once('data', () => resolve()));
try {
  if (action === 'import') {
    store.addAccountInventory('phone_only', [{ email: 'race-inventory@example.test', password: 'synthetic-race-secret' }]);
    process.stdout.write(JSON.stringify({ ok: true }) + '\n');
  } else if (action === 'payment') {
    process.stdout.write(JSON.stringify({ ok: true, result: store.confirmSePayPayment(transactionId, requestId, Number(amount), '{}') }) + '\n');
  } else throw new Error('Unknown synthetic inventory action');
} catch { process.stdout.write(JSON.stringify({ ok: false }) + '\n'); }
finally { db.close(); process.stdin.destroy(); }
