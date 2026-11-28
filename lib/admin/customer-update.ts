import { normalizeEmail, validateCustomerPassword } from '../auth/customer-auth.ts';
import { profileName } from '../auth/profile.ts';
import { CommerceError } from '../commerce/types.ts';

export type CustomerAdminUpdate = { name?: string; email?: string; phone?: string | null; status?: 'active' | 'locked'; password?: string };

export function validateCustomerAdminUpdate(input: Record<string, unknown>): CustomerAdminUpdate {
  const allowed = ['name', 'email', 'phone', 'status', 'password', 'passwordConfirmation'];
  if (Object.keys(input).some(key => !allowed.includes(key))) throw new CommerceError('Thông tin cập nhật không hợp lệ.');
  const value: CustomerAdminUpdate = {};
  try {
    if (input.name !== undefined) value.name = profileName(input.name);
    if (input.email !== undefined) {
      if (typeof input.email !== 'string') throw new CommerceError('Email không hợp lệ.');
      value.email = input.email.trim() ? normalizeEmail(input.email) : '';
    }
    if (input.phone !== undefined) {
      if (input.phone !== null && typeof input.phone !== 'string') throw new CommerceError('Số điện thoại không hợp lệ.');
      const phone = typeof input.phone === 'string' ? input.phone.trim() : '';
      if (phone && !/^0\d{9}$/.test(phone)) throw new CommerceError('Số điện thoại cần có 10 chữ số, bắt đầu bằng 0.');
      value.phone = phone || null;
    }
    if (input.status !== undefined) {
      if (input.status !== 'active' && input.status !== 'locked') throw new CommerceError('Trạng thái tài khoản không hợp lệ.');
      value.status = input.status;
    }
    if (input.password !== undefined || input.passwordConfirmation !== undefined) {
      value.password = validateCustomerPassword(input.password);
      if (input.passwordConfirmation !== value.password) throw new CommerceError('Mật khẩu nhập lại không khớp.');
    }
  } catch (error) {
    if (error instanceof Error) throw new CommerceError(error.message);
    throw error;
  }
  if (!Object.keys(value).length) throw new CommerceError('Chưa có thay đổi.');
  return value;
}
