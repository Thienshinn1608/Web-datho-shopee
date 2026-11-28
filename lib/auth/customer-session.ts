import { customerSessionMatchesPassword,customerSessionAfterRevocation, readCustomerSession } from './customer-auth.ts';
import { getStore } from '../storage/runtime.ts';
import type { LegacyStore } from '../storage/contract.ts';

type CustomerReader = Pick<LegacyStore, 'getCustomer'>;

/** Authenticated application requests must use this credential-bound reader. */
export function readAuthenticatedCustomer(token: string | undefined, store: CustomerReader, now = Date.now()) {
  const id = readCustomerSession(token, now);
  if (!id || !token) return null;
  const user = store.getCustomer(id);
  return user && !('status' in user && user.status==='locked') && customerSessionAfterRevocation(token,'sessionsRevokedAt' in user?user.sessionsRevokedAt:null) && customerSessionMatchesPassword(token, user.passwordHash, now) ? user : null;
}

type Customer = ReturnType<CustomerReader['getCustomer']>;
type AsyncCustomerReader = { getCustomer(id: string): Customer | Promise<Customer> };
export async function readAuthenticatedCustomerAsync(token: string | undefined, store: AsyncCustomerReader = getStore(), now = Date.now()) {
  const id = readCustomerSession(token, now);
  if (!id || !token) return null;
  const user = await store.getCustomer(id);
  return user && !('status' in user && user.status==='locked') && customerSessionAfterRevocation(token,'sessionsRevokedAt' in user?user.sessionsRevokedAt:null) && customerSessionMatchesPassword(token, user.passwordHash, now) ? user : null;
}
