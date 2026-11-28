import {redirect} from 'next/navigation';
import Link from 'next/link';
import {getAdminPagePrincipal} from '@/lib/auth/admin-page';
import {adminLandingPath} from '@/lib/auth/admin-access';
import {TranslatedText} from '@/app/_components/layout/PreferencesProvider';
import LanguageSwitcher from '@/app/_components/layout/LanguageSwitcher';
import ThemeToggle from '@/app/_components/layout/ThemeToggle';
import AdminLoginForm from './AdminLoginForm';
import styles from './admin-login.module.css';
export default async function LoginPage(){const principal=await getAdminPagePrincipal();if(principal)redirect(adminLandingPath(principal));return <main className="customer-auth-layout" data-ui-page><section className="customer-auth-art login-variant"><div className="auth-art-content"><span className="eyebrow"><TranslatedText>Không gian quản trị</TranslatedText></span><h1><TranslatedText>Quản lý đơn hàng.</TranslatedText><br/><em><TranslatedText>Vận hành rõ ràng.</TranslatedText></em></h1><p><TranslatedText>Đăng nhập bằng tài khoản quản trị để xử lý đơn, kiểm tra thanh toán và quản lý kho hàng.</TranslatedText></p></div></section><section className="customer-auth-content"><div className="customer-auth-card"><div className={styles.preferences}><LanguageSwitcher/><ThemeToggle/></div><span className="eyebrow"><TranslatedText>Dành cho quản trị viên</TranslatedText></span><h2><TranslatedText>Đăng nhập quản trị</TranslatedText></h2><p><TranslatedText>Phiên quản trị được tách riêng khỏi tài khoản khách hàng.</TranslatedText></p><AdminLoginForm/><Link className="customer-back" href="/"><TranslatedText>Về trang chủ</TranslatedText></Link><p className="auth-switch"><TranslatedText>Bạn là khách hàng?</TranslatedText>{' '}<Link href="/dang-nhap"><TranslatedText>Đăng nhập tại đây</TranslatedText></Link></p></div></section></main>;}
