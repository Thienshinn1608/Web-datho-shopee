'use client';

import { usePreferences } from '@/app/_components/layout/PreferencesProvider';
import { commerceText } from '@/app/_components/commerce/commerce-text';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import type { CommerceCart, CommerceProduct } from '@/lib/commerce/types';
import { productDetailHref } from '@/lib/commerce/product-url';
import { commerceApi, errorMessage, money, useCommerceData } from './client';
import ProductArtwork from './ProductArtwork';
import { cartQuantityAfterAdd } from './product-purchase-state';
import { catalogPage, filterCatalogProducts, type CatalogSort } from './ProductCatalog.state';
import styles from './ProductCatalog.module.css';
import commerceStyles from './CommerceShell.module.css';

type ViewMode = 'grid' | 'list';

export default function ProductCatalog({ initialSearchQuery = '', initialCategory = '' }: { initialSearchQuery?: string; initialCategory?: string }) {
  const { t, locale } = usePreferences();
  const { data, error, loading, refresh } = useCommerceData<{ products: CommerceProduct[] }>('/api/products?locale='+encodeURIComponent(locale));
  const [search, setSearch] = useState(initialSearchQuery);
  const [categoryId, setCategoryId] = useState(initialCategory);
  const [sort, setSort] = useState<CatalogSort>('popular');
  const [view, setView] = useState<ViewMode>('grid');
  const [requestedPage, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(12);
  const [requestedMinPrice, setMinPrice] = useState(0);
  const [requestedMaxPrice, setMaxPrice] = useState<number | null>(null);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const allProducts = useMemo(() => (data?.products ?? []).filter(product => product.active), [data]);
  const categories = useMemo(() => [...new Map(allProducts.filter(product => product.categoryId && product.categoryName).map(product => [product.categoryId!, { id: product.categoryId!, name: product.categoryName! }])).values()], [allProducts]);
  const priceCeiling = Math.max(0, ...allProducts.map(product => product.price));

  const minPrice = Math.min(requestedMinPrice, priceCeiling);
  const maxPrice = requestedMaxPrice === null ? null : Math.max(minPrice, Math.min(requestedMaxPrice, priceCeiling));

  const products = useMemo(() => filterCatalogProducts(allProducts, { search, kind: '', categoryId, minPrice, maxPrice: maxPrice ?? priceCeiling, sort }), [allProducts, categoryId, maxPrice, minPrice, priceCeiling, search, sort]);
  const page = catalogPage(products, requestedPage, pageSize);
  const hasFilters = Boolean(categoryId || search.trim() || minPrice > 0 || (maxPrice !== null && maxPrice < priceCeiling));

  function selectCategory(value: string) {
    setCategoryId(value); setPage(1);
    const url = new URL(window.location.href);
    if (value) url.searchParams.set('category', value); else url.searchParams.delete('category');
    window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  }

  async function add(product: CommerceProduct) {
    if (busy) return;
    setBusy(product.id); setMessage('');
    try {
      const { cart } = await commerceApi<{ cart: CommerceCart }>('/api/cart');
      const quantity = cartQuantityAfterAdd(product, 1, cart.items.find(item => item.productId === product.id)?.quantity ?? 0);
      await commerceApi('/api/cart', { method: 'PUT', body: JSON.stringify({ productId: product.id, quantity }) });
      setMessage(commerceText(t, "Đã thêm {0} vào giỏ hàng.", product.name));
    } catch (cause) { setMessage(errorMessage(cause)); } finally { setBusy(''); }
  }

  function resetFilters() { setSearch(''); setMinPrice(0); setMaxPrice(null); selectCategory(''); }

  return (
    <div className={styles.catalogPage}>
      <nav className={commerceStyles.breadcrumb} aria-label={t("Điều hướng vị trí")}><Link href="/">{t("Trang chủ")}</Link><span aria-hidden="true">›</span><span aria-current="page">{t("Mua tài khoản")}</span></nav>
      <section className={styles.hero} aria-labelledby="products-hero-title">
        <div className={styles.heroGlow} aria-hidden="true" />
        <div className={styles.heroInner}>
          <div className={styles.heroCopy}>
            <span className={styles.heroEyebrow}><span aria-hidden="true">✦</span> {t("Cửa hàng tài khoản")}</span>
            <h1 id="products-hero-title">{t("Mua tài khoản")}{' '}<em>{t("theo nhu cầu")}</em></h1>
            <p>{t("Chọn tài khoản, gói sử dụng và thời hạn phù hợp từ danh mục đang mở bán.")}</p>
            <div className={styles.benefits} aria-label={t("Thông tin mua hàng")}>
              <span><b aria-hidden="true">✓</b> {t("Giá niêm yết rõ ràng")}</span>
              <span><b aria-hidden="true">↗</b> {t("Tồn kho cập nhật")}</span>
              <span><b aria-hidden="true">⌁</b> {t("Cách giao theo sản phẩm")}</span>
            </div>
          </div>
          <div className={styles.heroArt} aria-hidden="true">
            <span className={styles.heroRing} />
            <span className={`${styles.floatTile} ${styles.floatTilePlay}`}><i /></span>
            <span className={`${styles.floatTile} ${styles.floatTileCloud}`}>✳</span>
            <span className={`${styles.floatTile} ${styles.floatTileStar}`}>✦</span>
            <span className={styles.heroBag}><i className={styles.bagHandle} /><b>{t("S")}</b></span>
            <span className={`${styles.floatTile} ${styles.floatTileNote}`}>{t("N")}</span>
          </div>
        </div>
      </section>

      <div className={styles.catalogLayout}>
        <aside className={styles.filters} aria-label={t("Bộ lọc sản phẩm")}>
          <section className={styles.filterCard}>
            <h2>{t("Danh mục sản phẩm")}</h2>
            <div className={styles.categoryList} role="group" aria-label={t("Lọc theo danh mục")}>
              <button type="button" className={!categoryId ? styles.categoryActive : ''} aria-pressed={!categoryId} onClick={() => selectCategory('')}><span aria-hidden="true">▦</span><span>{t("Tất cả tài khoản")}</span><small>{allProducts.length}</small></button>
              {categories.map(category => <button key={category.id} type="button" className={categoryId === category.id ? styles.categoryActive : ''} aria-pressed={categoryId === category.id} onClick={() => selectCategory(categoryId === category.id ? '' : category.id)}><span aria-hidden="true">◇</span><span>{category.name}</span><small>{allProducts.filter(product => product.categoryId === category.id).length}</small></button>)}
            </div>
          </section>
          <section className={styles.filterCard}>
            <div className={styles.filterHeading}><h2>{t("Khoảng giá")}</h2><button type="button" onClick={() => { setMinPrice(0); setMaxPrice(null); setPage(1); }}>{t("Đặt lại")}</button></div>
            <div className={styles.priceInputs}>
              <label>{t("Từ")}<input aria-label={t("Giá thấp nhất")} type="number" min={0} max={priceCeiling} step={1000} value={minPrice} onChange={event => { setMinPrice(Math.max(0, Math.min(Number(event.target.value) || 0, maxPrice ?? priceCeiling))); setPage(1); }} /></label>
              <span aria-hidden="true">—</span>
              <label>{t("Đến")}<input aria-label={t("Giá cao nhất")} type="number" min={minPrice} max={priceCeiling} step={1000} value={maxPrice ?? priceCeiling} onChange={event => { setMaxPrice(Math.max(minPrice, Math.min(Number(event.target.value) || 0, priceCeiling))); setPage(1); }} /></label>
            </div>
            <div className={styles.priceRangeLabels}><span>{money(minPrice, locale)}</span><span>{money(maxPrice ?? priceCeiling, locale)}</span></div>
          </section>
        </aside>

        <section className={styles.results} aria-labelledby="catalog-heading">
          <div className={styles.resultsHeading}>
            <div><h2 id="catalog-heading">{categories.find(category => category.id === categoryId)?.name || t("Tất cả tài khoản")}</h2><p role="status" aria-live="polite">{loading ? t("Đang tải danh mục…") : products.length ? commerceText(t, "Hiển thị {0}–{1} trong {2} sản phẩm", page.from, page.to, products.length) : t("Không có sản phẩm phù hợp")}</p></div>
            <div className={styles.toolbar}>
              <label className={styles.searchBox}><span className={styles.srOnly}>{t("Tìm sản phẩm")}</span><span aria-hidden="true">⌕</span><input type="search" maxLength={200} value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} placeholder={t("Tìm sản phẩm…")} /></label>
              <label className={styles.sortBox}><span aria-hidden="true">↕</span><span className={styles.srOnly}>{t("Sắp xếp sản phẩm")}</span><select value={sort} onChange={event => { setSort(event.target.value as CatalogSort); setPage(1); }}><option value="popular">{t("Phổ biến")}</option><option value="price-asc">{t("Giá thấp đến cao")}</option><option value="price-desc">{t("Giá cao đến thấp")}</option><option value="newest">{t("Mới nhất")}</option></select></label>
              <div className={styles.viewSwitch} role="group" aria-label={t("Kiểu hiển thị")}>
                <button type="button" className={view === 'grid' ? styles.viewActive : ''} aria-label={t("Hiển thị dạng lưới")} aria-pressed={view === 'grid'} onClick={() => setView('grid')}><span className={styles.gridGlyph} aria-hidden="true" /></button>
                <button type="button" className={view === 'list' ? styles.viewActive : ''} aria-label={t("Hiển thị dạng danh sách")} aria-pressed={view === 'list'} onClick={() => setView('list')}><span className={styles.listGlyph} aria-hidden="true" /></button>
              </div>
            </div>
          </div>

          {hasFilters && <div className={styles.activeFilters}><span>{t("Đang lọc")}{' '}{products.length} {t("sản phẩm")}</span><button type="button" onClick={resetFilters}>{t("Xóa bộ lọc")}</button></div>}
          {message && <p className={styles.notice} role="status">{t(message)} <Link href="/gio-hang">{t("Xem giỏ hàng")}</Link></p>}
          {error && <div className={styles.error} role="alert">{t(error)}<button type="button" onClick={() => void refresh()}>{t("Thử tải lại")}</button></div>}
          {loading && <div className={styles.loading} role="status">{t("Đang tải sản phẩm…")}</div>}
          {!loading && !error && products.length > 0 && (
            <div className={`${styles.productGrid} ${view === 'list' ? styles.listView : ''}`}>
              {page.items.map(product => (
                <article className={styles.productCard} key={product.id} data-ui-card="interactive">
                  <Link className={styles.productLink} href={productDetailHref(product)} aria-label={t("Xem") + ' ' + product.name}>
                    <ProductArtwork product={product} />
                    <span className={styles.productBody}>
                      <span className={styles.productTitle}>{product.name}</span>
                      <span className={styles.productDescription}>{product.description}</span>
                      <span className={styles.productFacts}>
                        <span>{product.kind === 'subscription' ? commerceText(t, "Thời hạn {0} ngày", product.durationDays) : product.fulfillment === 'instant' ? t("Giao tự động sau thanh toán") : t("Nhân viên xử lý sau thanh toán")}</span>
                        <span>{product.warrantyDays > 0 ? commerceText(t, "Bảo hành {0} ngày", product.warrantyDays) : t("Theo mô tả sản phẩm")}</span>
                      </span>
                    </span>
                  </Link>
                  <div className={styles.productFooter}>
                    <div><strong className={styles.price}>{money(product.price, locale)}</strong><span className={`${styles.stock} ${product.availableCount < 1 ? styles.outOfStock : ''}`}>{product.availableCount > 0 ? commerceText(t, "Còn {0}", product.availableCount) : t("Tạm hết hàng")}</span></div>
                    <button type="button" className={styles.buyButton} data-ui-press disabled={Boolean(busy) || product.availableCount < 1} onClick={() => void add(product)}>{busy === product.id ? t("Đang thêm…") : t("Thêm vào giỏ")}</button>
                  </div>
                </article>
              ))}
            </div>
          )}
          {!loading && !error && products.length > 0 && <nav className={styles.pagination} aria-label={t("Phân trang sản phẩm")}><label>{t("Hiển thị")}<select aria-label={t("Số sản phẩm mỗi trang")} value={pageSize} onChange={event => { setPageSize(Number(event.target.value)); setPage(1); }}><option value={12}>{t("12 / trang")}</option><option value={24}>{t("24 / trang")}</option></select></label><div><button type="button" disabled={page.page <= 1} onClick={() => setPage(page.page - 1)}>{t("Trước")}</button><span aria-live="polite">{t("Trang")}{' '}<strong>{page.page}</strong> / {page.pageCount}</span><button type="button" disabled={page.page >= page.pageCount} onClick={() => setPage(page.page + 1)}>{t("Sau")}</button></div></nav>}
          {!loading && !error && products.length === 0 && (
            <div className={styles.empty} role="status">
              <span className={styles.emptyIcon} aria-hidden="true">⌕</span>
              <h3>{allProducts.length === 0 ? t("Danh mục đang được cập nhật") : t("Chưa tìm thấy sản phẩm phù hợp")}</h3>
              <p>{allProducts.length === 0 ? t("Sản phẩm được hiển thị khi đã được phép mở bán và có thông tin tồn kho.") : t("Thử thay đổi danh mục, khoảng giá hoặc từ khóa tìm kiếm.")}</p>
              {hasFilters && <button type="button" onClick={resetFilters}>{t("Xóa bộ lọc")}</button>}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
