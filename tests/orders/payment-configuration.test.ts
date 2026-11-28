import assert from 'node:assert/strict';
import test from 'node:test';
import { getPaymentDetails, PaymentConfigurationError } from '../../lib/orders/payment.ts';

const keys = ['PAYMENT_SANDBOX', 'SEPAY_ENABLED', 'SEPAY_BANK_BIN', 'SEPAY_BANK_NAME', 'SEPAY_ACCOUNT_NUMBER', 'SEPAY_ACCOUNT_NAME', 'SEPAY_WEBHOOK_SECRET', 'SEPAY_API_KEY'] as const;
const id = 'a1b2c3d4-1111-2222-3333-444444444444';
const fixture = { PAYMENT_SANDBOX: 'false', SEPAY_ENABLED: 'true', SEPAY_BANK_BIN: '000000', SEPAY_BANK_NAME: 'TEST', SEPAY_ACCOUNT_NUMBER: '0000000000', SEPAY_ACCOUNT_NAME: 'SYNTHETIC TEST ONLY', SEPAY_WEBHOOK_SECRET: 'synthetic-hmac-secret-with-32-characters', SEPAY_API_KEY: '' };
function environment(t: { after: (callback: () => void) => void }) {
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  t.after(() => { for (const key of keys) { if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key]; } });
  Object.assign(process.env, fixture);
}

test('payment sandbox returns only a non-payable local data image without bank configuration', (t) => {
  environment(t);
  for (const key of keys) delete process.env[key];
  process.env.PAYMENT_SANDBOX = 'true';
  const details = getPaymentDetails(id, 25000);
  assert.equal(details.sandbox, true); assert.equal(details.accountNumber, 'TEST-ONLY');
  assert.ok(details.qrUrl.startsWith('data:image/svg+xml,'));
  assert.ok(decodeURIComponent(details.qrUrl).includes('NO REAL PAYMENT'));
  assert.ok(!details.qrUrl.includes('vietqr'));
});

test('live payment configuration fails closed for missing or malformed receiver data', (t) => {
  environment(t);
  for (const [key, values] of Object.entries({ SEPAY_BANK_BIN: ['', '12345', '1234567', '../123'], SEPAY_ACCOUNT_NUMBER: ['', 'TEST-ONLY', '12345', '1'.repeat(20), '123456/other'], SEPAY_BANK_NAME: ['', 'x'.repeat(65), 'TEST\nOTHER'], SEPAY_ACCOUNT_NAME: ['', 'x'.repeat(129), 'TEST\nOTHER'] })) {
    for (const value of values) { Object.assign(process.env, fixture, { [key]: value }); assert.throws(() => getPaymentDetails(id, 25000), PaymentConfigurationError, key); }
  }
});

test('SePay requires usable webhook authentication and never downgrades an invalid configured HMAC', (t) => {
  environment(t);
  process.env.SEPAY_WEBHOOK_SECRET = '';
  assert.throws(() => getPaymentDetails(id, 25000), PaymentConfigurationError);
  process.env.SEPAY_API_KEY = 'too-short';
  assert.throws(() => getPaymentDetails(id, 25000), PaymentConfigurationError);
  process.env.SEPAY_API_KEY = 'synthetic-api-key-123456';
  assert.equal(getPaymentDetails(id, 25000).provider, 'SePay');
  for (const invalid of ['short', 'x'.repeat(1025), 'synthetic secret with whitespace characters']) {
    process.env.SEPAY_WEBHOOK_SECRET = invalid;
    assert.throws(() => getPaymentDetails(id, 25000), PaymentConfigurationError);
  }
  process.env.SEPAY_WEBHOOK_SECRET = fixture.SEPAY_WEBHOOK_SECRET;
  assert.equal(getPaymentDetails(id, 25000).provider, 'SePay');
});

test('VietQR labeling still requires webhook authentication because checkout confirms automatically', (t) => {
  environment(t); process.env.SEPAY_ENABLED = 'false';
  assert.equal(getPaymentDetails(id, 25000).provider, 'VietQR');
  process.env.SEPAY_WEBHOOK_SECRET = '';
  assert.throws(() => getPaymentDetails(id, 25000), PaymentConfigurationError);
  process.env.SEPAY_WEBHOOK_SECRET = fixture.SEPAY_WEBHOOK_SECRET;
  process.env.SEPAY_ACCOUNT_NUMBER = '';
  assert.throws(() => getPaymentDetails(id, 25000), PaymentConfigurationError);
});

test('application payment amounts must be positive safe integers in all modes', (t) => {
  environment(t);
  for (const sandbox of ['false', 'true']) { process.env.PAYMENT_SANDBOX = sandbox; for (const amount of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, Infinity, NaN]) assert.throws(() => getPaymentDetails(id, amount), /Invalid payment amount/); }
});

test('live application payment uses the provider-supported PNG format without making a bank request', (t) => {
  environment(t);
  for (const number of ['000000', '0'.repeat(19)]) {
    process.env.SEPAY_ACCOUNT_NUMBER = number;
    const url = new URL(getPaymentDetails(id, 25000).qrUrl);
    assert.equal(url.hostname, 'img.vietqr.io'); assert.equal(url.pathname, '/image/000000-' + number + '-compact2.png');
    assert.equal(url.searchParams.get('amount'), '25000'); assert.equal(url.searchParams.get('addInfo'), 'DATHOA1B2C3D41111');
  }
});
