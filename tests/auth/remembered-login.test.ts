import test from 'node:test';
import assert from 'node:assert/strict';
import { readRememberedLogin, saveRememberedLogin, rememberedLoginKey } from '../../app/_components/auth/remembered-login.ts';

test('remember-account stores only the opted-in identifier and removes it when unchecked', () => {
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key,value); }, removeItem: (key: string) => { values.delete(key); } };
  assert.equal(readRememberedLogin(storage), '');
  saveRememberedLogin(storage,' layout-user@example.test ',true);
  assert.equal(readRememberedLogin(storage), 'layout-user@example.test');
  assert.deepEqual([...values.keys()],[rememberedLoginKey]);
  saveRememberedLogin(storage,'layout-user@example.test',false);
  assert.equal(readRememberedLogin(storage), '');
});
test('unavailable storage does not block login and overlong stored identifiers are ignored', () => {
  const unavailable = { getItem: () => { throw Error('Unavailable'); }, setItem: () => { throw Error('Unavailable'); }, removeItem: () => { throw Error('Unavailable'); } };
  assert.equal(readRememberedLogin(unavailable), '');
  assert.doesNotThrow(() => saveRememberedLogin(unavailable,'layout-user@example.test',true));
  assert.equal(readRememberedLogin({getItem:()=> 'x'.repeat(255)}), '');
});
