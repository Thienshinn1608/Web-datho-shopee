'use client';

import { useEffect } from 'react';

/** Updates --sx/--sy on [data-spotlight] elements via rAF with zero React re-renders. */
export default function HomeSpotlight() {
  useEffect(() => {
    if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let raf = 0;
    let target: HTMLElement | null = null;
    let x = 0;
    let y = 0;
    const apply = () => {
      raf = 0;
      if (!target) return;
      const rect = target.getBoundingClientRect();
      target.style.setProperty('--sx', `${Math.round(x - rect.left)}px`);
      target.style.setProperty('--sy', `${Math.round(y - rect.top)}px`);
    };
    const onMove = (event: PointerEvent) => {
      const el = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-spotlight]') : null;
      if (!el) return;
      target = el;
      x = event.clientX;
      y = event.clientY;
      if (!raf) raf = window.requestAnimationFrame(apply);
    };
    document.addEventListener('pointermove', onMove, { passive: true });
    return () => {
      document.removeEventListener('pointermove', onMove);
      if (raf) window.cancelAnimationFrame(raf);
    };
  }, []);
  return null;
}
