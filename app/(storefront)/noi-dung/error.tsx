'use client';
import {usePreferences} from '@/app/_components/layout/PreferencesProvider';
import Link from 'next/link';

export default function ContentError({reset}:{reset:()=>void}) {
  const {t}=usePreferences();return <main style={{padding:32,color:'#eee',background:'#11151b',minHeight:'60vh'}}><h1>{t("Chưa tải được nội dung")}</h1><p role="alert">{t("Vui lòng thử lại sau. Thông tin đơn hàng và tài khoản của bạn vẫn được giữ nguyên.")}</p><button onClick={reset}>{t("Thử lại")}</button> <Link href="/">{t("Về trang chủ")}</Link></main>;}
