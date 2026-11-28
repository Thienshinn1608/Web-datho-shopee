import {getServerPreferences} from '@/lib/i18n/server';
import {translator} from '@/lib/i18n';
import Link from 'next/link';
import CommerceShell from '@/app/_components/commerce/CommerceShell';
import { getStore } from '@/lib/storage/runtime';
import { contentKinds,type ContentKind } from '@/lib/content/types';
import styles from './public-content.module.css';

const names: Record<ContentKind,string> = { page:'Giới thiệu & hướng dẫn',faq:'Câu hỏi thường gặp',banner:'Dịch vụ',notice:'Thông báo',policy:'Chính sách bổ sung' };
export default async function ContentIndex({searchParams}:{searchParams:Promise<{kind?:string;page?:string}>}) {
  const {locale}=await getServerPreferences();
  const t=translator(locale);
  const params = await searchParams;
  const kind = contentKinds.includes(params.kind as ContentKind)?params.kind as ContentKind:undefined;
  const page = params.page && /^[0-9]{1,6}$/.test(params.page)?Math.max(1,Number(params.page)):1;
  const data = await getStore().content.listPublished(kind,page,12);
  const href = (next: number) => '/noi-dung?'+new URLSearchParams({...kind?{kind}:{},page:String(next)});
  return <CommerceShell title={kind?names[kind]:'Thông tin & hướng dẫn'} description="Nội dung, hướng dẫn và cập nhật chính thức được ThienStore xuất bản.">
    <nav className={styles.filters} aria-label={t("Lọc nội dung")}><Link href="/noi-dung" aria-current={!kind?'page':undefined}>{t("Tất cả")}</Link>{contentKinds.filter(value=>value!=='banner').map(value=><Link href={'/noi-dung?kind='+value} key={value} aria-current={kind===value?'page':undefined}>{t(names[value])}</Link>)}</nav>
    {!data.items.length?<section className={styles.empty}><h2>{t("Chưa có nội dung được xuất bản")}</h2><p>{t("ThienStore sẽ cập nhật hướng dẫn tại đây. Bạn có thể xem")}{' '}<Link href="/chinh-sach">{t("chính sách dịch vụ hiện hành")}</Link> {' '}{t("hoặc")}{' '}<Link href="/ho-tro">{t("gửi yêu cầu hỗ trợ")}</Link>.</p></section>:<div className={styles.grid}>{data.items.map(item=><article className={styles.card} key={item.id}><span>{t(names[item.kind])}</span><h2><Link href={'/noi-dung/'+item.slug}>{item.title}</Link></h2>{item.summary&&<p>{item.summary}</p>}<time dateTime={item.updatedAt}>{t("Cập nhật")}{' '}{new Date(item.updatedAt).toLocaleDateString(locale==='en'?'en-US':'vi-VN')}</time><Link href={'/noi-dung/'+item.slug}>{t("Đọc nội dung")}</Link></article>)}</div>}
    {data.pageCount>1&&<nav className={styles.pagination} aria-label={t("Phân trang nội dung")}>{data.page>1&&<Link href={href(data.page-1)}>{t("Trang trước")}</Link>}<span>{t('Trang')} {data.page} / {data.pageCount}</span>{data.page<data.pageCount&&<Link href={href(data.page+1)}>{t('Trang sau')}</Link>}</nav>}
  </CommerceShell>;
}
