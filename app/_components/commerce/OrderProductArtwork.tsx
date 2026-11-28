'use client';

import type { CommerceProduct } from '@/lib/commerce/types';
import ProductArtwork from './ProductArtwork';

export default function OrderProductArtwork({ productId, name, kind, products = [] }: { productId?: string; name: string; kind: CommerceProduct['kind']; products?: CommerceProduct[] }) {
  const product = products.find(item => item.id === productId && item.active);
  return <ProductArtwork product={product ?? { id: productId || name, name, kind }} />;
}
