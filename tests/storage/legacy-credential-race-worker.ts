import { DatabaseSync } from 'node:sqlite';
import { createStore } from '../../lib/storage/db.ts';

const [, , path, action, plan, requestId] = process.argv;
process.env.PAYMENT_SANDBOX = 'true';
for (const name of Object.keys(process.env)) if (name.startsWith('LEGACY_')) process.env[name] = '';
const db = new DatabaseSync(path);
const store = createStore(db);
const credentials = [{ email: 'synthetic-global-race@example.test', password: 'SYNTHETIC_GLOBAL_RACE_PASSWORD' }];
process.stdout.write('ready\n');
await new Promise<void>(resolve => process.stdin.once('data', () => resolve()));
try {
  if (action === 'import') store.addAccountInventory(plan, credentials);
  else if (action === 'deliver') store.updateRequest(requestId, 'completed', '', 'confirmed', credentials);
  else throw new Error('Unknown synthetic credential action');
  process.stdout.write(JSON.stringify({ ok: true }) + '\n');
} catch { process.stdout.write(JSON.stringify({ ok: false }) + '\n'); }
finally { db.close(); process.stdin.destroy(); }
