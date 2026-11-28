import { TranslatedText as T } from '@/app/_components/layout/PreferencesProvider';
import Link from 'next/link';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import PasswordResetForm from '@/app/_components/auth/PasswordResetForm';
import { customerCookie, safeNextPath } from '@/lib/auth/customer-auth';
import { readAuthenticatedCustomerAsync as readAuthenticatedCustomer } from '@/lib/auth/customer-session';
import styles from './page.module.css';

export default async function PasswordResetPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const nextPath = safeNextPath((await searchParams).next);
  const loginPath = '/dang-nhap?next=' + encodeURIComponent(nextPath);
  if ((await readAuthenticatedCustomer((await cookies()).get(customerCookie)?.value))) redirect(nextPath);

  return <main className={styles.page} data-ui-page>
    <section className={styles.story} aria-labelledby="reset-story-title">
      <div className={styles.storyInner}>
        <span className={styles.eyebrow}><T>KHÔI PHỤC TÀI KHOẢN</T></span>
        <h1 id="reset-story-title"><T>Lấy lại quyền</T><br /><em><T>truy cập dễ dàng.</T></em></h1>
        <p className={styles.storyIntro}><T>Xác minh email để tạo mật khẩu mới và tiếp tục sử dụng tài khoản của bạn an toàn.</T></p>
        <ol className={styles.benefits}>
          <li><span>01</span><strong><T>Nhận mã OTP qua email</T></strong></li>
          <li><span>02</span><strong><T>Tạo mật khẩu mới</T></strong></li>
          <li><span>03</span><strong><T>Đăng nhập lại ngay</T></strong></li>
        </ol>
      </div>
      <div className={styles.storyNote}>
        <ShieldIcon />
        <span><T>Bảo mật</T><i>·</i> <T>Nhanh chóng</T><i>·</i> <T>Minh bạch</T></span>
      </div>
    </section>

    <section className={styles.formSide} aria-labelledby="reset-heading">
      <div className={styles.card}>
        <header className={styles.cardHeader}>
          <div className={styles.lockBadge}><LockIcon /></div>
          <div>
            <span className={styles.eyebrow}><T>KHÔI PHỤC MẬT KHẨU</T></span>
            <h2 id="reset-heading"><T>Quên mật khẩu?</T></h2>
            <p><T>Nhập email đã đăng ký, chúng tôi sẽ gửi mã OTP để bạn xác minh và đặt lại mật khẩu mới cho tài khoản.</T></p>
          </div>
        </header>
        <PasswordResetForm loginPath={loginPath} />
        <p className={styles.loginPrompt}><T>Nhớ lại mật khẩu?</T><Link href={loginPath}><T>Đăng nhập</T></Link></p>
        <Link className={styles.homeLink} href="/"><span aria-hidden="true">←</span> <T>Quay lại trang chủ</T></Link>
        <aside className={styles.securityNote}>
          <div className={styles.securityIcon}><ShieldIcon /></div>
          <div><strong><T>Thông tin của bạn luôn được bảo mật</T></strong><span><T>Mã OTP chỉ dùng một lần để xác nhận yêu cầu đặt lại mật khẩu.</T></span></div>
        </aside>
      </div>
    </section>
  </main>;
}

function LockIcon() {
  return <svg viewBox="0 0 32 32" fill="none" aria-hidden="true"><rect x="6" y="14" width="20" height="15" rx="3" stroke="currentColor" strokeWidth="2.4"/><path d="M10 14V10a6 6 0 0 1 12 0v4M16 20v3" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"/></svg>;
}

function ShieldIcon() {
  return <svg viewBox="0 0 32 32" fill="none" aria-hidden="true"><path d="M16 3 26 7v8c0 7-4.4 11.5-10 14-5.6-2.5-10-7-10-14V7l10-4Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"/><path d="m11 16 3.2 3.2L21 12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>;
}
