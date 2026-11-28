import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveTicketSelection, ticketListQuery, validateTicketDraft, validateTicketReply } from '../../app/_components/support/ticket-form-state.ts';

test('customer ticket form requires bounded meaningful title and initial content', () => {
  assert.equal(validateTicketDraft('  Đơn chưa giao  ', '  Nội dung hỗ trợ  '), null);
  for (const subject of ['', '    ', 'abcd', 'a'.repeat(161)]) assert.match(validateTicketDraft(subject, 'Valid body') || '', /Tiêu đề/);
  for (const body of ['', '    ', 'abcd', 'a'.repeat(6001)]) assert.match(validateTicketDraft('Valid subject', body) || '', /Nội dung/);
  assert.equal(validateTicketDraft('a'.repeat(160), 'b'.repeat(6000)), null);
});

test('reply or reopen preserves the backend message length boundary', () => {
  assert.equal(validateTicketReply('a'), null);
  assert.equal(validateTicketReply('a'.repeat(6000)), null);
  for (const body of ['', '    ', 'a'.repeat(6001)]) assert.match(validateTicketReply(body) || '', /Nội dung phản hồi/);
});

test('ticket search is parameterized in URL and bounded independently of display state', () => {
  const query = new URL(ticketListQuery(2, 'open', 'A & B? <script>'), 'http://localhost');
  assert.equal(query.searchParams.get('page'), '2');
  assert.equal(query.searchParams.get('pageSize'), '20');
  assert.equal(query.searchParams.get('status'), 'open');
  assert.equal(query.searchParams.get('search'), 'A & B? <script>');
  assert.equal(new URL(ticketListQuery(-3, '', 'x'.repeat(140)), 'http://localhost').searchParams.get('search')?.length, 120);
  assert.equal(ticketListQuery(-3, '', ''), '/api/tickets?page=1&pageSize=20');
});

test('automatic detail follows filtered or paginated data instead of sticking to the previous first ticket', () => {
  const selectionAfterFilterReset = null;
  assert.equal(resolveTicketSelection(selectionAfterFilterReset, [{ id: 'old-first' }]), 'old-first');
  assert.equal(resolveTicketSelection(selectionAfterFilterReset, [{ id: 'new-filtered-first' }]), 'new-filtered-first');
  assert.equal(resolveTicketSelection(selectionAfterFilterReset, []), null);
  assert.equal(resolveTicketSelection(selectionAfterFilterReset, undefined), null);
  assert.equal(resolveTicketSelection('explicit-second', [{ id: 'first' }, { id: 'explicit-second' }]), 'explicit-second');
  assert.equal(resolveTicketSelection('just-created', [{ id: 'stale-list-item' }]), 'just-created');
});
