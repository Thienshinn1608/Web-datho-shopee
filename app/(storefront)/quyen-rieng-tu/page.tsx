import {getServerPreferences} from '@/lib/i18n/server';
import {translator} from '@/lib/i18n';
import Link from 'next/link';
import { cookies } from 'next/headers';
import { customerCookie } from '@/lib/auth/customer-auth';
import { readAuthenticatedCustomerAsync as readAuthenticatedCustomer } from '@/lib/auth/customer-session';
import PrivacyRequestForm from '@/app/_components/privacy/PrivacyRequestForm';
import { privacyNoticeVersion } from '@/lib/privacy/privacy';
import { getStore } from '@/lib/storage/runtime';

export default async function PrivacyPage() {
  const {locale}=await getServerPreferences();
  const t=translator(locale);
  const user = (await readAuthenticatedCustomer((await cookies()).get(customerCookie)?.value));
  const { controllerName, supportEmail: contactEmail } = await getStore().settings.getPublicSettings();
  return <main>
    <section className="service-page privacy-policy">
      <Link className="service-back" href="/">{t("← Về trang chủ")}</Link>
      <div className="service-page-heading"><span className="eyebrow">{t("DỮ LIỆU CỦA BẠN")}</span><h1>{t("Chính sách quyền riêng tư")}</h1><p>{t("Phiên bản")}{' '}{privacyNoticeVersion}{t(". Chính sách này giải thích dữ liệu nào được dùng khi bạn gửi yêu cầu, mua sản phẩm số, sử dụng thuê bao hoặc tạo tài khoản.")}</p></div>
      <article>
        <h2>{t("Thông tin được thu thập")}</h2>
        <ul>
          <li>{t("Họ tên, số điện thoại, địa chỉ nhận hàng (với yêu cầu đặt hộ), link và chi tiết sản phẩm, voucher, lựa chọn bảo hành, ghi chú, mã yêu cầu, trạng thái và phí dịch vụ.")}</li>
          <li>{t("Nếu tạo tài khoản khách: họ tên, email đã xác minh bằng mã OTP, mật khẩu được băm để đăng nhập. Tài khoản cũ có thể dùng số điện thoại. Website không lưu mật khẩu đăng nhập khách ở dạng đọc được.")}</li>
          <li>{t("Nếu website cấp tài khoản Shopee: email và mật khẩu tài khoản được mã hóa trong cơ sở dữ liệu để giao lại cho đúng yêu cầu.")}</li>
          <li>{t("Với cửa hàng số: giỏ hàng, sản phẩm và giá tại thời điểm mua, phiên bản chính sách đã đồng ý, thông tin thanh toán đối soát, nội dung bàn giao được mã hóa, thời hạn thuê bao, yêu cầu bảo hành, quyết định hỗ trợ và sổ ghi nhận hoàn tiền.")}</li>
          <li>{t("Phiên đăng nhập được giữ bằng cookie bảo mật cần thiết. IP dùng cho giới hạn tần suất được băm trong bộ nhớ tiến trình, không ghi vào hồ sơ yêu cầu.")}</li>
        </ul>

        <h2>{t("Mục đích sử dụng")}</h2>
        <p>{t("Dữ liệu được dùng để nhận và xử lý yêu cầu, liên hệ khi cần xác nhận, thực hiện việc đặt hàng hoặc cấp tài khoản, đối chiếu tiền công, bảo hành và hiển thị lịch sử cho khách đã đăng nhập.")}</p>

        <h2>{t("Chia sẻ với dịch vụ khác")}</h2>
        <p>{t("Khi thực hiện yêu cầu, thông tin cần thiết về sản phẩm và giao hàng có thể được dùng trên Shopee để đặt hàng. Mã OTP được gửi tới email qua máy chủ SMTP do quản trị viên cấu hình. Dịch vụ tạo QR và SePay xử lý thông tin nhận tiền, số tiền, mã chuyển khoản và kết quả đối soát thanh toán; đường dẫn QR không chứa tên hay số điện thoại khách. Nhà cung cấp hosting lưu trữ cơ sở dữ liệu và truyền tải dữ liệu để website hoạt động. Website không bán dữ liệu cá nhân.")}</p>

        <h2>{t("Lưu trữ và bảo vệ")}</h2>
        <p>{t("Yêu cầu và lịch sử được lưu trong cơ sở dữ liệu của website khi cần xử lý dịch vụ, hỗ trợ, bảo hành và đối soát. Mật khẩu khách được băm; nội dung sản phẩm số và tài khoản được bàn giao được mã hóa. Dữ liệu quản trị chỉ dành cho admin đã đăng nhập. Website chưa tự xóa dữ liệu theo lịch; admin tiếp nhận yêu cầu đã xác minh và xóa hoặc ẩn danh dữ liệu khi đủ điều kiện.")}</p>
        <p>{t("Yêu cầu xóa có thể cần chờ đến khi không còn đơn đang xử lý, thuê bao đang hoạt động, bảo hành hoặc khoản hoàn chưa giải quyết. Khi xóa được thực hiện, dữ liệu nhận dạng và nội dung bàn giao thuộc phạm vi xóa được loại bỏ hoặc ẩn danh; sổ giao dịch tài chính đã hoàn tất và dấu vết đối soát có thể được giữ ở dạng không liên kết tài khoản để phục vụ kiểm tra. Website không khôi phục được nội dung bí mật đã bị xóa.")}</p>

        <h2>{t("Quyền của bạn")}</h2>
        <p>{t("Bạn có thể yêu cầu xem, sửa hoặc xóa dữ liệu liên quan đến mình, rút lại sự đồng ý cho việc xử lý tiếp theo, hoặc hỏi về cách dữ liệu được sử dụng. Hãy giữ mã yêu cầu và số điện thoại đã gửi để xác minh. Website không liên kết chính thức với Shopee.")}</p>

        <h2>{t("Liên hệ")}</h2>
        <p>{controllerName ? t('Đơn vị chịu trách nhiệm: {0}.').replace('{0}',controllerName) : t('Tên cá nhân hoặc đơn vị chịu trách nhiệm cần được cấu hình trước khi công khai website.')} {contactEmail ? t('Email liên hệ: {0}.').replace('{0}',contactEmail) : t('Bạn cũng có thể liên hệ qua biểu mẫu quyền riêng tư trên trang này.')} {' '}{t("Nếu chưa đăng nhập, hãy cung cấp mã yêu cầu và số điện thoại trùng với yêu cầu đã gửi.")}</p>
      </article>
      <section className="privacy-request-section" id="yeu-cau-quyen-du-lieu"><h2>{t("Gửi yêu cầu về dữ liệu")}</h2><PrivacyRequestForm user={user ? { name: user.name, contact: user.email || user.phone || '' } : null} /></section>
    </section>
  </main>;
}
