import type { CommerceProduct } from '@/lib/commerce/types';

export type CatalogKind = '' | CommerceProduct['kind'];
export type CatalogSort = 'popular' | 'price-asc' | 'price-desc' | 'newest';

export function normalizeProductSearch(value: string) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLocaleLowerCase('vi-VN').trim().replace(/\s+/g, ' ');
}

export function filterCatalogProducts(products: readonly CommerceProduct[], filters: { search: string; kind: CatalogKind; categoryId?: string; minPrice: number; maxPrice: number; sort: CatalogSort }) {
  const terms = normalizeProductSearch(filters.search).split(' ').filter(Boolean);
  return products.filter(product => {
    const text = normalizeProductSearch(product.name + ' ' + product.description);
    return product.active && (!filters.kind || product.kind === filters.kind)
      && (!filters.categoryId || product.categoryId === filters.categoryId)
      && product.price >= filters.minPrice && product.price <= filters.maxPrice
      && terms.every(term => text.includes(term));
  }).sort((a, b) => {
    if (filters.sort === 'price-asc') return a.price - b.price || a.name.localeCompare(b.name, 'vi');
    if (filters.sort === 'price-desc') return b.price - a.price || a.name.localeCompare(b.name, 'vi');
    if (filters.sort === 'newest') return b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id);
    return b.soldCount - a.soldCount || b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id);
  });
}

export function catalogPage<T>(products: readonly T[], requestedPage: number, pageSize = 12) {
  const size = Number.isSafeInteger(pageSize) && pageSize > 0 ? Math.min(pageSize, 100) : 12;
  const pageCount = Math.max(1, Math.ceil(products.length / size));
  const page = Math.min(pageCount, Math.max(1, Number.isSafeInteger(requestedPage) ? requestedPage : 1));
  const start = (page - 1) * size;
  return { items: products.slice(start, start + size), page, pageCount, from: products.length ? start + 1 : 0, to: Math.min(start + size, products.length) };
}
