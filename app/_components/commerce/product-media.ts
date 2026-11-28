import type { CommerceProduct, ProductMedia } from '@/lib/commerce/types';

/** Keep media order deterministic and avoid repeated images in the gallery. */
export function productGallery(product: Pick<CommerceProduct, 'media'>): ProductMedia[] {
  const media = product.media;
  const images = [media?.mainImage, media?.coverImage, ...(media?.gallery ?? []).slice().sort((a, b) => a.sortOrder - b.sortOrder)];
  const seen = new Set<string>();
  return images.filter((item): item is ProductMedia => {
    if (!item?.url || seen.has(item.id) || seen.has(item.url)) return false;
    seen.add(item.id); seen.add(item.url);
    return true;
  });
}

export function productThumbnail(product: Pick<CommerceProduct, 'media'>): ProductMedia | null {
  return productGallery(product)[0] ?? null;
}
