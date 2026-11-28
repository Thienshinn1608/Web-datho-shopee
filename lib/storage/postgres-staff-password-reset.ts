import { randomUUID, timingSafeEqual } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { normalizeEmail } from '../auth/customer-auth.ts';
import { EmailVerificationError, RegistrationCooldownError } from './errors.ts';
import { withPostgresTransaction } from './postgres.ts';
import { postgresLock } from './postgres-values.ts';

const lifetime = 10 * 60_000;
const cooldown = 60_000;
const otpShape = /^[a-f0-9]{64}$/;

export function createPostgresStaffPasswordResetStore(pool: Pool) {
  async function transaction<T>(action: (client: PoolClient) => Promise<T>) {
    return withPostgresTransaction(pool, async client => {
      // Match staff configuration locking so password/status/role changes and
      // recovery cannot race with each other.
      await postgresLock(client, 1_414_021_717, 'staff-configuration');
      return action(client);
    });
  }
  return {
    async start(input: { email: string; otpHash: string }, now = Date.now()): Promise<boolean> {
      const email = normalizeEmail(input.email);
      if (!otpShape.test(input.otpHash)) throw new Error('Invalid staff reset hash.');
      return transaction(async client => {
        const selected = (await client.query(
          "SELECT s.id,s.credential_version FROM staff_users s JOIN staff_roles r ON r.id=s.role_id WHERE s.email=$1 AND s.status='active' AND r.status='active' FOR UPDATE OF s", [email],
        )).rows[0];
        if (!selected) return false;
        const previous = (await client.query('SELECT last_sent_at FROM staff_password_resets WHERE staff_id=$1', [selected.id])).rows[0];
        if (previous && now - previous.last_sent_at.getTime() < cooldown) throw new RegistrationCooldownError('Vui lòng chờ 60 giây trước khi gửi lại mã OTP.');
        await client.query(
          'INSERT INTO staff_password_resets(staff_id,email,otp_hash,credential_version,expires_at,last_sent_at) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(staff_id) DO UPDATE SET email=EXCLUDED.email,otp_hash=EXCLUDED.otp_hash,credential_version=EXCLUDED.credential_version,expires_at=EXCLUDED.expires_at,last_sent_at=EXCLUDED.last_sent_at,attempts=0',
          [selected.id, email, input.otpHash, selected.credential_version, new Date(now + lifetime), new Date(now)],
        );
        return true;
      });
    },
    async cancel(email: string, otpHash: string): Promise<void> {
      await pool.query('DELETE FROM staff_password_resets WHERE email=$1 AND otp_hash=$2', [normalizeEmail(email), otpHash]);
    },
    async complete(rawEmail: string, otpHash: string, passwordHash: string, now = Date.now()): Promise<void> {
      const email = normalizeEmail(rawEmail);
      if (!otpShape.test(otpHash) || !/^[a-f0-9]{32}:[a-f0-9]{128}$/.test(passwordHash)) throw new EmailVerificationError('Mã OTP không hợp lệ hoặc đã hết hạn.');
      const completed = await transaction(async client => {
        const pending = (await client.query(
          'SELECT p.*,s.email AS current_email,s.status,s.credential_version AS current_credential_version,r.status AS role_status FROM staff_password_resets p JOIN staff_users s ON s.id=p.staff_id JOIN staff_roles r ON r.id=s.role_id WHERE p.email=$1 AND s.email=$1 FOR UPDATE OF p,s', [email],
        )).rows[0];
        if (!pending) return false;
        if (pending.expires_at.getTime() <= now || pending.current_email !== email || pending.status !== 'active' || pending.role_status !== 'active' || pending.credential_version !== pending.current_credential_version) {
          await client.query('DELETE FROM staff_password_resets WHERE staff_id=$1', [pending.staff_id]);
          return false;
        }
        if (pending.attempts >= 5) return false;
        if (!timingSafeEqual(Buffer.from(pending.otp_hash, 'hex'), Buffer.from(otpHash, 'hex'))) {
          await client.query('UPDATE staff_password_resets SET attempts=attempts+1 WHERE staff_id=$1', [pending.staff_id]);
          return false;
        }
        await client.query('UPDATE staff_users SET password_hash=$1,credential_version=credential_version+1,version=version+1,updated_at=clock_timestamp() WHERE id=$2', [passwordHash, pending.staff_id]);
        await client.query('DELETE FROM staff_password_resets WHERE staff_id=$1', [pending.staff_id]);
        await client.query('INSERT INTO staff_audit(id,actor,action,target_id) VALUES($1,$2,$3,$4)', [randomUUID(), 'staff:' + pending.staff_id, 'staff.password_reset', pending.staff_id]);
        return true;
      });
      // Failed-attempt counters must commit, rather than roll back with this error.
      if (!completed) throw new EmailVerificationError('Mã OTP không hợp lệ hoặc đã hết hạn.');
    },
  };
}

export type PostgresStaffPasswordResetStore = ReturnType<typeof createPostgresStaffPasswordResetStore>;
