import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { RefObject } from 'react';
import { useStore } from './store';

/**
 * The width of an element in text-size units (the root font size), so a layout decision means the same thing at 100% and at
 * 200% text. It follows the element when the window or the text size changes.
 */
export function useRemWidth(ref: RefObject<HTMLElement | null>): number {
  const textScale = useStore((x) => x.settings.textScale);
  const measure = (): number => {
    const el = ref.current;
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    return (el ? el.getBoundingClientRect().width : window.innerWidth) / rem;
  };
  const [w, setW] = useState(() => (typeof window === 'undefined' ? 100 : window.innerWidth / (16 * textScale)));
  // A layout decision made from a measurement is applied before the next frame is painted. A normal state update is scheduled after
  // the observer callback, so one frame was drawn at the new width with the layout of the old one (controls on top of each other).
  // The observer callback runs after layout and before paint, which is the one place a synchronous re-render is allowed to fix that.
  useLayoutEffect(() => {
    setW(measure());
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => {
      const next = measure();
      flushSync(() => setW((prev) => (prev === next ? prev : next)));
    });
    ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [textScale]);
  return w;
}

/**
 * The number of device pixels per CSS pixel, kept current. It changes when the window is dragged to a screen with another scale,
 * when the display scaling of the system is changed (Windows: 100%, 125%, 150%, 200%) and with the page zoom. A canvas that was
 * sized for the old value is drawn at the wrong resolution (blurred, or cut) until something else happens to redraw it.
 */
export function useDevicePixelRatio(): number {
  const read = () => (typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1);
  const [dpr, setDpr] = useState(read);
  const dprRef = useRef(dpr);
  dprRef.current = dpr;
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    let mq: MediaQueryList | null = null;
    const onChange = () => { setDpr(read()); watch(); };
    // the query names the current ratio, so it fires once when the ratio moves away from it, and is then set up again for the new one
    const watch = () => {
      mq?.removeEventListener('change', onChange);
      mq = window.matchMedia(`(resolution: ${read()}dppx)`);
      mq.addEventListener('change', onChange);
    };
    watch();
    setDpr(read());
    // The media query is the precise signal; these catch the cases in which a platform delivers it late or not at all (a window that
    // was moved while hidden, a display scale changed while another program was in front).
    const recheck = () => { if (read() !== dprRef.current) onChange(); };
    window.addEventListener('resize', recheck);
    window.addEventListener('focus', recheck);
    document.addEventListener('visibilitychange', recheck);
    // The query is a chain (it is created again for each new ratio) and a platform may drop a link of it, as the emulated display
    // of the end-to-end tests does after the first change. Reading one number twice a second cannot be dropped.
    const poll = window.setInterval(recheck, 500);
    return () => {
      window.clearInterval(poll);
      mq?.removeEventListener('change', onChange);
      window.removeEventListener('resize', recheck);
      window.removeEventListener('focus', recheck);
      document.removeEventListener('visibilitychange', recheck);
    };
  }, []);
  return dpr;
}
