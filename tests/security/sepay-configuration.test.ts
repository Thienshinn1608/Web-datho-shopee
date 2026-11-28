import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import { hasValidSePayWebhookAuth, verifyConfiguredSePayWebhook } from '../../lib/orders/sepay.ts';

const now = 1_800_000_000;
const rawBody = '{"synthetic":true}';
const signed = (secret: string) => new Headers({ 'x-sepay-timestamp': String(now), 'x-sepay-signature': 'sha256=' + createHmac('sha256', secret).update(`${now}.${rawBody}`).digest('hex') });

test('application webhook rejects matching signatures made with weak or malformed configured HMAC secrets', () => {
  for (const secret of ['x', 'x'.repeat(31), 'x'.repeat(1025), 'synthetic secret with spaces and enough length', 'synthetic-secret-with-nonascii-ký-tự']) {
    const config = { webhookSecret: secret, apiKey: 'synthetic-valid-api-key' };
    assert.equal(verifyConfiguredSePayWebhook(signed(secret), rawBody, config, now), false);
    assert.equal(verifyConfiguredSePayWebhook(new Headers({ authorization: 'Apikey synthetic-valid-api-key' }), rawBody, config, now), false);
  }
  for (const secret of ['x'.repeat(32), 'x'.repeat(1024)]) assert.equal(verifyConfiguredSePayWebhook(signed(secret), rawBody, { webhookSecret: secret }, now), true);
});

test('application webhook accepts only valid bounded API-key configuration when HMAC is absent', () => {
  for (const key of ['', 'x', 'x'.repeat(15), 'x'.repeat(1025), 'synthetic key with spaces', 'synthetic-key-có-unicode']) {
    assert.equal(hasValidSePayWebhookAuth({ apiKey: key }), false);
    assert.equal(verifyConfiguredSePayWebhook(new Headers({ authorization: 'Apikey ' + key }), rawBody, { apiKey: key }, now), false);
  }
  for (const key of ['x'.repeat(16), 'x'.repeat(1024)]) assert.equal(verifyConfiguredSePayWebhook(new Headers({ authorization: 'Apikey ' + key }), rawBody, { apiKey: key }, now), true);
});
