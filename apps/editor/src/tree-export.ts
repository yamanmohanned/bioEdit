/**
 * The drawing of a tree as a file: a clean SVG made from the SVG on the page, and a PNG made from that SVG by the window's own
 * renderer. The SVG on the page uses the colour of the surrounding text and carries hints for the screen (tooltips, link roles); the
 * file has black ink on a white background and none of the hints, so it looks the same wherever it is opened.
 */
const INK = '#111111';
const MAX_SIDE = 16_384;

export interface DrawingSvg { svg: string; width: number; height: number }

export function exportSvg(el: SVGSVGElement): DrawingSvg {
  const width = Number(el.getAttribute('width')), height = Number(el.getAttribute('height'));
  const clone = el.cloneNode(true) as SVGSVGElement;
  // what exists only for the screen: tooltips, the dots that pick a clade, the marks of rows selected in the alignment
  for (const t of Array.from(clone.querySelectorAll('title, [data-ui]'))) t.remove();
  for (const n of [clone, ...Array.from(clone.querySelectorAll('*'))]) {
    for (const a of Array.from(n.attributes).map((x) => x.name)) {
      if (a === 'role' || a === 'tabindex' || a === 'style' || a.startsWith('data-') || (n !== clone && a.startsWith('aria-'))) n.removeAttribute(a);
    }
  }
  const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  for (const [k, v] of [['x', '0'], ['y', '0'], ['width', String(width)], ['height', String(height)], ['fill', '#ffffff']] as const) bg.setAttribute(k, v);
  clone.insertBefore(bg, clone.firstChild);
  const body = new XMLSerializer().serializeToString(clone).replace(/currentColor/g, INK);
  return { svg: `<?xml version="1.0" encoding="UTF-8"?>\n${body}\n`, width, height };
}

export interface DrawingPng { base64: string; width: number; height: number; scale: number }

const toBase64 = (buf: ArrayBuffer): string => {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

/** The picture at twice the size of the drawing where that fits (the sides of a PNG are limited), else at its own size. */
export async function rasterise(d: DrawingSvg): Promise<DrawingPng> {
  if (d.width > MAX_SIDE || d.height > MAX_SIDE) throw new Error(`The drawing is ${d.width} by ${d.height} pixels, too large for a PNG (the limit is ${MAX_SIDE}). Save it as SVG instead.`);
  const scale = d.width * 2 <= MAX_SIDE && d.height * 2 <= MAX_SIDE ? 2 : 1;
  const img = new Image();
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('The window could not draw the SVG into a picture.'));
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(d.svg)}`;
  });
  const canvas = document.createElement('canvas');
  canvas.width = d.width * scale; canvas.height = d.height * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('The window has no canvas to draw on.');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('The window could not make a PNG of the drawing.');
  return { base64: toBase64(await blob.arrayBuffer()), width: canvas.width, height: canvas.height, scale };
}
