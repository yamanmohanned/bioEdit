/**
 * Structural accessibility audit of the real window (not a replacement for testing with a screen reader): every control has an
 * accessible name, every dialog is named, ids are unique, nothing focusable is hidden from assistive technology, no positive
 * tabindex, every image has a text alternative, and the grid and the live regions that announce results exist.
 * The audit runs over the start screen, the case view, the guided tour and each panel or dialog the palette opens.
 */
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { cleanup, clickCell, launch, makeWork } from './launch.js';
import type { Session } from './launch.js';

/** Runs in the page. Returns one line per violation. */
function audit(): string[] {
  const out: string[] = [];
  const visible = (el: Element): boolean => {
    const r = (el as HTMLElement).getBoundingClientRect();
    const st = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none';
  };
  const text = (el: Element): string => (el.textContent ?? '').replace(/\s+/g, ' ').trim();
  const nameOf = (el: Element): string => {
    const aria = el.getAttribute('aria-label')?.trim();
    if (aria) return aria;
    const by = el.getAttribute('aria-labelledby');
    if (by) return by.split(/\s+/).map((id) => text(document.getElementById(id) ?? document.body.ownerDocument.createElement('i'))).join(' ').trim();
    if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) {
      const labels = el.labels ? Array.from(el.labels).map(text).join(' ').trim() : '';
      if (labels) return labels;
      const wrap = el.closest('label');
      if (wrap && text(wrap)) return text(wrap);
      if (el instanceof HTMLInputElement && ['button', 'submit'].includes(el.type) && el.value) return el.value;
    } else {
      const t = text(el);
      if (t) return t;
      const img = el.querySelector('img[alt]');
      if (img?.getAttribute('alt')) return img.getAttribute('alt') as string;
    }
    return el.getAttribute('title')?.trim() ?? '';
  };
  const where = (el: Element): string => `${el.tagName.toLowerCase()}${el.getAttribute('data-testid') ? `[${el.getAttribute('data-testid')}]` : ''}${el.id ? `#${el.id}` : ''}`;
  for (const el of Array.from(document.querySelectorAll('button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=tab], [role=option], [role=checkbox], [role=menuitem]'))) {
    if (!visible(el)) continue;
    if (!nameOf(el)) out.push(`no accessible name: ${where(el)}`);
  }
  for (const el of Array.from(document.querySelectorAll('[role=dialog], [role=alertdialog], dialog[open], [role=region], [role=group], [role=tablist], [role=listbox]'))) {
    if (!visible(el)) continue;
    if (!el.getAttribute('aria-label') && !el.getAttribute('aria-labelledby')) out.push(`unnamed ${el.getAttribute('role') ?? 'dialog'}: ${where(el)}`);
  }
  for (const el of Array.from(document.querySelectorAll('img'))) {
    if (visible(el) && !el.hasAttribute('alt') && el.getAttribute('role') !== 'presentation') out.push(`image without alt: ${where(el)}`);
  }
  const seen = new Map<string, number>();
  for (const el of Array.from(document.querySelectorAll('[id]'))) seen.set(el.id, (seen.get(el.id) ?? 0) + 1);
  for (const [id, n] of seen) if (n > 1) out.push(`duplicate id: ${id} (${n})`);
  for (const el of Array.from(document.querySelectorAll('[tabindex]'))) {
    if (Number(el.getAttribute('tabindex')) > 0) out.push(`positive tabindex: ${where(el)}`);
  }
  for (const el of Array.from(document.querySelectorAll('[aria-hidden=true] button, [aria-hidden=true] input, [aria-hidden=true] select, [aria-hidden=true] textarea, [aria-hidden=true] a[href]'))) {
    if (visible(el) && (el as HTMLElement).tabIndex >= 0 && !(el as HTMLButtonElement).disabled) out.push(`focusable inside aria-hidden: ${where(el)}`);
  }
  for (const el of Array.from(document.querySelectorAll('[aria-labelledby], [aria-describedby]'))) {
    for (const attr of ['aria-labelledby', 'aria-describedby']) {
      for (const id of (el.getAttribute(attr) ?? '').split(/\s+/).filter(Boolean)) if (!document.getElementById(id)) out.push(`${attr} points to a missing id "${id}": ${where(el)}`);
    }
  }
  return out;
}

describe('accessibility structure of the real window', () => {
  const work = makeWork();
  let s: Session;
  beforeAll(async () => { s = await launch({ profile: join(work, 'profile'), work }); });
  afterAll(async () => { await s?.close(); cleanup(work); });
  const scan = async (label: string): Promise<void> => {
    const found = await s.page.evaluate(audit);
    expect(found, `${label}:\n${found.join('\n')}`).toEqual([]);
  };

  it('start screen', async () => {
    await expect(s.page.getByTestId('empty-state')).toBeVisible();
    await scan('start screen');
  });

  it('case view, guided tour, grid and live regions', async () => {
    await s.page.getByTestId('empty-tour').click();
    await expect(s.page.getByTestId('sequence-grid')).toBeVisible();
    await clickCell(s.page, 1, 20);
    await scan('case view with the tour');
    expect(await s.page.locator('[aria-live]').count()).toBeGreaterThan(0);
    const grid = s.page.getByTestId('sequence-grid');
    expect(await grid.getAttribute('role')).toBeTruthy();
    expect((await grid.getAttribute('aria-label')) ?? '').not.toBe('');
  });

  for (const command of ['Find', 'Find and replace', 'Bookmarks', 'Annotated features', 'List changes against the original', 'Plain text view', 'Show history', 'Keyboard shortcuts', 'Analyse']) {
    it(`panel or dialog: ${command}`, async () => {
      const ids = () => s.page.evaluate(() => Array.from(document.querySelectorAll('[data-testid]')).map((e) => e.getAttribute('data-testid') as string).sort().join(','));
      const before = await ids();
      await s.page.keyboard.press('Control+k');
      await s.page.keyboard.type(command);
      await s.page.keyboard.press('Enter');
      await s.page.waitForTimeout(250);
      // the command really opened something, so the audit below looked at it
      expect(await ids(), `"${command}" opened nothing`).not.toBe(before);
      await scan(command);
      await s.page.keyboard.press('Escape');
      await s.page.keyboard.press('Escape');
    });
  }

  it('the audit itself finds the faults it is meant to find', async () => {
    await s.page.evaluate(() => {
      const host = document.createElement('div');
      host.id = 'audit-fixture';
      host.innerHTML = '<button data-testid="x-unnamed"></button><div role="dialog" data-testid="x-dialog">hi</div><div id="dup">a</div><div id="dup">b</div>'
        + '<span tabindex="3" data-testid="x-tab"></span><img data-testid="x-img" width="10" height="10" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">'
        + '<input data-testid="x-input" aria-labelledby="nowhere"><div aria-hidden="true"><button>inside</button></div>';
      document.body.appendChild(host);
    });
    const found = await s.page.evaluate(audit);
    await s.page.evaluate(() => document.getElementById('audit-fixture')?.remove());
    const has = (re: RegExp) => found.some((l) => re.test(l));
    expect(has(/no accessible name: button\[x-unnamed\]/)).toBe(true);
    expect(has(/unnamed dialog: div\[x-dialog\]/)).toBe(true);
    expect(has(/duplicate id: dup/)).toBe(true);
    expect(has(/positive tabindex: span\[x-tab\]/)).toBe(true);
    expect(has(/image without alt: img\[x-img\]/)).toBe(true);
    expect(has(/no accessible name: input\[x-input\]/)).toBe(true);
    expect(has(/aria-labelledby points to a missing id "nowhere"/)).toBe(true);
    expect(has(/focusable inside aria-hidden/)).toBe(true);
  });
});
