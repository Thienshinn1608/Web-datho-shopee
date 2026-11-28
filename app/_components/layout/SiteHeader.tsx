'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type RefObject } from 'react';
import CustomerLogout from '@/app/_components/auth/CustomerLogout';
import ThemeToggle from './ThemeToggle';
import LanguageSwitcher from './LanguageSwitcher';
import CartIndicator from './CartIndicator';
import NotificationIndicator from './NotificationIndicator';
import { usePreferences } from './PreferencesProvider';
import styles from './SiteHeader.module.css';

type SiteHeaderProps = {
  home?: boolean;
  signedIn: boolean;
  userName?: string;
  navigationOpen?: boolean;
  navigationMode?: 'sidebar' | 'drawer';
  onOpenNavigation?: () => void;
  navigationButtonRef?: RefObject<HTMLButtonElement | null>;
};
function Icon({ name }: { name: 'search' | 'bell' | 'cart' | 'user' | 'menu' | 'panelLeft' | 'chevron' | 'film' | 'music' | 'play' | 'spark' | 'palette' | 'grid' }) {
  const paths = {
    search: <><circle cx="11" cy="11" r="7"/><path d="m16 16 4 4"/></>,
    bell: <><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10 21h4"/></>,
    cart: <><path d="M3 4h2l2.2 11.1a2 2 0 0 0 2 1.6h8.2a2 2 0 0 0 2-1.6L21 8H6"/><circle cx="10" cy="20" r="1"/><circle cx="18" cy="20" r="1"/></>,
    user: <><circle cx="12" cy="8" r="3.5"/><path d="M4.5 21a7.5 7.5 0 0 1 15 0"/></>,
    menu: <path d="M4 6h16M4 12h16M4 18h16"/>,
    panelLeft: <><rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M9 4v16"/></>,
    chevron: <path d="m6 9 6 6 6-6"/>,
    film: <><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 12h18"/></>,
    music: <><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></>,
    play: <><rect x="3" y="5" width="18" height="14" rx="3"/><path d="m10 9 5 3-5 3Z"/></>,
    spark: <path d="M12 3 14.2 9.8 21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2Z"/>,
    palette: <><circle cx="12" cy="12" r="9"/><circle cx="9" cy="10" r="1"/><circle cx="14" cy="9" r="1"/><circle cx="16" cy="13" r="1"/></>,
    grid: <><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></>,
  };
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}
export default function SiteHeader({ home = false, signedIn, userName, navigationOpen, navigationMode = 'drawer', onOpenNavigation, navigationButtonRef }: SiteHeaderProps) {
  const { t } = usePreferences();
  const accountMenu = useRef<HTMLDetailsElement>(null);
  const megaMenuRef = useRef<HTMLDivElement>(null);
  const megaTriggerRef = useRef<HTMLButtonElement>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [megaOpen, setMegaOpen] = useState(false);
  const openMega = () => {
    if (closeTimer.current) { clearTimeout(closeTimer.current); closeTimer.current = null; }
    setMegaOpen(true);
  };
  const scheduleCloseMega = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => setMegaOpen(false), 140);
  };
  useEffect(() => () => { if (closeTimer.current) clearTimeout(closeTimer.current); }, []);
  useEffect(() => {
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node) {
        if (!accountMenu.current?.contains(event.target)) accountMenu.current?.removeAttribute('open');
        if (!megaMenuRef.current?.contains(event.target)) setMegaOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (accountMenu.current?.open) {
          accountMenu.current.removeAttribute('open');
          accountMenu.current.querySelector('summary')?.focus();
        }
        if (megaOpen) {
          setMegaOpen(false);
          megaTriggerRef.current?.focus();
        }
      }
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => { document.removeEventListener('pointerdown', closeOutside); document.removeEventListener('keydown', closeOnEscape); };
  }, [megaOpen]);
  return <header className={styles.header + (home ? ' ' + styles.homeHeader : '')} data-storefront-header>
    {home && <Link className={styles.brand} href="/" aria-label={t('ThienStore - trang chủ')}><svg viewBox="0 0 36 40" aria-hidden="true"><path d="M6 13h24l3 23H3l3-23Z" fill="currentColor"/><path d="M11 14V9a7 7 0 0 1 14 0v5" fill="none" stroke="currentColor" strokeWidth="3"/><text x="18" y="29" textAnchor="middle" fill="#fff" fontFamily="system-ui,sans-serif" fontWeight="800" fontSize="13.5" letterSpacing="-0.5">TS</text></svg><strong>Thien<span>Store</span></strong></Link>}
    {onOpenNavigation && <button ref={navigationButtonRef} type="button" className={styles.mobileMenu} aria-label={t(navigationMode === 'sidebar' && navigationOpen ? 'Thu gọn menu' : 'Mở điều hướng')} aria-controls={navigationMode === 'sidebar' ? 'storefront-desktop-navigation' : 'storefront-navigation'} aria-haspopup={navigationMode === 'drawer' ? 'dialog' : undefined} aria-expanded={Boolean(navigationOpen)} onClick={onOpenNavigation}><Icon name={navigationMode === 'sidebar' ? 'panelLeft' : 'menu'}/></button>}
    {home && <nav className={styles.homeNav} aria-label={t('Điều hướng chính')}>
      <div className={styles.megaWrap} ref={megaMenuRef} onMouseEnter={openMega} onMouseLeave={scheduleCloseMega}>
        <button ref={megaTriggerRef} type="button" className={styles.megaTrigger} aria-expanded={megaOpen} aria-controls="home-mega-menu" onClick={() => setMegaOpen(open => !open)}>
          {t('Mua tài khoản')}<span className={styles.megaChevron + (megaOpen ? ' ' + styles.megaChevronOpen : '')}><Icon name="chevron"/></span>
        </button>
        <div className={styles.megaBackdrop + (megaOpen ? ' ' + styles.megaBackdropOpen : '')} aria-hidden="true" onClick={() => setMegaOpen(false)} />
        <div id="home-mega-menu" className={styles.megaPanel + (megaOpen ? ' ' + styles.megaPanelOpen : '')} aria-hidden={!megaOpen} inert={!megaOpen ? true : undefined} onMouseEnter={openMega} onMouseLeave={scheduleCloseMega} onClick={event => { if (event.target instanceof Element && event.target.closest('a')) setMegaOpen(false); }}>
          <div className={styles.megaInner}>
            <div className={styles.megaCol}>
              <span className={styles.megaHeading}>{t('Giải trí & Media')}</span>
              <Link href="/san-pham/netflix-premium-1-thang"><span className={styles.megaIcon}><Icon name="film"/></span><span><strong>Netflix Premium</strong><small>{t('Xem phim 4K sắc nét, bàn giao nhanh')}</small></span></Link>
              <Link href="/san-pham/spotify-premium-1-thang"><span className={styles.megaIcon}><Icon name="music"/></span><span><strong>Spotify Premium</strong><small>{t('Nghe nhạc chất lượng cao, không quảng cáo')}</small></span></Link>
              <Link href="/san-pham/youtube-premium-1-thang"><span className={styles.megaIcon}><Icon name="play"/></span><span><strong>YouTube Premium</strong><small>{t('Xem video không gián đoạn, phát nền')}</small></span></Link>
            </div>
            <div className={styles.megaCol}>
              <span className={styles.megaHeading}>{t('AI & Làm việc')}</span>
              <Link href="/san-pham/chatgpt-plus-1-thang"><span className={styles.megaIcon}><Icon name="spark"/></span><span><strong>ChatGPT Plus</strong><small>{t('Trợ lý AI cao cấp cho học tập và công việc')}</small></span></Link>
              <Link href="/san-pham/canva-pro-1-nam"><span className={styles.megaIcon}><Icon name="palette"/></span><span><strong>Canva Pro</strong><small>{t('Kho mẫu và công cụ thiết kế trọn năm')}</small></span></Link>
              <Link href="/san-pham/microsoft-365-1-nam"><span className={styles.megaIcon}><Icon name="grid"/></span><span><strong>Microsoft 365</strong><small>{t('Bộ ứng dụng văn phòng đầy đủ bản quyền')}</small></span></Link>
            </div>
            <div className={styles.megaFeature}>
              <span className={styles.megaBadge}>{t('ThienStore Catalog')}</span>
              <strong>{t('Tất cả tài khoản số')}</strong>
              <p>{t('Lọc theo danh mục, chọn thời hạn 1–12 tháng và nhận thông tin ngay sau khi thanh toán.')}</p>
              <Link className={styles.megaCta} href="/san-pham">{t('Khám phá toàn bộ sản phẩm')} →</Link>
            </div>
          </div>
          <div className={styles.megaFooter}>
            <Link href="/san-pham?category=giai-tri"><strong>{t('Danh mục Giải trí')}</strong><span>{t('Phim ảnh & âm nhạc bản quyền')}</span></Link>
            <Link href="/san-pham?category=hoc-tap-lam-viec"><strong>{t('Danh mục Học tập & làm việc')}</strong><span>{t('Công cụ AI, thiết kế, văn phòng')}</span></Link>
            <Link href="/san-pham"><strong>{t('Xem tất cả sản phẩm')}</strong><span>{t('Toàn bộ kho tài khoản đang mở bán')}</span></Link>
          </div>
        </div>
      </div>
      <Link href="/dat-ho">{t('Đặt hộ Shopee')}</Link><Link href="/don-hang">{t('Đơn hàng')}</Link><Link href="/ho-tro">{t('Hỗ trợ')}</Link>
    </nav>}
    <form className={styles.search} action="/san-pham" role="search">
      {home ? <span className={styles.searchIcon} aria-hidden="true"><Icon name="search"/></span> : <button type="submit" aria-label={t('Tìm kiếm')}><Icon name="search"/></button>}
      <input type="search" name="q" placeholder={t(home ? 'Tìm tài khoản, dịch vụ...' : 'Tìm tài khoản...')} aria-label={t('Tìm tài khoản')}/>
      {home ? <button type="submit" aria-label={t('Tìm kiếm')}><Icon name="search"/></button> : <span aria-hidden="true" className={styles.searchHint}>↵</span>}
    </form>
    <div className={styles.tools}>
      <LanguageSwitcher/>
      <ThemeToggle/>
      <NotificationIndicator key={signedIn ? 'notifications-customer' : 'notifications-guest'} signedIn={signedIn} className={styles.tool + ' ' + styles.cartTool} badgeClassName={styles.cartCount}><Icon name="bell"/></NotificationIndicator>
      <CartIndicator key={signedIn ? 'customer' : 'guest'} signedIn={signedIn} className={styles.tool + ' ' + styles.cartTool} badgeClassName={styles.cartCount}><Icon name="cart"/></CartIndicator>
      {!home && <span className={styles.toolsDivider} aria-hidden="true" />}
      <details className={styles.account} ref={accountMenu}>
        <summary className={!home ? styles.accountPill : undefined} aria-label={t('Mở menu tài khoản')} title={userName || t('Tài khoản')}>
          <span className={styles.avatar}><Icon name="user"/></span>
          {!home && <span className={styles.accountMeta}><span className={styles.accountName}>{signedIn ? (userName || t('Tài khoản')) : t('Đăng nhập')}</span><span className={styles.accountChevron}><Icon name="chevron"/></span></span>}
        </summary>
        <div className={styles.accountMenu} data-ui-menu onClick={event => { if (event.target instanceof Element && event.target.closest('a,button')) accountMenu.current?.removeAttribute('open'); }}>
          {signedIn ? <>
            <div className={styles.accountMenuHead}><strong>{userName || t('Tài khoản')}</strong><small>{t('Tài khoản khách hàng')}</small></div>
            <Link href="/khach-hang">{t('Tổng quan tài khoản')}</Link>
            <Link href="/thong-tin-tai-khoan">{t('Thông tin tài khoản')}</Link>
            <Link href="/thong-tin-tai-khoan#password">{t('Đổi mật khẩu')}</Link>
            <div className={styles.accountMenuFoot}><CustomerLogout/></div>
          </> : <><Link href="/dang-nhap">{t('Đăng nhập')}</Link><Link href="/dang-ky">{t('Tạo tài khoản')}</Link></>}
        </div>
      </details>
    </div>
  </header>;
}
