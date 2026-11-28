import { randomUUID, timingSafeEqual } from 'node:crypto';
import type { Pool, PoolClient, QueryResultRow } from 'pg';
import { hashCustomerPassword, normalizeEmail } from '../auth/customer-auth.ts';
import { validateCustomerAdminUpdate } from '../admin/customer-update.ts';
import { EmailVerificationError, RegistrationCooldownError } from './errors.ts';
import { withPostgresTransaction } from './postgres.ts';
import { bindVerifiedReferral } from './postgres-referrals.ts';
import { referralCode } from '../referrals/types.ts';
import { profileName, profilePhone } from '../auth/profile.ts';
import { CommerceError } from '../commerce/types.ts';
import { currentAuditActor } from '../admin/audit-context.ts';

export type PostgresCustomer = {
  status:'active'|'locked'; sessionsRevokedAt:string|null;
  id: string; name: string; email: string; phone: string | null; passwordHash: string;
  privacyConsentVersion: string; privacyConsentedAt: string; createdAt: string;
};
export type PostgresRegistrationDetails = { name: string; passwordHash: string; privacyConsentVersion: string; referralCode?: string };
export type PostgresCustomerFilters = { query?: string; contact?: 'all' | 'email' | 'phone'; orders?: 'all' | 'with' | 'without'; id?: string };
type CustomerRow = QueryResultRow & {
  status:'active'|'locked'; sessions_revoked_at:Date|null;
  id: string; name: string; email: string; phone: string | null; password_hash: string;
  privacy_consent_version: string; privacy_consented_at: Date | null; created_at: Date;
};
type PendingRow = QueryResultRow & {
  otp_hash: string; expires_at: Date; attempts: number; last_sent_at: Date;
  name?: string; password_hash?: string; privacy_consent_version?: string; referral_code?: string;
};
type Outcome<T> = { ok: true; value: T } | { ok: false; error: Error };
const otpLifetimeMs = 10 * 60_000;
const resendCooldownMs = 60_000;
const maxOtpAttempts = 5;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

export class PostgresAuthError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) { super(message); this.name = 'PostgresAuthError'; this.status = status; }
}

function timestamp(value: number): Date {
  if (!Number.isSafeInteger(value) || !Number.isFinite(new Date(value).getTime())) throw new PostgresAuthError('Thời gian không hợp lệ.');
  return new Date(value);
}
function customer(row: CustomerRow): PostgresCustomer {
  return {
    status:row.status,sessionsRevokedAt:row.sessions_revoked_at?.toISOString()??null,
    id: row.id, name: row.name, email: row.email, phone: row.phone, passwordHash: row.password_hash,
    privacyConsentVersion: row.privacy_consent_version,
    privacyConsentedAt: row.privacy_consented_at?.toISOString() ?? '', createdAt: row.created_at.toISOString(),
  };
}
function passwordHash(value: string): string {
  if (typeof value !== 'string' || !/^[a-f0-9]{32}:[a-f0-9]{128}$/i.test(value)) throw new PostgresAuthError('Mã băm mật khẩu không hợp lệ.');
  return value;
}
function details(input: PostgresRegistrationDetails): PostgresRegistrationDetails {
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  const consent = typeof input.privacyConsentVersion === 'string' ? input.privacyConsentVersion : '';
  if (name.length < 2 || name.length > 100 || /[\u0000-\u001f\u007f]/.test(name) || !consent || consent.length > 200) {
    throw new PostgresAuthError('Vui lòng hoàn tất thông tin đăng ký hợp lệ.');
  }
  return { name, passwordHash: passwordHash(input.passwordHash), privacyConsentVersion: consent,referralCode:referralCode(input.referralCode) };
}
function otpDigest(value: string): string {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) throw new PostgresAuthError('Mã băm OTP không hợp lệ.');
  return value;
}
function matchesOtp(actual: string, expected: string): boolean {
  return typeof actual === 'string' && /^[a-f0-9]{64}$/.test(actual) && /^[a-f0-9]{64}$/.test(expected) &&
    timingSafeEqual(Buffer.from(actual,'hex'),Buffer.from(expected,'hex'));
}
function safeNumber(value: unknown): number {
  const result = Number(value);
  if (!Number.isSafeInteger(result) || result < 0) throw new PostgresAuthError('Giá trị thống kê vượt giới hạn hỗ trợ.',500);
  return result;
}
async function lockEmail(client: PoolClient, email: string): Promise<void> {
  // Includes schema identity so isolated test/tenant schemas do not share locks.
  // Lock absent rows too: SELECT FOR UPDATE alone cannot serialize first sends.
  await client.query("SELECT pg_catalog.pg_advisory_xact_lock($1, pg_catalog.hashtext(pg_catalog.current_schema()::text || ':' || $2::text))",[1_414_021_714,email]);
}

/** Async PostgreSQL identity domain. No SQLite import or implicit migration. */
export function createPostgresAuthStore(pool: Pool) {
  async function getCustomerByEmail(rawEmail: string): Promise<PostgresCustomer | null> {
    const email = normalizeEmail(rawEmail);
    const result = await pool.query<CustomerRow>('SELECT * FROM users WHERE email=$1',[email]);
    return result.rows[0] ? customer(result.rows[0]) : null;
  }
  async function startOtp(kind: 'registration' | 'reset', rawEmail: string, hash: string, now: number, registration?: PostgresRegistrationDetails): Promise<void> {
    const email = normalizeEmail(rawEmail); const sentAt = timestamp(now); otpDigest(hash);
    const expiresAt = timestamp(now + otpLifetimeMs);
    const table = kind === 'registration' ? 'pending_registrations' : 'password_resets';
    await withPostgresTransaction(pool,async client => {
      await lockEmail(client,email);
      const previous = await client.query<PendingRow>('SELECT last_sent_at FROM ' + table + ' WHERE email=$1 FOR UPDATE',[email]);
      if (previous.rows[0] && now - previous.rows[0].last_sent_at.getTime() < resendCooldownMs) {
        throw new RegistrationCooldownError('Vui lòng đợi 60 giây trước khi gửi lại mã.');
      }
      if (kind === 'registration') {
        await client.query('INSERT INTO pending_registrations(email,name,password_hash,privacy_consent_version,otp_hash,expires_at,attempts,last_sent_at,referral_code) VALUES($1,$2,$3,$4,$5,$6,0,$7,$8) ' +
          'ON CONFLICT(email) DO UPDATE SET name=excluded.name,password_hash=excluded.password_hash,privacy_consent_version=excluded.privacy_consent_version,otp_hash=excluded.otp_hash,expires_at=excluded.expires_at,attempts=0,last_sent_at=excluded.last_sent_at',
        [email,registration?.name ?? '',registration?.passwordHash ?? '',registration?.privacyConsentVersion ?? '',hash,expiresAt,sentAt,registration?.referralCode??'']);
      } else {
        await client.query('INSERT INTO password_resets(email,otp_hash,expires_at,attempts,last_sent_at) VALUES($1,$2,$3,0,$4) ' +
          'ON CONFLICT(email) DO UPDATE SET otp_hash=excluded.otp_hash,expires_at=excluded.expires_at,attempts=0,last_sent_at=excluded.last_sent_at',[email,hash,expiresAt,sentAt]);
      }
    });
  }
  async function cancelOtp(table: 'pending_registrations' | 'password_resets', rawEmail: string, hash: string): Promise<void> {
    const email = normalizeEmail(rawEmail); otpDigest(hash);
    await withPostgresTransaction(pool,async client => {
      await lockEmail(client,email);
      // A delayed SMTP failure may cancel only the code it attempted to send.
      await client.query('DELETE FROM ' + table + ' WHERE email=$1 AND otp_hash=$2',[email,hash]);
    });
  }
  async function consumeOtp<T>(table: 'pending_registrations' | 'password_resets', rawEmail: string, hash: string, now: number, action: (client: PoolClient, email: string, row: PendingRow) => Promise<T>): Promise<T> {
    const email = normalizeEmail(rawEmail); timestamp(now);
    const outcome = await withPostgresTransaction<Outcome<T>>(pool,async client => {
      await lockEmail(client,email);
      const selected = await client.query<PendingRow>('SELECT * FROM ' + table + ' WHERE email=$1 FOR UPDATE',[email]);
      const pending = selected.rows[0];
      if (!pending || pending.expires_at.getTime() <= now || pending.attempts >= maxOtpAttempts) {
        await client.query('DELETE FROM ' + table + ' WHERE email=$1',[email]);
        return { ok: false,error: new EmailVerificationError('Mã đã hết hạn. Vui lòng gửi lại mã mới.') };
      }
      if (!matchesOtp(hash,pending.otp_hash)) {
        if (pending.attempts >= maxOtpAttempts - 1) await client.query('DELETE FROM ' + table + ' WHERE email=$1',[email]);
        else await client.query('UPDATE ' + table + ' SET attempts=attempts+1 WHERE email=$1',[email]);
        // Return, then throw AFTER COMMIT; rolling back would erase attempt counts.
        return { ok: false,error: new EmailVerificationError('Mã OTP không đúng hoặc đã vượt quá số lần thử.') };
      }
      const value = await action(client,email,pending);
      await client.query('DELETE FROM ' + table + ' WHERE email=$1',[email]);
      return { ok: true,value };
    });
    if (!outcome.ok) throw outcome.error;
    return outcome.value;
  }

  return {
    async updateCustomerAdmin(id:string,input:Record<string,unknown>):Promise<PostgresCustomer>{
      if(!uuid.test(id))throw new CommerceError('Không tìm thấy tài khoản.',404);
      const patch = validateCustomerAdminUpdate(input);
      const nextHash = patch.password === undefined ? null : hashCustomerPassword(patch.password);
      try { return await withPostgresTransaction(pool,async client=>{
        // Serialize edits to one customer before locking both old/new OTP identities.
        await client.query('SELECT pg_catalog.pg_advisory_xact_lock($1,pg_catalog.hashtext($2))',[1_414_021_718,id]);
        const found = (await client.query<CustomerRow>('SELECT * FROM users WHERE id=$1',[id])).rows[0];
        if (!found) throw new CommerceError('Không tìm thấy tài khoản.',404);
        const emails = [...new Set([found.email,patch.email ?? found.email].filter(Boolean))].sort();
        for (const email of emails) await lockEmail(client,email);
        const previous = (await client.query<CustomerRow>('SELECT * FROM users WHERE id=$1 FOR UPDATE',[id])).rows[0];
        const email = patch.email ?? previous.email;
        const phone = patch.phone === undefined ? previous.phone : patch.phone;
        if (!email && !phone) throw new CommerceError('Tài khoản phải có email hoặc số điện thoại để đăng nhập.');
        const emailChanged = email !== previous.email;
        const phoneChanged = phone !== previous.phone;
        const revoke = emailChanged || phoneChanged || nextHash !== null || (patch.status !== undefined && patch.status !== previous.status);
        const result = await client.query<CustomerRow>(`UPDATE users SET name=$2,email=$3,phone=$4,status=$5,password_hash=coalesce($6,password_hash),
          sessions_revoked_at=CASE WHEN $7 THEN clock_timestamp() ELSE sessions_revoked_at END,
          email_verified_at=CASE WHEN $8 THEN NULL ELSE email_verified_at END WHERE id=$1 RETURNING *`,
          [id,patch.name ?? previous.name,email,phone,patch.status ?? previous.status,nextHash,revoke,emailChanged]);
        if (revoke && emails.length) {
          await client.query('DELETE FROM password_resets WHERE email=ANY($1::text[])',[emails]);
          if (emailChanged) await client.query('DELETE FROM pending_registrations WHERE email=ANY($1::text[])',[emails]);
        }
        await client.query('INSERT INTO commerce_audit(id,action,target_id,details) VALUES($1,$2,$3,$4)',[randomUUID(),'customer.profile.updated',id,JSON.stringify({actor:currentAuditActor()??'system',status:result.rows[0].status,nameChanged:patch.name!==undefined&&patch.name!==previous.name,emailChanged,phoneChanged,passwordChanged:nextHash!==null,sessionsRevoked:revoke})]);
        return customer(result.rows[0]);
      }); } catch (error) {
        if ((error as {code?:string})?.code === '23505') throw new CommerceError('Email hoặc số điện thoại đã được tài khoản khác sử dụng.',409);
        throw error;
      }
    },
    async updateCustomerProfile(id: string, name: unknown, phone?: unknown): Promise<PostgresCustomer> {
      if (!uuid.test(id)) throw new CommerceError('Không tìm thấy tài khoản.',404);
      const nextName = profileName(name);
      const checkedPhone = phone === undefined ? undefined : profilePhone(phone);
      try { return await withPostgresTransaction(pool, async client => {
        await client.query('SELECT pg_catalog.pg_advisory_xact_lock($1,pg_catalog.hashtext($2))',[1_414_021_718,id]);
        const previous = (await client.query<CustomerRow>('SELECT * FROM users WHERE id=$1 FOR UPDATE',[id])).rows[0];
        if (!previous) throw new CommerceError('Không tìm thấy tài khoản.',404);
        const nextPhone = checkedPhone === undefined ? previous.phone : checkedPhone;
        if (!previous.email && !nextPhone) throw new CommerceError('Tài khoản phải có email hoặc số điện thoại để đăng nhập.');
        const phoneChanged = nextPhone !== previous.phone;
        const result = await client.query<CustomerRow>(`UPDATE users SET name=$2,phone=$3,
          sessions_revoked_at=CASE WHEN $4 THEN clock_timestamp() ELSE sessions_revoked_at END WHERE id=$1 RETURNING *`,[id,nextName,nextPhone,phoneChanged]);
        return customer(result.rows[0]);
      }); } catch (error) {
        if ((error as {code?:string})?.code === '23505') throw new CommerceError('Số điện thoại đã được tài khoản khác sử dụng.',409);
        throw error;
      }
    },
    async changeCustomerPassword(id: string, expectedHash: string, nextHash: string): Promise<void> {
      if (!uuid.test(id)) throw new CommerceError('Không tìm thấy tài khoản.',404);
      passwordHash(expectedHash); passwordHash(nextHash);
      await withPostgresTransaction(pool,async client => {
        const result = await client.query('UPDATE users SET password_hash=$3 WHERE id=$1 AND password_hash=$2 RETURNING email',[id,expectedHash,nextHash]);
        if (!result.rows[0]) throw new CommerceError('Phiên đăng nhập đã thay đổi. Vui lòng đăng nhập lại.',409);
        // A previously issued reset code must not overwrite this password change.
        if (result.rows[0].email) await client.query('DELETE FROM password_resets WHERE email=$1',[result.rows[0].email]);
      });
    },
    async createCustomer(name: string, phone: string, hash: string, consent = ''): Promise<PostgresCustomer> {
      const cleanName = typeof name === 'string' ? name.trim() : '';
      if (cleanName.length < 2 || cleanName.length > 100 || !/^0\d{9}$/.test(phone) || consent.length > 200) throw new PostgresAuthError('Thông tin khách hàng không hợp lệ.');
      passwordHash(hash);
      const created = new Date();
      const result = await pool.query<CustomerRow>('INSERT INTO users(id,name,email,phone,password_hash,privacy_consent_version,privacy_consented_at,created_at) VALUES($1,$2,\'\',$3,$4,$5,$6,$7) RETURNING *',
        [randomUUID(),cleanName,phone,hash,consent,consent ? created : null,created]);
      return customer(result.rows[0]);
    },
    async getCustomer(id: string): Promise<PostgresCustomer | null> {
      if (typeof id !== 'string' || !uuid.test(id)) return null;
      const result = await pool.query<CustomerRow>('SELECT * FROM users WHERE id=$1',[id]);
      return result.rows[0] ? customer(result.rows[0]) : null;
    },
    async getCustomerByPhone(phone: string): Promise<PostgresCustomer | null> {
      if (typeof phone !== 'string' || !/^0\d{9}$/.test(phone)) return null;
      const result = await pool.query<CustomerRow>('SELECT * FROM users WHERE phone=$1',[phone]);
      return result.rows[0] ? customer(result.rows[0]) : null;
    },
    getCustomerByEmail,
    startEmailOtp(input: { email: string; otpHash: string; referralCode?: string }, now = Date.now()) {
      return startOtp('registration',input.email,input.otpHash,now,{name:'',passwordHash:'',privacyConsentVersion:'',referralCode:referralCode(input.referralCode)});
    },
    startEmailRegistration(input: PostgresRegistrationDetails & { email: string; otpHash: string }, now = Date.now()) {
      return startOtp('registration',input.email,input.otpHash,now,details(input));
    },
    startPasswordReset(input: { email: string; otpHash: string }, now = Date.now()) {
      return startOtp('reset',input.email,input.otpHash,now);
    },
    async updatePendingEmailRegistration(input: PostgresRegistrationDetails & { email: string }): Promise<void> {
      const email = normalizeEmail(input.email); const checked = details(input);
      const result = await pool.query('UPDATE pending_registrations SET name=$1,password_hash=$2,privacy_consent_version=$3 WHERE email=$4',
        [checked.name,checked.passwordHash,checked.privacyConsentVersion,email]);
      if (!result.rowCount) throw new EmailVerificationError('Mã OTP không còn hiệu lực. Vui lòng gửi lại mã.');
    },
    cancelEmailRegistration(email: string, hash: string) { return cancelOtp('pending_registrations',email,hash); },
    cancelPasswordReset(email: string, hash: string) { return cancelOtp('password_resets',email,hash); },
    completeEmailRegistration(email: string, hash: string, now = Date.now(), registration?: PostgresRegistrationDetails): Promise<PostgresCustomer> {
      return consumeOtp('pending_registrations',email,hash,now,async (client,normalized,pending) => {
        const checked = details(registration ?? { name: pending.name ?? '',passwordHash: pending.password_hash ?? '',privacyConsentVersion: pending.privacy_consent_version ?? '' });
        if ((await client.query('SELECT id FROM users WHERE email=$1',[normalized])).rowCount) throw new EmailVerificationError('Email đã được đăng ký.');
        const created = timestamp(now);
        const result = await client.query<CustomerRow>('INSERT INTO users(id,name,email,password_hash,privacy_consent_version,privacy_consented_at,created_at,email_verified_at) VALUES($1,$2,$3,$4,$5,$6,$6,$6) RETURNING *',
          [randomUUID(),checked.name,normalized,checked.passwordHash,checked.privacyConsentVersion,created]);
        await bindVerifiedReferral(client,result.rows[0].id,normalized,pending.referral_code,created);
        return customer(result.rows[0]);
      });
    },
    completePasswordReset(email: string, hash: string, nextPasswordHash: string, now = Date.now()): Promise<void> {
      passwordHash(nextPasswordHash);
      return consumeOtp('password_resets',email,hash,now,async (client,normalized) => {
        // Existing customer sessions are credential-bound: updating this hash
        // invalidates the old password fingerprint without a separate session DB.
        const result = await client.query('UPDATE users SET password_hash=$1,email_verified_at=coalesce(email_verified_at,$3) WHERE email=$2',[nextPasswordHash,normalized,timestamp(now)]);
        if (!result.rowCount) throw new EmailVerificationError('Email chưa được đăng ký.');
      });
    },
    async listAdminCustomers(filters: PostgresCustomerFilters = {}, page = 1, pageSize = 12) {
      return withPostgresTransaction(pool,async client => {
        const cte = 'WITH legacy_refunds AS (' +
          'SELECT request_id,SUM(amount) AS amount FROM legacy_support_refunds GROUP BY request_id),' +
          'digital_refunds AS (SELECT c.order_id,SUM(r.amount) AS amount FROM commerce_refunds r JOIN commerce_claims c ON c.id=r.claim_id GROUP BY c.order_id),' +
          'order_rows AS (SELECT r.user_id,r.created_at,CASE WHEN r.payment_status=\'confirmed\' THEN GREATEST(r.fee_amount-COALESCE(f.amount,0),0) ELSE 0 END AS paid_amount FROM requests r LEFT JOIN legacy_refunds f ON f.request_id=r.id WHERE r.user_id IS NOT NULL ' +
          'UNION ALL SELECT o.user_id,o.created_at,CASE WHEN o.payment_status IN (\'confirmed\',\'partially_refunded\') THEN GREATEST(o.total_amount-COALESCE(f.amount,0),0) ELSE 0 END FROM commerce_orders o LEFT JOIN digital_refunds f ON f.order_id=o.id WHERE o.user_id IS NOT NULL),' +
          'customer_orders AS (SELECT user_id,COUNT(*) AS order_count,SUM(paid_amount) AS paid_amount,MAX(created_at) AS last_order_at FROM order_rows GROUP BY user_id),' +
          'active_subscriptions AS (SELECT user_id,COUNT(*) AS active_subscription_count FROM commerce_subscriptions WHERE status IN (\'active\',\'cancelled\') AND ends_at>$1 AND user_id IS NOT NULL GROUP BY user_id),' +
          'customer_rows AS (SELECT u.id,u.name,u.email,u.phone,u.created_at,u.status,COALESCE(o.order_count,0) AS order_count,COALESCE(o.paid_amount,0) AS paid_amount,COALESCE(s.active_subscription_count,0) AS active_subscription_count,o.last_order_at FROM users u LEFT JOIN customer_orders o ON o.user_id=u.id LEFT JOIN active_subscriptions s ON s.user_id=u.id) ';
        const clauses: string[] = []; const parameters: unknown[] = [new Date()];
        const query = typeof filters.query === 'string' ? filters.query.trim().slice(0,100) : '';
        if (query) {
          parameters.push(query); const parameter = '$' + parameters.length;
          clauses.push('(strpos(lower(name),lower(' + parameter + '))>0 OR strpos(lower(email),lower(' + parameter + '))>0 OR strpos(COALESCE(phone,\'\'),' + parameter + ')>0 OR strpos(lower(id::text),lower(' + parameter + '))>0)');
        }
        if (filters.id) {
          if (!uuid.test(filters.id)) clauses.push('false');
          else { parameters.push(filters.id); clauses.push('id=$' + parameters.length); }
        }
        if (filters.contact === 'email') clauses.push('email<>\'\'');
        if (filters.contact === 'phone') clauses.push('COALESCE(phone,\'\')<>\'\'');
        if (filters.orders === 'with') clauses.push('order_count>0');
        if (filters.orders === 'without') clauses.push('order_count=0');
        const where = clauses.length ? 'WHERE ' + clauses.join(' AND ') : '';
        const total = safeNumber((await client.query(cte + 'SELECT COUNT(*) AS total FROM customer_rows ' + where,parameters)).rows[0].total);
        const size = Number.isSafeInteger(pageSize) ? Math.max(1,Math.min(50,pageSize)) : 12;
        const pageCount = Math.max(1,Math.ceil(total / size));
        const current = Number.isSafeInteger(page) ? Math.max(1,Math.min(pageCount,page)) : 1;
        const selected = await client.query(cte + 'SELECT * FROM customer_rows ' + where + ' ORDER BY created_at DESC,id DESC LIMIT $' + (parameters.length + 1) + ' OFFSET $' + (parameters.length + 2),[...parameters,size,(current - 1) * size]);
        const summary = (await client.query(cte + 'SELECT COUNT(*) AS customers,COUNT(*) FILTER(WHERE order_count>0) AS with_orders,COALESCE(SUM(active_subscription_count),0) AS active_subscriptions,COALESCE(SUM(paid_amount),0) AS total_paid FROM customer_rows',[parameters[0]])).rows[0];
        const items = selected.rows.map(row => ({ id: String(row.id),status: row.status as 'active'|'locked',name: String(row.name),email: String(row.email),phone: row.phone === null ? null : String(row.phone),createdAt: (row.created_at as Date).toISOString(),orderCount: safeNumber(row.order_count),paidAmount: safeNumber(row.paid_amount),activeSubscriptionCount: safeNumber(row.active_subscription_count),lastOrderAt: row.last_order_at ? (row.last_order_at as Date).toISOString() : null }));
        return { items,total,page: current,pageSize: size,pageCount,summary: { customers: safeNumber(summary.customers),withOrders: safeNumber(summary.with_orders),activeSubscriptions: safeNumber(summary.active_subscriptions),totalPaid: safeNumber(summary.total_paid) } };
      },{ isolation: 'repeatable read',readOnly: true });
    },
  };
}

export type PostgresAuthStore = ReturnType<typeof createPostgresAuthStore>;
