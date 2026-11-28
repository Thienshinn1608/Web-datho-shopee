import assert from 'node:assert/strict';
import test from 'node:test';
import { reportServerError } from '../../lib/shared/log.ts';

test('server logging strips database row details, messages, connection URLs and unsafe metadata', () => {
  const calls: unknown[][] = []; const original = console.error;
  console.error = (...args) => { calls.push(args); };
  try {
    reportServerError('Synthetic failure', { name: 'DatabaseError', code: '23505', message: 'postgres://secret@private', detail: 'password and customer PII' });
    reportServerError('Synthetic unknown', { name: 'name containing PII', code: 'arbitrary private text' });
    reportServerError('Synthetic null', null);
    assert.deepEqual(calls, [['Synthetic failure', { name: 'DatabaseError', code: '23505' }], ['Synthetic unknown', { name: 'UnknownError' }], ['Synthetic null', { name: 'UnknownError' }]]);
  } finally { console.error = original; }
});
