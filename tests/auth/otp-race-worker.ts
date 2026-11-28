import { DatabaseSync } from 'node:sqlite';
import { createStore } from '../../lib/storage/db.ts';

const [, , path, action, email, otpHash, passwordHash, now] = process.argv;
const db = new DatabaseSync(path);
const store = createStore(db);
process.stdout.write('ready\n');
await new Promise<void>((resolve) => process.stdin.once('data', () => resolve()));
try {
  if (action === 'reset') store.completePasswordReset(email, otpHash, passwordHash, Number(now));
  else if (action === 'register') store.completeEmailRegistration(email, otpHash, Number(now));
  else if (action === 'send-register') store.startEmailRegistration({ email, name: 'Sandbox Customer', passwordHash, privacyConsentVersion: 'sandbox-v1', otpHash }, Number(now));
  else if (action === 'send-reset') store.startPasswordReset({ email, otpHash }, Number(now));
  else throw new Error('Unknown OTP test action');
  process.stdout.write(JSON.stringify({ ok: true }) + '\n');
} catch { process.stdout.write(JSON.stringify({ ok: false }) + '\n'); }
finally { db.close(); process.stdin.destroy(); }
