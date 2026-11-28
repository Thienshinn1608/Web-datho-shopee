'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';

/** Animate this route's own surface; never hide streaming sibling content. */
export function useRouteMotion<T extends HTMLElement>() {
  const pathname = usePathname();
  const ref = useRef<T>(null);
  useEffect(() => {
    const element = ref.current;
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (!element || media.matches || typeof element.animate !== 'function') return;
    const animation = element.animate([
      { opacity: .45, translate: '0 12px' },
      { opacity: 1, translate: '0 0' },
    ], { duration: 460, easing: 'cubic-bezier(.16, 1, .3, 1)' });
    const reduceMotion = () => { if (media.matches) animation.cancel(); };
    media.addEventListener('change', reduceMotion);
    return () => { animation.cancel(); media.removeEventListener('change', reduceMotion); };
  }, [pathname]);
  return ref;
}
