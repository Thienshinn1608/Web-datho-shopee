import { NextRequest } from 'next/server';
import { customerApi } from '@/lib/commerce/api';
import { CommerceError, type CommerceCart } from '@/lib/commerce/types';
import { requestCatalogLocale } from '@/lib/commerce/translation-jobs';
import type { ApplicationStore } from '@/lib/storage/contract';
export const runtime = 'nodejs';
async function localizedCart(store: ApplicationStore, cart: CommerceCart, request: NextRequest) {
  const products = await store.translations.localizeProducts(cart.items.map(item => item.product), requestCatalogLocale(request));
  return { ...cart, items: cart.items.map((item, index) => ({ ...item, product: products[index] })) };
}
export async function GET(request: NextRequest) { return customerApi(request, async (s, uid) => ({ cart: await localizedCart(s, await s.commerce.getCart(uid), request) })); }
export async function PUT(request: NextRequest) { return customerApi(request, async (s, uid, d) => {
  if (typeof d.productId !== 'string' || typeof d.quantity !== 'number') throw new CommerceError('Sản phẩm hoặc số lượng không hợp lệ.');
  return { cart: await localizedCart(s, await s.commerce.setCartItem(uid, d.productId, d.quantity), request) };
}, true); }
export async function DELETE(request: NextRequest) { return customerApi(request, async (s, uid) => ({ cart: (await s.commerce.clearCart(uid)) }), true); }
