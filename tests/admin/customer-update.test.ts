import assert from 'node:assert/strict';
import test from 'node:test';
import { validateCustomerAdminUpdate } from '../../lib/admin/customer-update.ts';
import { CommerceError } from '../../lib/commerce/types.ts';

test('admin customer editor validates contact fields and keeps optional contacts explicit', () => {
  assert.deepEqual(validateCustomerAdminUpdate({ name: '  QA Customer  ', email: ' QA@EXAMPLE.TEST ', phone: '0900000001' }), { name: 'QA Customer', email: 'qa@example.test', phone: '0900000001' });
  assert.deepEqual(validateCustomerAdminUpdate({ email: '', phone: '' }), { email: '', phone: null });
  assert.deepEqual(validateCustomerAdminUpdate({ status: 'locked' }), { status: 'locked' });
});
test('admin customer editor rejects malformed fields and password mismatch', () => {
  const invalid = [{}, { name: 'a' }, { email: 'invalid' }, { email: null }, { phone: '123' }, { phone: 900000000 }, { status: 'deleted' }, { passwordHash: 'client-value' }, { password: 'weak', passwordConfirmation: 'weak' }, { password: 'Synthetic-new-123!', passwordConfirmation: 'different' }, { passwordConfirmation: 'Synthetic-new-123!' }];
  for (const value of invalid) assert.throws(() => validateCustomerAdminUpdate(value), CommerceError);
  assert.equal(validateCustomerAdminUpdate({ password: 'Synthetic-new-123!', passwordConfirmation: 'Synthetic-new-123!' }).password, 'Synthetic-new-123!');
});
