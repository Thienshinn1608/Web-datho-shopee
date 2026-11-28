'use client';

import Link from 'next/link';
import { usePreferences } from './PreferencesProvider';
import styles from './SiteFooter.module.css';

const services = { title: 'Dịch vụ', links: [{ href: '/san-pham', label: 'Mua tài khoản' }, { href: '/dat-ho', label: 'Đặt hộ Shopee' }, { href: '/don-hang', label: 'Theo dõi đơn hàng' }] };
const account = { title: 'Tài khoản', links: [{ href: '/khach-hang', label: 'Tổng quan tài khoản' }, { href: '/thue-bao', label: 'Tài khoản đang sử dụng' }, { href: '/gioi-thieu', label: 'Giới thiệu bạn bè' }] };
const about = { title: 'Về ThienStore', links: [{ href: '/noi-dung', label: 'Thông tin cửa hàng' }, { href: '/ho-tro', label: 'Trung tâm hỗ trợ' }, { href: '/don-hang?type=warranty', label: 'Bảo hành & hoàn tiền' }] };
const legal = [{ href: '/chinh-sach', label: 'Điều khoản dịch vụ' }, { href: '/quyen-rieng-tu', label: 'Chính sách bảo mật' }];
type Channel = { label: string; href: string };

function SocialIcon({ name }: { name: string }) {
  if (name === 'Facebook') return <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M14 22v-8h3l.5-4H14V7.5c0-1.2.4-2 2-2h1.8V2.1A22 22 0 0 0 15.2 2C12.4 2 10 3.7 10 7v3H7v4h3v8h4Z"/></svg>;
  if (name === 'TikTok') return <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M16 2h-3v13a3 3 0 1 1-3-3v-3a6 6 0 1 0 6 6V8.3a9 9 0 0 0 5 1.6V7a5.2 5.2 0 0 1-5-5Z"/></svg>;
  if (name === 'Zalo') return <svg viewBox="0 0 32 32" aria-hidden="true"><path d="M16 3C8.2 3 2 7.7 2 13.5c0 3.5 2.2 6.5 5.7 8.4L6 28l6.7-3.8c1.1.2 2.2.3 3.3.3 7.8 0 14-4.7 14-10.5S23.8 3 16 3Z" fill="none" stroke="currentColor" strokeWidth="1.8"/><text x="5" y="17.5" fill="currentColor" fontFamily="Arial,sans-serif" fontWeight="700" fontSize="9.5">Zalo</text></svg>;
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{name === 'Telegram' ? <><path d="m21 3-4 18-6-5-4 3 1-6-6-3 19-7Z"/><path d="m8 13 9-7-6 10"/></> : name === 'Email' ? <><rect x="2" y="4" width="20" height="16" rx="3"/><path d="m3 6 9 7 9-7"/></> : <><path d="m8 5-4 1-2 12 5 2 1-3m8-12 4 1 2 12-5 2-1-3M8 5c3 1 5 1 8 0M6 16c4 2 8 2 12 0"/><circle cx="8.5" cy="12" r="1"/><circle cx="15.5" cy="12" r="1"/></>}</svg>;
}

export default function SiteFooterContent({ socialChannels, year }: { socialChannels: Channel[]; year: number }) {
  const { t } = usePreferences();
  function channelLinks() {
    return socialChannels.map(channel => <a href={channel.href} key={channel.label} aria-label={channel.label} title={channel.label} target="_blank" rel="noopener noreferrer"><SocialIcon name={channel.label} /></a>);
  }
  return <footer className={styles.footer + ' ' + styles.storefrontFooter} data-storefront-footer>
    <div className={styles.grid}>
      <div className={styles.intro}>
        <Link className={styles.brand} href="/" aria-label={t('ThienStore - trang chủ')}><svg viewBox="0 0 36 40" aria-hidden="true"><path d="M6 13h24l3 23H3l3-23Z" fill="currentColor"/><path d="M11 14V9a7 7 0 0 1 14 0v5" fill="none" stroke="currentColor" strokeWidth="3"/><text x="18" y="29" textAnchor="middle" fill="#fff" fontFamily="system-ui,sans-serif" fontWeight="800" fontSize="13.5" letterSpacing="-0.5">TS</text></svg><strong>Thien<span>Store</span></strong></Link>
        <p>{t('Tài khoản và dịch vụ đặt hộ Shopee. Theo dõi giao dịch trong cùng một nơi.')}</p>
        <div className={styles.socials} data-ui-social aria-label={t('Liên hệ')}>{channelLinks()}</div>
      </div>
      {[services, account, about].map(group => <nav className={styles.links} key={group.title} aria-label={t(group.title)}><h2>{t(group.title)}</h2>{group.links.map(link => <Link href={link.href} key={link.href}>{t(link.label)}</Link>)}</nav>)}
    </div>
    <div className={styles.bottom}><span>© {year} ThienStore. {t('Tất cả quyền được bảo lưu.')}</span><nav className={styles.bottomLinks} aria-label={t('Liên kết cuối trang')}>{legal.map(link => <Link href={link.href} key={link.href}>{t(link.label)}</Link>)}</nav></div>
  </footer>;
}
