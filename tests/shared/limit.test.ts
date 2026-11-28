import assert from 'node:assert/strict';
import test from 'node:test';
import { createConfiguredLimiter, createLimiter, rateLimitKey } from '../../lib/shared/limit.ts';

test('limits each client independently and expires old hits', () => {
  const allow = createLimiter(2, 60_000);
  assert.equal(allow('client-a', 1_000), true);
  assert.equal(allow('client-a', 2_000), true);
  assert.equal(allow('client-a', 3_000), false);
  assert.equal(allow('client-b', 3_000), true);
  assert.equal(allow('client-a', 61_001), true);
});

test('uses a hashed forwarded client IP and falls back safely', () => {
  const request = new Request('https://example.test/api', { headers: { 'x-forwarded-for': '203.0.113.7, 10.0.0.1' } });
  const key = rateLimitKey(request);
  assert.equal(key, rateLimitKey(new Request('https://example.test/api', { headers: { 'x-forwarded-for': '203.0.113.7' } })));
  assert.notEqual(key, '203.0.113.7');
  assert.equal(rateLimitKey(new Request('https://example.test/api')), 'unknown');
  assert.equal(rateLimitKey(new Request('https://example.test/api', { headers: { 'x-forwarded-for': 'spoofed' } })), 'unknown');
});

test('bounds remembered client keys', () => {
  const allow = createLimiter(1, 60_000, 2);
  assert.equal(allow('client-a', 1_000), true);
  assert.equal(allow('client-b', 1_000), true);
  assert.equal(allow('client-c', 1_000), true);
  assert.equal(allow('client-c', 1_001), false);
});

test('RATE_LIMIT_ENABLED=false bypasses only explicitly local development and test limiters', () => {
  let environment: { NODE_ENV?: string; APP_ENV?: string; RATE_LIMIT_ENABLED?: string } = { NODE_ENV: 'development', RATE_LIMIT_ENABLED: 'false' };
  const limit = createConfiguredLimiter(1, 60_000, 4096, () => environment);
  assert.equal(limit('unmarked-dev', 1_000), true);
  assert.equal(limit('unmarked-dev', 2_000), false);

  environment = { NODE_ENV: 'development', APP_ENV: 'local', RATE_LIMIT_ENABLED: 'false' };
  assert.equal(limit('dev', 1_000), true);
  assert.equal(limit('dev', 2_000), true);

  environment = { NODE_ENV: 'test', RATE_LIMIT_ENABLED: 'false' };
  assert.equal(limit('test', 1_000), true);
  assert.equal(limit('test', 2_000), true);

  environment = { NODE_ENV: 'production', RATE_LIMIT_ENABLED: 'false' };
  assert.equal(limit('prod', 1_000), true);
  assert.equal(limit('prod', 2_000), false);

  environment = { NODE_ENV: 'development', RATE_LIMIT_ENABLED: 'true' };
  assert.equal(limit('enabled', 1_000), true);
  assert.equal(limit('enabled', 2_000), false);

  environment = { NODE_ENV: 'development', APP_ENV: 'production', RATE_LIMIT_ENABLED: 'false' };
  assert.equal(limit('mislabelled', 1_000), true);
  assert.equal(limit('mislabelled', 2_000), false);
});
