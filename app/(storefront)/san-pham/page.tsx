import {localizeMetadata} from '@/lib/i18n/server';
import ProductCatalog from '@/app/_components/commerce/ProductCatalog';

export async function generateMetadata() {
  return localizeMetadata({
  title: 'Mua tài khoản | ThienStore',
  description: 'Xem danh mục tài khoản, giá và thời hạn đang mở bán tại ThienStore.',
});
}

export default async function ProductsPage({ searchParams }: { searchParams: Promise<{ q?: string | string[]; category?: string | string[] }> }) {
  const query = await searchParams;
  const initialQuery = Array.isArray(query.q) ? query.q[0] || '' : query.q || '';
  const initialCategory = Array.isArray(query.category) ? query.category[0] || '' : query.category || '';
  return (
    <main className="product-storefront">
      <ProductCatalog key={initialQuery + ':' + initialCategory} initialSearchQuery={initialQuery} initialCategory={initialCategory} />
    </main>
  );
}
