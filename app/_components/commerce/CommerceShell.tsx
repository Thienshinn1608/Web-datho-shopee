import CommerceText from '@/app/_components/commerce/CommerceText';
import Link from 'next/link';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { customerCookie } from '@/lib/auth/customer-auth';
import { readAuthenticatedCustomerAsync as readAuthenticatedCustomer } from '@/lib/auth/customer-session';
import { localeCookie, resolveLocale, translator } from '@/lib/i18n';
import styles from './CommerceShell.module.css';

export default async function CommerceShell({ title, description, nextPath, headingMode = 'default', headingIcon, parentBreadcrumb, children }: { title: string; description: string; nextPath?: string; headingMode?: 'default' | 'screen-reader'; headingIcon?: 'cart'; parentBreadcrumb?: { label: string; href: string }; children: React.ReactNode }) {
  const cookieStore = await cookies();
  const t = translator(resolveLocale(cookieStore.get(localeCookie)?.value));
  const user = await readAuthenticatedCustomer(cookieStore.get(customerCookie)?.value);
  if (nextPath && !user) redirect('/dang-nhap?next=' + encodeURIComponent(nextPath));
  return <main className={styles.shell}><section className={styles.page}><nav className={styles.breadcrumb} aria-label={t('Điều hướng vị trí')}><Link href="/"><CommerceText>Trang chủ</CommerceText></Link><span aria-hidden="true">›</span>{parentBreadcrumb && <><Link href={parentBreadcrumb.href}><CommerceText>{parentBreadcrumb.label}</CommerceText></Link><span aria-hidden="true">›</span></>}<span aria-current="page">{<CommerceText>{title}</CommerceText>}</span></nav><div className={headingMode === 'screen-reader' ? styles.screenReaderHeading : styles.heading + (headingIcon ? ' ' + styles.headingWithIcon : '')}>{headingIcon === 'cart' && <svg className={styles.headingIcon} viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 6h6l7 27h22l5-20H13" /><circle cx="20" cy="41" r="3" /><circle cx="36" cy="41" r="3" /></svg>}<div><h1>{<CommerceText>{title}</CommerceText>}</h1><p>{<CommerceText>{description}</CommerceText>}</p></div></div>{children}</section></main>;
}
