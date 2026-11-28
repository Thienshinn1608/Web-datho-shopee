import { TranslatedText as T } from '@/app/_components/layout/PreferencesProvider';
import Link from 'next/link';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import CustomerAuthForm from '@/app/_components/auth/CustomerAuthForm';
import { customerCookie, safeNextPath } from '@/lib/auth/customer-auth';
import { readAuthenticatedCustomerAsync as readAuthenticatedCustomer } from '@/lib/auth/customer-session';
import styles from '../auth.module.css';
import { referralFromQuery } from '@/app/_components/referrals/referral-attribution';

export default async function CustomerRegisterPage({ searchParams }: { searchParams: Promise<{ next?: string; ref?: string }> }) {
  const params = await searchParams;
  const nextPath = safeNextPath(params.next);
  if ((await readAuthenticatedCustomer((await cookies()).get(customerCookie)?.value))) redirect(nextPath);
  return <main className={styles.layout} data-ui-page>
    <section className={styles.story} aria-labelledby="register-story-title">
      <div className={styles.storyContent}>
        <span className={styles.eyebrow}><T>THÀNH VIÊN MỚI</T></span>
        <h1 id="register-story-title"><T>Mua sắm</T><br /><em><T>nhẹ nhàng hơn.</T></em></h1>
        <p><T>Đăng ký một lần, theo dõi mọi yêu cầu đặt hộ và nhận thông báo trong tài khoản của bạn.</T></p>
        <ul className={styles.benefits}><li><b>01</b><T>Bảo vệ tài khoản bằng OTP email</T></li><li><b>02</b><T>Lưu lịch sử và trạng thái yêu cầu</T></li><li><b>03</b><T>Sử dụng dễ dàng trên mọi thiết bị</T></li></ul>
      </div>
      <span className={styles.storyNote}><T>Bảo mật · Nhanh chóng · Minh bạch</T></span>
    </section>
    <section className={styles.formSide} aria-labelledby="register-title">
      <div className={styles.card}>
        <header className={styles.formIntro}>
          <span className={styles.authIcon} aria-hidden="true"><RegisterIcon /></span>
          <div><span className={styles.eyebrow}><T>BẮT ĐẦU CHỈ VỚI 3 THÔNG TIN</T></span><h2 id="register-title"><T>Đăng ký tài khoản</T></h2><p><T>Nhập thông tin bên dưới để tạo tài khoản ThienStore.</T></p></div>
        </header>
        <CustomerAuthForm mode="register" nextPath={nextPath} referralCode={referralFromQuery(params.ref)} />
        <p className="auth-switch"><span><T>Đã có tài khoản?</T></span>{' '}<Link href={`/dang-nhap?next=${encodeURIComponent(nextPath)}`}><T>Đăng nhập</T></Link></p>
        <Link className={styles.homeLink} href="/"><T>← Quay lại trang chủ</T></Link>
      </div>
    </section>
  </main>;
}

function RegisterIcon() { return <svg viewBox="0 0 32 32" fill="none" aria-hidden="true"><circle cx="12" cy="10" r="5" stroke="currentColor" strokeWidth="2.2"/><path d="M3 27a9 9 0 0 1 18 0m4-15v10m-5-5h10" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"/></svg>; }
