'use client';

import { usePreferences } from '@/app/_components/layout/PreferencesProvider';
import { commerceText } from './commerce-text';

import Link from 'next/link';

import { useState, type CSSProperties } from 'react';
import { useRouter } from 'next/navigation';
import type { CommerceCart, CommerceProduct } from '@/lib/commerce/types';
import { productDetailHref } from '@/lib/commerce/product-url';
import { commerceApi, errorMessage, money, useCommerceData } from './client';
import ProductArtwork from './ProductArtwork';
import { productGallery } from './product-media';
import { productVariants, productVariantLabel } from './product-variants';
import { cartQuantityAfterAdd, productQuantityLimit } from './product-purchase-state';
import styles from './ProductDetail.module.css';

type DetailTab = 'description' | 'details' | 'guide' | 'warranty';
type IconName = 'bag' | 'shield' | 'check' | 'bolt' | 'info' | 'gift' | 'support' | 'arrow';
function Icon({ name }: { name: IconName }) {
  const paths = {
    bag: <><path d="M5 7h14l2 14H3L5 7Z" /><path d="M8 9V6a4 4 0 0 1 8 0v3" /></>,
    shield: <><path d="m12 2 8 4v6c0 5-8 10-8 10S4 17 4 12V6l8-4Z" /><path d="m8 12 3 3 5-6" /></>,
    check: <path d="m5 12 4 4L19 6" />,
    bolt: <path d="m13 2-9 12h7l-1 8 10-13h-7l1-7Z" />,
    info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v6M12 7h.01" /></>,
    gift: <><rect x="3" y="8" width="18" height="4" rx="1" /><path d="M5 12v9h14v-9M12 8v13" /><path d="M12 8H8a3 3 0 1 1 3-3l1 3Zm0 0h4a3 3 0 1 0-3-3l-1 3Z" /></>,
    support: <><path d="M4 14v-2a8 8 0 0 1 16 0v2M7 12H3v8h4v-8Zm10 0h4v8h-4v-8ZM17 20c0 2-3 2-5 2" /></>,
    arrow: <path d="M4 12h16M14 6l6 6-6 6" />,
  };
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

function fulfillmentLabel(product: CommerceProduct, t: (value: string) => string) { return t(product.fulfillment === 'instant' ? 'Tự động sau khi xác nhận thanh toán' : 'Nhân viên xử lý sau khi xác nhận thanh toán'); }
function warrantyLabel(product: CommerceProduct, t: (value: string) => string) { return product.warrantyDays > 0 ? commerceText(t, '{0} ngày kể từ khi bàn giao', product.warrantyDays) : t('Theo điều kiện trong mô tả sản phẩm'); }

export default function ProductDetail({ productId }: { productId: string }) {
  const { t, locale } = usePreferences();
  const router = useRouter();
  const { data, error, loading, refresh } = useCommerceData<{ product: CommerceProduct }>('/api/products/' + encodeURIComponent(productId)+'?locale='+encodeURIComponent(locale));
  const relatedResult = useCommerceData<{ products: CommerceProduct[] }>('/api/products?locale='+encodeURIComponent(locale));
  const [quantity, setQuantity] = useState(1);
  const [tab, setTab] = useState<DetailTab>('description');
  const [busy, setBusy] = useState<'add' | 'buy' | null>(null);
  const [message, setMessage] = useState('');
  const [actionError, setActionError] = useState('');
  const [selectedImageId, setSelectedImageId] = useState('');
  const [selectedVariantId, setSelectedVariantId] = useState('');
  const initialProduct = data?.product;
  const variants = initialProduct ? productVariants(initialProduct, relatedResult.data?.products ?? []) : [];
  const product = variants.find(variant => variant.id === selectedVariantId) ?? initialProduct;
  // Terms without their own images inherit the gallery of the same product group.
  const galleryProduct = product && productGallery(product).length ? product : variants.find(variant => productGallery(variant).length) ?? product;
  const gallery = galleryProduct ? productGallery(galleryProduct) : [];
  const selectedImage = gallery.find(image => image.id === selectedImageId) ?? gallery[0] ?? null;
  const selectedImageIndex = Math.max(0, gallery.findIndex(image => image.id === selectedImage?.id));
  const thumbnailStart = Math.min(Math.max(0, selectedImageIndex - 1), Math.max(0, gallery.length - 2));
  const thumbnails = gallery.slice(thumbnailStart, thumbnailStart + 2);
  const maximum = product ? productQuantityLimit(product) : 0;
  const selectedQuantity = Math.min(quantity, maximum || 1);
  const related = (relatedResult.data?.products ?? []).filter(item => item.id !== product?.id && item.active && item.kind === product?.kind).slice(0, 4);
  const tabs: { id: DetailTab; label: string }[] = [
    { id: 'description', label: t("Mô tả chi tiết") }, { id: 'details', label: t("Thông tin gói") },
    { id: 'guide', label: t("Hướng dẫn sử dụng") }, { id: 'warranty', label: t("Chính sách bảo hành") },
  ];

  function selectVariant(id: string) {
    if (busy) return;
    setSelectedVariantId(id);
    setMessage('');
    setActionError('');
  }

  async function purchase(action: 'add' | 'buy') {
    if (busy || !product || !maximum) return;
    setBusy(action); setMessage(''); setActionError('');
    try {
      const { cart } = await commerceApi<{ cart: CommerceCart }>('/api/cart');
      const existing = cart.items.find(item => item.productId === product.id)?.quantity ?? 0;
      const nextQuantity = cartQuantityAfterAdd(product, selectedQuantity, existing);
      await commerceApi('/api/cart', { method: 'PUT', body: JSON.stringify({ productId: product.id, quantity: nextQuantity }) });
      if (action === 'buy') router.push('/gio-hang?productId=' + encodeURIComponent(product.id));
      else setMessage(t("Đã cập nhật giỏ hàng: ") + nextQuantity + t(" × ") + product.name + '.');
    } catch (cause) { setActionError(errorMessage(cause)); } finally { setBusy(null); }
  }

  if (loading && !product) return <section className={styles.loading} role="status" aria-label={t("Đang tải sản phẩm")}><div /><div /><span>{t("Đang tải thông tin sản phẩm…")}</span></section>;
  if (error) return <section className={styles.error} role="alert"><Icon name="info" /><div><h2>{t("Chưa thể tải sản phẩm")}</h2><p>{t(error)}</p><button type="button" onClick={() => void refresh()}>{t("Thử lại")}</button></div></section>;
  if (!product || !product.active) return <section className={styles.empty}><Icon name="bag" /><h2>{t("Sản phẩm hiện không mở bán")}</h2><p>{t("Sản phẩm có thể đã ngừng bán hoặc không còn tồn tại.")}</p><Link href="/san-pham">{t("Khám phá danh mục sản phẩm")}{' '}<Icon name="arrow" /></Link></section>;

  return <div className={styles.root}>
    <div className={styles.topGrid}>
      <section className={styles.media} aria-label={t("Hình ảnh sản phẩm")}>
        <div className={styles.artwork}><ProductArtwork product={product} image={selectedImage} fit="contain" /><span className={styles.kindBadge}>{product.categoryName || t('Tài khoản')}</span>{gallery.length > 1 && <div className={styles.galleryNavigation}><button type="button" aria-label={t("Ảnh trước")} onClick={() => setSelectedImageId(gallery[(gallery.findIndex(image => image.id === selectedImage?.id) - 1 + gallery.length) % gallery.length].id)}>‹</button><button type="button" aria-label={t("Ảnh tiếp theo")} onClick={() => setSelectedImageId(gallery[(gallery.findIndex(image => image.id === selectedImage?.id) + 1) % gallery.length].id)}>›</button></div>}</div>
        {thumbnails.length > 0 && <div className={styles.thumbnails}>
          {thumbnails.map((image, index) => <button key={image.id} type="button" className={styles.thumbnail} aria-label={t('Ảnh sản phẩm {0}').replace('{0}', String(thumbnailStart + index + 1))} aria-pressed={image.id === selectedImage?.id} onClick={() => setSelectedImageId(image.id)}><ProductArtwork product={product} image={image} fit="contain" /></button>)}
        </div>}
        {!gallery.length && <p className={styles.artCaption}><Icon name="info" /> {t("Cửa hàng chưa bổ sung hình ảnh cho sản phẩm này.")}</p>}
      </section>

      <section className={styles.summary} aria-labelledby="product-name">
        <div className={styles.productTitle}><span className={styles.productIcon}><Icon name="bag" /></span><div><span className={styles.eyebrow}>{product.categoryName || t('Tài khoản')}</span><h2 id="product-name">{product.name}</h2></div></div>
        <p className={styles.description}>{product.description}</p>
        <div className={styles.stockRow}><span className={maximum > 0 ? styles.inStock : styles.outOfStock}><i />{maximum > 0 ? t("Còn ") + product.availableCount + t(" sản phẩm") : t("Tạm hết hàng")}</span><span>{product.fulfillment === 'instant' ? t("Giao tự động") : t("Giao qua nhân viên")}</span></div>
        <p className={styles.price} aria-live="polite" aria-atomic="true">{money(product.price, locale)}<small>/ {product.kind === 'subscription' ? product.durationDays + t(" ngày") : t("sản phẩm")}</small></p>
        <div className={styles.package}>
          <span id="product-plan-label">{t("Gói sử dụng")}</span>
          <div className={styles.variantOptions} role="group" aria-labelledby="product-plan-label">
            {variants.map(variant => <button key={variant.id} type="button" aria-pressed={variant.id === product.id} disabled={Boolean(busy)} className={variant.id === product.id ? styles.selectedVariant : ''} onClick={() => selectVariant(variant.id)}>
              <span className={styles.variantRadio} aria-hidden="true">{variant.id === product.id && <Icon name="check" />}</span>
              <span><strong>{productVariantLabel(variant, t)}</strong><small>{money(variant.price, locale)}</small><span className={styles.variantStock}>{productQuantityLimit(variant) > 0 ? t('Còn hàng') : t('Tạm hết hàng')}</span></span>
            </button>)}
          </div>
          {relatedResult.loading && <p className={styles.variantState} role="status">{t("Đang tải…")}</p>}
          {relatedResult.error && <p className={styles.variantState} role="alert">{t(relatedResult.error)}{' '}<button type="button" disabled={relatedResult.loading} onClick={() => void relatedResult.refresh()}>{t("Thử lại")}</button></p>}
        </div>
        <div className={styles.quantityRow}><label htmlFor="product-quantity">{t("Số lượng")}</label><div className={styles.stepper}><button type="button" aria-label={t("Giảm số lượng")} disabled={Boolean(busy) || selectedQuantity <= 1 || !maximum} onClick={() => setQuantity(Math.max(1, selectedQuantity - 1))}>−</button><input id="product-quantity" type="number" inputMode="numeric" min={1} max={maximum || 1} value={selectedQuantity} disabled={Boolean(busy) || !maximum || product.kind === 'subscription'} onChange={event => { const value = Number(event.target.value); if (Number.isInteger(value)) setQuantity(Math.min(maximum, Math.max(1, value))); }} /><button type="button" aria-label={t("Tăng số lượng")} disabled={Boolean(busy) || selectedQuantity >= maximum} onClick={() => setQuantity(Math.min(maximum, selectedQuantity + 1))}>+</button></div><div className={styles.total}><span>{t("Tạm tính")}</span><strong>{money(product.price * selectedQuantity, locale)}</strong></div></div>
        {product.kind === 'subscription' && <p className={styles.quantityHelp}>{t("Mỗi gói tài khoản có thời hạn được đặt với số lượng 1.")}</p>}
        <div className={styles.actions}><button type="button" className={styles.addButton} data-ui-press disabled={Boolean(busy) || !maximum} onClick={() => void purchase('add')}><Icon name="bag" />{busy === 'add' ? t("Đang thêm…") : t("Thêm vào giỏ hàng")}</button><button type="button" className={styles.buyButton} data-ui-press disabled={Boolean(busy) || !maximum} onClick={() => void purchase('buy')}><Icon name="bolt" />{busy === 'buy' ? t("Đang chuyển…") : t("Mua ngay")}</button></div>
        <p className={styles.checkoutNote}>{t("Kiểm tra sản phẩm và xác nhận điều khoản trong giỏ trước khi tạo đơn. Giá và tồn kho được máy chủ kiểm tra lại.")}</p>
        {message && <p className={styles.notice} role="status">{t(message)} <Link href="/gio-hang">{t("Xem giỏ hàng →")}</Link></p>}
        {actionError && <p className={styles.actionError} role="alert">{t(actionError)} <Link href="/gio-hang">{t("Kiểm tra giỏ hàng")}</Link></p>}
      </section>

      <aside className={styles.purchaseAside} aria-label={t("Thông tin mua hàng")}>
        <section className={styles.infoCard}><h2><Icon name="shield" />{t("Thông tin khi mua tại ThienStore")}</h2><ul><li><Icon name="check" />{t("Giá")}{' '}{money(product.price, locale)} {t("được kiểm tra khi tạo đơn.")}</li><li><Icon name="check" />{t(fulfillmentLabel(product, t))}.</li><li><Icon name="check" />{t("Bảo hành:")}{' '}{t(warrantyLabel(product, t))}.</li><li><Icon name="check" />{t("Thông tin bàn giao chỉ hiển thị cho tài khoản mua.")}</li></ul></section>
        <section className={styles.deliveryCard} aria-labelledby="product-delivery-title">
          <h2 id="product-delivery-title"><Icon name="bolt" />{t("Quy trình bàn giao")}</h2>
          <ol className={styles.deliveryTimeline}>
            <li><span aria-hidden="true">1</span><p>{t("Xác nhận thanh toán.")}</p></li>
            <li><span aria-hidden="true">2</span><p>{t(product.fulfillment === 'manual' ? "Nhân viên kiểm tra và chuẩn bị tài khoản." : "Hệ thống chuẩn bị thông tin tài khoản.")}</p></li>
            <li><span aria-hidden="true">3</span><p>{t("Bàn giao và khách kiểm tra thông tin.")}</p></li>
          </ol>
          <p className={styles.deliveryWarranty}><Icon name="shield" /><span>{product.warrantyDays > 0 ? commerceText(t, 'Bảo hành {0} ngày', product.warrantyDays) : t('Theo điều kiện trong mô tả sản phẩm')}</span></p>
        </section>
      </aside>
    </div>

    <div className={styles.informationGrid}>
      <section className={styles.information} aria-label={t("Thông tin chi tiết sản phẩm")}>
        <div className={styles.tabs} role="tablist" aria-label={t("Nội dung sản phẩm")}>{tabs.map((item, index) => <button key={item.id} id={'product-tab-' + item.id} type="button" role="tab" tabIndex={tab === item.id ? 0 : -1} aria-selected={tab === item.id} aria-controls={'product-panel-' + item.id} className={tab === item.id ? styles.activeTab : ''} onClick={() => setTab(item.id)} onKeyDown={event => {
          const offset = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
          if (!offset && event.key !== 'Home' && event.key !== 'End') return;
          event.preventDefault();
          const nextIndex = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + offset + tabs.length) % tabs.length;
          setTab(tabs[nextIndex].id);
          document.getElementById('product-tab-' + tabs[nextIndex].id)?.focus();
        }}>{item.label}</button>)}</div>
        <div className={styles.tabPanel} key={tab} id={'product-panel-' + tab} role="tabpanel" aria-labelledby={'product-tab-' + tab} tabIndex={0}>
          {tab === 'description' && <><h2><Icon name="info" />{t("Mô tả chi tiết")}</h2><p className={styles.fullDescription}>{product.description || t("Cửa hàng chưa bổ sung mô tả chi tiết cho sản phẩm này.")}</p>{product.media?.coverImage && <div className={styles.coverImage}><ProductArtwork product={product} image={product.media.coverImage} fit="contain" /></div>}<div className={styles.factPills}><span>{product.kind === 'subscription' ? t('Thời hạn') + ' ' + product.durationDays + t(' ngày') : t('Tài khoản')}</span><span>{product.fulfillment === 'instant' ? t("Giao tự động sau thanh toán") : t("Nhân viên xử lý sau thanh toán")}</span>{product.warrantyDays > 0 && <span>{t("Bảo hành")}{' '}{product.warrantyDays} {t("ngày")}</span>}</div></>}
          {tab === 'details' && <><h2><Icon name="info" />{t("Thông tin gói")}</h2><dl className={styles.facts}><div><dt>{t("Tên sản phẩm")}</dt><dd>{product.name}</dd></div><div><dt>{t("Đơn giá")}</dt><dd>{money(product.price, locale)}</dd></div>{product.kind === 'subscription' && <div><dt>{t("Thời hạn")}</dt><dd>{product.durationDays} {t("ngày từ khi bàn giao")}</dd></div>}<div><dt>{t("Hình thức giao")}</dt><dd>{t(fulfillmentLabel(product, t))}</dd></div><div><dt>{t("Bảo hành")}</dt><dd>{t(warrantyLabel(product, t))}</dd></div></dl></>}
          {tab === 'guide' && <><h2><Icon name="info" />{t("Hướng dẫn nhận và sử dụng")}</h2><ol className={styles.guide}><li>{t("Chọn số lượng và kiểm tra sản phẩm trong giỏ hàng.")}</li><li>{t("Đọc điều khoản, tạo đơn và thanh toán theo hướng dẫn tại chi tiết đơn.")}</li><li>{product.fulfillment === 'instant' ? t("Sau khi thanh toán được xác nhận, mở chi tiết đơn để xem nội dung được bàn giao.") : t("Theo dõi chi tiết đơn để nhận cập nhật và nội dung bàn giao từ nhân viên.")}</li><li>{t("Đọc hướng dẫn đi kèm và giữ bí mật thông tin truy cập. Gửi yêu cầu trong chi tiết đơn khi cần hỗ trợ.")}</li></ol><Link className={styles.textLink} href="/don-hang">{t("Theo dõi đơn hàng →")}</Link></>}
          {tab === 'warranty' && <><h2><Icon name="shield" />{t("Bảo hành sản phẩm")}</h2><p>{t("Thời hạn:")}{' '}<strong>{t(warrantyLabel(product, t))}.</strong></p><p>{t("Khi gặp lỗi, mở chi tiết đơn để gửi yêu cầu kèm mô tả cụ thể. Hệ thống kiểm tra thời hạn, trạng thái bàn giao và điều kiện áp dụng trước khi tiếp nhận.")}</p><p>{t("Yêu cầu được nhân viên xem xét theo chính sách; việc gửi yêu cầu không tự động tạo khoản hoàn tiền.")}</p><Link className={styles.textLink} href="/chinh-sach">{t("Đọc chính sách bảo hành và hoàn tiền →")}</Link></>}
        </div>
      </section>
      <aside className={styles.helpCard}>
        <Icon name="support" />
        <div className={styles.helpCopy}><h2>{t("Cần hỗ trợ trước khi mua?")}</h2><p>{t("Kiểm tra điều kiện sử dụng, cách bàn giao và thời hạn bảo hành trước khi xác nhận.")}</p></div>
        <div className={styles.helpLinks}><Link href="/chinh-sach">{t("Hướng dẫn & chính sách")}{' '}<Icon name="arrow" /></Link><Link href="/ho-tro">{t("Yêu cầu hỗ trợ")}{' '}<Icon name="arrow" /></Link></div>
      </aside>
    </div>

    <section className={styles.related} aria-labelledby="related-products-title"><div className={styles.relatedHeading}><h2 id="related-products-title"><Icon name="gift" />{t("Sản phẩm liên quan")}</h2><Link href="/san-pham">{t("Xem tất cả →")}</Link></div>
      {relatedResult.loading && <p className={styles.relatedState} role="status">{t("Đang tải sản phẩm liên quan…")}</p>}
      {relatedResult.error && <p className={styles.relatedState}>{t("Chưa tải được sản phẩm liên quan.")}{' '}<button type="button" onClick={() => void relatedResult.refresh()}>{t("Thử lại")}</button></p>}
      {!relatedResult.loading && !relatedResult.error && related.length === 0 && <p className={styles.relatedState}>{t("Chưa có sản phẩm cùng nhóm đang mở bán.")}{' '}<Link href="/san-pham">{t("Xem danh mục sản phẩm")}</Link></p>}
      {related.length > 0 && <div className={styles.relatedGrid} style={{ '--related-count': related.length } as CSSProperties}>{related.map(item => <Link className={styles.relatedCard} key={item.id} href={productDetailHref(item)}><span className={styles.relatedArt}><ProductArtwork product={item} /></span><span className={styles.relatedCopy}><strong title={item.name}>{item.name}</strong><small>{item.kind === 'subscription' ? item.durationDays + t(" ngày") : t("Tài khoản")} · {item.availableCount > 0 ? t("Còn hàng") : t("Tạm hết hàng")}</small><b>{money(item.price, locale)}</b></span><span className={styles.relatedArrow}><Icon name="arrow" /></span></Link>)}</div>}
    </section>
  </div>;
}
