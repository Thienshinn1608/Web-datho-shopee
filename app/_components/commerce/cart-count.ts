import type { CommerceCart } from '@/lib/commerce/types';

export const cartChangedEvent = 'thienstore:cart-changed';
export function cartItemCount(cart: Pick<CommerceCart, 'items'>): number {
  return cart.items.reduce((total, item) => total + item.quantity, 0);
}
export function notifyCartChanged(cart?: CommerceCart) {
  window.dispatchEvent(new CustomEvent(cartChangedEvent, { detail: cart ? cartItemCount(cart) : undefined }));
  try { window.localStorage.setItem('thienstore.cart.updated', String(Date.now()) + ':' + Math.random()); } catch { /* The active tab still updates when storage is unavailable. */ }
}
