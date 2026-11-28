import {getServerPreferences} from '@/lib/i18n/server';
import {translator} from '@/lib/i18n';
import CustomerAccountShell from '@/app/_components/layout/CustomerAccountShell';
import styles from './customer-dashboard.module.css';

export default async function CustomerDashboardLoading() {
  const {locale}=await getServerPreferences();
  const t=translator(locale);
  return <CustomerAccountShell activeItem="overview">
    <div className={styles.dashboard} aria-busy="true" role="status" aria-label={t("Đang tải tổng quan tài khoản")}>
      <div className={styles.content}>
        <span className={styles.srOnly}>{t("Đang tải tổng quan tài khoản…")}</span>
        <div className={styles.loadingHero}><span /><span /><span /></div>
        <div className={styles.loadingMetrics}>{Array.from({ length: 4 }, (_, index) => <span key={index} />)}</div>
        <div className={styles.loadingPanels}>{Array.from({ length: 4 }, (_, index) => <span key={index} />)}</div>
      </div>
    </div>
  </CustomerAccountShell>;
}
