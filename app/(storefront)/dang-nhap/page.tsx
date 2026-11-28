import { TranslatedText as T } from '@/app/_components/layout/PreferencesProvider';
import Link from 'next/link';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import CustomerAuthForm from '@/app/_components/auth/CustomerAuthForm';
import { customerCookie, safeNextPath } from '@/lib/auth/customer-auth';
import { readAuthenticatedCustomerAsync as readAuthenticatedCustomer } from '@/lib/auth/customer-session';
import styles from '../auth.module.css';

export default async function CustomerLoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const nextPath = safeNextPath((await searchParams).next);
  if ((await readAuthenticatedCustomer((await cookies()).get(customerCookie)?.value))) redirect(nextPath);
  return <main className={styles.layout} data-ui-page>
    <section className={styles.story} aria-labelledby="login-story-title">
      <div className={styles.storyContent}>
        <span className={styles.eyebrow}><T>CHÀO MỪNG BẠN TRỞ LẠI</T></span>
        <h1 id="login-story-title"><T>Chào mừng</T><br /><em><T>bạn trở lại.</T></em></h1>
        <p><T>Đăng nhập để đặt hộ nhanh chóng, xem tiến độ và lưu lại mọi thông tin cần thiết.</T></p>
        <ul className={styles.benefits}><li><b>01</b><T>Đặt hàng thuận tiện</T></li><li><b>02</b><T>Theo dõi tiến độ dễ dàng</T></li><li><b>03</b><T>Lịch sử tập trung một nơi</T></li></ul>
      </div>
      <span className={styles.storyNote}><T>Bảo mật · Nhanh chóng · Minh bạch</T></span>
    </section>
    <section className={styles.formSide} aria-labelledby="login-title">
      <div className={styles.card}>
        <header className={styles.formIntro}>
          <span className={styles.authIcon} aria-hidden="true"><LoginIcon /></span>
          <div><span className={styles.eyebrow}><T>TÀI KHOẢN THIENSTORE</T></span><h2 id="login-title"><T>Đăng nhập</T></h2><p><T>Nhập thông tin tài khoản để tiếp tục mua sắm và theo dõi đơn hàng.</T></p></div>
        </header>
        <CustomerAuthForm mode="login" nextPath={nextPath} />
        <p className="auth-forgot"><Link href={'/quen-mat-khau?next=' + encodeURIComponent(nextPath)}><T>Quên mật khẩu?</T></Link></p>
        <p className="auth-switch"><span><T>Chưa có tài khoản?</T></span>{' '}<Link href={`/dang-ky?next=${encodeURIComponent(nextPath)}`}><T>Đăng ký ngay</T></Link></p>
        <Link className={styles.homeLink} href="/"><T>← Quay lại trang chủ</T></Link>
      </div>
    </section>
  </main>;
}

function LoginIcon() { return <svg viewBox="0 0 32 32" fill="none" aria-hidden="true"><path d="M16 5H8a3 3 0 0 0-3 3v16a3 3 0 0 0 3 3h8" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"/><path d="M14 16h13m-5-5 5 5-5 5" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"/></svg>; }
