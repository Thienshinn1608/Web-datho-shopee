import assert from 'node:assert/strict';
import test from 'node:test';
import { identifierRateLimitKey, rateLimitKey, requestRateLimitKey } from '../../lib/shared/limit.ts';

test('ignores a spoofed forwarded IP until a trusted proxy is explicitly configured', (t) => {
  const previous = process.env.TRUST_PROXY_HEADERS;
  t.after(() => { if (previous === undefined) delete process.env.TRUST_PROXY_HEADERS; else process.env.TRUST_PROXY_HEADERS = previous; });
  const first = new Request('https://shop.example/api', { headers: { 'x-forwarded-for': '203.0.113.10' } });
  const second = new Request('https://shop.example/api', { headers: { 'x-forwarded-for': '203.0.113.11' } });
  delete process.env.TRUST_PROXY_HEADERS;
  assert.equal(requestRateLimitKey(first), 'unknown'); assert.equal(requestRateLimitKey(second), 'unknown');
  process.env.TRUST_PROXY_HEADERS = 'false'; assert.equal(requestRateLimitKey(first), 'unknown');
  process.env.TRUST_PROXY_HEADERS = 'true';
  assert.equal(requestRateLimitKey(first), rateLimitKey(first)); assert.notEqual(requestRateLimitKey(first), requestRateLimitKey(second));
});

test('normalizes and hashes authentication identifiers without retaining plaintext', () => {
  assert.equal(identifierRateLimitKey(' CUSTOMER@EXAMPLE.TEST '), identifierRateLimitKey('customer@example.test'));
  assert.notEqual(identifierRateLimitKey('customer@example.test'), 'customer@example.test');
  assert.notEqual(identifierRateLimitKey('customer@example.test'), identifierRateLimitKey('other@example.test'));
});
