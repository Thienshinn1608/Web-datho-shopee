import { CommerceError } from '../commerce/types.ts';
import { validateCustomerPassword } from './customer-auth.ts';

export function profileName(value: unknown): string {
  const name = typeof value === 'string' ? value.trim() : '';
  if (name.length < 2 || name.length > 100 || /[\u0000-\u001f\u007f]/.test(name)) throw new CommerceError('Vui lòng nhập họ và tên hợp lệ.');
  return name;
}
export function profilePhone(value: unknown): string | null {
  if (value !== null && typeof value !== 'string') throw new CommerceError('Số điện thoại không hợp lệ.');
  const phone = typeof value === 'string' ? value.trim() : '';
  if (phone && !/^0[0-9]{9}$/.test(phone)) throw new CommerceError('Số điện thoại cần có 10 chữ số, bắt đầu bằng 0.');
  return phone || null;
}
export function passwordChange(data: Record<string, unknown>) {
  if (typeof data.currentPassword !== 'string' || !data.currentPassword || data.currentPassword.length > 200) throw new CommerceError('Vui lòng nhập mật khẩu hiện tại.');
  let password: string;
  try { password = validateCustomerPassword(data.password); } catch (error) { throw new CommerceError(error instanceof Error ? error.message : 'Mật khẩu không hợp lệ.'); }
  if (password !== data.passwordConfirmation) throw new CommerceError('Mật khẩu xác nhận không khớp.');
  return { currentPassword: data.currentPassword, password };
}
