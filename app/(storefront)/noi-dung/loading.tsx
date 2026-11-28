import {getServerPreferences} from '@/lib/i18n/server';
import {translator} from '@/lib/i18n';
export default async function LoadingContent() {
  const {locale}=await getServerPreferences();
  const t=translator(locale);return <main style={{padding:32,color:'#eee',background:'#11151b',minHeight:'60vh'}} aria-busy="true"><p role="status">{t("Đang tải nội dung ThienStore…")}</p></main>;}
