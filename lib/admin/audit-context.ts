import { AsyncLocalStorage } from 'node:async_hooks';
import type { AdminPrincipal } from '../auth/admin-principal.ts';

// Node-only request context. Callers must supply the authenticated server principal.
const context = new AsyncLocalStorage<Readonly<{ actor: string }>>();

export function currentAuditActor(): string | undefined {
  return context.getStore()?.actor;
}

export function runWithAuditActor<T>(principal: Pick<AdminPrincipal, 'id'>, callback: () => T): T {
  const id = principal?.id;
  if (typeof id !== 'string' || (id !== 'bootstrap' && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))) {
    throw new TypeError('Invalid authenticated audit principal');
  }
  return context.run(Object.freeze({ actor: id }), callback);
}
