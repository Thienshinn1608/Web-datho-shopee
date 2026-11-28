import assert from 'node:assert/strict';
import test from 'node:test';
import { currentAuditActor, runWithAuditActor } from '../../lib/admin/audit-context.ts';

test('audit context isolates interleaved asynchronous actors and does not invent an actor', async () => {
  assert.equal(currentAuditActor(), undefined);
  const actors = ['bootstrap', '11111111-2222-4333-8444-555555555555'];
  let release!: () => void;
  const ready = new Promise<void>(resolve => { release = resolve; });
  const values = await Promise.all(actors.map(async id => runWithAuditActor({ id }, async () => {
    const before = currentAuditActor();
    await ready;
    await Promise.resolve();
    return [before, currentAuditActor()];
  })).concat(Promise.resolve().then(() => { release(); return [] as (string | undefined)[]; })));
  assert.deepEqual(values.slice(0, 2), actors.map(id => [id, id]));
  assert.equal(currentAuditActor(), undefined);
});

test('nested audit context is restored after an exception', () => {
  runWithAuditActor({ id: 'bootstrap' }, () => {
    assert.throws(() => runWithAuditActor({ id: '11111111-2222-4333-8444-555555555555' }, () => {
      assert.equal(currentAuditActor(), '11111111-2222-4333-8444-555555555555');
      throw new Error('synthetic failure');
    }), /synthetic failure/);
    assert.equal(currentAuditActor(), 'bootstrap');
  });
  assert.equal(currentAuditActor(), undefined);
});

test('audit context rejects malformed principals before executing the callback', () => {
  let called = false;
  for (const id of ['', 'admin', '<script>', 'bootstrap; SELECT 1', 'x'.repeat(1000)]) {
    assert.throws(() => runWithAuditActor({ id }, () => { called = true; }), TypeError);
  }
  assert.equal(called, false);
  assert.equal(currentAuditActor(), undefined);
});
