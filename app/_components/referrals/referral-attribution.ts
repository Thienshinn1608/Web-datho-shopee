/** Only forward the public, bounded code; attribution is frozen by the OTP backend. */
export function referralFromQuery(value: unknown): string {
  if (typeof value !== 'string') return '';
  const code = value.trim().toUpperCase();
  return /^[A-Z0-9]{12}$/.test(code) ? code : '';
}
