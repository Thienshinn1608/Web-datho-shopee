import test from 'node:test';
import assert from 'node:assert/strict';
import { cartItemCount, cartChangedEvent, notifyCartChanged } from '../../app/_components/commerce/cart-count.ts';
import type { CommerceCart } from '../../lib/commerce/types.ts';

const cart = (quantities: number[]): CommerceCart => ({ items: quantities.map((quantity, index) => ({ productId: String(index), quantity, product: {} as CommerceCart['items'][number]['product'], lineTotal: 0 })), totalAmount: 0 });
test('cart badge counts quantities rather than product rows, including an emptied cart', () => {
  assert.equal(cartItemCount(cart([])), 0);
  assert.equal(cartItemCount(cart([2, 3, 1])), 6);
  assert.equal(cartItemCount(cart([1])), 1);
});
test('cart notifications carry the confirmed count and request refresh after checkout', () => {
  const events: Event[] = [];
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { dispatchEvent(event: Event) { events.push(event); return true; } } });
  try {
    notifyCartChanged(cart([2, 1]));
    notifyCartChanged();
    assert.equal(events[0].type, cartChangedEvent);
    assert.equal((events[0] as CustomEvent).detail, 3);
    assert.equal((events[1] as CustomEvent).detail, null);
  } finally { if (previous) Object.defineProperty(globalThis, 'window', previous); else Reflect.deleteProperty(globalThis, 'window'); }
});
