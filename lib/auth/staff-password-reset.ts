import { hashPasswordResetOtp } from './customer-auth.ts';
import { createConfiguredLimiter } from '../shared/limit.ts';

/** A customer verification/reset code can never authorize a staff reset. */
export function hashStaffPasswordResetOtp(email: string, code: string) {
  return hashPasswordResetOtp(email, 'staff:' + code);
}

export const allowStaffResetSend = createConfiguredLimiter(6, 60_000);
export const allowStaffResetVerify = createConfiguredLimiter(10, 60_000);
export const allowStaffResetEmail = createConfiguredLimiter(5, 15 * 60_000);
