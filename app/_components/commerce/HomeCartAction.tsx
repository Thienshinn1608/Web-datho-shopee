'use client';

import { useRef, useState } from 'react';
import type { CommerceCart, CommerceProduct } from '@/lib/commerce/types';
import { usePreferences } from '@/app/_components/layout/PreferencesProvider';
import { cartQuantityAfterAdd } from './product-purchase-state';
import { commerceApi, errorMessage } from './client';
import styles from './HomeCartAction.module.css';

type CartProduct = Pick<CommerceProduct, 'id' | 'name' | 'active' | 'kind' | 'availableCount' | 'salesReviewStatus'>;
export default function HomeCartAction({ product, className }: { product: CartProduct; className: string }) {
  const { t } = usePreferences();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const pending = useRef(false);
  const unavailable = !product.active || product.availableCount < 1 || product.salesReviewStatus === 'unverified';
  async function add() {
    if (pending.current || unavailable) return;
    pending.current = true; setBusy(true); setMessage('');
    try {
      const { cart } = await commerceApi<{ cart: CommerceCart }>('/api/cart');
      const quantity = cartQuantityAfterAdd(product, 1, cart.items.find(item => item.productId === product.id)?.quantity ?? 0);
      await commerceApi('/api/cart', { method: 'PUT', body: JSON.stringify({ productId: product.id, quantity }) });
      setMessage('Đã thêm vào giỏ hàng.');
    } catch (error) { setMessage(errorMessage(error)); }
    finally { pending.current = false; setBusy(false); }
  }
  return <>
    <button type="button" className={className} disabled={busy || unavailable} aria-busy={busy} title={t(unavailable ? 'Xem thông tin' : 'Thêm vào giỏ')} aria-label={t(busy ? 'Đang thêm…' : 'Thêm vào giỏ') + ': ' + product.name} onClick={() => void add()}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 3h2l3 13h11l2-10H6"/><circle cx="9" cy="20" r="1"/><circle cx="18" cy="20" r="1"/></svg></button>
    {message && <p className={styles.feedback} role="status">{t(message)}</p>}
  </>;
}
