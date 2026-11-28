'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import type { CommerceCart } from '@/lib/commerce/types';
import { cartChangedEvent, cartItemCount } from '../commerce/cart-count';
import { usePreferences } from './PreferencesProvider';
import { useHeaderCount } from './useHeaderCount';
const readCount = (data: { cart: CommerceCart }) => cartItemCount(data.cart);

export default function CartIndicator({ signedIn, className, badgeClassName, children }: { signedIn: boolean; className: string; badgeClassName: string; children: ReactNode }) {
  const { t } = usePreferences();
  const quantity = useHeaderCount(signedIn, { url: '/api/cart', eventName: cartChangedEvent, storageKey: 'thienstore.cart.updated', read: readCount });
  return <Link className={className} href="/gio-hang" aria-label={t('Giỏ hàng') + (quantity ? ': ' + quantity + ' ' + t('sản phẩm') : '')} title={t('Giỏ hàng')}>{children}{quantity > 0 && <span className={badgeClassName} aria-hidden="true">{quantity > 99 ? '99+' : quantity}</span>}</Link>;
}
