'use client';

import { useSyncExternalStore } from 'react';

let fallback = false;
function snapshot() {
  try { return window.localStorage.getItem('thienstore.customer.sidebar') === 'collapsed'; }
  catch { return fallback; }
}
function subscribe(onChange: () => void) {
  window.addEventListener('storage', onChange);
  window.addEventListener('thienstore:sidebar', onChange);
  return () => {
    window.removeEventListener('storage', onChange);
    window.removeEventListener('thienstore:sidebar', onChange);
  };
}
export function useSidebarCollapsed() { return useSyncExternalStore(subscribe, snapshot, () => false); }
export function toggleSidebar() {
  const next = !snapshot();
  fallback = next;
  try { window.localStorage.setItem('thienstore.customer.sidebar', next ? 'collapsed' : 'expanded'); } catch {}
  window.dispatchEvent(new Event('thienstore:sidebar'));
}
