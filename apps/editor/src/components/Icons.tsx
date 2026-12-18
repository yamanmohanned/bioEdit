/**
 * One icon family for the whole interface: 16 × 16 drawing grid, 1.5 px round strokes, drawn in the text colour so every icon
 * follows the theme, the contrast setting and the text size. Icons are decoration; the button that holds one always has a
 * text label or an accessible name.
 */
const PATHS = {
  open: 'M2 4.5h4l1.5 1.5H14v6.5H2z',
  export: 'M8 10V2.5M5 5l3-3 3 3M2.5 10v3h11v-3',
  undo: 'M6 4L3 7l3 3M3 7h6.5a3.5 3.5 0 010 7H7',
  redo: 'M10 4l3 3-3 3M13 7H6.5a3.5 3.5 0 000 7H9',
  find: 'M7 12a5 5 0 100-10 5 5 0 000 10zM14 14l-3.5-3.5',
  replace: 'M2.5 5h9M9 2.5L11.5 5 9 7.5M13.5 11h-9M7 8.5L4.5 11 7 13.5',
  gaps: 'M3 3v10M13 3v10M6 8h4',
  compare: 'M2.5 3h4.5v10H2.5zM9 3h4.5v10H9z',
  review: 'M3 14V2.5M3 3h9l-2 3 2 3H3',
  zoomIn: 'M7 12a5 5 0 100-10 5 5 0 000 10zM14 14l-3.5-3.5M5 7h4M7 5v4',
  zoomOut: 'M7 12a5 5 0 100-10 5 5 0 000 10zM14 14l-3.5-3.5M5 7h4',
  view: 'M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8zM8 10a2 2 0 100-4 2 2 0 000 4z',
  eyeOff: 'M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8zM2.5 13.5l11-11',
  marks: 'M2 12.5h12M8 3v6M5.5 6.5L8 9l2.5-2.5',
  more: 'M3.5 8h.01M8 8h.01M12.5 8h.01',
  close: 'M4 4l8 8M12 4l-8 8',
  pin: 'M10 2l4 4-2 1-2.5 2.5L10 12l-1 1-2.5-2.5L3 14M7 5L6 6l4 4 1-1',
  history: 'M8 14a6 6 0 100-12 6 6 0 000 12zM8 4.5V8l2.5 1.5',
  settings: 'M2 4.5h6M11 4.5h3M9.5 3v3M2 11.5h3M8 11.5h6M6.5 10v3',
  chevronDown: 'M4 6l4 4 4-4',
  chevronUp: 'M4 10l4-4 4 4',
  chevronLeft: 'M10 3L5 8l5 5',
  chevronRight: 'M6 3l5 5-5 5',
  bookmark: 'M4 2.5h8v11L8 10.5l-4 3z',
  text: 'M2.5 4h11M2.5 8h11M2.5 12h7',
  keyboard: 'M1.5 4.5h13v7h-13zM4 7h1M7.5 7h1M11 7h1M5 9.5h6',
  pane: 'M2 3h12v10H2zM2 9.5h12',
  warn: 'M8 2L1.5 13.5h13zM8 6.5v3M8 11.5h.01',
  check: 'M3 8.5l3 3 7-7',
  lock: 'M4 7h8v6.5H4zM5.5 7V5a2.5 2.5 0 015 0v2',
  copy: 'M5.5 5.5h8v8h-8zM2.5 10.5v-8h8',
  trash: 'M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.5 9h6l.5-9',
  edit: 'M2.5 13.5l.5-3L11 2.5l2.5 2.5-8 8z',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  const filled = name === 'more';
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      style={{ width: `${size / 16}rem`, height: `${size / 16}rem` }}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={filled ? 2.6 : 1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
