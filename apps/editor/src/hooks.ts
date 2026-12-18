import { useEffect, useState } from 'react';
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
  useEffect(() => {
    setW(measure());
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => setW(measure()));
    ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [textScale]);
  return w;
}
