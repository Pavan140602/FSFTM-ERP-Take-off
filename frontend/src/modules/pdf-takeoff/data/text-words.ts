// OE-DELIVERY: 2026-11-12-fsftm-ui (update 21 - text highlight + text select)
/**
 * Words on a PDF page with their boxes (viewport space at scale 1, y down),
 * so the Highlight tool can snap to the words a drag covers and the Text
 * Select tool can copy them. Text items are split into words with a width
 * per character estimate (pdf.js gives one width per item).
 */
export interface Word {
  str: string;
  x: number;
  y: number; // top
  w: number;
  h: number;
  /** Baseline, used to group words into lines. */
  base: number;
}

export interface RawItem {
  str: string;
  /** Baseline-left point in viewport space. */
  x: number;
  y: number;
  /** Font height and item width in viewport units. */
  h: number;
  w: number;
}

/** Split text items into words with boxes. */
export function wordsFromItems(items: RawItem[]): Word[] {
  const out: Word[] = [];
  for (const it of items) {
    const s = it.str;
    if (!s || !s.trim() || it.h <= 0) continue;
    const per = it.w > 0 ? it.w / s.length : it.h * 0.5;
    const re = /\S+/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(s))) {
      out.push({ str: m[0], x: it.x + m.index * per, y: it.y - it.h * 0.85, w: m[0].length * per, h: it.h * 1.1, base: it.y });
    }
  }
  return out;
}

/** Words whose centre lies inside the rectangle. */
export function wordsInRect(words: Word[], r: { x0: number; y0: number; x1: number; y1: number }): Word[] {
  const x0 = Math.min(r.x0, r.x1);
  const x1 = Math.max(r.x0, r.x1);
  const y0 = Math.min(r.y0, r.y1);
  const y1 = Math.max(r.y0, r.y1);
  return words.filter((w) => {
    const cx = w.x + w.w / 2;
    const cy = w.y + w.h / 2;
    return cx >= x0 && cx <= x1 && cy >= y0 && cy <= y1;
  });
}

/** Group words into lines (same baseline), left to right. */
export function linesOf(words: Word[]): Word[][] {
  const sorted = [...words].sort((a, b) => a.base - b.base || a.x - b.x);
  const lines: Word[][] = [];
  for (const w of sorted) {
    const ln = lines.find((l) => Math.abs(l[0]!.base - w.base) <= Math.max(l[0]!.h, w.h) * 0.4);
    if (ln) ln.push(w);
    else lines.push([w]);
  }
  for (const l of lines) l.sort((a, b) => a.x - b.x);
  return lines.sort((a, b) => a[0]!.base - b[0]!.base);
}

/** One box per line around its words (the text highlight shape). */
export function lineBoxes(words: Word[]): { x: number; y: number; w: number; h: number }[] {
  return linesOf(words).map((l) => {
    const x = Math.min(...l.map((w) => w.x));
    const y = Math.min(...l.map((w) => w.y));
    const r = Math.max(...l.map((w) => w.x + w.w));
    const b = Math.max(...l.map((w) => w.y + w.h));
    return { x, y, w: r - x, h: b - y };
  });
}

/** The selected text, line by line. */
export function textOf(words: Word[]): string {
  return linesOf(words).map((l) => l.map((w) => w.str).join(' ')).join('\n');
}

/* ── Selecting like Word / a highlighter pen ─────────────────────────── */

/** The word under a point (a little slack around each box), or null. */
export function wordAt(words: Word[], p: { x: number; y: number }): Word | null {
  let best: Word | null = null;
  let bd = Infinity;
  for (const w of words) {
    const pad = w.h * 0.25;
    if (p.x < w.x - pad || p.x > w.x + w.w + pad || p.y < w.y - pad || p.y > w.y + w.h + pad) continue;
    const d = Math.hypot(p.x - (w.x + w.w / 2), p.y - (w.y + w.h / 2));
    if (d < bd) {
      bd = d;
      best = w;
    }
  }
  return best;
}

/** A line split where the gap is wide (another column / note on the sheet). */
function chunksOf(line: Word[]): Word[][] {
  const out: Word[][] = [];
  for (const w of line) {
    const c = out[out.length - 1];
    const prev = c?.[c.length - 1];
    if (c && prev && w.x - (prev.x + prev.w) <= Math.max(prev.h, w.h) * 2.5) c.push(w);
    else out.push([w]);
  }
  return out;
}

/** Words grouped into runs of text: per line, split where the gap is wide
 *  (table cells, columns), so a highlight inks the text only. */
export function wordChunks(words: Word[]): Word[][] {
  return linesOf(words).flatMap((l) => chunksOf(l));
}

/** The box around a group of words. */
export function groupBox(g: Word[]): { x: number; y: number; w: number; h: number } {
  const x = Math.min(...g.map((w) => w.x));
  const y = Math.min(...g.map((w) => w.y));
  const r = Math.max(...g.map((w) => w.x + w.w));
  const b = Math.max(...g.map((w) => w.y + w.h));
  return { x, y, w: r - x, h: b - y };
}

/** The words from the one pressed on (``a``) to the one let go on (``b``)
 *  in reading order, the way Word selects text: the rest of the first line,
 *  the whole lines between (within that text column) and the last line up to
 *  the end word. Null when ``a`` is not on a word. */
export function wordsBetween(words: Word[], a: { x: number; y: number }, b: { x: number; y: number }): Word[] | null {
  const s0 = wordAt(words, a);
  if (!s0) return null;
  const lines = linesOf(words);
  const pos = new Map<Word, [number, number]>();
  lines.forEach((l, li) => l.forEach((w, wi) => pos.set(w, [li, wi])));
  let e0 = wordAt(words, b);
  if (!e0) {
    // Between words: the nearest line, then the nearest word on it.
    let bestL = 0;
    let bestD = Infinity;
    lines.forEach((l, li) => {
      const top = Math.min(...l.map((w) => w.y));
      const bot = Math.max(...l.map((w) => w.y + w.h));
      const d = b.y < top ? top - b.y : b.y > bot ? b.y - bot : 0;
      if (d < bestD) {
        bestD = d;
        bestL = li;
      }
    });
    let bw = lines[bestL]![0]!;
    let bdx = Infinity;
    for (const w of lines[bestL]!) {
      const dx = b.x < w.x ? w.x - b.x : b.x > w.x + w.w ? b.x - (w.x + w.w) : 0;
      if (dx < bdx) {
        bdx = dx;
        bw = w;
      }
    }
    e0 = bw;
  }
  let s = s0;
  let e = e0;
  const p0 = pos.get(s)!;
  const p1 = pos.get(e)!;
  if (p1[0] < p0[0] || (p1[0] === p0[0] && p1[1] < p0[1])) {
    s = e0;
    e = s0;
  }
  const [sl, si] = pos.get(s)!;
  const [el, ei] = pos.get(e)!;
  if (sl === el) return lines[sl]!.slice(si, ei + 1);
  const firstChunks = chunksOf(lines[sl]!);
  const lastChunks = chunksOf(lines[el]!);
  const cs = firstChunks.find((c) => c.includes(s))!;
  const ce = lastChunks.find((c) => c.includes(e))!;
  const ext = (c: Word[]): [number, number] => [c[0]!.x, c[c.length - 1]!.x + c[c.length - 1]!.w];
  const colL = Math.min(ext(cs)[0], ext(ce)[0]);
  const colR = Math.max(ext(cs)[1], ext(ce)[1]);
  const overlaps = (c: Word[]) => {
    const [l, r] = ext(c);
    return r >= colL && l <= colR;
  };
  const out: Word[] = [...cs.slice(cs.indexOf(s))];
  for (let li = sl + 1; li < el; li++) for (const c of chunksOf(lines[li]!)) if (overlaps(c)) out.push(...c);
  for (const c of lastChunks) {
    if (c === ce) {
      out.push(...c.slice(0, c.indexOf(e) + 1));
      break;
    }
    if (overlaps(c)) out.push(...c);
  }
  return out;
}

/** A highlighter stroke off text: the dragged box, at least a marker's
 *  width tall (a sideways drag gives a band, like a real highlighter). */
export function markerBand(a: { x: number; y: number }, b: { x: number; y: number }, thickness = 12): { x: number; y: number; w: number; h: number } {
  const x = Math.min(a.x, b.x);
  const w = Math.max(1, Math.abs(b.x - a.x));
  let y = Math.min(a.y, b.y);
  let h = Math.abs(b.y - a.y);
  if (h < thickness) {
    y = (a.y + b.y) / 2 - thickness / 2;
    h = thickness;
  }
  return { x, y, w, h };
}
