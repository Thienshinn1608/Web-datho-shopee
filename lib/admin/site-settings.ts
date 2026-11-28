import { CommerceError } from '../commerce/types.ts';

export type PublicSiteSettings = {
  controllerName: string;
  supportEmail: string;
  discordUrl: string;
  telegramUrl: string;
  supportHours: string;
};
export type SiteSettings = PublicSiteSettings & { configured: boolean; version: number; updatedAt: string | null };
export type SettingsAudit = { id: string; actor: string; version: number; createdAt: string };
export type SettingsResponse = { settings: SiteSettings; audit: SettingsAudit[] };
const limits = { controllerName: 150, supportEmail: 254, discordUrl: 500, telegramUrl: 500, supportHours: 200 } as const;

export function validateSiteSettings(input: unknown): PublicSiteSettings {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new CommerceError('Cài đặt không hợp lệ.');
  const values = input as Record<string, unknown>;
  const output = {} as PublicSiteSettings;
  for (const key of Object.keys(limits) as (keyof PublicSiteSettings)[]) {
    const value = values[key];
    if (typeof value !== 'string' || value.length > limits[key] || /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value)) throw new CommerceError('Thông tin cài đặt không hợp lệ: ' + key + '.');
    output[key] = value.trim();
  }
  if (output.supportEmail && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(output.supportEmail)) throw new CommerceError('Email hỗ trợ không hợp lệ.');
  output.supportEmail = output.supportEmail.toLowerCase();
  for (const key of ['discordUrl', 'telegramUrl'] as const) {
    if (!output[key]) continue;
    let url: URL;
    try { url = new URL(output[key]); } catch { throw new CommerceError('Liên kết kết nối không hợp lệ.'); }
    if (url.protocol !== 'https:' || url.username || url.password || !url.hostname.includes('.')) throw new CommerceError('Liên kết kết nối phải là HTTPS và không chứa thông tin đăng nhập.');
    output[key] = url.toString();
  }
  return output;
}

export function environmentSiteSettings(environment: Readonly<Record<string, string | undefined>>): PublicSiteSettings {
  const values = {
    controllerName: environment.PRIVACY_CONTROLLER_NAME || '',
    supportEmail: environment.NEXT_PUBLIC_SUPPORT_EMAIL || environment.PRIVACY_CONTACT_EMAIL || '',
    discordUrl: environment.NEXT_PUBLIC_DISCORD_URL || '',
    telegramUrl: environment.NEXT_PUBLIC_TELEGRAM_URL || '',
    supportHours: '',
  };
  // Invalid owner configuration must never turn into an unsafe public link.
  const output: PublicSiteSettings = { controllerName: '', supportEmail: '', discordUrl: '', telegramUrl: '', supportHours: '' };
  for (const key of Object.keys(output) as (keyof PublicSiteSettings)[]) {
    try { output[key] = validateSiteSettings({ ...output, [key]: values[key] })[key]; } catch { /* Omit invalid fallback values. */ }
  }
  return output;
}

export function settingsVersion(value: unknown): number {
  if (!Number.isSafeInteger(value) || Number(value) < 1 || Number(value) >= 2147483647) throw new CommerceError('Phiên bản cài đặt không hợp lệ.');
  return Number(value);
}
