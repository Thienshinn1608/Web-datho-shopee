'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { notifyCartChanged } from './cart-count.ts';

export class CommerceApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'CommerceApiError';
    this.status = status;
  }
}

export async function commerceApi<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, cache: 'no-store', headers: { ...(init?.body ? { 'Content-Type': 'application/json' } : {}), ...init?.headers } });
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) {
    window.location.assign(url.startsWith('/api/admin/') ? '/admin/login' : '/dang-nhap?next=' + encodeURIComponent(window.location.pathname));
    throw new CommerceApiError('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.', response.status);
  }
  if (!response.ok) throw new CommerceApiError(typeof data?.error === 'string' && data.error ? data.error : 'Không thể xử lý. Vui lòng thử lại.', response.status);
  if (url.split('?')[0] === '/api/cart' && data.cart) notifyCartChanged(data.cart);
  else if (url === '/api/checkout' && init?.method === 'POST') notifyCartChanged();
  return data as T;
}

export function useCommerceData<T>(url: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [settledUrl, setSettledUrl] = useState('');
  const requestVersion = useRef(0);
  const refresh = useCallback(async () => {
    const version = ++requestVersion.current;
    setLoading(true);
    try { const result = await commerceApi<T>(url); if (version === requestVersion.current) { setData(result); setError(''); } return result; }
    catch (cause) { if (version === requestVersion.current) setError(errorMessage(cause)); return null; }
    finally { if (version === requestVersion.current) { setLoading(false); setSettledUrl(url); } }
  }, [url]);
  useEffect(() => {
    const version = ++requestVersion.current;
    const controller = new AbortController();
    void commerceApi<T>(url, { signal: controller.signal }).then(result => {
      if (version === requestVersion.current) { setData(result); setError(''); }
    }).catch(cause => { if (version === requestVersion.current) { setData(null); setError(errorMessage(cause)); } })
      .finally(() => { if (version === requestVersion.current) { setLoading(false); setSettledUrl(url); } });
    return () => { requestVersion.current += 1; controller.abort(); };
  }, [url]);
  return { data: settledUrl === url ? data : null, error: settledUrl === url ? error : '', loading: loading || settledUrl !== url, refresh, setData, setError };
}

export function errorMessage(cause: unknown) { return cause instanceof Error ? cause.message : 'Có lỗi xảy ra. Vui lòng thử lại.'; }
export function money(value: number, locale: 'vi' | 'en' = 'vi') { return value.toLocaleString(locale === 'en' ? 'en-US' : 'vi-VN') + (locale === 'en' ? ' ₫' : 'đ'); }
export function dateTime(value: string | null | undefined, locale: 'vi' | 'en' = 'vi') { return value ? new Date(value).toLocaleString(locale === 'en' ? 'en-GB' : 'vi-VN') : '—'; }
export const orderStatus: Record<string, string> = { pending_payment: 'Chờ thanh toán', paid: 'Đã nhận tiền', fulfilled: 'Đã giao hàng', cancelled: 'Đã hủy', expired: 'Hết hạn', refunded: 'Đã hoàn tiền' };
export const claimStatus: Record<string, string> = { open: 'Đang tiếp nhận', rejected: 'Đã từ chối', replaced: 'Đã thay thế', refund_approved: 'Đã duyệt hoàn tiền', refunded: 'Đã hoàn tiền' };
export const subscriptionStatus: Record<string, string> = { active: 'Đang hoạt động', cancelled: 'Đã hủy', expired: 'Đã hết hạn' };
export function pendingKey(storageName: string) {
  const saved = window.sessionStorage.getItem(storageName);
  if (saved) return saved;
  const key = crypto.randomUUID();
  window.sessionStorage.setItem(storageName, key);
  return key;
}
