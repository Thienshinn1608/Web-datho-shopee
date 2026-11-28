import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getAdminPagePrincipal } from '@/lib/auth/admin-page';
import { adminLandingPath } from '@/lib/auth/admin-access';
import { TranslatedText as T } from '@/app/_components/layout/PreferencesProvider';
import LanguageSwitcher from '@/app/_components/layout/LanguageSwitcher';
import ThemeToggle from '@/app/_components/layout/ThemeToggle';
import PasswordResetForm from '@/app/_components/auth/PasswordResetForm';
import styles from '../login/admin-login.module.css';

export default async function StaffPasswordResetPage() {
  const principal = await getAdminPagePrincipal();
  if (principal) redirect(adminLandingPath(principal));
  return <main className="customer-auth-layout" data-ui-page>
    <section className="customer-auth-art login-variant">
      <div className="auth-art-content">
        <span className="eyebrow"><T>Không gian quản trị</T></span>
        <h1><T>Lấy lại quyền</T><br /><em><T>truy cập dễ dàng.</T></em></h1>
        <p><T>Xác minh email để tạo mật khẩu mới và tiếp tục sử dụng tài khoản của bạn an toàn.</T></p>
      </div>
    </section>
    <section className="customer-auth-content">
      <div className="customer-auth-card">
        <div className={styles.preferences}><LanguageSwitcher /><ThemeToggle /></div>
        <span className="eyebrow"><T>Dành cho nhân viên</T></span>
        <h2><T>Quên mật khẩu nhân viên?</T></h2>
        <p><T>Nhập email nhân viên đã được quản trị viên đăng ký để nhận mã OTP đặt lại mật khẩu.</T></p>
        <PasswordResetForm loginPath="/admin/login" audience="staff" />
        <Link className="customer-back" href="/admin/login"><T>Quay lại đăng nhập quản trị</T></Link>
        <p className={styles.resetNote}><T>Tài khoản quản trị gốc được khôi phục qua cấu hình máy chủ.</T></p>
      </div>
    </section>
  </main>;
}
