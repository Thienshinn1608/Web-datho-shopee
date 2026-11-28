import assert from 'node:assert/strict';
import test from 'node:test';
import { createHmac } from 'node:crypto';
import { parseSePayTransaction, readSePayBody, SePayBodyError, verifySePayWebhook } from '../../lib/orders/sepay.ts';

const now = 1_800_000_000;
const secret = 'sandbox-sepay-secret';
const rawBody = JSON.stringify({ id: 10, transferAmount: 20_000 });
const signature = (body = rawBody, time = String(now)) => `sha256=${createHmac('sha256', secret).update(`${time}.${body}`).digest('hex')}`;
const headers = (changes: Record<string, string> = {}) => new Headers({ 'x-sepay-timestamp': String(now), 'x-sepay-signature': signature(), ...changes });

test('authenticates the exact SePay body and rejects stale, future and tampered signatures', () => {
  const config = { webhookSecret: secret };
  assert.equal(verifySePayWebhook(headers(), rawBody, config, now), true);
  assert.equal(verifySePayWebhook(headers(), rawBody + ' ', config, now), false);
  assert.equal(verifySePayWebhook(headers({ 'x-sepay-signature': 'sha256=bad' }), rawBody, config, now), false);
  assert.equal(verifySePayWebhook(headers({ 'x-sepay-timestamp': String(now - 301) }), rawBody, config, now), false);
  assert.equal(verifySePayWebhook(headers({ 'x-sepay-timestamp': String(now + 301) }), rawBody, config, now), false);
  assert.equal(verifySePayWebhook(headers(), rawBody, {}, now), false);
  assert.equal(verifySePayWebhook(new Headers({ authorization: 'Apikey sandbox-key' }), rawBody, { apiKey: 'sandbox-key' }, now), true);
  assert.equal(verifySePayWebhook(new Headers({ authorization: 'Apikey bad' }), rawBody, { apiKey: 'sandbox-key' }, now), false);
  assert.equal(verifySePayWebhook(new Headers({ authorization: 'Apikey sandbox-key' }), rawBody, { webhookSecret: secret, apiKey: 'sandbox-key' }, now), false);
});

test('accepts only an incoming payment for the configured receiver and one exact order code', () => {
  const payload = { id: 17, transferType: 'in', transferAmount: 20_000, accountNumber: '123456789', content: 'Payment DATHOABCDEF012345', gateway: 'BIDV' };
  const config = { accountNumber: '123456789', bankName: 'BIDV' };
  assert.deepEqual(parseSePayTransaction(payload, config), { transactionId: '17', amount: 20_000, transferCode: 'DATHOABCDEF012345', accountNumber: '123456789' });
  for (const replacement of [
    { accountNumber: '987654321' }, { transferType: 'out' }, { transferAmount: true },
    { transferAmount: 1.2 }, { transferAmount: 0 }, { id: 1.2 }, { gateway: 'OtherBank' },
    { content: 'XDATHOABCDEF012345Z' }, { content: 'DATHOABCDEF012345 DATHO012345ABCDEF' },
    { code: 'DATHO012345ABCDEF' },
  ]) assert.equal(parseSePayTransaction({ ...payload, ...replacement }, config), null, JSON.stringify(replacement));
  assert.equal(parseSePayTransaction(payload, { accountNumber: '' }), null);
});

test('limits the SePay body before buffering and counts UTF-8 bytes while streaming', async () => {
  const declared = new Request('https://shop.example/api/webhooks/sepay', { method: 'POST', body: '{}', headers: { 'content-length': '20001' } });
  await assert.rejects(readSePayBody(declared), (error: unknown) => error instanceof SePayBodyError && error.status === 413);
  const stream = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new TextEncoder().encode('đ'.repeat(10_001))); controller.close(); } });
  const request = new Request('https://shop.example/api/webhooks/sepay', { method: 'POST', body: stream, duplex: 'half' } as RequestInit);
  await assert.rejects(readSePayBody(request), (error: unknown) => error instanceof SePayBodyError && error.status === 413);
  assert.equal(await readSePayBody(new Request('https://shop.example/api', { method: 'POST', body: rawBody })), rawBody);
});
