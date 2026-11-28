type LoginStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export const rememberedLoginKey = 'thienstore.remembered-login';
export function readRememberedLogin(storage: Pick<LoginStorage, 'getItem'>): string {
  try { const value = storage.getItem(rememberedLoginKey)?.trim() || ''; return value.length <= 254 ? value : ''; } catch { return ''; }
}
export function saveRememberedLogin(storage: Omit<LoginStorage, 'getItem'>, identifier: string, remember: boolean) {
  try {
    const value = identifier.trim();
    if (remember && value && value.length <= 254) storage.setItem(rememberedLoginKey, value);
    else storage.removeItem(rememberedLoginKey);
  } catch { /* Remembering an identifier is optional; login must keep working. */ }
}
