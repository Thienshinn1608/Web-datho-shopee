import nodemailer from 'nodemailer';
import { reportServerError } from '../shared/log.ts';

export class EmailDeliveryError extends Error {}

const defaultFromName = 'Dịch Vụ Đặt Hộ Shopee';

function smtpConfig() {
  const host = process.env.OTP_SMTP_HOST?.trim();
  const port = Number(process.env.OTP_SMTP_PORT || 587);
  const username = process.env.OTP_SMTP_USERNAME?.trim();
  const password = process.env.OTP_SMTP_PASSWORD?.trim();
  const fromEmail = process.env.OTP_FROM_EMAIL?.trim();
  const useTls = process.env.OTP_SMTP_USE_TLS === 'true';

  if (!host || !Number.isInteger(port) || port < 1 || port > 65535 || !username || !password || !fromEmail) {
    throw new EmailDeliveryError('Chưa cấu hình dịch vụ gửi email OTP. Vui lòng liên hệ quản trị viên.');
  }

  return { host, port, username, password, fromEmail, fromName: process.env.OTP_FROM_NAME?.trim() || defaultFromName, useTls };
}

export function requireEmailDelivery() {
  smtpConfig();
}

function verificationEmailHtml(code: string, fromName: string, introduction = 'Nhập mã xác minh tạm thời này để tiếp tục:') {
  return `<!doctype html>
<html>
  <body style="margin:0;background:#fff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,Helvetica,sans-serif;color:#202124">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#fff">
      <tr><td align="center" style="padding:48px 20px 60px">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px">
          <tr><td align="center">
            <table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 auto 16px"><tr><td align="center" valign="middle" style="width:56px;height:56px;border-radius:16px;background:#f2653b;color:#fff8ed;font-family:Arial,Helvetica,sans-serif;font-size:31px;font-weight:800;line-height:56px;text-align:center">N</td></tr></table>
            <div aria-label="Đặt Hộ Shopee" style="font-family:'Segoe UI',Arial,Helvetica,sans-serif;font-size:25px;line-height:1;font-weight:800;letter-spacing:-.055em;color:#202124">ĐẶT HỘ <span style="color:#ef6a39">SHOPEE</span></div>
            <p style="margin:42px 0 30px;color:#3f4650;font-size:16px;line-height:1.6">${introduction}</p>
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:424px;background:#f1f1f1;border-radius:16px"><tr><td style="padding:27px 28px;text-align:left;font-family:'Courier New',Courier,monospace;font-size:28px;line-height:1.2;letter-spacing:.18em;color:#5f6368;font-weight:500">${code}</td></tr></table>
            <p style="margin:30px 0 0;color:#4b5058;font-size:15px;line-height:1.7">Bạn không yêu cầu mã xác minh? Bạn có thể bỏ qua email này.</p>
            <p style="margin:46px 0 0;color:#8a9098;font-size:14px;line-height:1.7">Trân trọng,<br><strong style="color:#4b5058">${fromName}</strong></p>
          </td></tr>
        </table>
      </td></tr>
    </table>
  </body>
</html>`;
}

export async function sendVerificationEmail(email: string, code: string, purpose: 'verification' | 'staff-reset' = 'verification') {
  const config = smtpConfig();
  const staffReset = purpose === 'staff-reset';
  const introduction = staffReset ? 'Mã đặt lại mật khẩu nhân viên ThienStore của bạn (có hiệu lực trong 10 phút):' : 'Nhập mã xác minh tạm thời này để tiếp tục:';
  const transporter = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.useTls && config.port === 465,
    requireTLS: config.useTls,
    auth: { user: config.username, pass: config.password },
    connectionTimeout: 12_000,
    greetingTimeout: 12_000,
    socketTimeout: 12_000,
  });

  try {
    await transporter.sendMail({
      from: { name: config.fromName, address: config.fromEmail },
      to: email,
      subject: staffReset ? 'Khôi phục mật khẩu nhân viên | ThienStore' : 'Mã xác minh tạm thời của bạn | Đặt Hộ Shopee',
      text: `${introduction}\n\n${code}\n\nBạn không yêu cầu mã xác minh? Bạn có thể bỏ qua email này.\n\nTrân trọng,\n${config.fromName}`,
      html: verificationEmailHtml(code, config.fromName, introduction),
    });
  } catch (error) {
    reportServerError('OTP email delivery failed:', error);
    throw new EmailDeliveryError('Chưa gửi được email xác minh. Vui lòng thử lại sau.');
  } finally {
    transporter.close();
  }
}
