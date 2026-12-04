// OE-DELIVERY: 2026-11-12-fsftm-ui (update 15 - FSFTM page tools + vector save)
/**
 * PDF page work on the real (vector) file, with pdf-lib:
 *  - Save PDF the FSFTM way: every page kept as it is, each markup written as
 *    a real PDF annotation (FSFTM / Acrobat / browsers show them), and the ERP
 *    snapshot embedded so the ERP reopens them as editable markups.
 *  - Page tools from the thumbnails menu: extract, delete, insert blank,
 *    insert / replace from another PDF, rotate, paste, repair.
 * The ERP snapshot (OE-TAKEOFF: in Keywords) carries the markups across a
 * page change: `pageMap` says where each original page went.
 */
import { countShapeParts, isLineShape, countRadius } from './count-shapes';
import { arcSamplePoints, calloutGeom, rotatePoint as rotateAbout } from './fsftm-markups';
import { resolveCalloutStyle, layoutTextBox } from './text-box';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFRef,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFString,
  StandardFonts,
  degrees,
  type PDFFont,
} from 'pdf-lib';
import { TAKEOFF_SNAPSHOT_PREFIX, type TakeoffSnapshot } from '../../../features/takeoff/lib/takeoff-export';
import type { Measurement } from '../../../features/takeoff/lib/takeoff-types';
import type { ScaleConfig } from './scale-helpers';

type Pt = { x: number; y: number };

/** Snapshot with the page scales too (optional field, update 15). */
export type TakeoffSnapshotV = TakeoffSnapshot & { scales?: Record<string, ScaleConfig> };

/* ── Snapshot ─────────────────────────────────────────────────────── */

export function makeSnapshot(
  measurements: Measurement[],
  pageMap: Record<string, number>,
  pageSizes: Record<string, { w: number; h: number }>,
  scales?: Record<string, ScaleConfig>,
): TakeoffSnapshotV {
  return {
    v: 1,
    app: 'openconstructionerp-takeoff',
    exportedAt: new Date().toISOString(),
    pageMap,
    pageSizes,
    measurements,
    ...(scales ? { scales } : {}),
  };
}

function setSnapshot(doc: PDFDocument, snap: TakeoffSnapshotV | null): void {
  if (!snap || (snap.measurements.length === 0 && !(snap.scales && Object.keys(snap.scales).length))) {
    // Drop a stale snapshot from an earlier save.
    const kw = doc.getKeywords();
    if (kw && kw.startsWith(TAKEOFF_SNAPSHOT_PREFIX)) doc.setKeywords([]);
    return;
  }
  doc.setKeywords([`${TAKEOFF_SNAPSHOT_PREFIX}${JSON.stringify(snap)}`]);
}

/* ── Markups as PDF annotations ───────────────────────────────────── */

export interface AnnotInput {
  m: Measurement;
  /** Resolved colour (#rrggbb). */
  color: string;
  /** viewport (scale 1) point -> PDF user space. */
  toPdf: (p: Pt) => Pt;
  /** Text shown in the annotation's comment (label / value). */
  text: string;
  /** Dimension shown on the sheet next to the markup, e.g. 12'-6" or 45.2 sf. */
  dim?: string;
  /** OE-DELIVERY: 2026-11-06-pdf-roundtrip — the caption exactly as the ERP
   *  draws it (name / material / dimension stack, turned with the line). When
   *  given it replaces the plain `dim` label. */
  caption?: CaptionSpec;
  /** Line width in PDF points as the ERP draws it (viewport units = points). */
  strokeW?: number;
  /** Radius of the vertex dots the ERP draws on polylines (0 / unset = none). */
  dotR?: number;
  /** A placed legend, drawn by the ERP as a PNG: its box in viewport (scale 1)
   *  space, top-left at (x, y). The legend goes on the sheet as this picture. */
  image?: { png: Uint8Array; x: number; y: number; w: number; h: number };
}

/** One text line of a caption. `y` is the baseline in the caption's local
 *  frame (viewport units, y down, origin at `center`, x along `angle`). */
export interface CaptionLine {
  text: string;
  size: number;
  color: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  y: number;
  /** 'center' (default) centres the line on x = 0; 'left' starts it there. */
  align?: 'center' | 'left';
}

/** A caption as the ERP canvas draws it, in viewport (scale 1) space. */
export interface CaptionSpec {
  center: Pt;
  /** Text direction in viewport space, radians (0 = left to right). */
  angle: number;
  lines: CaptionLine[];
  /** Badge-style pill behind the text (local box centred on `center`). */
  bg?: { color: string; w: number; h: number };
}

interface Fonts {
  regular: PDFFont;
  bold: PDFFont;
  italic: PDFFont;
  boldItalic: PDFFont;
}
const FONT_KEYS = { regular: 'F1', bold: 'F2', italic: 'F3', boldItalic: 'F4' } as const;

function rgb(hex: string): number[] {
  const h = (hex || '#ef4444').replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h.slice(0, 6), 16);
  if (!Number.isFinite(n)) return [0.94, 0.27, 0.27];
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function bbox(pts: Pt[], pad: number): number[] {
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  return [Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) + pad, Math.max(...ys) + pad];
}

const CLOSED = new Set(['area', 'volume', 'polygon', 'perimeter', 'polygonCutout', 'cloud', 'dynamicFill']);
const OPEN = new Set(['polyline', 'polylineMarkup']);
const LINES = new Set(['distance', 'line', 'arrow', 'diameter', 'radiusCenter', 'radius3Point', 'arc', 'angle']);
const BOXES = new Set(['rectangle', 'highlight', 'rectarea']);

/** Name of the PDF layer the ERP's annotations sit on. Other viewers show
 *  it (on by default); the ERP turns just this layer off when it reopens the
 *  file, so its editable markups are not doubled and the drawing's own
 *  annotations (e.g. FSFTM markups) still show (update 15). */
export const OE_LAYER = 'OE Markups';

/** The "OE Markups" optional-content group (made once, reused on re-save). */
function ensureLayer(doc: PDFDocument): PDFRef {
  const ctx = doc.context;
  const cat = doc.catalog;
  let props = cat.lookupMaybe(PDFName.of('OCProperties'), PDFDict);
  if (!props) {
    props = ctx.obj({ OCGs: [], D: { ON: [], Order: [] } }) as unknown as PDFDict;
    cat.set(PDFName.of('OCProperties'), props);
  }
  const ocgs = props.lookupMaybe(PDFName.of('OCGs'), PDFArray) ?? (() => { const a = PDFArray.withContext(ctx); props!.set(PDFName.of('OCGs'), a); return a; })();
  for (let i = 0; i < ocgs.size(); i++) {
    const ref = ocgs.get(i);
    const g = ctx.lookup(ref);
    if (g instanceof PDFDict) {
      const nm = g.get(PDFName.of('Name'));
      const txt = nm instanceof PDFString || nm instanceof PDFHexString ? nm.decodeText() : '';
      if (txt === OE_LAYER && ref instanceof PDFRef) return ref;
    }
  }
  const ref = ctx.register(ctx.obj({ Type: 'OCG', Name: PDFHexString.fromText(OE_LAYER) }));
  ocgs.push(ref);
  let d = props.lookupMaybe(PDFName.of('D'), PDFDict);
  if (!d) {
    d = ctx.obj({}) as unknown as PDFDict;
    props.set(PDFName.of('D'), d);
  }
  for (const key of ['ON', 'Order']) {
    const arr = d.lookupMaybe(PDFName.of(key), PDFArray) ?? (() => { const a = PDFArray.withContext(ctx); d!.set(PDFName.of(key), a); return a; })();
    arr.push(ref);
  }
  return ref;
}

/** The name other PDF apps list a markup under (their Markups list Subject). */
const SUBJECT_NAMES: Record<string, string> = {
  distance: 'Length Measurement',
  polyline: 'Polylength Measurement',
  area: 'Area Measurement',
  rectarea: 'Area Measurement',
  volume: 'Volume Measurement',
  count: 'Count Measurement',
  perimeter: 'Perimeter Measurement',
  angle: 'Angle Measurement',
  diameter: 'Diameter Measurement',
  radiusCenter: 'Radius Measurement',
  radius3Point: 'Radius Measurement',
  arc: 'Arc',
  text: 'Text Box',
  callout: 'Callout',
  cloud: 'Cloud',
  highlight: 'Highlight',
  pen: 'Pen',
  rectangle: 'Rectangle',
  ellipse: 'Ellipse',
  arrow: 'Arrow',
  line: 'Line',
  polylineMarkup: 'Polyline',
  polygon: 'Polygon',
  stamp: 'Stamp',
  legend: 'Legend',
};
export const subjectNameOf = (type: string): string => SUBJECT_NAMES[type] ?? type;

/** A date as PDF writes it (D:YYYYMMDDHHmmSS), from an ISO string. */
function pdfDate(iso?: string): string {
  const d = iso ? new Date(iso) : new Date();
  const t = Number.isNaN(d.getTime()) ? new Date() : d;
  const p = (n: number) => String(n).padStart(2, '0');
  return `D:${t.getUTCFullYear()}${p(t.getUTCMonth() + 1)}${p(t.getUTCDate())}${p(t.getUTCHours())}${p(t.getUTCMinutes())}${p(t.getUTCSeconds())}Z`;
}

/** Number for a content stream. */
const n2 = (v: number) => (Math.round(v * 100) / 100).toString();

/** A drawn appearance (/AP /N) in page coordinates: BBox = Rect, so the
 *  stream draws exactly where the annotation sits. Every viewer (Chrome,
 *  Edge, Acrobat, FSFTM, FSFTM, pdf.js) then shows it the same. */
function apRef(doc: PDFDocument, rect: number[], ops: string, opts: { CA?: number; ca?: number; fillCA?: number; fonts?: Fonts; images?: Record<string, PDFRef> }): PDFRef {
  const resources: Record<string, unknown> = {
    ExtGState: {
      GS1: { Type: 'ExtGState', CA: opts.CA ?? 1, ca: opts.ca ?? opts.CA ?? 1 },
      // Fill-only strength (line opacity stays its own).
      GSF: { Type: 'ExtGState', CA: opts.CA ?? 1, ca: opts.fillCA ?? 1 },
    },
  };
  if (opts.images) resources.XObject = opts.images;
  if (opts.fonts) {
    resources.Font = {
      F1: opts.fonts.regular.ref,
      F2: opts.fonts.bold.ref,
      F3: opts.fonts.italic.ref,
      F4: opts.fonts.boldItalic.ref,
    };
  }
  const stream = doc.context.stream(`/GS1 gs\n${ops}`, {
    Type: 'XObject',
    Subtype: 'Form',
    BBox: rect,
    Resources: resources,
  } as never);
  return doc.context.register(stream);
}

function pathOps(pts: Pt[], close: boolean): string {
  return pts.map((q, i) => `${n2(q.x)} ${n2(q.y)} ${i === 0 ? 'm' : 'l'}`).join('\n') + (close ? '\nh' : '');
}

function ellipseOps(cx: number, cy: number, rx: number, ry: number): string {
  const k = 0.5523;
  return [
    `${n2(cx + rx)} ${n2(cy)} m`,
    `${n2(cx + rx)} ${n2(cy + ry * k)} ${n2(cx + rx * k)} ${n2(cy + ry)} ${n2(cx)} ${n2(cy + ry)} c`,
    `${n2(cx - rx * k)} ${n2(cy + ry)} ${n2(cx - rx)} ${n2(cy + ry * k)} ${n2(cx - rx)} ${n2(cy)} c`,
    `${n2(cx - rx)} ${n2(cy - ry * k)} ${n2(cx - rx * k)} ${n2(cy - ry)} ${n2(cx)} ${n2(cy - ry)} c`,
    `${n2(cx + rx * k)} ${n2(cy - ry)} ${n2(cx + rx)} ${n2(cy - ry * k)} ${n2(cx + rx)} ${n2(cy)} c`,
  ].join('\n');
}

/** Scalloped (cloud) outline through a closed ring, drawn as the sheet shows
 *  it: a bump about every 18 units along each side, 6 high, always bulging
 *  OUT of the shape whichever way the corners were clicked. */
export function cloudOps(pts: Pt[]): string {
  const ring = [...pts, pts[0]!];
  const cx = pts.reduce((s, q) => s + q.x, 0) / pts.length;
  const cy = pts.reduce((s, q) => s + q.y, 0) / pts.length;
  const out: string[] = [];
  let first = true;
  for (let i = 0; i + 1 < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[i + 1]!;
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    if (L < 0.5) continue;
    const nB = Math.max(2, Math.round(L / 18));
    const ux = (b.x - a.x) / L;
    const uy = (b.y - a.y) / L;
    // A normal to this side, turned to point away from the middle of the shape.
    let nx = -uy;
    let ny = ux;
    if (nx * ((a.x + b.x) / 2 - cx) + ny * ((a.y + b.y) / 2 - cy) < 0) { nx = -nx; ny = -ny; }
    const seg = L / nB;
    for (let k = 0; k < nB; k++) {
      const p0 = { x: a.x + ux * seg * k, y: a.y + uy * seg * k };
      const p1 = { x: a.x + ux * seg * (k + 1), y: a.y + uy * seg * (k + 1) };
      if (first) { out.push(`${n2(p0.x)} ${n2(p0.y)} m`); first = false; }
      // A quadratic bump of height 6 as a cubic: controls a third and two thirds along, 4 out.
      const c1 = { x: p0.x + (p1.x - p0.x) / 3 + nx * 4, y: p0.y + (p1.y - p0.y) / 3 + ny * 4 };
      const c2 = { x: p0.x + ((p1.x - p0.x) * 2) / 3 + nx * 4, y: p0.y + ((p1.y - p0.y) * 2) / 3 + ny * 4 };
      out.push(`${n2(c1.x)} ${n2(c1.y)} ${n2(c2.x)} ${n2(c2.y)} ${n2(p1.x)} ${n2(p1.y)} c`);
    }
  }
  return out.join('\n');
}

/** Add the markups of one page as PDF annotations (tagged NM "oe-<id>"),
 *  each with a drawn appearance, plus its caption as the ERP shows it.
 *
 *  OE-DELIVERY: 2026-11-06-pdf-roundtrip — every piece of text is drawn
 *  upright in the page's DISPLAYED orientation. Positions arrive in viewport
 *  space (the ERP's view, page rotation applied) and `toPdf` maps them into
 *  PDF user space; the text axes are mapped the same way, so a sheet saved
 *  with /Rotate 90 or 270 no longer shows its labels sideways across the
 *  lines. Captions follow the ERP canvas: name over material over dimension,
 *  turned with the line, in the markup's colour and caption sizes. */
function addAnnots(doc: PDFDocument, pageIndex: number, items: AnnotInput[], fonts: Fonts, images: Map<AnnotInput, PDFRef> = new Map()): number {
  const layer = ensureLayer(doc);
  const page = doc.getPage(pageIndex);
  const ctx = doc.context;
  let n = 0;
  /** First annotation of the markup being written: its caption / value text
   *  (and extra count dots) are grouped under it (IRT + RT /Group), so other
   *  PDF apps list the markup once, not once per piece. */
  let groupHead: PDFRef | null = null;
  const put = (dict: Record<string, unknown>, child = false) => {
    const full = child && groupHead ? { ...dict, IRT: groupHead, RT: 'Group' } : dict;
    const ref = ctx.register(ctx.obj(full as never));
    page.node.addAnnot(ref);
    if (!groupHead) groupHead = ref;
    n++;
  };
  const clean = (t: string) => t.replace(/[^\x20-\x7E\u00A0-\u00FF]/g, '');
  const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });
  const fontOf = (bold?: boolean, italic?: boolean) =>
    bold && italic ? { f: fonts.boldItalic, k: FONT_KEYS.boldItalic }
      : bold ? { f: fonts.bold, k: FONT_KEYS.bold }
        : italic ? { f: fonts.italic, k: FONT_KEYS.italic }
          : { f: fonts.regular, k: FONT_KEYS.regular };
  /** One text run drawn along `dir` with `up` as its up vector (PDF space). */
  const textRun = (s: string, f: PDFFont, key: string, size: number, C: number[], at: Pt, dir: Pt, up: Pt) =>
    `BT /${key} ${n2(size)} Tf ${C.map(n2).join(' ')} rg ${[dir.x, dir.y, up.x, up.y, at.x, at.y].map((v) => (Math.round(v * 10000) / 10000).toString()).join(' ')} Tm ${f.encodeText(s).toString()} Tj ET`;
  const rectOf = (pts: Pt[], pad: number) => bbox(pts, pad);

  /** A caption (name / material / dimension stack) exactly as the ERP draws it. */
  const caption = (common: Record<string, unknown>, cap: CaptionSpec, toPdf: (p: Pt) => Pt, id: string) => {
    const ex = { x: Math.cos(cap.angle), y: Math.sin(cap.angle) };
    const ey = { x: -Math.sin(cap.angle), y: Math.cos(cap.angle) };
    const local = (lx: number, ly: number) => toPdf({ x: cap.center.x + lx * ex.x + ly * ey.x, y: cap.center.y + lx * ex.y + ly * ey.y });
    const o = local(0, 0);
    const dir = sub(local(1, 0), o);
    const up = sub(local(0, -1), o);
    const corners: Pt[] = [];
    let ops = '';
    if (cap.bg) {
      const { w, h } = cap.bg;
      const box = [local(-w / 2, -h / 2), local(w / 2, -h / 2), local(w / 2, h / 2), local(-w / 2, h / 2)];
      ops += `${rgb(cap.bg.color).map(n2).join(' ')} rg ${pathOps(box, true)} f\n`;
      corners.push(...box);
    }
    const said: string[] = [];
    for (const ln of cap.lines) {
      const s = clean(ln.text);
      if (!s.trim()) continue;
      said.push(s);
      const { f, k } = fontOf(ln.bold, ln.italic);
      const w = f.widthOfTextAtSize(s, ln.size);
      const lx = ln.align === 'left' ? 0 : -w / 2;
      const C = rgb(ln.color);
      ops += `${textRun(s, f, k, ln.size, C, local(lx, ln.y), dir, up)}\n`;
      if (ln.underline) {
        const a = local(lx, ln.y + ln.size * 0.15);
        const b = local(lx + w, ln.y + ln.size * 0.15);
        ops += `${C.map(n2).join(' ')} RG ${n2(Math.max(0.3, ln.size * 0.07))} w ${n2(a.x)} ${n2(a.y)} m ${n2(b.x)} ${n2(b.y)} l S\n`;
      }
      corners.push(local(lx, ln.y - ln.size * 0.85), local(lx + w, ln.y - ln.size * 0.85), local(lx + w, ln.y + ln.size * 0.3), local(lx, ln.y + ln.size * 0.3));
    }
    if (said.length === 0 || corners.length === 0) return;
    const rect = rectOf(corners, 1);
    put({
      ...common,
      Subtype: 'FreeText',
      NM: PDFString.of(`oe-${id}-dim`),
      Rect: rect,
      Contents: PDFHexString.fromText(said.join(' / ')),
      DA: PDFString.of(`/Helv ${n2(cap.lines[0]?.size ?? 9)} Tf 0 0 0 rg`),
      BS: { W: 0 },
      CA: 1,
      AP: { N: apRef(doc, rect, ops, { CA: 1, fonts }) },
    }, true);
  };

  for (const it of items) {
    const { m, color, toPdf, text, dim, caption: cap, strokeW, dotR } = it;
    if (!m.points || m.points.length === 0) continue;
    groupHead = null;
    // An arc is written along its curve, not as the chord between its ends.
    const pts = m.type === 'arc' && m.points.length >= 3 ? arcSamplePoints(m.points, 48).map(toPdf) : m.points.map(toPdf);
    // Display axes in PDF space: right and up as the sheet is SHOWN.
    const o0 = toPdf({ x: 0, y: 0 });
    const ux = sub(toPdf({ x: 1, y: 0 }), o0);
    const vDown = sub(toPdf({ x: 0, y: 1 }), o0);
    const upv = { x: -vDown.x, y: -vDown.y };
    const w = Math.max(0.25, strokeW ?? Number(m.strokeWidth ?? 2) * 0.75);
    const C = rgb(color);
    const CA = Math.max(0.05, Math.min(1, Number(m.strokeAlpha ?? 1)));
    const dash = m.lineStyle === 'dashed' ? `[${n2(w * 3)} ${n2(w * 1.5)}] 0 d\n` : m.lineStyle === 'dotted' ? `[${n2(w * 0.5)} ${n2(w)}] 0 d\n` : '';
    const strokeHead = `${C.map(n2).join(' ')} RG ${n2(w)} w 1 J 1 j\n${dash}`;
    const common: Record<string, unknown> = {
      Type: 'Annot',
      C,
      F: 4,
      BS: { W: w, S: dash ? 'D' : 'S' },
      CA,
      NM: PDFString.of(`oe-${m.id}`),
      Contents: PDFHexString.fromText([text, dim].filter(Boolean).join(' - ')),
      Subj: PDFHexString.fromText(String(m.customFields?.Subject || subjectNameOf(m.type))),
      T: PDFHexString.fromText(String(m.author || 'OpenConstructionERP')),
      // Date the markup was made, so other apps' Markups lists show it.
      CreationDate: PDFString.of(pdfDate(m.createdAt)),
      M: PDFString.of(pdfDate(m.createdAt)),
      OC: layer,
    };
    /** A plain dimension label, upright, centred on `at` (PDF space). */
    const label = (s0: string, at: Pt, size: number) => {
      if (cap) return; // the ERP caption replaces it
      const s = clean(s0);
      if (!s.trim()) return;
      const f = fonts.regular;
      const tw = f.widthOfTextAtSize(s, size) + 4;
      const th = size * 1.35;
      const c = (a: number, b: number) => ({ x: at.x + ux.x * a + upv.x * b, y: at.y + ux.y * a + upv.y * b });
      const box = [c(-tw / 2, -th / 2), c(tw / 2, -th / 2), c(tw / 2, th / 2), c(-tw / 2, th / 2)];
      const rect = rectOf(box, 0.5);
      const ops = `1 1 1 rg ${pathOps(box, true)} f\n${textRun(s, f, FONT_KEYS.regular, size, C, c(-tw / 2 + 2, -th / 2 + size * 0.32), ux, upv)}`;
      put({
        ...common,
        Subtype: 'FreeText',
        NM: PDFString.of(`oe-${m.id}-dim`),
        Rect: rect,
        Contents: PDFHexString.fromText(s),
        DA: PDFString.of(`/Helv ${size} Tf ${C.map(n2).join(' ')} rg`),
        BS: { W: 0 },
        CA: 1,
        AP: { N: apRef(doc, rect, ops, { CA: 1, fonts }) },
      }, true);
    };
    const above = (p: Pt, d: number): Pt => ({ x: p.x + upv.x * d, y: p.y + upv.y * d });
    const pad = w + 2;
    const imgRef = images.get(it);
    if (m.type === 'legend' || (m.type === 'text' && it.image && imgRef)) {
      // The legend / text box as the ERP draws it: its picture, stretched over
      // the box (mapped corner by corner, so it reads upright on rotated
      // sheets too) - fonts, colours, fill and border exactly as on screen.
      const im = it.image;
      if (!im || !imgRef) continue;
      const bl = toPdf({ x: im.x, y: im.y + im.h });
      const br = toPdf({ x: im.x + im.w, y: im.y + im.h });
      const tl = toPdf({ x: im.x, y: im.y });
      const tr = toPdf({ x: im.x + im.w, y: im.y });
      const a = sub(br, bl);
      const d = sub(tl, bl);
      const rect = rectOf([bl, br, tl, tr], 0);
      const cm = [a.x, a.y, d.x, d.y, bl.x, bl.y].map((v) => (Math.round(v * 1000) / 1000).toString()).join(' ');
      const isText = m.type === 'text';
      put({
        ...common,
        Subtype: isText ? 'FreeText' : 'Stamp',
        Rect: rect,
        CA: 1,
        ...(isText ? { DA: PDFString.of('/Helv 10 Tf 0 g'), BS: { W: 0 } } : {}),
        Contents: PDFHexString.fromText(isText ? String(m.text ?? '') : String((m as { legendSetup?: { title?: string } }).legendSetup?.title || 'Legend')),
        AP: { N: apRef(doc, rect, `q ${cm} cm /Im1 Do Q`, { CA: 1, images: { Im1: imgRef } }) },
      });
      continue;
    }
    if (m.type === 'count') {
      const shape = m.countShape ?? 'circle';
      const parts = countShapeParts(shape);
      const cr = countRadius(m);
      for (const q of pts) {
        const rect = [q.x - cr - 1, q.y - cr - 1, q.x + cr + 1, q.y + cr + 1];
        // The count's own shape, as on screen (PDF y runs up: flip the offsets).
        // Outline in the line colour; filled only when a Fill is set.
        const cfa = Math.max(0, Math.min(1, Number(m.fillAlpha ?? 0)));
        const FC = m.fillColor ? rgb(m.fillColor) : C;
        const lw = n2(Math.max(0.5, cr * (isLineShape(shape) ? 0.22 : 0.1)));
        const paths = parts.length === 0
          ? [ellipseOps(q.x, q.y, cr, cr)]
          : parts.map((p) => pathOps(p.pts.map(([dx, dy]) => ({ x: q.x + dx * cr, y: q.y - dy * cr })), p.closed));
        const fill = cfa > 0 && !isLineShape(shape) ? paths.map((p) => `q /GSF gs ${FC.map(n2).join(' ')} rg ${p} f Q`).join('\n') + '\n' : '';
        const ops = fill + paths.map((p) => `${C.map(n2).join(' ')} RG ${lw} w ${p} S`).join('\n');
        put({ ...common, Subtype: parts.length === 0 ? 'Circle' : 'Square', Rect: rect, ...(cfa > 0 ? { IC: FC } : {}), AP: { N: apRef(doc, rect, ops, { CA, fillCA: cfa }) } }, groupHead !== null);
      }
    } else if (CLOSED.has(m.type) && pts.length >= 3) {
      const rect = bbox(pts, pad + (m.type === 'cloud' ? 10 : 0));
      const filled = m.type === 'area' || m.type === 'volume' || m.type === 'dynamicFill' || m.type === 'polygon';
      // Fill strength as the screen paints it (area 15 %, markup polygon 8 %).
      const fa = Math.max(0, Math.min(1, Number(m.fillAlpha ?? (m.type === 'polygon' ? 0.08 : m.isDeduction ? 0.18 : 0.15))));
      // The fill colour of its own when set (Properties: Fill).
      const F = m.isDeduction ? [0.94, 0.27, 0.27] : m.type === 'polygon' ? C : m.fillColor ? rgb(m.fillColor) : C;
      const ops = m.type === 'cloud'
        ? `${strokeHead}${cloudOps(pts)}\nS`
        : filled
          ? `q /GSF gs ${F.map(n2).join(' ')} rg ${pathOps(pts, true)} f Q\n${strokeHead}${pathOps(pts, true)}\nS`
          : `${strokeHead}${pathOps(pts, true)}\nS`;
      put({
        ...common,
        Subtype: 'Polygon',
        Rect: rect,
        Vertices: pts.flatMap((q) => [q.x, q.y]),
        ...(m.type === 'cloud' ? { BE: { S: 'C', I: 1 } } : {}),
        ...(filled ? { IC: F } : {}),
        AP: { N: apRef(doc, rect, ops, { CA, fillCA: fa }) },
      });
      if (dim) {
        const cx = pts.reduce((a, q) => a + q.x, 0) / pts.length;
        const cy = pts.reduce((a, q) => a + q.y, 0) / pts.length;
        label(dim, { x: cx, y: cy }, 9);
      }
    } else if ((OPEN.has(m.type) || m.type === 'arc' || m.type === 'angle' || (m.type === 'line' && pts.length > 2)) && pts.length >= 2) {
      const rect = bbox(pts, pad + (dotR ?? 0));
      let ops = `${strokeHead}${pathOps(pts, false)}\nS`;
      if (dotR && dotR > 0) ops += `\n${C.map(n2).join(' ')} rg ${pts.map((q) => `${ellipseOps(q.x, q.y, dotR, dotR)} f`).join('\n')}`;
      put({ ...common, Subtype: 'PolyLine', Rect: rect, Vertices: pts.flatMap((q) => [q.x, q.y]), AP: { N: apRef(doc, rect, ops, { CA }) } });
      if (dim) {
        // On the longest segment, a little above it (as shown).
        let best = 0;
        let at = { x: pts[0]!.x, y: pts[0]!.y };
        for (let k = 0; k + 1 < pts.length; k++) {
          const a = pts[k]!;
          const b = pts[k + 1]!;
          const L = Math.hypot(b.x - a.x, b.y - a.y);
          if (L > best) { best = L; at = above({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, 8); }
        }
        label(dim, at, 9);
      }
    } else if (LINES.has(m.type) && pts.length >= 2) {
      const a = pts[0]!;
      const b = pts[pts.length - 1]!;
      const rect = bbox([a, b], pad + 8);
      let ops = `${strokeHead}${n2(a.x)} ${n2(a.y)} m ${n2(b.x)} ${n2(b.y)} l S`;
      if (m.type === 'arrow') {
        const ang = Math.atan2(b.y - a.y, b.x - a.x);
        const hl = 9 + w;
        const p1 = { x: b.x - hl * Math.cos(ang - 0.45), y: b.y - hl * Math.sin(ang - 0.45) };
        const p2 = { x: b.x - hl * Math.cos(ang + 0.45), y: b.y - hl * Math.sin(ang + 0.45) };
        ops += `\n${C.map(n2).join(' ')} rg ${pathOps([b, p1, p2], true)} f`;
      }
      put({ ...common, Subtype: 'Line', Rect: rect, L: [a.x, a.y, b.x, b.y], ...(m.type === 'arrow' ? { LE: ['None', 'ClosedArrow'], IC: C } : {}), AP: { N: apRef(doc, rect, ops, { CA }) } });
      if (dim && m.type !== 'arrow') label(dim, above({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, 8), 9);
    } else if (BOXES.has(m.type) && pts.length >= 2) {
      const rect = bbox([pts[0]!, pts[pts.length - 1]!], 0);
      const hl = m.type === 'highlight';
      const hc = hl ? [1, 0.88, 0.28] : C;
      const ops = hl
        ? `${hc.map(n2).join(' ')} rg ${n2(rect[0]!)} ${n2(rect[1]!)} ${n2(rect[2]! - rect[0]!)} ${n2(rect[3]! - rect[1]!)} re f`
        : `${strokeHead}${n2(rect[0]! + w / 2)} ${n2(rect[1]! + w / 2)} ${n2(rect[2]! - rect[0]! - w)} ${n2(rect[3]! - rect[1]! - w)} re S`;
      put({ ...common, Subtype: 'Square', Rect: rect, ...(hl ? { IC: hc, C: hc, CA: 0.35 } : {}), AP: { N: apRef(doc, rect, ops, { CA: hl ? 0.35 : CA }) } });
      if (dim && (m.type as string) === 'rectarea') label(dim, { x: (rect[0]! + rect[2]!) / 2, y: (rect[1]! + rect[3]!) / 2 }, 9);
    } else if (m.type === 'ellipse' && pts.length >= 2) {
      const rect = bbox([pts[0]!, pts[pts.length - 1]!], 0);
      const cx = (rect[0]! + rect[2]!) / 2;
      const cy = (rect[1]! + rect[3]!) / 2;
      // Light fill in the line colour, as the screen paints it (6 %).
      const efa = Math.max(0, Math.min(1, Number(m.fillAlpha ?? 0.06)));
      const eo = ellipseOps(cx, cy, (rect[2]! - rect[0]!) / 2 - w / 2, (rect[3]! - rect[1]!) / 2 - w / 2);
      put({ ...common, Subtype: 'Circle', Rect: rect, IC: C, AP: { N: apRef(doc, rect, `q /GSF gs ${C.map(n2).join(' ')} rg ${eo} f Q\n${strokeHead}${eo} S`, { CA, fillCA: efa }) } });
    } else if (m.type === 'pen' && pts.length >= 2) {
      const rect = bbox(pts, pad);
      put({ ...common, Subtype: 'Ink', Rect: rect, InkList: [pts.flatMap((q) => [q.x, q.y])], AP: { N: apRef(doc, rect, `${strokeHead}${pathOps(pts, false)}\nS`, { CA }) } });
    } else if (m.type === 'callout' && m.points.length >= 2) {
      // Callout: the box in its own look (text / fill / border) and every
      // arrow from the knee beside it, as on screen.
      const st = resolveCalloutStyle(m.textStyle);
      const av = m.points[1]!;
      const wPt = Math.max(20, Number(m.width ?? 80));
      const hPt = Math.max(10, Number(m.height ?? 22));
      // A turned callout: the box and its arrows turn about the box centre.
      const crot = m.calloutRot ?? 0;
      const ccen = { x: av.x + wPt / 2, y: av.y + hPt / 2 };
      const V = (dx: number, dy: number) => toPdf(rotateAbout({ x: av.x + dx, y: av.y + dy }, ccen, crot));
      const cdir = sub(V(1, 0), V(0, 0));
      const cup = { x: -(V(0, 1).x - V(0, 0).x), y: -(V(0, 1).y - V(0, 0).y) };
      const box = [V(0, 0), V(wPt, 0), V(wPt, hPt), V(0, hPt)];
      const corners = [...box];
      const TC = rgb(st.color || color);
      const BC = st.border === undefined ? TC : st.border ? rgb(st.border) : null;
      let ops = '';
      if (st.fill) ops += `q /GSF gs ${rgb(st.fill).map(n2).join(' ')} rg ${pathOps(box, true)} f Q\n`;
      if (BC && st.borderWidth > 0) ops += `${BC.map(n2).join(' ')} RG ${n2(st.borderWidth)} w ${pathOps(box, true)} S\n`;
      const g = calloutGeom({ points: m.points, width: wPt, height: hPt, textStyle: m.textStyle, calloutRot: crot, calloutKnees: m.calloutKnees });
      let cl: number[] | null = null;
      for (const leg of g?.legs ?? []) {
        const E = toPdf(g!.toWorld(leg.edge));
        const K = toPdf(g!.toWorld(leg.knee));
        ops += `${strokeHead}${n2(E.x)} ${n2(E.y)} m ${n2(K.x)} ${n2(K.y)} l S\n`;
        const hl = Math.max(7, w * 4);
        for (const tv of leg.tips) {
          const tip = toPdf(g!.toWorld(tv));
          const ang = Math.atan2(tip.y - K.y, tip.x - K.x);
          const p1 = { x: tip.x - hl * Math.cos(ang - 0.45), y: tip.y - hl * Math.sin(ang - 0.45) };
          const p2 = { x: tip.x - hl * Math.cos(ang + 0.45), y: tip.y - hl * Math.sin(ang + 0.45) };
          ops += `${n2(K.x)} ${n2(K.y)} m ${n2(tip.x)} ${n2(tip.y)} l S\n${pathOps([p1, tip, p2], false)}\nS\n`;
          corners.push(tip);
          if (!cl) cl = [tip.x, tip.y, K.x, K.y, E.x, E.y];
        }
        corners.push(K);
      }
      const fk = st.bold && st.italic ? 'boldItalic' : st.bold ? 'bold' : st.italic ? 'italic' : 'regular';
      const font = fonts[fk];
      const txt = String(m.text ?? text ?? '');
      const lay = layoutTextBox(txt, wPt, st, (s) => font.widthOfTextAtSize(clean(s), st.size));
      const lh = st.size * st.lineHeight;
      const inner = wPt - 2 * st.padding - st.borderWidth;
      const left = st.padding + st.borderWidth / 2;
      lay.lines.forEach((ln, li) => {
        const t = clean(ln);
        if (!t) return;
        const tw = font.widthOfTextAtSize(t, st.size);
        const lx = st.align === 'center' ? left + (inner - tw) / 2 : st.align === 'right' ? left + inner - tw : left;
        const by = st.padding + st.borderWidth / 2 + li * lh + (lh - st.size) / 2 + st.size * 0.8;
        ops += `${textRun(t, font, FONT_KEYS[fk], st.size, TC, V(lx, by), cdir, cup)}\n`;
      });
      const rect = rectOf(corners, 10);
      put({
        ...common,
        Subtype: 'FreeText',
        Rect: rect,
        DA: PDFString.of(`/Helv ${n2(st.size)} Tf ${TC.map(n2).join(' ')} rg`),
        Contents: PDFHexString.fromText(txt),
        ...(cl ? { CL: cl, IT: 'FreeTextCallout', LE: 'OpenArrow' } : {}),
        AP: { N: apRef(doc, rect, ops, { CA, fonts, fillCA: st.fill ? st.fillAlpha : 1 }) },
      });
    } else if ((m.type === 'text' || m.type === 'callout' || m.type === 'stamp') && pts.length >= 1) {
      // The box is laid out in the DISPLAYED orientation (viewport space) and
      // mapped corner by corner, so it reads upright on rotated sheets too.
      const av = m.type === 'callout' ? m.points[1] ?? m.points[0]! : m.points[0]!;
      const wPt = Math.max(40, Number(m.width ?? 120));
      const hPt = Math.max(14, Number(m.height ?? 18));
      const V = (dx: number, dy: number) => toPdf({ x: av.x + dx, y: av.y + dy });
      const box = [V(0, 0), V(wPt, 0), V(wPt, hPt), V(0, hPt)];
      const txt = String(m.text ?? text ?? '');
      const lines = txt.split('\n');
      const corners = [...box];
      let ops = `1 1 1 rg ${pathOps(box, true)} f\n${strokeHead}${pathOps(box, true)}\nS`;
      if (m.type === 'callout' && m.points[0]) {
        const tipV = m.points[0];
        const endV = { x: Math.max(av.x, Math.min(tipV.x, av.x + wPt)), y: Math.max(av.y, Math.min(tipV.y, av.y + hPt)) };
        const tip = toPdf(tipV);
        const end = toPdf(endV);
        const ang = Math.atan2(tip.y - end.y, tip.x - end.x);
        const hl = 9;
        const p1 = { x: tip.x - hl * Math.cos(ang - 0.45), y: tip.y - hl * Math.sin(ang - 0.45) };
        const p2 = { x: tip.x - hl * Math.cos(ang + 0.45), y: tip.y - hl * Math.sin(ang + 0.45) };
        ops += `\n${n2(end.x)} ${n2(end.y)} m ${n2(tip.x)} ${n2(tip.y)} l S\n${C.map(n2).join(' ')} rg ${pathOps([tip, p1, p2], true)} f`;
        corners.push(tip);
      }
      const fs = 9;
      lines.forEach((ln, li) => {
        const t = clean(ln);
        if (t) ops += `\n${textRun(t, fonts.regular, FONT_KEYS.regular, fs, C, V(4, 4 + fs + li * fs * 1.3), ux, upv)}`;
      });
      const rect = rectOf(corners, m.type === 'callout' ? 10 : 0.5);
      const tipPdf = m.type === 'callout' && m.points[0] ? toPdf(m.points[0]) : null;
      const midLeft = V(0, hPt / 2);
      put({
        ...common,
        Subtype: 'FreeText',
        Rect: rect,
        DA: PDFString.of(`/Helv ${fs} Tf ${C.map(n2).join(' ')} rg`),
        Contents: PDFHexString.fromText(txt),
        ...(tipPdf ? { CL: [tipPdf.x, tipPdf.y, midLeft.x, midLeft.y], IT: 'FreeTextCallout', LE: 'OpenArrow' } : {}),
        AP: { N: apRef(doc, rect, ops, { CA, fonts }) },
      });
    }
    if (cap) caption(common, cap, toPdf, m.id);
  }
  return n;
}

/** Remove annotations an earlier ERP save wrote (NM "oe-..."), so a re-save
 *  never stacks copies. */
function dropOwnAnnots(doc: PDFDocument): void {
  for (const page of doc.getPages()) {
    const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
    if (!annots) continue;
    const keep = PDFArray.withContext(doc.context);
    for (let i = 0; i < annots.size(); i++) {
      const ref = annots.get(i);
      const d = doc.context.lookup(ref);
      let own = false;
      if (d && typeof (d as { get?: unknown }).get === 'function') {
        const nm = (d as unknown as { get: (k: PDFName) => unknown }).get(PDFName.of('NM'));
        const s = nm instanceof PDFString || nm instanceof PDFHexString ? nm.decodeText() : '';
        own = s.startsWith('oe-');
      }
      if (!own) keep.push(ref);
    }
    page.node.set(PDFName.of('Annots'), keep);
  }
}

/**
 * FSFTM-style Save PDF: the original file, every page, markups as PDF
 * annotations, plus the ERP snapshot (markups + page scales) so the ERP
 * reopens them editable.
 */
export async function saveVectorPdf(
  original: Uint8Array,
  byPage: Map<number, AnnotInput[]>,
  snapshot: TakeoffSnapshotV,
): Promise<{ bytes: Uint8Array; annots: number }> {
  const doc = await PDFDocument.load(original, { ignoreEncryption: true, updateMetadata: false });
  dropOwnAnnots(doc);
  const fonts: Fonts = {
    regular: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold),
    italic: await doc.embedFont(StandardFonts.HelveticaOblique),
    boldItalic: await doc.embedFont(StandardFonts.HelveticaBoldOblique),
  };
  // Legend pictures are embedded once each, before the (sync) annotation pass.
  const images = new Map<AnnotInput, PDFRef>();
  for (const items of byPage.values()) {
    for (const it of items) {
      if (!it.image) continue;
      try {
        images.set(it, (await doc.embedPng(it.image.png)).ref);
      } catch {
        /* a picture that will not embed is skipped, never the whole save */
      }
    }
  }
  let annots = 0;
  for (const [page, items] of byPage) {
    if (page >= 1 && page <= doc.getPageCount()) annots += addAnnots(doc, page - 1, items, fonts, images);
  }
  setSnapshot(doc, snapshot);
  doc.setModificationDate(new Date());
  return { bytes: await doc.save(), annots };
}

/* ── Page tools ───────────────────────────────────────────────────── */

async function load(bytes: Uint8Array): Promise<PDFDocument> {
  return PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
}

/** A new PDF of the given pages (1-based, in order). */
export async function extractPages(bytes: Uint8Array, pages: number[]): Promise<Uint8Array> {
  const src = await load(bytes);
  const out = await PDFDocument.create();
  const copied = await out.copyPages(src, pages.map((p) => p - 1));
  copied.forEach((p) => out.addPage(p));
  return out.save();
}

export type PageEdit =
  | { kind: 'delete'; pages: number[] }
  | { kind: 'rotate'; pages: number[]; deg: 90 | 180 | 270 }
  | { kind: 'insertBlank'; after: number; count: number; size?: [number, number] }
  | { kind: 'insertPdf'; after: number; other: Uint8Array; otherPages?: number[] }
  | { kind: 'replace'; pages: number[]; other: Uint8Array; otherPages?: number[] }
  | { kind: 'repair' }
  /** New page order as old page numbers, e.g. [3, 1, 2] (OE-DELIVERY 2026-11-26-fsftm-pdf). */
  | { kind: 'reorder'; order: number[] };

/** Page edits the server can apply itself (fast path, no file upload). */
export type ServerPageEdit = Extract<PageEdit, { kind: 'reorder' | 'rotate' | 'delete' | 'insertBlank' }>;

export function isServerPageEdit(edit: PageEdit): edit is ServerPageEdit {
  return edit.kind === 'reorder' || edit.kind === 'rotate' || edit.kind === 'delete' || edit.kind === 'insertBlank';
}

/**
 * Where each page goes for an edit, without touching the PDF bytes - the
 * same map {@link editPages} returns (OE-DELIVERY 2026-11-26-fsftm-pdf).
 */
export function planPageMap(edit: ServerPageEdit, n: number): { pageMap: Record<number, number>; numPages: number } {
  const map: Record<number, number> = {};
  if (edit.kind === 'reorder') {
    edit.order.forEach((oldPage, i) => { map[oldPage] = i + 1; });
    return { pageMap: map, numPages: n };
  }
  if (edit.kind === 'rotate') {
    for (let i = 1; i <= n; i++) map[i] = i;
    return { pageMap: map, numPages: n };
  }
  if (edit.kind === 'delete') {
    const del = new Set(edit.pages);
    let next = 0;
    for (let i = 1; i <= n; i++) if (!del.has(i)) map[i] = ++next;
    return { pageMap: map, numPages: next };
  }
  let next = edit.after === 0 ? edit.count : 0;
  for (let i = 1; i <= n; i++) {
    map[i] = ++next;
    if (edit.after === i) next += edit.count;
  }
  return { pageMap: map, numPages: n + edit.count };
}

/**
 * Apply a page edit; returns the new bytes and where each original page went
 * (1-based; a deleted / replaced page is missing from the map).
 */
export async function editPages(bytes: Uint8Array, edit: PageEdit): Promise<{ bytes: Uint8Array; pageMap: Record<number, number>; numPages: number }> {
  const src = await load(bytes);
  const n = src.getPageCount();
  const map: Record<number, number> = {};
  if (edit.kind === 'repair') {
    for (let i = 1; i <= n; i++) map[i] = i;
    return { bytes: await src.save({ useObjectStreams: true }), pageMap: map, numPages: n };
  }
  if (edit.kind === 'reorder') {
    const order = edit.order.filter((p, i, a) => p >= 1 && p <= n && a.indexOf(p) === i);
    if (order.length !== n) throw new Error('Page order must list every page exactly once.');
    // Re-order the page tree in place: no page is copied, so a big drawing
    // set moves a page in a fraction of the time a rebuild takes.
    const pages = src.getPages();
    for (let i = n - 1; i >= 0; i--) src.removePage(i);
    order.forEach((oldPage) => src.addPage(pages[oldPage - 1]!));
    order.forEach((oldPage, i) => { map[oldPage] = i + 1; });
    return { bytes: await src.save(), pageMap: map, numPages: n };
  }
  if (edit.kind === 'rotate') {
    for (const p of edit.pages) {
      const pg = src.getPage(p - 1);
      pg.setRotation(degrees(((pg.getRotation().angle + edit.deg) % 360 + 360) % 360));
    }
    for (let i = 1; i <= n; i++) map[i] = i;
    return { bytes: await src.save(), pageMap: map, numPages: n };
  }
  // Rebuild the page order.
  const out = await PDFDocument.create();
  // Keep the document info (title, keywords are re-set by the caller).
  const plan: ({ from: 'src'; i: number } | { from: 'blank'; size: [number, number] } | { from: 'other'; i: number })[] = [];
  let other: PDFDocument | null = null;
  if (edit.kind === 'insertPdf' || edit.kind === 'replace') other = await load(edit.other);
  const otherList = other ? (('otherPages' in edit && edit.otherPages?.length ? edit.otherPages : Array.from({ length: other.getPageCount() }, (_, i) => i + 1))) : [];
  const del = new Set(edit.kind === 'delete' ? edit.pages : []);
  const rep = new Set(edit.kind === 'replace' ? edit.pages : []);
  let otherCursor = 0;
  if ((edit.kind === 'insertBlank' || edit.kind === 'insertPdf') && edit.after === 0) {
    if (edit.kind === 'insertBlank') for (let k = 0; k < edit.count; k++) plan.push({ from: 'blank', size: edit.size ?? sizeOf(src, 0) });
    else otherList.forEach((op) => plan.push({ from: 'other', i: op - 1 }));
  }
  for (let i = 1; i <= n; i++) {
    if (del.has(i)) continue;
    if (rep.has(i)) {
      const op = otherList[otherCursor++];
      if (op !== undefined) plan.push({ from: 'other', i: op - 1 });
      continue;
    }
    plan.push({ from: 'src', i: i - 1 });
    map[i] = plan.length;
    if ((edit.kind === 'insertBlank' || edit.kind === 'insertPdf') && edit.after === i) {
      if (edit.kind === 'insertBlank') for (let k = 0; k < edit.count; k++) plan.push({ from: 'blank', size: edit.size ?? sizeOf(src, i - 1) });
      else otherList.forEach((op) => plan.push({ from: 'other', i: op - 1 }));
    }
  }
  const srcIdx = plan.filter((x) => x.from === 'src').map((x) => (x as { i: number }).i);
  const srcCopies = await out.copyPages(src, srcIdx);
  const otherIdx = plan.filter((x) => x.from === 'other').map((x) => (x as { i: number }).i);
  const otherCopies = other && otherIdx.length ? await out.copyPages(other, otherIdx) : [];
  let si = 0;
  let oi = 0;
  for (const step of plan) {
    if (step.from === 'src') out.addPage(srcCopies[si++]!);
    else if (step.from === 'other') out.addPage(otherCopies[oi++]!);
    else out.addPage(step.size);
  }
  return { bytes: await out.save(), pageMap: map, numPages: plan.length };
}

/** Size of a page as it is DISPLAYED: a page stored portrait with /Rotate 90
 *  reads landscape, so a blank page inserted next to it is made landscape too
 *  (OE-DELIVERY 2026-11-25-fsftm-pdf). */
export function sizeOf(doc: PDFDocument, idx: number): [number, number] {
  const p = doc.getPage(Math.max(0, Math.min(idx, doc.getPageCount() - 1)));
  const { width, height } = p.getSize();
  const rot = ((p.getRotation().angle % 360) + 360) % 360;
  return rot === 90 || rot === 270 ? [height, width] : [width, height];
}

/** Write (or clear) the ERP snapshot on finished bytes. */
export async function withSnapshot(bytes: Uint8Array, snap: TakeoffSnapshotV | null): Promise<Uint8Array> {
  const doc = await load(bytes);
  setSnapshot(doc, snap);
  return doc.save();
}

/** Page count of a PDF. */
export async function pageCountOf(bytes: Uint8Array): Promise<number> {
  return (await load(bytes)).getPageCount();
}

/** Rotate viewport-space points with the page (scale 1 viewport w x h). */
export function rotatePoint(p: Pt, deg: 90 | 180 | 270, w: number, h: number): Pt {
  if (deg === 90) return { x: h - p.y, y: p.x };
  if (deg === 180) return { x: w - p.x, y: h - p.y };
  return { x: p.y, y: w - p.x };
}

void PDFNumber;

/* ── Combine + new PDF (update 21) ─────────────────────────────────── */

/** Join PDFs in order; returns the bytes and where each part's page 1 landed (0-based offset). */
export async function combinePdfs(
  parts: Uint8Array[],
  /** Called after each file is merged (done of total); at done === total
   *  the combined PDF is about to be written. */
  onProgress?: (done: number, total: number) => void | Promise<void>,
): Promise<{ bytes: Uint8Array; offsets: number[]; numPages: number }> {
  const out = await PDFDocument.create();
  const offsets: number[] = [];
  let done = 0;
  for (const b of parts) {
    const src = await load(b);
    offsets.push(out.getPageCount());
    const copied = await out.copyPages(src, src.getPageIndices());
    copied.forEach((p) => out.addPage(p));
    done++;
    await onProgress?.(done, parts.length);
  }
  return { bytes: await out.save(), offsets, numPages: out.getPageCount() };
}

/** A new blank PDF: `count` pages of width x height PDF points. */
export async function createBlankPdf(widthPt: number, heightPt: number, count: number, title?: string): Promise<Uint8Array> {
  const d = await PDFDocument.create();
  for (let i = 0; i < Math.max(1, Math.min(500, Math.round(count))); i++) d.addPage([widthPt, heightPt]);
  if (title) d.setTitle(title);
  return d.save();
}
