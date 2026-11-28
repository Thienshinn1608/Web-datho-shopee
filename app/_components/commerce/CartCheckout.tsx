'use client';

import { usePreferences } from '@/app/_components/layout/PreferencesProvider';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { CommerceCart, CommerceOrder } from '@/lib/commerce/types';
import { productDetailHref } from '@/lib/commerce/product-url';
import type { PromotionQuote } from '@/lib/promotions/types';
import type { CustomerReferral, WalletQuote } from '@/lib/referrals/types';
import { privacyNoticeVersion } from '@/lib/privacy/privacy';
import { commerceTermsVersion } from '@/lib/commerce/policies';
import { CommerceApiError, commerceApi, errorMessage, money, useCommerceData } from './client';
import { canResetCheckoutAttempt, checkoutAttemptBody, createCheckoutAttempt, readCheckoutWalletAmount, restoreCheckoutAttempt, type CheckoutAttempt, type CheckoutFailure } from './cart-checkout-state';
import { productQuantityLimit, productSelectionFromQuery, readProductQuantity } from './product-purchase-state';
import ProductArtwork from './ProductArtwork';
import styles from './CartCheckout.module.css';

const checkoutStorage = 'commerce.checkout.pending';
function browserSnapshot() {
  try { return JSON.stringify({ raw: window.sessionStorage.getItem(checkoutStorage), query: window.location.search }); }
  catch { return 'unavailable'; }
}
function subscribeBrowser(callback: () => void) {
  window.addEventListener('storage', callback);
  window.addEventListener('popstate', callback);
  return () => { window.removeEventListener('storage', callback); window.removeEventListener('popstate', callback); };
}
function initialBrowserState(snapshot: string) {
  if (!snapshot) return { ready: false, error: '', attempt: null, selection: null };
  if (snapshot === 'unavailable') return { ready: true, error: 'Trình duyệt không cho phép lưu phiên thanh toán. Vui lòng cho phép bộ nhớ phiên rồi tải lại trang.', attempt: null, selection: null };
  const value = JSON.parse(snapshot) as { raw: string | null; query: string };
  const saved = restoreCheckoutAttempt(value.raw);
  return { ready: true, error: saved.status === 'invalid' ? 'Không đọc được lần tạo đơn trước. Vui lòng kiểm tra danh sách đơn hàng trước khi tạo đơn mới để tránh trùng đơn.' : '', attempt: saved.status === 'valid' ? saved.attempt : null, selection: saved.status === 'valid' ? saved.attempt.productIds : productSelectionFromQuery(value.query) };
}
type CartItem = CommerceCart['items'][number];
function canCheckout(item: CartItem) { return Number.isSafeInteger(item.quantity) && item.quantity > 0 && item.quantity <= productQuantityLimit(item.product); }

function CartQuantity({ item, disabled, onCommit, onInvalid }: { item: CartItem; disabled: boolean; onCommit: (quantity: number) => Promise<boolean>; onInvalid: (message: string) => void }) {
  const { t } = usePreferences();
  const [draft, setDraft] = useState(String(item.quantity));
  const skipBlur = useRef(false);
  const maximum = productQuantityLimit(item.product);
  const current = readProductQuantity(draft, maximum) ?? item.quantity;
  async function commit(value = draft) {
    if (disabled) return;
    const quantity = readProductQuantity(value, maximum);
    if (quantity === null) {
      setDraft(String(item.quantity));
      onInvalid(t("Số lượng của ") + item.product.name + t(" phải từ 1 đến ") + maximum + '.');
      return;
    }
    setDraft(String(quantity));
    if (quantity !== item.quantity && !await onCommit(quantity)) setDraft(String(item.quantity));
  }
  return <div className={styles.quantity}><button type="button" aria-label={t("Giảm số lượng ") + item.product.name} disabled={disabled || maximum < 1 || current <= 1} onMouseDown={event => event.preventDefault()} onClick={() => void commit(String(current - 1))}>−</button><input aria-label={t("Số lượng ") + item.product.name} title={t("Nhấn Enter hoặc rời ô để cập nhật số lượng")} type="number" inputMode="numeric" min={1} max={Math.max(1, maximum)} step={1} value={draft} disabled={disabled || maximum < 1 || item.product.kind === 'subscription'} onChange={event => setDraft(event.target.value)} onBlur={() => { if (skipBlur.current) { skipBlur.current = false; return; } void commit(); }} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } if (event.key === 'Escape') { skipBlur.current = true; setDraft(String(item.quantity)); event.currentTarget.blur(); } }} /><button type="button" aria-label={t("Tăng số lượng ") + item.product.name} disabled={disabled || maximum < 1 || current >= maximum} onMouseDown={event => event.preventDefault()} onClick={() => void commit(String(current + 1))}>+</button></div>;
}
function Icon({ name }: { name: 'trash' | 'summary' | 'bag' | 'arrow' | 'lock' | 'shield' }) {
  const paths = {
    trash: <><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7" /></>,
    summary: <><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M9 7h6M9 11h6M9 15h2M14 15h1M9 18h2M14 18h1" /></>,
    bag: <><path d="M5 7h14l2 14H3L5 7Z" /><path d="M8 9V6a4 4 0 0 1 8 0v3" /></>,
    arrow: <><path d="M4 12h16M14 6l6 6-6 6" /></>,
    lock: <><rect x="5" y="10" width="14" height="11" rx="2" /><path d="M8 10V6a4 4 0 0 1 8 0v4M12 14v3" /></>,
    shield: <><path d="m12 2 8 4v6c0 5-8 10-8 10S4 17 4 12V6l8-4Z" /><path d="m8 12 3 3 5-6" /></>,
  };
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

export default function CartCheckout() {
  const { t, locale } = usePreferences();
  const router = useRouter();
  const initial = initialBrowserState(useSyncExternalStore(subscribeBrowser, browserSnapshot, () => ''));
  const cartUrl = '/api/cart?locale=' + encodeURIComponent(locale);
  const { data, error, loading, refresh, setData } = useCommerceData<{ cart: CommerceCart }>(cartUrl);
  const { data: referral, error: referralError, loading: referralLoading, refresh: refreshReferral } = useCommerceData<CustomerReferral>('/api/referrals');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [consent, setConsent] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string> | null>(null);
  const [currentAttempt, setAttempt] = useState<CheckoutAttempt | null>(null);
  const [checkoutFailure, setCheckoutFailure] = useState<CheckoutFailure | null>(null);
  const attempt = currentAttempt ?? initial.attempt;
  const canEditAttempt = Boolean(attempt && canResetCheckoutAttempt(attempt, checkoutFailure));
  const storageReady = initial.ready;
  const storageError = initial.error;
  const [couponDraft, setCouponDraft] = useState('');
  const [coupon, setCoupon] = useState<{ key: string; quote: PromotionQuote & WalletQuote } | null>(null);
  const [couponError, setCouponError] = useState('');
  const [walletDraft, setWalletDraft] = useState('0'), [walletError, setWalletError] = useState('');
  const selectAllRef = useRef<HTMLInputElement>(null);
  const cart = data?.cart;
  const eligible = cart?.items.filter(canCheckout) ?? [];
  const selection = selectedIds ?? (initial.selection ? new Set(initial.selection) : null);
  const selected = eligible.filter(item => selection === null || selection.has(item.productId));
  const allSelected = eligible.length > 0 && selected.length === eligible.length;
  const locked = busy || Boolean(attempt) || Boolean(storageError) || !storageReady;
  const totalAmount = selected.reduce((total, item) => total + item.lineTotal, 0);
  const selectionKey = JSON.stringify(selected.map(item => [item.productId, item.quantity, item.lineTotal]).sort());
  const quote = coupon?.key === selectionKey ? coupon.quote : null;
  const couponStale = Boolean(coupon && !quote && (coupon.quote.coupon || coupon.quote.walletAmount > 0));
  const displayedTotal = attempt?.totalAmount ?? quote?.totalAmount ?? totalAmount;
  const displayedDiscount = attempt?.discountAmount ?? quote?.discountAmount ?? 0;
  const displayedWallet = attempt?.walletAmount ?? quote?.walletAmount ?? 0;
  const displayedExternal = attempt?.externalAmount ?? quote?.externalAmount ?? displayedTotal;
  const appliedCode = attempt?.couponCode ?? quote?.coupon?.code;
  const walletAvailable = Boolean(referral?.program.capabilities.spend && referral.member?.status === 'active' && referral.member.acceptedPolicyId === referral.program.policy?.id && (referral.summary?.availableBalance ?? 0) > 0);
  const selectedCount = attempt?.productIds?.length ?? selected.length;
  const selectedUnits = selected.reduce((total, item) => total + item.quantity, 0);

  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = selected.length > 0 && !allSelected;
  }, [selected.length, allSelected]);

  function toggle(productId: string, checked: boolean) {
    if (locked) return;
    setSelectedIds(previous => {
      const next = new Set(previous ?? selection ?? eligible.map(item => item.productId));
      if (checked) next.add(productId); else next.delete(productId);
      return next;
    });
    setMessage('');
  }
  function clearAdjustments() {
    if (locked) return;
    setCoupon(null); setCouponDraft(''); setCouponError('');
    setWalletDraft('0'); setWalletError('');
  }
  async function applyCoupon(remove = false) {
    if (locked) return;
    const walletAmount = coupon?.quote.walletAmount ?? 0;
    if (remove && !walletAmount) { setCoupon(null); setCouponDraft(''); setCouponError(''); return; }
    if (!selected.length) { setCouponError(t("Chọn sản phẩm trước khi áp dụng mã giảm giá.")); return; }
    if (!remove && !couponDraft.trim()) { setCouponError(t("Vui lòng nhập mã giảm giá.")); return; }
    setBusy(true); setCouponError('');
    try {
      const result = await commerceApi<{ quote: PromotionQuote & WalletQuote }>('/api/cart/quote', { method: 'POST', body: JSON.stringify({ productIds: selected.map(item => item.productId), couponCode: remove ? undefined : couponDraft.trim(), walletAmount }) });
      setCoupon({ key: selectionKey, quote: result.quote });
      setCouponDraft(result.quote.coupon?.code ?? '');
      setWalletDraft(String(result.quote.walletAmount)); setWalletError('');
    } catch (cause) { setCouponError(errorMessage(cause)); }
    finally { setBusy(false); }
  }
  async function applyWallet(remove = false) {
    if (locked) return;
    if (!selected.length) { setWalletError(t("Chọn sản phẩm trước khi kiểm tra số dư.")); return; }
    let walletAmount: number;
    try { walletAmount = remove ? 0 : readCheckoutWalletAmount(walletDraft); }
    catch (cause) { setWalletError(errorMessage(cause)); return; }
    setBusy(true); setWalletError('');
    try {
      const result = await commerceApi<{ quote: PromotionQuote & WalletQuote }>('/api/cart/quote', { method: 'POST', body: JSON.stringify({ productIds: selected.map(item => item.productId), couponCode: coupon?.quote.coupon?.code, walletAmount }) });
      setCoupon({ key: selectionKey, quote: result.quote });
      setWalletDraft(String(result.quote.walletAmount)); setCouponError('');
    } catch (cause) { setWalletError(errorMessage(cause)); }
    finally { setBusy(false); }
  }
  async function change(productId: string, quantity: number) {
    if (locked) return false;
    setBusy(true); setMessage('');
    try {
      setData(await commerceApi<{ cart: CommerceCart }>(cartUrl, { method: 'PUT', body: JSON.stringify({ productId, quantity }) }));
      return true;
    } catch (cause) { setMessage(errorMessage(cause)); return false; } finally { setBusy(false); }
  }
  async function removeItems(ids: string[], all = false) {
    if (locked || !ids.length) return;
    if (!window.confirm(all ? t("Xóa tất cả sản phẩm khỏi giỏ hàng?") : t("Xóa ") + ids.length + t(" sản phẩm đã chọn khỏi giỏ hàng?"))) return;
    setBusy(true); setMessage('');
    try {
      if (all) setData(await commerceApi<{ cart: CommerceCart }>(cartUrl, { method: 'DELETE' }));
      else for (const productId of ids) {
        // Each successful response is retained if a later deletion fails.
        setData(await commerceApi<{ cart: CommerceCart }>(cartUrl, { method: 'PUT', body: JSON.stringify({ productId, quantity: 0 }) }));
      }
    } catch (cause) { setMessage(errorMessage(cause)); } finally { setBusy(false); }
  }
  async function checkout() {
    if (busy || !storageReady || storageError || !consent || (!attempt && (!selected.length || couponStale))) return;
    setBusy(true); setMessage(''); setCheckoutFailure(null);
    let pending = attempt;
    try {
      // Freeze both selection and idempotency key before sending. Retrying a
      // lost response must never silently use a newly edited cart selection.
      if (!pending) {
        pending = createCheckoutAttempt(crypto.randomUUID(), selected, quote?.coupon ? { code: quote.coupon.code, discountAmount: quote.discountAmount, totalAmount: quote.totalAmount } : undefined, quote && quote.walletAmount > 0 ? { walletAmount: quote.walletAmount, externalAmount: quote.externalAmount } : undefined);
        window.sessionStorage.setItem(checkoutStorage, JSON.stringify(pending));
        setAttempt(pending);
      }
      const { order } = await commerceApi<{ order: CommerceOrder }>('/api/checkout', {
        method: 'POST', headers: { 'Idempotency-Key': pending.key },
        body: JSON.stringify(checkoutAttemptBody(pending, privacyNoticeVersion, commerceTermsVersion)),
      });
      window.sessionStorage.removeItem(checkoutStorage);
      setAttempt(null);
      setCoupon(null);
      setCouponDraft('');
      setWalletDraft('0');
      setConsent(false);
      await refresh();
      router.push('/don-hang/' + encodeURIComponent(order.id));
    } catch (cause) {
      const failureMessage = errorMessage(cause);
      setMessage(failureMessage);
      if (pending) setCheckoutFailure({ key: pending.key, status: cause instanceof CommerceApiError ? cause.status : null, message: failureMessage });
    } finally { setBusy(false); }
  }

  async function editRejectedAttempt() {
    if (busy || !attempt || !canResetCheckoutAttempt(attempt, checkoutFailure)) return;
    setBusy(true);
    try {
      const saved = restoreCheckoutAttempt(window.sessionStorage.getItem(checkoutStorage));
      if (saved.status !== 'valid' || saved.attempt.key !== attempt.key) throw new Error('Phiên thanh toán đã thay đổi. Vui lòng tải lại trang để kiểm tra đúng lần tạo đơn.');
      window.sessionStorage.removeItem(checkoutStorage);
      setSelectedIds(attempt.productIds === null ? null : new Set(attempt.productIds));
      setAttempt(null); setCheckoutFailure(null);
      setCoupon(null); setCouponDraft(''); setCouponError('');
      setWalletDraft('0'); setWalletError(''); setConsent(false);
      setMessage('Đã mở lại giỏ hàng. Kiểm tra sản phẩm, mã giảm giá và số dư trước khi tạo đơn mới.');
      await refresh();
    } catch (cause) { setMessage(errorMessage(cause)); } finally { setBusy(false); }
  }

  return <div className={styles.root}>
    {loading && !cart && <div className={styles.loading} role="status">{t("Đang tải giỏ hàng…")}</div>}
    {error && <div className={styles.notice} role="alert">{t(error)} <button type="button" disabled={busy} onClick={() => void refresh()}>{t("Thử lại")}</button></div>}
    {message && <p className={styles.notice} role="alert">{t(message)}</p>}
    {storageError && <div className={styles.notice} role="alert">{t(storageError)} <Link href="/don-hang">{t("Kiểm tra đơn hàng")}</Link></div>}
    {attempt && <div className={styles.pending} role="status"><Icon name="lock" /><div><strong>{canEditAttempt ? t("Lần tạo đơn đã bị từ chối") : t("Có lần tạo đơn cần kiểm tra lại")}</strong><p>{canEditAttempt ? t("Máy chủ đã từ chối lần tạo đơn này. Bạn có thể chỉnh lại giỏ hàng, kiểm tra giá và chọn lại mã giảm giá hoặc số dư trước khi thanh toán.") : t("Sản phẩm, mã giảm giá, số dư sử dụng và mã chống tạo trùng đã được giữ nguyên. Bấm thử lại để nhận đúng đơn trước đó; các sản phẩm còn lại vẫn ở trong giỏ.")}</p>{canEditAttempt && <button type="button" className={styles.textButton} disabled={busy} onClick={() => void editRejectedAttempt()}>{t("Chỉnh lại giỏ hàng")}</button>}{' '}<Link href="/don-hang">{t("Xem các đơn đã tạo →")}</Link></div></div>}
    {cart && <div className={styles.layout} aria-busy={busy}>
      <section className={styles.cartPanel} aria-labelledby="cart-products-heading">
        <div className={styles.toolbar}>
          <label className={styles.selectAll}><input ref={selectAllRef} type="checkbox" checked={allSelected} disabled={locked || !eligible.length} onChange={event => { setSelectedIds(new Set(event.target.checked ? eligible.map(item => item.productId) : [])); setMessage(''); }} /><span id="cart-products-heading">{t("Chọn tất cả (")}{cart.items.length} {t("sản phẩm)")}</span></label>
          <button type="button" className={styles.textButton} disabled={locked || !selected.length} onClick={() => void removeItems(selected.map(item => item.productId))}><Icon name="trash" /> {t("Xóa đã chọn")}</button>
        </div>
        {cart.items.length ? <div className={styles.items}>{cart.items.map(item => {
          const allowed = canCheckout(item);
          const checked = allowed && (selection === null || selection.has(item.productId));
          return <article key={item.productId} className={styles.item}>
            <label className={styles.itemSelect}><input type="checkbox" checked={checked} disabled={locked || !allowed} onChange={event => toggle(item.productId, event.target.checked)} /><span className={styles.srOnly}>{t("Chọn")}{' '}{item.product.name}</span></label>
            <Link className={styles.artwork} href={productDetailHref(item.product)} aria-label={t("Xem") + ' ' + item.product.name}><ProductArtwork product={item.product} /></Link>
            <div className={styles.product}><h3><Link href={productDetailHref(item.product)}>{item.product.name}</Link></h3><p>{t('ACC')}{item.product.durationDays > 0 ? ' · ' + item.product.durationDays + t(" ngày") : ''}</p>{item.product.warrantyDays > 0 && <span className={styles.warranty}><Icon name="shield" /> {t("Bảo hành")}{' '}{item.product.warrantyDays} {t("ngày")}</span>}<small className={!allowed ? styles.unavailable : undefined}>{!item.product.active ? t("Hiện chưa được mở bán") : !allowed ? t("Không đủ tồn kho cho số lượng này") : item.product.fulfillment === 'instant' ? t("Giao tự động sau thanh toán") : t("Nhân viên xử lý sau thanh toán")}</small></div>
            <div className={styles.linePrice}><strong>{money(item.lineTotal, locale)}</strong>{item.quantity > 1 && <small>{money(item.product.price, locale)} {t("/ sản phẩm")}</small>}</div>
            <CartQuantity key={item.productId + ':' + item.quantity + ':' + item.product.availableCount} item={item} disabled={locked || !item.product.active} onCommit={quantity => change(item.productId, quantity)} onInvalid={setMessage} />
            <button type="button" className={styles.remove} aria-label={t("Xóa ") + item.product.name + t(" khỏi giỏ hàng")} disabled={locked} onClick={() => void change(item.productId, 0)}><Icon name="trash" /></button>
          </article>;
        })}</div> : <div className={styles.empty}><span><Icon name="bag" /></span><h2>{t("Giỏ hàng đang trống")}</h2><p>{t("Khám phá sản phẩm đang mở bán và chọn gói phù hợp với bạn.")}</p><Link href="/san-pham" className={styles.primary}>{t("Khám phá sản phẩm")}{' '}<Icon name="arrow" /></Link></div>}
        <div className={styles.cartFooter}><Link href="/san-pham">{t("← Tiếp tục mua sắm")}</Link><button type="button" className={styles.textButton} disabled={locked || !cart.items.length} onClick={() => void removeItems(cart.items.map(item => item.productId), true)}><Icon name="trash" /> {t("Xóa tất cả")}</button></div>
      </section>
      <aside className={styles.summary} aria-labelledby="checkout-summary-heading">
        <h2 id="checkout-summary-heading"><Icon name="summary" /> {t("Tóm tắt đơn hàng")}</h2>
        <form className={styles.coupon} onSubmit={event => { event.preventDefault(); void applyCoupon(); }}><label htmlFor="cart-coupon">{t("Mã giảm giá")}</label><div><input id="cart-coupon" autoComplete="off" maxLength={40} value={attempt?.couponCode ?? couponDraft} disabled={locked} onChange={event => setCouponDraft(event.target.value)} placeholder={t("Nhập mã ưu đãi")} /><button disabled={locked || !selected.length}>{t("Áp dụng")}</button></div>{(coupon?.quote.coupon || attempt?.couponCode) && <p><span>{appliedCode ? t("Đã áp dụng ") + appliedCode : t("Lựa chọn đã thay đổi")}</span>{!attempt && <button type="button" disabled={locked} onClick={() => void applyCoupon(true)}>{t("Hủy mã")}</button>}</p>}{couponError && <small role="alert">{couponError}</small>}</form>
        <form className={styles.coupon + ' ' + styles.wallet} onSubmit={event => { event.preventDefault(); void applyWallet(); }}><label htmlFor="cart-wallet">{t("Sử dụng số dư hoàn tiền")}</label>{referralLoading ? <small role="status">{t("Đang kiểm tra số dư…")}</small> : referralError ? <small role="alert">{t("Chưa tải được số dư.")}{' '}<button type="button" disabled={locked} onClick={() => void refreshReferral()}>{t("Thử lại")}</button> {t("Bạn vẫn có thể thanh toán bằng chuyển khoản.")}</small> : <small>{t("Khả dụng:")}{' '}{money(referral?.summary?.availableBalance ?? 0, locale)} · <Link href="/gioi-thieu">{t("Điều kiện sử dụng")}</Link></small>}<div><input id="cart-wallet" type="text" inputMode="numeric" pattern="[0-9]+" maxLength={13} autoComplete="off" value={attempt ? String(attempt.walletAmount ?? 0) : walletDraft} disabled={locked || !walletAvailable} onChange={event => setWalletDraft(event.target.value)} aria-describedby="cart-wallet-hint" /><button disabled={locked || !selected.length || !walletAvailable}>{t("Kiểm tra")}</button></div><small id="cart-wallet-hint">{quote ? t("Hạn mức cho lựa chọn này: ") + money(quote.maxWalletAmount, locale) + '. ' : ''}{t("Nhập số tiền VND và bấm kiểm tra. Hạn mức được máy chủ tính lại sau mã giảm giá; phần còn lại thanh toán qua SePay.")}</small>{!referralLoading && !referralError && !walletAvailable && !attempt && <small>{t("Chưa có số dư đủ điều kiện sử dụng. Xem trạng thái thành viên và chấp nhận chính sách hiện hành tại trang giới thiệu.")}</small>}{(displayedWallet > 0 || (coupon?.quote.walletAmount ?? 0) > 0) && <p><span>{couponStale ? t("Lựa chọn đã thay đổi; cần kiểm tra lại số dư.") : t("Đã áp dụng ") + money(displayedWallet, locale)}</span>{!attempt && <button type="button" disabled={locked} onClick={() => void applyWallet(true)}>{t("Bỏ dùng số dư")}</button>}</p>}{walletError && <small role="alert">{walletError}</small>}</form>
        {couponStale && <div className={styles.selectionHint} role="status"><p>{t("Giỏ hàng đã thay đổi. Kiểm tra lại mã giảm giá và số dư trước khi thanh toán.")}</p><button type="button" disabled={locked} onClick={clearAdjustments}>{t("Hủy mã và số dư đã áp dụng")}</button></div>}
        <dl className={styles.facts}><div><dt>{t("Tạm tính (")}{selectedCount} {t("sản phẩm)")}</dt><dd>{money(displayedTotal + displayedDiscount, locale)}</dd></div>{!attempt && <div><dt>{t("Tổng số lượng đã chọn")}</dt><dd>{selectedUnits}</dd></div>}{displayedDiscount > 0 && <div><dt>{t("Giảm giá")}{' '}{appliedCode}</dt><dd>−{money(displayedDiscount, locale)}</dd></div>}<div><dt>{t("Giá trị đơn hàng")}</dt><dd>{money(displayedTotal, locale)}</dd></div>{displayedWallet > 0 && <div><dt>{t("Số dư hoàn tiền sử dụng")}</dt><dd>−{money(displayedWallet, locale)}</dd></div>}<div className={styles.total}><dt>{t("Cần chuyển khoản")}</dt><dd>{money(displayedExternal, locale)}</dd></div></dl>
        <p className={styles.help}>{t("Giá và tồn kho được kiểm tra lại trên máy chủ khi tạo đơn. Chỉ các sản phẩm đã chọn được đưa vào đơn thanh toán.")}</p>
        {!selected.length && !attempt && cart.items.length > 0 && <p className={styles.selectionHint} role="status">{t("Chọn ít nhất một sản phẩm còn hàng để thanh toán.")}</p>}
        <label className={styles.consent}><input type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)} disabled={busy} /><span>{t("Tôi đồng ý")}{' '}<Link href="/chinh-sach" target="_blank" rel="noopener noreferrer">{t("chính sách mua hàng, giao hàng, bảo hành và hoàn tiền")}</Link>{t(", và")}{' '}<Link href="/quyen-rieng-tu" target="_blank" rel="noopener noreferrer">{t("xử lý dữ liệu")}</Link> {t("để thực hiện đơn.")}</span></label>
        <button type="button" className={styles.primary} disabled={busy || !storageReady || Boolean(storageError) || !consent || (!attempt && (!selected.length || couponStale))} onClick={() => void checkout()}>{busy ? t("Đang xử lý…") : attempt ? t("Thử lại đơn đang tạo") : t("Tạo đơn & nhận mã thanh toán")}<Icon name="arrow" /></button>
        <p className={styles.secure}><Icon name="lock" /> {t("Thông tin thanh toán hiển thị sau khi tạo đơn.")}</p>
      </aside>
    </div>}
  </div>;
}
