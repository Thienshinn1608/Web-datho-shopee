import Link from 'next/link';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { customerCookie } from '@/lib/auth/customer-auth';
import { readAuthenticatedCustomerAsync as readAuthenticatedCustomer } from '@/lib/auth/customer-session';
import { getStore } from '@/lib/storage/runtime';
import RequestForm from '@/app/_components/orders/RequestForm';
import AccountLookup from '@/app/_components/account/AccountLookup';
import { LegacySalesUnavailable } from '@/app/_components/orders/LegacySalesReview';
import { reviewLegacySales } from '@/lib/orders/sales-policy';
import { getServerPreferences } from '@/lib/i18n/server';
import { translator } from '@/lib/i18n';

export default async function NewAccountPage() {
  const { locale } = await getServerPreferences();
  const t = translator(locale);
  const store = getStore();
  const user = (await readAuthenticatedCustomer((await cookies()).get(customerCookie)?.value, store));
  if (!user) redirect('/dang-nhap?next=%2Ftai-khoan-moi');
  const voucherCatalog=(await store.getVoucherCatalog()).filter(item=>!item.deleted);
  const salesReview = reviewLegacySales({ paymentSandbox: process.env.PAYMENT_SANDBOX, approvedSalesFingerprint: process.env.LEGACY_APPROVED_SALES_FINGERPRINT,voucherCatalog });
  const accountInventory = salesReview.allowed ? (await store.getAccountInventory()) : [];
  return <main>

    <section className="service-page">
      <Link className="service-back" href="/">← {t('Về trang chủ')}</Link>
      <div className="service-page-heading"><span className="eyebrow">{t('DÀNH CHO THÀNH VIÊN')}</span><h1>{t('Mua tài khoản Shopee')}</h1><p>{salesReview.allowed ? t('Chọn gói phù hợp, số lượng cần mua và nhận thông tin bàn giao trong tài khoản của bạn.') : t('Dịch vụ hiện chưa mở bán. Bạn vẫn có thể tra cứu các yêu cầu đã có.')}</p></div>
      <div className="service-page-grid">
        <article className="service-card alternate">{salesReview.allowed ? <><div className="service-form-heading"><h2>{t('Thông tin mua hàng')}</h2><p>{t('Tài khoản đang dùng:')}{' '}<strong>{user.email || user.phone}</strong>.</p></div><RequestForm type="account" user={{ id: user.id, name: user.name, phone: user.phone, email: user.email }} accountInventory={accountInventory} /></> : <LegacySalesUnavailable />}</article>
        <aside className="service-aside"><span className="eyebrow">{t('BẠN CẦN BIẾT')}</span><h2>{salesReview.allowed ? t('Nhận thông tin rõ ràng') : t('Thông tin yêu cầu đã có')}</h2><p>{salesReview.allowed ? t('Chọn gói email + số điện thoại hoặc gói chỉ có số điện thoại. Khi hoàn tất, bạn có thể xem lại thông tin trong') : t('Các thông tin đã được bàn giao vẫn có thể xem lại trong')}{' '}<Link href="/khach-hang">{t('lịch sử của mình')}</Link>.</p><div className="aside-divider" /><h3>{t('Đăng nhập an toàn')}</h3><p>{t('Bạn tự đăng nhập trên Shopee bằng thông tin được bàn giao. Website không nhận hoặc lưu cookie phiên.')}</p><div className="aside-divider" /><h3>{t('Tra cứu yêu cầu cũ')}</h3><p>{t('Nếu bạn có mã yêu cầu đã gửi trước đây, hãy nhập mã và số điện thoại để tra cứu.')}</p><AccountLookup /></aside>
      </div>
    </section>

  </main>;
}
