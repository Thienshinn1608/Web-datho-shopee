import SiteFooterContent from './SiteFooterContent';

export default function SiteFooter() {
  const socialChannels = [
    { label: 'Facebook', href: 'https://www.facebook.com/user.ngolongthien/' },
    { label: 'TikTok', href: 'https://www.tiktok.com/@goituilalongthien' },
    { label: 'Telegram', href: 'https://t.me/ThienShin1608' },
    { label: 'Zalo', href: 'https://zalo.me/0327256842' },
  ];
  return <SiteFooterContent socialChannels={socialChannels} year={new Date().getFullYear()} />;
}
