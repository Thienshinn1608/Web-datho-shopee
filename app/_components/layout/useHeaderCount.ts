'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';

export function useHeaderCount<T>(signedIn: boolean, { url, eventName, storageKey, read, refreshMs = 0 }: { url: string; eventName: string; storageKey: string; read: (data: T) => number; refreshMs?: number }) {
  const pathname = usePathname();
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!signedIn) return;
    let active = true;
    let version = 0;
    const controller = new AbortController();
    async function refresh() {
      const current = ++version;
      try {
        const response = await fetch(url, { cache: 'no-store', signal: controller.signal });
        if (!response.ok) { if (active && current === version && response.status === 401) setCount(0); return; }
        const data: T = await response.json();
        const next = read(data);
        if (active && current === version && Number.isSafeInteger(next) && next >= 0) setCount(next);
      } catch { /* Retain the last confirmed count on transient network errors. */ }
    }
    function changed(event: Event) {
      const next = (event as CustomEvent<unknown>).detail;
      if (typeof next === 'number' && Number.isSafeInteger(next) && next >= 0) { version++; setCount(next); }
      else void refresh();
    }
    function storageChanged(event: StorageEvent) { if (event.key === storageKey) void refresh(); }
    function onVisible() { if (document.visibilityState === 'visible') void refresh(); }
    window.addEventListener(eventName, changed);
    window.addEventListener('storage', storageChanged);
    document.addEventListener('visibilitychange', onVisible);
    const timer = refreshMs ? window.setInterval(onVisible, refreshMs) : undefined;
    void refresh();
    return () => { active = false; controller.abort(); if (timer !== undefined) clearInterval(timer); window.removeEventListener(eventName, changed); window.removeEventListener('storage', storageChanged); document.removeEventListener('visibilitychange', onVisible); };
  }, [signedIn, pathname, url, eventName, storageKey, read, refreshMs]);
  return signedIn ? count : 0;
}
