import { createHmac, randomBytes, randomInt, scryptSync, timingSafeEqual } from 'node:crypto';

export const customerCookie = 'shopee_customer';
const sessionMs = 30 * 24 * 60 * 60 * 1000;

function secret() {
  const value = process.env.SESSION_SECRET;
  if (!value || value.length < 32) throw new Error('SESSION_SECRET must contain at least 32 characters');
  return value;
}

export function hashCustomerPassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`;
}

export function verifyCustomerPassword(password: string, stored: string) {
  const [salt, hash] = stored.split(':');
  if (!salt || !/^[a-f0-9]{128}$/i.test(hash || '')) return false;
  return timingSafeEqual(scryptSync(password, salt, 64), Buffer.from(hash, 'hex'));
}

function sign(payload: string) { return createHmac('sha256', secret()).update(`customer:${payload}`).digest('hex'); }

function passwordFingerprint(passwordHash: string) {
  return createHmac('sha256', secret()).update(`customer-password:${passwordHash}`).digest('hex');
}

export function createCustomerSession(id: string, now = Date.now(), passwordHash?: string) {
  const payload = `${id}.${now + sessionMs}${passwordHash ? `.${passwordFingerprint(passwordHash)}` : ''}`;
  return `${payload}.${sign(payload)}`;
}

export function readCustomerSession(token: string | undefined, now = Date.now()): string | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3 && parts.length !== 4) return null;
  const [id, expires] = parts;
  const signature = parts.at(-1) || '';
  if (!/^[a-f0-9-]{36}$/i.test(id || '') || !/^\d+$/.test(expires || '') || !/^[a-f0-9]{64}$/i.test(signature) || !Number.isSafeInteger(Number(expires)) || Number(expires) <= now) return null;
  if (parts.length === 4 && !/^[a-f0-9]{64}$/i.test(parts[2])) return null;
  const actual = Buffer.from(sign(parts.slice(0, -1).join('.')), 'hex');
  return timingSafeEqual(actual, Buffer.from(signature, 'hex')) ? id : null;
}

export function customerSessionMatchesPassword(token: string, passwordHash: string, now = Date.now()): boolean {
  if (!readCustomerSession(token, now)) return false;
  const parts = token.split('.');
  return parts.length === 4 && timingSafeEqual(Buffer.from(parts[2], 'hex'), Buffer.from(passwordFingerprint(passwordHash), 'hex'));
}
export function customerSessionAfterRevocation(token:string,revokedAt:unknown):boolean {
  if(revokedAt===undefined||revokedAt===null)return true;
  const timestamp=typeof revokedAt==='string'?Date.parse(revokedAt):NaN;
  const issued=Number(token.split('.')[1])-sessionMs;
  return Number.isFinite(timestamp)&&Number.isSafeInteger(issued)&&issued>timestamp;
}

export function normalizeEmail(value: unknown) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Email không hợp lệ.');
  return email;
}

export function validateCustomerPassword(value: unknown) {
  if (
    typeof value !== 'string' || value.length < 10 || value.length > 200 ||
    !/[a-z]/.test(value) || !/[A-Z]/.test(value) || !/\d/.test(value) || !/[^A-Za-z0-9]/.test(value)
  ) throw new Error('Mật khẩu cần từ 10 ký tự, gồm chữ hoa, chữ thường, số và ký tự đặc biệt.');
  return value;
}

export function validateRegistration(value: unknown) {
  if (!value || typeof value !== 'object') throw new Error('Dữ liệu không hợp lệ.');
  const data = value as Record<string, unknown>;
  const name = typeof data.name === 'string' ? data.name.trim() : '';
  if (name.length < 2 || name.length > 100) throw new Error('Vui lòng nhập họ và tên hợp lệ.');
  const email = normalizeEmail(data.email);
  const password = validateCustomerPassword(data.password);
  return { name, email, password };
}

export function validateLogin(value: unknown) {
  if (!value || typeof value !== 'object') throw new Error('Dữ liệu không hợp lệ.');
  const data = value as Record<string, unknown>;
  const identifier = typeof data.identifier === 'string' ? data.identifier.trim() : '';
  const password = data.password;
  if (identifier.includes('@')) normalizeEmail(identifier);
  else if (!/^0\d{9}$/.test(identifier)) throw new Error('Vui lòng nhập email hoặc số điện thoại hợp lệ.');
  if (typeof password !== 'string' || !password || password.length > 200) throw new Error('Mật khẩu không hợp lệ.');
  return { identifier: identifier.toLowerCase(), password };
}

export function generateEmailOtp() {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

export function hashEmailOtp(email: string, code: string) {
  return createHmac('sha256', secret()).update(`email-verification:${email}:${code}`).digest('hex');
}

export function hashPasswordResetOtp(email: string, code: string) {
  return createHmac('sha256', secret()).update(`password-reset:${email}:${code}`).digest('hex');
}

export function safeNextPath(value: string | undefined) {
  if (!value || value.length > 2048 || !value.startsWith('/') || value.startsWith('//') || /[\\\u0000-\u0020\u007f]/.test(value) || /%2f|%5c|%00/i.test(value)) return '/khach-hang';
  try {
    const target = new URL(value, 'https://internal.invalid');
    const allowed = ['/dat-ho', '/tai-khoan-moi', '/khach-hang', '/gio-hang', '/don-hang', '/san-pham', '/thanh-toan', '/san-pham-so', '/thue-bao', '/ho-tro', '/thong-bao', '/thong-tin-tai-khoan', '/gioi-thieu'];
    if (target.origin !== 'https://internal.invalid' || !allowed.some(path => target.pathname === path || target.pathname.startsWith(`${path}/`))) return '/khach-hang';
    return `${target.pathname}${target.search}${target.hash}`;
  } catch { return '/khach-hang'; }
}
