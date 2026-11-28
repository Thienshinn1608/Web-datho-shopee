import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { customerCookie } from '@/lib/auth/customer-auth';
import { readAuthenticatedCustomerAsync as readAuthenticatedCustomer } from '@/lib/auth/customer-session';
import styles from './CustomerAccountShell.module.css';

const nextPaths: Record<string, string> = {
  overview: '/khach-hang',
  'mua-san-pham': '/san-pham',
  'dat-ho': '/dat-ho',
  'gio-hang': '/gio-hang',
  'don-hang': '/don-hang',
  'thue-bao': '/thue-bao',
  support: '/ho-tro',
  profile: '/thong-tin-tai-khoan',
  security: '/thong-tin-tai-khoan#password',
  notifications: '/thong-bao',
  referrals: '/gioi-thieu',
};

export default async function CustomerAccountShell({ children, activeItem = 'overview' }: { children: React.ReactNode; activeItem?: string }) {
  const token = (await cookies()).get(customerCookie)?.value;
  const user = (await readAuthenticatedCustomer(token));
  if (!user) redirect('/dang-nhap?next=' + encodeURIComponent(nextPaths[activeItem] || '/khach-hang'));

  const Content = ['overview', 'dat-ho', 'don-hang'].includes(activeItem) ? 'main' : 'div';
  return <Content className={styles.shell}>
    {children}
  </Content>;
}
