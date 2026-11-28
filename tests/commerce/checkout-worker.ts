import { parentPort, workerData } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';
import { createCommerceStore } from '../../lib/commerce/store.ts';
import { CommerceError } from '../../lib/commerce/types.ts';

process.env.SESSION_SECRET = workerData.secret;
process.env.PAYMENT_SANDBOX = 'true';
const db = new DatabaseSync(workerData.path);
try {
  const store = createCommerceStore(db, () => workerData.now ?? Date.parse('2026-11-18T12:00:00.000Z'));
  let result: string;
  if (workerData.operation === 'payment') result = store.confirmPayment(workerData.transactionId, workerData.orderId, workerData.amount, '{}');
  else if (workerData.operation === 'cancel') result = store.cancelOrder(workerData.orderId, workerData.userId).status;
  else if (workerData.operation === 'refund') result = store.recordRefund(workerData.claimId, { reference: workerData.reference, amount: workerData.amount }).status;
  else if (workerData.operation === 'approve-refund') result = store.resolveClaim(workerData.claimId, { action: 'approve_refund', note: 'Synthetic concurrent approval' }).status;
  else if (workerData.operation === 'fulfill') result = store.fulfillOrder(workerData.orderId, workerData.deliveries).status;
  else result = store.checkout(workerData.userId, 'concurrent-' + workerData.userId, workerData.consent, workerData.productIds).id;
  parentPort!.postMessage({ ok: true, result });
} catch (error) {
  parentPort!.postMessage({ ok: false, status: error instanceof CommerceError ? error.status : 500 });
} finally { db.close(); }
