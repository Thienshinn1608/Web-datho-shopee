'use client';

import { usePreferences } from '@/app/_components/layout/PreferencesProvider';
import { commerceText } from '@/app/_components/commerce/commerce-text';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { CommerceOrder, CommerceProduct, CommerceSubscription } from '@/lib/commerce/types';
import OrderProductArtwork from './OrderProductArtwork';
import { privacyNoticeVersion } from '@/lib/privacy/privacy';
import { commerceTermsVersion } from '@/lib/commerce/policies';
import { commerceApi, dateTime, errorMessage, pendingKey, subscriptionStatus, useCommerceData } from './client';
import { catalogPage, normalizeProductSearch } from './ProductCatalog.state';
import styles from './SubscriptionList.module.css';

export default function SubscriptionList() {
  const { t, locale } = usePreferences();
  const { data: catalog } = useCommerceData<{ products: CommerceProduct[] }>('/api/products');
  const router = useRouter();
  const { data, error, loading, refresh } = useCommerceData<{ subscriptions: CommerceSubscription[] }>('/api/subscriptions');
  const [busy, setBusy] = useState(''); const [message, setMessage] = useState(''); const [consents, setConsents] = useState<Record<string, boolean>>({});
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<'' | CommerceSubscription['status']>('');
  const [requestedPage, setPage] = useState(1);
  const subscriptions = useMemo(() => (data?.subscriptions ?? []).filter(subscription => (!status || subscription.status === status) && normalizeProductSearch(subscription.productName).includes(normalizeProductSearch(search))), [data, search, status]);
  const page = catalogPage(subscriptions, requestedPage, 8);
  async function act(subscription: CommerceSubscription, action: 'cancel' | 'renew') {
    if (busy || (action === 'renew' && !consents[subscription.id])) return;
    setBusy(subscription.id); setMessage('');
    try {
      const storageName = 'commerce.renew.' + subscription.id;
      const result = await commerceApi<{ order?: CommerceOrder }>('/api/subscriptions/' + subscription.id + '/' + action, { method: 'POST', ...(action === 'renew' ? { headers: { 'Idempotency-Key': pendingKey(storageName) }, body: JSON.stringify({ termsVersion: commerceTermsVersion, privacyConsentVersion: privacyNoticeVersion }) } : { body: JSON.stringify({}) }) });
      if (result.order) { window.sessionStorage.removeItem(storageName); router.push('/don-hang/' + encodeURIComponent(result.order.id)); return; }
      setMessage("Đã cập nhật tài khoản."); await refresh();
    } catch (cause) { setMessage(errorMessage(cause)); } finally { setBusy(''); }
  }
  return <div className={styles.root}>
    {loading && <p role="status">{t("Đang tải tài khoản đang sử dụng…")}</p>}
    {error && <p className={styles.error} role="alert">{t(error)} <button type="button" disabled={Boolean(busy)} onClick={() => void refresh()}>{t("Thử lại")}</button></p>}
    {message && <p className={styles.notice} role="status">{t(message)}</p>}
    <p className={styles.notice}>{t("Gia hạn tạo một đơn thanh toán mới; website không tự trừ tiền ngân hàng. Hủy gia hạn vẫn giữ thời hạn đã mua. Kiểm tra giá và thời hạn trong đơn mới trước khi thanh toán.")}</p>
    {Boolean(data?.subscriptions.length) && <div className={styles.toolbar}><label><span>{t("Tìm tài khoản đang sử dụng")}</span><input type="search" maxLength={200} value={search} placeholder={t("Nhập tên sản phẩm…")} onChange={event => { setSearch(event.target.value); setPage(1); }} /></label><label><span>{t("Trạng thái")}</span><select value={status} onChange={event => { setStatus(event.target.value as typeof status); setPage(1); }}><option value="">{t("Tất cả trạng thái")}</option><option value="active">{t(subscriptionStatus.active)}</option><option value="cancelled">{t(subscriptionStatus.cancelled)}</option><option value="expired">{t(subscriptionStatus.expired)}</option></select></label><p role="status">{subscriptions.length ? commerceText(t, "{0}–{1} / {2} tài khoản", page.from, page.to, subscriptions.length) : t("Không có kết quả")}</p></div>}
    <div className={styles.list}>{page.items.map(subscription => <article className={styles.card} key={subscription.id} aria-busy={busy === subscription.id}>
      <div className={styles.cardHeading}><span className={styles.productThumbnail}><OrderProductArtwork productId={subscription.productId} name={subscription.productName} kind="subscription" products={catalog?.products} /></span><h2>{subscription.productName}</h2><span className={styles.status} data-status={subscription.status}>{t(subscriptionStatus[subscription.status])}</span></div>
      <dl className={styles.facts}><div><dt>{t("Bắt đầu")}</dt><dd>{dateTime(subscription.startsAt, locale)}</dd></div><div><dt>{t("Kết thúc")}</dt><dd>{dateTime(subscription.endsAt, locale)}</dd></div></dl>
      <Link className={styles.orderLink} href={'/don-hang/' + encodeURIComponent(subscription.orderId)}>{t("Xem đơn hàng gốc")}</Link>
      <label className={styles.consent}><input type="checkbox" checked={Boolean(consents[subscription.id])} onChange={event => setConsents(previous => ({ ...previous, [subscription.id]: event.target.checked }))} disabled={Boolean(busy)} /><span>{t("Tôi đồng ý")}{' '}<Link href="/chinh-sach">{t("chính sách mua hàng")}</Link> {t("và")}{' '}<Link href="/quyen-rieng-tu">{t("xử lý dữ liệu")}</Link> {t("cho kỳ gia hạn mới.")}</span></label>
      <div className={styles.actions}><button type="button" disabled={Boolean(busy) || !consents[subscription.id]} onClick={() => void act(subscription, 'renew')}>{busy === subscription.id ? t("Đang xử lý…") : t("Tạo đơn gia hạn")}</button>{subscription.status === 'active' && <button type="button" className={styles.secondary} disabled={Boolean(busy)} onClick={() => void act(subscription, 'cancel')}>{t("Hủy gia hạn")}</button>}</div>
    </article>)}</div>
    {!loading && !error && !data?.subscriptions.length && <div className={styles.empty}><h2>{t("Bạn chưa có tài khoản đang sử dụng")}</h2><p>{t("Các gói đã được bàn giao sẽ xuất hiện tại đây để theo dõi thời hạn.")}</p><Link href="/san-pham">{t("Xem các gói đang bán")}</Link></div>}
    {!loading && !error && Boolean(data?.subscriptions.length) && !subscriptions.length && <div className={styles.empty}><h2>{t("Chưa tìm thấy tài khoản phù hợp")}</h2><p>{t("Thử tên sản phẩm khác hoặc thay đổi trạng thái.")}</p><button type="button" onClick={() => { setSearch(''); setStatus(''); setPage(1); }}>{t("Xóa bộ lọc")}</button></div>}
    {page.pageCount > 1 && <nav className={styles.pagination} aria-label={t("Phân trang tài khoản đang sử dụng")}><button type="button" disabled={page.page <= 1} onClick={() => setPage(page.page - 1)}>{t("Trước")}</button><span aria-live="polite">{t("Trang")}{' '}{page.page} / {page.pageCount}</span><button type="button" disabled={page.page >= page.pageCount} onClick={() => setPage(page.page + 1)}>{t("Sau")}</button></nav>}
  </div>;
}
