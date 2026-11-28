'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import type { CommerceProduct } from '@/lib/commerce/types';
import { productDetailHref } from '@/lib/commerce/product-url';
import { usePreferences } from '@/app/_components/layout/PreferencesProvider';
import ProductArtwork from './ProductArtwork';
import HomeCartAction from './HomeCartAction';
import { productVariantLabel } from './product-variants';
import styles from '@/app/(storefront)/page.module.css';

type CategoryItem = { id: string; name: string };

export default function HomeFeaturedShowcase({
  products,
  categories,
  catalogRejected,
}: {
  products: CommerceProduct[];
  categories: CategoryItem[];
  catalogRejected: boolean;
}) {
  const { locale, t } = usePreferences();
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const money = (amount: number) =>
    new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'vi-VN', {
      style: 'currency',
      currency: 'VND',
      maximumFractionDigits: 0,
    }).format(amount);

  const tabs = useMemo(() => {
    const activeCats = categories.filter(cat => products.some(p => p.categoryId === cat.id));
    return [{ id: 'all', name: t('Tất cả'), count: products.length }, ...activeCats.map(cat => ({ id: cat.id, name: cat.name, count: products.filter(p => p.categoryId === cat.id).length }))];
  }, [categories, products, t]);

  const visibleProducts = useMemo(() => {
    const filtered = selectedCategory === 'all' ? products : products.filter(p => p.categoryId === selectedCategory);
    return filtered.slice(0, selectedCategory === 'all' && filtered.length >= 5 ? 5 : 6);
  }, [products, selectedCategory]);

  if (!products.length) {
    return (
      <div className={styles.empty}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="m12 3 10 5-10 5L2 8l10-5Zm-9 9 9 5 9-5M3 17l9 5 9-5" />
        </svg>
        <div>
          <h3>{t(catalogRejected ? 'Chưa tải được danh mục tài khoản' : 'Chưa có tài khoản được đăng bán')}</h3>
          <p>{t(catalogRejected ? 'Bạn có thể mở danh mục để thử lại.' : 'Các tài khoản được cửa hàng đăng sẽ xuất hiện tại đây.')}</p>
        </div>
        <Link href="/san-pham">{t('Mở danh mục tài khoản')} →</Link>
      </div>
    );
  }

  return (
    <div className={styles.showcaseWrap}>
      {tabs.length > 1 && (
        <div className={styles.filterTabs} role="tablist" aria-label={t('Lọc tài khoản theo danh mục')}>
          {tabs.map(tab => {
            const active = selectedCategory === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={styles.filterTab + (active ? ' ' + styles.filterTabActive : '')}
                onClick={() => setSelectedCategory(tab.id)}
              >
                <span>{tab.name}</span>
                <span className={styles.filterCount}>{tab.count}</span>
              </button>
            );
          })}
        </div>
      )}
      <div className={styles.bentoGrid}>
        {visibleProducts.map((product, index) => {
          const duration = product.durationDays > 0 ? t('{0} ngày').replace('{0}', String(product.durationDays)) : '';
          const variant = product.variantLabel?.trim() ? productVariantLabel(product, t) : '';
          const metadata = variant === duration ? variant : [variant, duration].filter(Boolean).join(' · ');
          const href = productDetailHref(product);
          const isFeaturedLead = selectedCategory === 'all' && index === 0 && visibleProducts.length >= 4;
          const available = product.salesReviewStatus !== 'unverified' && product.availableCount > 0;
          return (
            <article
              key={product.id}
              className={styles.stageCard + (isFeaturedLead ? ' ' + styles.stageCardLead : '')}
              data-ui-card="interactive"
            >
              <Link href={href} className={styles.stageMedia} tabIndex={-1} aria-hidden="true">
                <ProductArtwork product={product} fit="contain" />
                <span className={styles.stockBadge + (available ? ' ' + styles.stockBadgeIn : '')}>
                  <span className={styles.stockDot} aria-hidden="true" />
                  {product.salesReviewStatus === 'unverified' ? t('Xem thông tin') : available ? t('Còn hàng') : t('Tạm hết')}
                </span>
              </Link>
              <div className={styles.stageBody}>
                <div className={styles.stageMeta}>
                  {metadata && <span className={styles.stageDuration}>{metadata}</span>}
                  <h3><Link href={href}>{product.name}</Link></h3>
                  {isFeaturedLead && product.description && <p className={styles.stageExcerpt}>{product.description}</p>}
                </div>
                <div className={styles.stageFooter}>
                  <div className={styles.stagePrice}>
                    <small>{t('Giá gói')}</small>
                    <strong>{money(product.price)}</strong>
                  </div>
                  <div className={styles.stageActions}>
                    <HomeCartAction
                      product={{
                        id: product.id,
                        name: product.name,
                        active: product.active,
                        kind: product.kind,
                        availableCount: product.availableCount,
                        salesReviewStatus: product.salesReviewStatus,
                      }}
                      className={styles.productAction}
                    />
                  </div>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
