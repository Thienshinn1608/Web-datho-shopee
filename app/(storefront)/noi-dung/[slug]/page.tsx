import Link from 'next/link';
import { notFound } from 'next/navigation';
import CommerceShell from '@/app/_components/commerce/CommerceShell';
import { getStore } from '@/lib/storage/runtime';
import { contentTargets } from '@/lib/content/types';
import { getServerPreferences } from '@/lib/i18n/server';
import { translator } from '@/lib/i18n';
import styles from '../public-content.module.css';

export default async function PublicContent({params}:{params:Promise<{slug:string}>}) {
  const { locale } = await getServerPreferences();
  const t = translator(locale);
  const {slug} = await params; const document = await getStore().content.getPublished(slug); if (!document) notFound();
  return <CommerceShell title={document.title} description={document.summary}>
    <article className={styles.document}><p className={styles.metadata}>{t('Cập nhật ')}<time dateTime={document.updatedAt}>{new Date(document.updatedAt).toLocaleString(locale === 'en' ? 'en-US' : 'vi-VN')}</time>{' · '}{t('Phiên bản')}{' '}{document.version}</p>
      {document.kind==='policy'&&<p className={styles.note}>{t('Đây là tài liệu bổ sung. Điều khoản áp dụng tại thời điểm đặt hàng được xác định theo phiên bản khách đã chấp thuận và')}{' '}<Link href="/chinh-sach">{t('chính sách dịch vụ hiện hành')}</Link>.</p>}
      <div className={styles.body}>{document.body}</div>{document.target&&<Link className={styles.cta} href={contentTargets[document.target]}>{document.linkLabel}</Link>}
    </article><Link className={styles.back} href="/noi-dung">{t('Xem các nội dung khác')}</Link>
  </CommerceShell>;
}
