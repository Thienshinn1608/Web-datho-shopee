'use client';

import { Children, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent, type ReactElement, type ReactNode } from 'react';
import { usePreferences } from '@/app/_components/layout/PreferencesProvider';
import styles from './HomeProductStrip.module.css';

/** Recycle the real cards instead of cloning products or their cart controls. */
export default function HomeProductStrip({ children, label, controls = false, compact = false, dragToScroll = false }: { children: ReactNode; label?: string; controls?: boolean; compact?: boolean; dragToScroll?: boolean }) {
  const { locale, t } = usePreferences();
  const viewportId = useId();
  const cards = useMemo(() => Children.toArray(children) as ReactElement[], [children]);
  const viewport = useRef<HTMLDivElement>(null);
  const distance = useRef(0);
  const rotating = useRef(false);
  const pendingScroll = useRef<number | null>(null);
  const resumeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [first, setFirst] = useState(0);
  const [paused, setPaused] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [scrollable, setScrollable] = useState(false);
  const [dragging, setDragging] = useState(false);
  const pointerDrag = useRef<{ id: number; x: number; offset: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  const loop = cards.length > 1;
  const ordered = [...cards.slice(first), ...cards.slice(0, first)];

  function pauseForInteraction() {
    setPaused(true);
    clearTimeout(resumeTimer.current);
    resumeTimer.current = setTimeout(() => setPaused(false), 3000);
  }

  useEffect(() => () => clearTimeout(resumeTimer.current), []);

  function finishDrag(event: PointerEvent<HTMLDivElement>) {
    const drag = pointerDrag.current;
    if (!drag || drag.id !== event.pointerId) return;
    suppressClick.current = drag.moved;
    pointerDrag.current = null;
    setDragging(false);
    pauseForInteraction();
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  }

  useLayoutEffect(() => {
    const element = viewport.current;
    if (element) element.scrollLeft = distance.current;
    rotating.current = false;
    const target = pendingScroll.current;
    pendingScroll.current = null;
    const frame = element && target !== null ? requestAnimationFrame(() => {
      element.scrollTo({ left: target, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
    }) : 0;
    return () => cancelAnimationFrame(frame);
  }, [first]);

  function move(direction: -1 | 1) {
    const element = viewport.current;
    const items = element?.firstElementChild?.children;
    if (!element || !items || items.length < 2 || rotating.current) return;
    const stride = (items[1] as HTMLElement).offsetLeft - (items[0] as HTMLElement).offsetLeft;
    if (stride <= 0) return;
    pauseForInteraction();
    const offset = element.scrollLeft;
    const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
    if (direction < 0 && offset <= 1 && element.scrollWidth - element.clientWidth < stride - 1) {
      element.scrollTo({ left: element.scrollWidth - element.clientWidth, behavior });
      return;
    }
    if (direction < 0 && offset <= 1) {
      distance.current = stride;
      pendingScroll.current = 0;
      rotating.current = true;
      setFirst(current => (current - 1 + cards.length) % cards.length);
    } else if (direction > 0 && offset >= stride - 1) {
      const passed = Math.max(1, Math.round(offset / stride));
      distance.current = Math.max(0, offset - passed * stride);
      pendingScroll.current = stride;
      rotating.current = true;
      setFirst(current => (current + passed) % cards.length);
    } else {
      element.scrollTo({ left: direction > 0 ? stride : 0, behavior });
    }
  }

  useEffect(() => {
    const element = viewport.current;
    if (!element || !loop) return;
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    let visible = false;
    let frame = 0;
    let previous = 0;
    let stride = 0;
    let running = false;
    distance.current = element.scrollLeft;

    function measure() {
      const items = element!.firstElementChild?.children;
      if (items && items.length > 1) stride = (items[1] as HTMLElement).offsetLeft - (items[0] as HTMLElement).offsetLeft;
      distance.current = element!.scrollLeft;
      setScrollable(element!.scrollWidth > element!.clientWidth + 1);
      sync();
    }
    function tick(now: number) {
      if (!running) return;
      const elapsed = previous ? Math.min(now - previous, 64) : 0;
      previous = now;
      if (stride > 0 && !rotating.current) {
        // A quiet 24px/second, with no React updates on individual frames.
        const next = distance.current + elapsed * .024;
        const passed = Math.floor(next / stride);
        if (passed > 0) {
          distance.current = next % stride;
          rotating.current = true;
          setFirst(current => (current + passed) % cards.length);
        } else {
          distance.current = next;
          element!.scrollLeft = next;
        }
      }
      frame = requestAnimationFrame(tick);
    }
    function sync() {
      // Recycling needs a full offscreen card; a short list stays neatly in place.
      running = visible && stride > 0 && element!.scrollWidth - element!.clientWidth >= stride - 1 && !document.hidden && !media.matches && !paused && !hovered && !focused && !dragging;
      element!.dataset.running = String(running);
      cancelAnimationFrame(frame);
      previous = 0;
      if (running) { distance.current = element!.scrollLeft; frame = requestAnimationFrame(tick); }
    }
    const intersection = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; sync(); }, { threshold: .15 });
    const resize = new ResizeObserver(measure);
    measure();
    intersection.observe(element);
    resize.observe(element);
    media.addEventListener('change', sync);
    document.addEventListener('visibilitychange', sync);
    return () => {
      running = false;
      cancelAnimationFrame(frame);
      intersection.disconnect();
      resize.disconnect();
      media.removeEventListener('change', sync);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [cards.length, loop, paused, hovered, focused, dragging]);

  return <div className={styles.strip} data-loop={loop} data-compact={compact} style={{ '--product-count': cards.length } as CSSProperties}
      onPointerEnter={event => { if (event.pointerType !== 'touch') setHovered(true); }}
      onPointerLeave={() => setHovered(false)}
      onPointerDown={event => { if (event.pointerType === 'touch') pauseForInteraction(); }}
      onTouchMove={pauseForInteraction}
      onWheel={event => { if (Math.abs(event.deltaX) > 0) pauseForInteraction(); }}
      onFocusCapture={() => setFocused(true)}
      onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false); }}>
    {controls && loop && <div className={styles.controls}>
      <button type="button" disabled={!scrollable} aria-label={t('Sản phẩm trước')} aria-controls={viewportId} onClick={() => move(-1)}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m14 6-6 6 6 6" /></svg></button>
      <button type="button" disabled={!scrollable} aria-label={t('Sản phẩm tiếp theo')} aria-controls={viewportId} onClick={() => move(1)}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m10 6 6 6-6 6" /></svg></button>
    </div>}
    <div ref={viewport} id={viewportId} className={styles.viewport} role="group" aria-label={label ?? (locale === 'en' ? 'Featured accounts' : 'Tài khoản nổi bật')} data-draggable={dragToScroll} data-dragging={dragging}
      onPointerDown={event => {
        if (!dragToScroll || event.pointerType === 'touch' || event.button !== 0) return;
        suppressClick.current = false;
        pointerDrag.current = { id: event.pointerId, x: event.clientX, offset: event.currentTarget.scrollLeft, moved: false };
        pauseForInteraction();
      }}
      onPointerMove={event => {
        const drag = pointerDrag.current;
        if (!drag || drag.id !== event.pointerId) return;
        const delta = event.clientX - drag.x;
        if (!drag.moved && Math.abs(delta) < 6) return;
        if (!drag.moved) { drag.moved = true; setDragging(true); event.currentTarget.setPointerCapture(event.pointerId); }
        event.preventDefault();
        event.currentTarget.scrollLeft = drag.offset - delta;
      }}
      onPointerUp={finishDrag} onPointerCancel={finishDrag} onLostPointerCapture={finishDrag}
      onDragStart={event => { if (dragToScroll) event.preventDefault(); }}
      onClickCapture={event => {
        if (suppressClick.current && event.detail !== 0) { event.preventDefault(); event.stopPropagation(); }
        suppressClick.current = false;
      }}>
      <div className={styles.track}>{ordered.map(card => <div className={styles.item} key={card.key}>{card}</div>)}</div>
    </div>
  </div>;
}
