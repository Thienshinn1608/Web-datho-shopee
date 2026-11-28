import assert from 'node:assert/strict';
import test from 'node:test';
import { reportPresetRange, reportStatusSegments } from '../../app/(admin)/admin/report-utils.ts';

test('dashboard donut preserves counts across request and commerce status domains', () => {
  const entries = [{ status: 'completed', count: 5 }, { status: 'fulfilled', count: 7 }, { status: 'paid', count: 2 }, { status: 'pending_payment', count: 3 }, { status: 'expired', count: 4 }, { status: 'refunded', count: 1 }, { status: 'future_status', count: 6 }];
  const segments = reportStatusSegments(entries);
  assert.equal(segments.reduce((sum, item) => sum + item.count, 0), 28);
  assert.equal(segments.find(item => item.key === 'completed')?.count, 12);
  assert.equal(segments.find(item => item.key === 'other')?.count, 6);
  assert.equal(segments.find(item => item.key === 'refunded')?.count, 1);
  assert.deepEqual(reportStatusSegments([]), []);
  assert.deepEqual(reportStatusSegments([{ status: 'paid', count: 0 }]), []);
});

test('dashboard date presets use the reporting timezone and calendar boundaries', () => {
  const now = new Date('2026-11-18T18:30:00.000Z');
  assert.deepEqual(reportPresetRange('7', now), { from: '2026-11-13', to: '2026-11-19' });
  assert.deepEqual(reportPresetRange('30', now), { from: '2026-10-21', to: '2026-11-19' });
  assert.deepEqual(reportPresetRange('month', now), { from: '2026-11-01', to: '2026-11-19' });
  assert.deepEqual(reportPresetRange('7', new Date('2027-01-01T01:00:00.000Z')), { from: '2026-12-26', to: '2027-01-01' });
});
