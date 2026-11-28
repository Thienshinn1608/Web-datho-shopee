import CommerceShell from '@/app/_components/commerce/CommerceShell';
import ProductDetail from '@/app/_components/commerce/ProductDetail';
import { redirect } from 'next/navigation';
import { getStore } from '@/lib/storage/runtime';
import { productDetailHref } from '@/lib/commerce/product-url';

export default async function ProductPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { id } = await params;
  // Keep old bookmarked ID addresses working while showing the public slug.
  if (/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)) {
    const product = await getStore().commerce.getProduct(id);
    if (product?.slug && product.slug !== id) {
      const query = new URLSearchParams();
      for (const [key, value] of Object.entries(await searchParams)) {
        for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) query.append(key, item);
      }
      redirect(productDetailHref(product) + (query.size ? '?' + query.toString() : ''));
    }
  }
  return <CommerceShell title="Chi tiết sản phẩm" description="Kiểm tra thông tin sản phẩm và chính sách trước khi thanh toán." headingMode="screen-reader" parentBreadcrumb={{ label: 'Tất cả sản phẩm', href: '/san-pham' }}><ProductDetail key={id} productId={id} /></CommerceShell>;
}
