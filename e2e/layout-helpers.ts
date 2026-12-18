/** Measurements shared by the layout and workflow tests. They read rectangles and hit-test points; they never look at pixels. */
import type { Page } from 'playwright-core';

interface Box { top: number; bottom: number; left: number; right: number }

/** Everything that must hold in a populated window, as a list of plain-language problems (empty when all is well). */
export async function layoutProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const bad: string[] = [];
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const rect = (el: Element): Box => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }; };
    const label = (el: Element): string => `${el.tagName.toLowerCase()}${el.getAttribute('data-testid') ? `[${el.getAttribute('data-testid')}]` : ''}${el.getAttribute('aria-label') ? `"${el.getAttribute('aria-label')}"` : ''}`;
    if (document.documentElement.scrollWidth > document.documentElement.clientWidth + 1) bad.push('the page scrolls horizontally');
    if (document.documentElement.scrollHeight > document.documentElement.clientHeight + 1) bad.push('the page scrolls vertically');
    // the five bands, top to bottom, each starting where the last ended
    const bands = ['tab-strip', 'top-strip', 'notices', 'work', 'status-bar']
      .map((id) => ({ id, el: document.querySelector(id === 'work' ? '.work' : `[data-testid=${id}]`) }))
      .filter((b): b is { id: string; el: Element } => !!b.el);
    for (let i = 1; i < bands.length; i++) {
      const a = rect((bands[i - 1] as { el: Element }).el);
      const b = rect((bands[i] as { el: Element }).el);
      if (b.top < a.bottom - 1) bad.push(`${(bands[i] as { id: string }).id} overlaps ${(bands[i - 1] as { id: string }).id} by ${Math.round(a.bottom - b.top)}px`);
    }
    const last = bands[bands.length - 1];
    if (last && rect(last.el).bottom > vh + 1) bad.push('the status bar is below the window');
    // every visible control is inside the window and is the thing found at its own centre
    const controls = [...document.querySelectorAll<HTMLElement>('.tabstrip > button, .toolbar button, .toolbar select, .panebar button, .statusbar button')];
    for (const el of controls) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.left < -1 || r.right > vw + 1 || r.top < -1 || r.bottom > vh + 1) bad.push(`${label(el)} is outside the window`);
      const hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
      if (!hit || !(el === hit || el.contains(hit))) bad.push(`${label(el)} is covered by ${hit ? label(hit) : 'nothing'}`);
    }
    // the active tab is whole and inside the strip
    const strip = document.querySelector('.tabs');
    const active = document.querySelector('[role=tab][aria-selected=true]');
    if (strip && active) {
      const s = rect(strip);
      const a = rect(active);
      if (a.left < s.left - 1 || a.right > s.right + 1) bad.push('the active tab is not fully inside the tab strip');
    }
    // tabs stay on one row
    // the selected tab is a little taller than the others, so rows are told apart by where they end
    const ends = [...document.querySelectorAll('[role=tab]')].map((t) => t.getBoundingClientRect().bottom);
    if (ends.length > 0 && Math.max(...ends) - Math.min(...ends) > 4) bad.push('tabs are on more than one row');
    // status bar: nothing is clipped, every item is whole
    const sb = document.querySelector<HTMLElement>('[data-testid=status-bar]');
    if (sb) {
      if (sb.scrollWidth > sb.clientWidth + 1) bad.push('the status bar clips its content');
      for (const it of sb.querySelectorAll<HTMLElement>('.st-item')) if (it.scrollWidth > it.clientWidth + 1) bad.push(`${label(it)} is clipped`);
    }
    // the ruler, the overview and the grid can be pointed at
    for (const sel of ['.ruler', '.overview', '[data-testid=sequence-grid]', '[data-testid=gutter]']) {
      const el = document.querySelector(sel);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint((r.left + r.right) / 2, r.top + Math.min(8, r.height / 2));
      if (!hit || !(el === hit || el.contains(hit))) bad.push(`${sel} is covered by ${hit ? label(hit) : 'nothing'}`);
    }
    return bad;
  });
}
