// OpenConstructionERP — DataDrivenConstruction (DDC)
// CAD2DATA Pipeline · PDF Takeoff Module · Export helpers
// Copyright (c) 2026 Artem Boiko / DataDrivenConstruction
// DDC-CWICR-OE-2026
/**
 * Client-side export helpers for the PDF takeoff viewer.
 *
 * Two flavours are exposed:
 *   - `buildTakeoffPdf` — rasterises each annotated PDF page (via the
 *     existing PDF.js doc + a shared canvas overlay renderer) into a
 *     downloadable jsPDF document with baked annotations + a summary
 *     page at the end.
 *   - `buildTakeoffWorkbook` — produces a 2-sheet exceljs workbook
 *     ("Measurements" + "Summary") with group-coloured subtotal rows.
 *
 * Both flavours respect visibility — only measurements whose group is
 * **not** in `hiddenGroups` and whose id is **not** in
 * `hiddenMeasurements` are baked into the PDF, matching the live canvas
 * overlay's filter rule in `TakeoffViewerModule.tsx`. Visibility is a
 * view concern: it never touches the CSV/XLSX/BOQ data exports.
 *
 * The renderer in `renderMeasurementsOnCanvas` is a verbatim port of
 * the inline overlay-drawing logic in `TakeoffViewerModule.tsx`
 * (`useEffect` around line 561) — keeping the visual fidelity 1:1.
 * Any future tweak to the live overlay rendering should be mirrored
 * here so the exported PDF matches what the user sees on screen.
 */

import { traceCountShape, isLineShape, countRadius, countMarkLineWidth } from '../../../modules/pdf-takeoff/data/count-shapes';
import { drawMarkupEndings } from '@/modules/pdf-takeoff/data/line-endings';
import { noteDownload } from '@/shared/lib/downloadNotice';
import type { jsPDF as JsPDF } from 'jspdf';
import type * as ExcelJS from 'exceljs';
import type * as PdfJsLib from 'pdfjs-dist';
import type { Measurement } from './takeoff-types';
import { groupBands, sortByPaintOrder } from './takeoff-order';
import type { ScaleConfig } from '../../../modules/pdf-takeoff/data/scale-helpers';
import {
  pixelDistance,
  toRealDistance,
} from '../../../modules/pdf-takeoff/data/scale-helpers';
import { ANNOTATION_TYPES } from './takeoff-groups';
// OE-DELIVERY: 2026-10-30-fsftm-markup-tools
import { drawFSFTMMarkup, isFSFTMMarkupType, fsftmLabelAnchor } from '../../../modules/pdf-takeoff/data/fsftm-markups';
// Export parity with the canvas (OE-DELIVERY 2026-11-02-fsftm-export).
import { labelParts, lineDashFor } from '../../../modules/pdf-takeoff/data/fsftm-style';
import { circleFrom3Points } from '../../../modules/pdf-takeoff/data/hit-test';
import { drawTextBox, layoutTextBox, resolveTextStyle } from '../../../modules/pdf-takeoff/data/text-box';
import { effectiveQuantity, effectiveUnit, isWallMeasurement, reportingType, slopeDisplayText } from './takeoff-quantity';
import type { MeasurementSystem } from '@/stores/usePreferencesStore';
import {
  convertQuantity,
  formatQuantity,
  measurementLabel,
} from './takeoff-display-units';

/** Shared empty id set so a caller that hides no individual measurement
 *  (every existing caller, and every test) behaves exactly as before. */
const NO_HIDDEN_MEASUREMENTS: ReadonlySet<string> = new Set<string>();

/* ── Public types ────────────────────────────────────────────────── */

export interface ExportContext {
  /** Project display name for the filename + workbook header. */
  projectName: string;
  /** Today's date (override-able for tests). Defaults to current day. */
  exportDate?: Date;
  /** User's measurement system. Stored quantities are metric-canonical
   *  (D-TKC-016); when `imperial`, values + units are converted (m -> ft,
   *  m² -> ft², m³ -> ft³) at the export boundary. Defaults to `metric`
   *  (pass-through), so omitting it leaves the export byte-for-byte as
   *  before this seam existed. */
  measurementSystem?: MeasurementSystem;
}

export interface PdfExportContext extends ExportContext {
  /** Loaded PDF.js document — pages will be rendered to image. */
  pdfDoc: PdfJsLib.PDFDocumentProxy;
  /** All measurements (annotations + numeric). */
  measurements: Measurement[];
  /** Groups hidden in the UI — excluded from the bake. */
  hiddenGroups: ReadonlySet<string>;
  /** Individual measurements hidden in the UI (by id) — excluded from the
   *  bake, alongside hiddenGroups (issue #359). Optional: omit for the
   *  pre-existing group-only behaviour. View concern, not a data concern. */
  hiddenMeasurements?: ReadonlySet<string>;
  /** Calibrated scale (defines unit suffix on labels). */
  scale: ScaleConfig;
  /** Group → color map (matches `MEASUREMENT_GROUPS` in the viewer). */
  groupColorMap: Readonly<Record<string, string>>;
  /** Rendering scale for the rasterised PDF page (default 1.5). */
  renderScale?: number;
  /** JPEG quality 0..1 (default 0.85). */
  jpegQuality?: number;
  /** Extra drawing on each baked page, after the markups (the viewer passes
   *  its placed-legend painter). `zoom` = canvas px per sheet unit. */
  paintExtra?: (ctx: CanvasRenderingContext2D, pageNumber: number, zoom: number) => void;
}

export interface ExcelExportContext extends ExportContext {
  measurements: Measurement[];
  /** The user's own Markups-list columns, in list order. Every one is a
   *  column in the sheet (with any other hand-entered field found on a
   *  markup after them), so nothing typed into the list is left out. */
  customColumns?: readonly string[];
  /** Sheet number / name of a page as the list shows it (e.g. "SD1.0b"). */
  pageLabelOf?: (page: number) => string;
  /** Used to surface the calibrated unit on subtotal rows. */
  scale: ScaleConfig;
  /** Group → color map (used for header row tint). */
  groupColorMap: Readonly<Record<string, string>>;
}

/** Predicate: is this measurement type an annotation (non-numeric)? */
export const isAnnotationType = (type: string): boolean =>
  ANNOTATION_TYPES.has(type);

/** Human wording for a stored scale provenance, for the exported sheet.
 *
 * The rest of the workbook is written in English regardless of UI locale, so
 * this deliberately does not go through i18n. A row with no recorded source,
 * or one carrying a value added server-side ahead of this client, reads
 * "Unknown" rather than as an empty cell: a blank looks like a column that
 * failed to populate, while "Unknown" is a statement about the measurement. */
export function scaleSourceLabel(source: string | undefined | null): string {
  switch (source) {
    case 'manual_calibration':
      return 'Calibrated on this sheet';
    case 'preset':
      return 'Document scale';
    case 'inherited':
      return "Inherited from the sheet's scale";
    case 'page_text':
      return 'Read from the drawing text';
    case 'recovered_text':
      return 'Recovered from the sheet by OCR';
    case 'vision_read':
      return 'Read from the drawing by the model';
    default:
      return 'Unknown';
  }
}

/* ── Filename ────────────────────────────────────────────────────── */

/**
 * Build a deterministic, filesystem-safe export filename.
 *
 * `takeoff-{slug(projectName)}-{YYYY-MM-DD}.{ext}` — slug strips/replaces
 * non-alphanumeric characters with `_`, collapses repeats, and trims
 * leading/trailing separators. Empty project name falls back to
 * "untitled" so the filename remains predictable.
 */
export function buildExportFilename(
  projectName: string,
  ext: 'pdf' | 'xlsx',
  date: Date = new Date(),
): string {
  // Preserve unicode letters (Cyrillic, CJK, accented Latin) by skipping
  // NFKD decomposition — `São Paulo` should slug to `são_paulo`, not
  // `sa_o_paulo`.  Filesystems on all three OS targets (Win/macOS/Linux)
  // accept UTF-8 letters in filenames; trim only ASCII punctuation +
  // whitespace via the Unicode property escapes.
  const slug = (projectName || 'untitled')
    .replace(/[^\p{L}\p{N}]+/gu, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .toLowerCase() || 'untitled';
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `takeoff-${slug}-${yyyy}-${mm}-${dd}.${ext}`;
}

/* ── Summary ─────────────────────────────────────────────────────── */

export interface GroupTypeTotal {
  group: string;
  type: string;
  count: number;
  /** Sum of `value` across this (group, type) bucket. */
  total: number;
  /** Most common unit string in this bucket. */
  unit: string;
  /** Hex color for the group. */
  color: string;
}

/**
 * Aggregate measurements by (group, type) — drives the PDF summary
 * page and Excel "Summary" sheet pivot.  Annotation types are still
 * counted, but their `total` is reported as 0 (no numeric value).
 */
export function summariseByGroupType(
  measurements: Measurement[],
  groupColorMap: Readonly<Record<string, string>>,
  fallbackColor: string = '#3B82F6',
): GroupTypeTotal[] {
  const byKey = new Map<
    string,
    { group: string; type: string; count: number; total: number; units: Record<string, number> }
  >();
  for (const m of measurements) {
    const group = m.group || 'General';
    // A wall reports area, so it totals under `area` rather than as a length.
    const type = reportingType(m);
    const key = `${group}::${type}`;
    const existing = byKey.get(key) ?? {
      group,
      type,
      count: 0,
      total: 0,
      units: {} as Record<string, number>,
    };
    existing.count += 1;
    if (!isAnnotationType(m.type)) {
      // Effective quantity folds slope / wastage / typical-multiplier and the
      // opening-deduction sign, so the exported (group, type) total is the NET
      // reported figure, matching the legend and ledger.
      existing.total += effectiveQuantity(m);
      const unit = effectiveUnit(m);
      if (unit) existing.units[unit] = (existing.units[unit] ?? 0) + 1;
    }
    byKey.set(key, existing);
  }
  const rows: GroupTypeTotal[] = [];
  for (const { group, type, count, total, units } of byKey.values()) {
    const unitEntries = Object.entries(units);
    unitEntries.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const unit = unitEntries[0]?.[0] ?? '';
    rows.push({
      group,
      type,
      count,
      total,
      unit,
      color: groupColorMap[group] ?? fallbackColor,
    });
  }
  rows.sort((a, b) => a.group.localeCompare(b.group) || a.type.localeCompare(b.type));
  return rows;
}

/* ── Canvas measurement renderer (export-side) ───────────────────── */

/**
 * Render measurements onto a 2D canvas context.
 *
 * This is a pure mirror of the live overlay rendering in
 * `TakeoffViewerModule.tsx` (search for "Draw overlay"), extracted so the
 * PDF exporter can produce a frame that visually matches what the user
 * sees on screen.  Caller is responsible for clearing/sizing the canvas
 * before calling.
 *
 * Coordinates are translated as `x * dpr * zoom` — same as the live
 * overlay.  Annotations are drawn over the page raster, with measurement
 * value labels and group-coloured annotation chips.
 */
export function renderMeasurementsOnCanvas(
  ctx: CanvasRenderingContext2D,
  measurements: Measurement[],
  options: {
    pageNumber: number;
    dpr: number;
    zoom: number;
    scale: ScaleConfig;
    groupColorMap: Readonly<Record<string, string>>;
    hiddenGroups: ReadonlySet<string>;
    /** Individual measurements hidden by id (issue #359). Defaults to none. */
    hiddenMeasurements?: ReadonlySet<string>;
    /** Measurement system for the baked value labels. Defaults to metric
     *  (uses the stored metric labels verbatim). */
    measurementSystem?: MeasurementSystem;
  },
): void {
  const { pageNumber, dpr, zoom, scale, groupColorMap, hiddenGroups } = options;
  const hiddenMeasurements = options.hiddenMeasurements ?? NO_HIDDEN_MEASUREMENTS;
  const system: MeasurementSystem = options.measurementSystem ?? 'metric';
  ctx.lineWidth = 2 * dpr;
  ctx.font = `${12 * dpr}px sans-serif`;

  /** Label mode of the measurement being exported (OE-DELIVERY 2026-11-02-fsftm-export). */
  let curParts = labelParts(undefined);
  const drawLabel = (text: string, lx: number, ly: number, color: string): void => {
    if (!curParts.name || !text) return;
    const fontSize = 11 * dpr;
    ctx.font = `bold ${fontSize}px sans-serif`;
    const metrics = ctx.measureText(text);
    const padX = 4 * dpr;
    const padY = 2 * dpr;
    const boxW = metrics.width + padX * 2;
    const boxH = fontSize + padY * 2;
    const bx = lx - padX;
    const by = ly - fontSize - padY;
    ctx.globalAlpha = 0.85;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(bx, by, boxW, boxH);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1 * dpr;
    ctx.strokeRect(bx, by, boxW, boxH);
    ctx.fillStyle = color;
    ctx.fillText(text, lx, ly - padY);
    ctx.lineWidth = 2 * dpr;
  };

  // Paint in the same z-order the on-screen canvas uses (issue #379) so the
  // exported PDF matches the screen: an explicit `order` decides which shape
  // draws on top; un-ordered rows keep array (creation) order. Banded by group
  // like the canvas (issue #394); the bands are derived from the full
  // measurement list rather than the page subset, because the band map is per
  // document and deriving it per page would give the same group a different
  // band on every sheet.
  const visible = sortByPaintOrder(measurements, groupBands(measurements)).filter(
    (m) =>
      m.page === pageNumber &&
      !hiddenGroups.has(m.group) &&
      !hiddenMeasurements.has(m.id) &&
      !(isAnnotationType(m.type) && hiddenGroups.has('__annotations__')),
  );

  for (const m of visible) {
    // A per-measurement colour (set via the properties swatch) wins over the
    // group default so a recoloured measurement exports in its chosen colour
    // (issue #299); annotation markups already resolve `m.color` below.
    const color = m.color || groupColorMap[m.group] || '#3B82F6';
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    // Per-measurement stroke width (issue #312); defaults to the 2px hairline
    // so the export matches the on-screen canvas. Scales with zoom (issue #321)
    // to stay in document space, keeping the export a mirror of the overlay.
    ctx.lineWidth = (m.strokeWidth ?? 2) * dpr * zoom;
    // FSFTM properties (OE-DELIVERY 2026-11-02-fsftm-export): fill colour, line
    // pattern and which label parts print, exactly as on screen.
    ctx.fillStyle = m.fillColor ?? color;
    ctx.setLineDash(lineDashFor(m.lineStyle, (m.strokeWidth ?? 2) * dpr * zoom));
    curParts = labelParts(m.labelMode);
    const valueText = (text: string, x: number, y: number): void => {
      if (!curParts.value) return;
      ctx.save();
      ctx.setLineDash([]);
      ctx.fillStyle = color;
      ctx.fillText(text, x, y);
      ctx.restore();
    };

    if (m.type === 'distance' && m.points.length === 2) {
      const p0 = m.points[0]!;
      const p1 = m.points[1]!;
      ctx.beginPath();
      ctx.moveTo(p0.x * dpr * zoom, p0.y * dpr * zoom);
      ctx.lineTo(p1.x * dpr * zoom, p1.y * dpr * zoom);
      // Per-measurement line opacity (issue #332); unset = fully opaque so the
      // export is unchanged for a line that never got a stroke-opacity.
      ctx.globalAlpha = m.strokeAlpha ?? 1;
      ctx.stroke();
      ctx.globalAlpha = 1;
      const mx = ((p0.x + p1.x) / 2) * dpr * zoom;
      const my = ((p0.y + p1.y) / 2) * dpr * zoom - 8 * dpr;
      ctx.font = `${12 * dpr}px sans-serif`;
      valueText(measurementLabel(m, scale, system), mx, my);
      drawLabel(m.annotation, mx, my - 14 * dpr, color);
      continue;
    }

    if (m.type === 'polyline' && m.points.length >= 2) {
      const p0 = m.points[0]!;
      ctx.beginPath();
      ctx.moveTo(p0.x * dpr * zoom, p0.y * dpr * zoom);
      for (let i = 1; i < m.points.length; i++) {
        const pt = m.points[i]!;
        ctx.lineTo(pt.x * dpr * zoom, pt.y * dpr * zoom);
      }
      // Per-measurement line opacity (issue #332); reset to opaque after so the
      // per-segment labels + vertex dots below are unaffected.
      ctx.globalAlpha = m.strokeAlpha ?? 1;
      ctx.stroke();
      ctx.globalAlpha = 1;
      for (let i = 0; i < m.points.length - 1; i++) {
        const pa = m.points[i]!;
        const pb = m.points[i + 1]!;
        const segDist = pixelDistance(pa.x, pa.y, pb.x, pb.y);
        const segReal = toRealDistance(segDist, scale);
        const smx = ((pa.x + pb.x) / 2) * dpr * zoom;
        const smy = ((pa.y + pb.y) / 2) * dpr * zoom - 6 * dpr;
        ctx.font = `${10 * dpr}px sans-serif`;
        ctx.fillText(formatQuantity(segReal, 'm', system), smx, smy);
      }
      for (const p of m.points) {
        ctx.beginPath();
        ctx.arc(p.x * dpr * zoom, p.y * dpr * zoom, 3 * dpr, 0, Math.PI * 2);
        ctx.fill();
      }
      const fp = m.points[0]!;
      const totalLx = fp.x * dpr * zoom;
      const totalLy = fp.y * dpr * zoom - 12 * dpr;
      ctx.font = `${12 * dpr}px sans-serif`;
      valueText(measurementLabel(m, scale, system), totalLx, totalLy);
      drawLabel(m.annotation, totalLx, totalLy - 14 * dpr, color);
      continue;
    }

    if ((m.type === 'area' || m.type === 'volume') && m.points.length >= 3) {
      const firstPt = m.points[0]!;
      ctx.beginPath();
      ctx.moveTo(firstPt.x * dpr * zoom, firstPt.y * dpr * zoom);
      for (let i = 1; i < m.points.length; i++) {
        const pt = m.points[i]!;
        ctx.lineTo(pt.x * dpr * zoom, pt.y * dpr * zoom);
      }
      ctx.closePath();
      ctx.globalAlpha = m.fillAlpha ?? 0.15;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.stroke();
      const cx =
        (m.points.reduce((s, p) => s + p.x, 0) / m.points.length) * dpr * zoom;
      const cy =
        (m.points.reduce((s, p) => s + p.y, 0) / m.points.length) * dpr * zoom;
      ctx.font = `${12 * dpr}px sans-serif`;
      valueText(measurementLabel(m, scale, system), cx, cy);
      drawLabel(m.annotation, cx, cy - 14 * dpr, color);
      continue;
    }

    /* Measure types the export used to skip (OE-DELIVERY 2026-11-02-fsftm-export):
     * perimeter, polygon cutout, dynamic fill, diameter, radius (centre and
     * 3-point), ellipse cutout and angle. Drawn like the canvas. */
    {
      const k = dpr * zoom;
      const P = (p: { x: number; y: number }) => ({ x: p.x * k, y: p.y * k });
      const pts = m.points;
      let labelAt: { x: number; y: number } | null = null;
      const closedPoly = (fill: boolean, dashed = false) => {
        const a = P(pts[0]!);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        for (let i = 1; i < pts.length; i++) {
          const b = P(pts[i]!);
          ctx.lineTo(b.x, b.y);
        }
        ctx.closePath();
        if (fill) {
          ctx.globalAlpha = m.fillAlpha ?? 0.15;
          ctx.fill();
          ctx.globalAlpha = 1;
        }
        if (dashed && !m.lineStyle) ctx.setLineDash([6 * dpr, 4 * dpr]);
        ctx.stroke();
        labelAt = {
          x: (pts.reduce((sx, p) => sx + p.x, 0) / pts.length) * k,
          y: (pts.reduce((sy, p) => sy + p.y, 0) / pts.length) * k,
        };
      };
      const circle = (c: { x: number; y: number }, rPx: number, fill: boolean, dashed = false) => {
        ctx.beginPath();
        ctx.arc(c.x * k, c.y * k, rPx * k, 0, Math.PI * 2);
        if (fill) {
          ctx.globalAlpha = m.fillAlpha ?? 0.15;
          ctx.fill();
          ctx.globalAlpha = 1;
        }
        if (dashed && !m.lineStyle) ctx.setLineDash([6 * dpr, 4 * dpr]);
        ctx.stroke();
      };
      let handled = true;
      if ((m.type === 'perimeter' || m.type === 'dynamicFill') && pts.length >= 3) {
        closedPoly(m.type === 'dynamicFill');
      } else if (m.type === 'polygonCutout' && pts.length >= 3) {
        closedPoly(true, true);
      } else if (m.type === 'diameter' && pts.length >= 2) {
        const a = P(pts[0]!);
        const b = P(pts[1]!);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        circle({ x: (pts[0]!.x + pts[1]!.x) / 2, y: (pts[0]!.y + pts[1]!.y) / 2 }, Math.hypot(pts[1]!.x - pts[0]!.x, pts[1]!.y - pts[0]!.y) / 2, false);
        labelAt = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 - 8 * dpr };
      } else if (m.type === 'radiusCenter' && pts.length >= 2) {
        const r = Math.hypot(pts[1]!.x - pts[0]!.x, pts[1]!.y - pts[0]!.y);
        circle(pts[0]!, r, false);
        const a = P(pts[0]!);
        const b = P(pts[1]!);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        labelAt = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 - 8 * dpr };
      } else if (m.type === 'radius3Point' && pts.length >= 3) {
        const circ = circleFrom3Points(pts[0]!, pts[1]!, pts[2]!);
        if (circ) {
          circle(circ.c, circ.r, false);
          labelAt = { x: circ.c.x * k, y: (circ.c.y - circ.r) * k - 8 * dpr };
        }
      } else if (m.type === 'ellipseCutout' && pts.length >= 2) {
        const cp = pts[0]!;
        const ep = pts[1]!;
        const r = (Math.abs(ep.x - cp.x) + Math.abs(ep.y - cp.y)) / 2;
        circle(cp, r, true, true);
        labelAt = P(cp);
      } else if (m.type === 'angle' && pts.length >= 3) {
        const vtx = P(pts[0]!);
        const a = P(pts[1]!);
        const b = P(pts[2]!);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(vtx.x, vtx.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        const a1 = Math.atan2(a.y - vtx.y, a.x - vtx.x);
        const a2 = Math.atan2(b.y - vtx.y, b.x - vtx.x);
        let sweep = a2 - a1;
        while (sweep > Math.PI) sweep -= 2 * Math.PI;
        while (sweep < -Math.PI) sweep += 2 * Math.PI;
        const arcR = 18 * dpr;
        ctx.beginPath();
        ctx.arc(vtx.x, vtx.y, arcR, a1, a1 + sweep, sweep < 0);
        ctx.stroke();
        labelAt = { x: vtx.x + arcR + 6 * dpr, y: vtx.y };
      } else {
        handled = false;
      }
      if (handled) {
        ctx.setLineDash([]);
        const at = labelAt as { x: number; y: number } | null;
        if (at) {
          ctx.font = `${12 * dpr}px sans-serif`;
          valueText(m.type === 'angle' ? m.label || measurementLabel(m, scale, system) : measurementLabel(m, scale, system), at.x, at.y);
          drawLabel(m.annotation, at.x, at.y - 14 * dpr, color);
        }
        continue;
      }
    }

    if (m.type === 'count') {
      const shape = m.countShape ?? 'circle';
      const cr = Math.max(6 * dpr, countRadius(m) * zoom * dpr);
      ctx.save();
      ctx.lineWidth = countMarkLineWidth(shape, cr, 1 * dpr);
      for (const p of m.points) {
        ctx.beginPath();
        traceCountShape(ctx, shape, p.x * dpr * zoom, p.y * dpr * zoom, cr);
        const cfa = m.fillAlpha ?? 0;
        if (!isLineShape(shape) && cfa > 0) {
          ctx.fillStyle = m.fillColor ?? ctx.strokeStyle;
          ctx.globalAlpha = cfa;
          ctx.fill();
        }
        ctx.globalAlpha = 1;
        ctx.stroke();
      }
      ctx.restore();
      continue;
    }

    /* ── Annotation markup ────────────────────────────────────── */
    const annoColor = m.color || color;

    if (m.type === 'cloud' && m.points.length >= 3) {
      ctx.strokeStyle = annoColor;
      ctx.lineWidth = 2.5 * dpr;
      ctx.beginPath();
      const pts = m.points;
      for (let i = 0; i < pts.length; i++) {
        const pA = pts[i]!;
        const pB = pts[(i + 1) % pts.length]!;
        const ax = pA.x * dpr * zoom;
        const ay = pA.y * dpr * zoom;
        const bx = pB.x * dpr * zoom;
        const by = pB.y * dpr * zoom;
        const segLen = Math.sqrt((bx - ax) ** 2 + (by - ay) ** 2);
        const arcCount = Math.max(2, Math.round(segLen / (18 * dpr)));
        for (let j = 0; j < arcCount; j++) {
          const t0 = j / arcCount;
          const t1 = (j + 1) / arcCount;
          const x0 = ax + (bx - ax) * t0;
          const y0 = ay + (by - ay) * t0;
          const x1 = ax + (bx - ax) * t1;
          const y1 = ay + (by - ay) * t1;
          const cpx = (x0 + x1) / 2;
          const cpy = (y0 + y1) / 2;
          const dx = x1 - x0;
          const dy = y1 - y0;
          const bumpSize = 6 * dpr;
          const centX =
            (pts.reduce((s, p) => s + p.x, 0) / pts.length) * dpr * zoom;
          const centY =
            (pts.reduce((s, p) => s + p.y, 0) / pts.length) * dpr * zoom;
          const midToCentX = centX - cpx;
          const midToCentY = centY - cpy;
          const perpX = -dy;
          const perpY = dx;
          const dot = perpX * midToCentX + perpY * midToCentY;
          const sign = dot > 0 ? -1 : 1;
          const len = Math.sqrt(perpX * perpX + perpY * perpY) || 1;
          const offX = ((sign * perpX) / len) * bumpSize;
          const offY = ((sign * perpY) / len) * bumpSize;
          ctx.moveTo(x0, y0);
          ctx.quadraticCurveTo(cpx + offX, cpy + offY, x1, y1);
        }
      }
      ctx.stroke();
      ctx.lineWidth = 2 * dpr;
      // No background colour unless one is picked (Fill).
      if ((m.fillAlpha ?? 0) > 0) {
        ctx.fillStyle = m.fillColor ?? annoColor;
        ctx.globalAlpha = m.fillAlpha ?? 0;
        ctx.beginPath();
        ctx.moveTo(pts[0]!.x * dpr * zoom, pts[0]!.y * dpr * zoom);
        for (let i = 1; i < pts.length; i++) {
          ctx.lineTo(pts[i]!.x * dpr * zoom, pts[i]!.y * dpr * zoom);
        }
        ctx.closePath();
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      const centroidX =
        (pts.reduce((s, p) => s + p.x, 0) / pts.length) * dpr * zoom;
      const centroidY =
        (pts.reduce((s, p) => s + p.y, 0) / pts.length) * dpr * zoom;
      drawLabel(m.annotation, centroidX, centroidY, annoColor);
      continue;
    }

    if (m.type === 'arrow' && m.points.length === 2) {
      const p0 = m.points[0]!;
      const p1 = m.points[1]!;
      const x0 = p0.x * dpr * zoom;
      const y0 = p0.y * dpr * zoom;
      const x1 = p1.x * dpr * zoom;
      const y1 = p1.y * dpr * zoom;
      ctx.strokeStyle = annoColor;
      ctx.lineWidth = 2.5 * dpr;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
      const angle = Math.atan2(y1 - y0, x1 - x0);
      const headLen = 12 * dpr;
      ctx.fillStyle = annoColor;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(
        x1 - headLen * Math.cos(angle - Math.PI / 6),
        y1 - headLen * Math.sin(angle - Math.PI / 6),
      );
      ctx.lineTo(
        x1 - headLen * Math.cos(angle + Math.PI / 6),
        y1 - headLen * Math.sin(angle + Math.PI / 6),
      );
      ctx.closePath();
      ctx.fill();
      ctx.lineWidth = 2 * dpr;
      drawLabel(m.annotation, x0 + 8 * dpr, y0 - 8 * dpr, annoColor);
      continue;
    }

    if (m.type === 'text' && m.points.length >= 1) {
      const p = m.points[0]!;
      const textContent = m.textStyle ? (m.text ?? '') : (m.text || m.annotation);
      // Text boxes export exactly as drawn on screen: wrapped, with their
      // font, fill and border (OE-DELIVERY 2026-11-07-text-box).
      if (m.width && m.width > 0) {
        const st = resolveTextStyle(m.textStyle);
        const lay = layoutTextBox(textContent, m.width, st);
        const bh = Math.max(m.height && m.height > 0 ? m.height : 0, lay.contentHeight);
        drawTextBox(ctx, p.x, p.y, m.width, bh, lay.lines, st, dpr * zoom, annoColor);
        continue;
      }
      const tx = p.x * dpr * zoom;
      const ty = p.y * dpr * zoom;
      const fontSize = 14 * dpr;
      ctx.font = `bold ${fontSize}px sans-serif`;
      ctx.fillStyle = annoColor;
      ctx.fillText(textContent, tx, ty);
      continue;
    }

    if (m.type === 'rectangle' && m.points.length === 2) {
      const p0 = m.points[0]!;
      const p1 = m.points[1]!;
      const rx = Math.min(p0.x, p1.x) * dpr * zoom;
      const ry = Math.min(p0.y, p1.y) * dpr * zoom;
      const rw = Math.abs(p1.x - p0.x) * dpr * zoom;
      const rh = Math.abs(p1.y - p0.y) * dpr * zoom;
      ctx.strokeStyle = annoColor;
      ctx.lineWidth = 2.5 * dpr;
      ctx.strokeRect(rx, ry, rw, rh);
      ctx.lineWidth = 2 * dpr;
      drawLabel(m.annotation, rx, ry - 4 * dpr, annoColor);
      continue;
    }

    if (m.type === 'highlight' && m.points.length === 2) {
      const p0 = m.points[0]!;
      const p1 = m.points[1]!;
      const rx = Math.min(p0.x, p1.x) * dpr * zoom;
      const ry = Math.min(p0.y, p1.y) * dpr * zoom;
      const rw = Math.abs(p1.x - p0.x) * dpr * zoom;
      const rh = Math.abs(p1.y - p0.y) * dpr * zoom;
      // Highlighter ink only, as on screen: no outline, no name.
      ctx.fillStyle = annoColor;
      ctx.globalAlpha = Math.max(0.1, Math.min(0.8, (m as { fillAlpha?: number }).fillAlpha ?? 0.4));
      ctx.fillRect(rx, ry, rw, rh);
      ctx.globalAlpha = 1;
      continue;
    }

    // FSFTM markups + arc (OE-DELIVERY 2026-10-30-fsftm-markup-tools): same
    // painter as the on-screen overlay so the export matches the canvas.
    if (isFSFTMMarkupType(m.type) || m.type === 'arc') {
      ctx.setLineDash([]);
      const drawn = drawFSFTMMarkup(ctx, m, {
        k: dpr * zoom,
        dpr,
        color: annoColor,
        strokeWidth: (m.strokeWidth ?? 2) * zoom,
        fillAlpha: m.fillAlpha,
        strokeAlpha: m.strokeAlpha,
      });
      const anchor = drawn && m.type === 'arc' ? fsftmLabelAnchor(m) : null;
      if (anchor) {
        ctx.font = `${12 * dpr}px sans-serif`;
        valueText(measurementLabel(m, scale, system), anchor.x * dpr * zoom + 6 * dpr, anchor.y * dpr * zoom - 6 * dpr);
      }
      continue;
    }
  }
  // FSFTM Start / End line endings (OE-DELIVERY 2026-11-25-fsftm-pdf), same as on screen.
  for (const m of visible) {
    if ((!m.lineStart && !m.lineEnd) || m.points.length < 2) continue;
    const ec = m.color || groupColorMap[m.group] || '#3B82F6';
    const sw = (m.strokeWidth ?? 2) * dpr * zoom;
    ctx.save();
    ctx.strokeStyle = ec;
    ctx.fillStyle = ec;
    ctx.lineWidth = Math.max(1, sw);
    drawMarkupEndings(ctx, m.points.map((q) => ({ x: q.x * dpr * zoom, y: q.y * dpr * zoom })), m.lineStart, m.lineEnd, Math.max(9 * dpr, sw * 4));
    ctx.restore();
  }
  ctx.setLineDash([]);
}

/* ── PDF builder ─────────────────────────────────────────────────── */

/**
 * Determine which pages contain at least one **visible** measurement
 * (any group not hidden).  Only these pages are baked into the PDF —
 * un-annotated pages are skipped to keep the file small.
 */
export function selectAnnotatedPages(
  measurements: Measurement[],
  hiddenGroups: ReadonlySet<string>,
  hiddenMeasurements: ReadonlySet<string> = NO_HIDDEN_MEASUREMENTS,
): number[] {
  const pages = new Set<number>();
  for (const m of measurements) {
    if (hiddenGroups.has(m.group)) continue;
    if (hiddenMeasurements.has(m.id)) continue;
    if (isAnnotationType(m.type) && hiddenGroups.has('__annotations__')) continue;
    pages.add(m.page);
  }
  return Array.from(pages).sort((a, b) => a - b);
}

/**
 * Build a PDF with baked-in annotations using jsPDF.
 *
 * For each annotated page, the PDF page raster is rendered to an
 * offscreen canvas at `renderScale` × the page's native size, the
 * overlay measurements are drawn on top using the same path as the
 * live viewer, the result is JPEG-encoded, and the image is added as
 * a jsPDF page sized + oriented to match the source page.  After all
 * pages, a final A4 summary page lists per-group counts and totals.
 *
 * jsPDF is imported lazily so the ~150 KB bundle isn't pulled into
 * the main viewer chunk on cold start.
 */
export async function buildTakeoffPdf(ctx: PdfExportContext): Promise<JsPDF> {
  const { default: JsPdfCtor } = await import('jspdf');
  const renderScale = ctx.renderScale ?? 1.5;
  const jpegQuality = ctx.jpegQuality ?? 0.85;
  const hiddenMeasurements = ctx.hiddenMeasurements ?? NO_HIDDEN_MEASUREMENTS;
  const pageNumbers = selectAnnotatedPages(ctx.measurements, ctx.hiddenGroups, hiddenMeasurements);

  // Honour the constructor signature; defaults overridden per page below.
  const pdf = new JsPdfCtor({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  let firstPage = true;
  // Original page sizes in PDF points — the editable snapshot embedded
  // below needs them to rescale measurement coordinates on re-import.
  const pageSizes: Record<number, { w: number; h: number }> = {};

  for (const pageNum of pageNumbers) {
    const page = await ctx.pdfDoc.getPage(pageNum);
    const baseViewport = page.getViewport({ scale: 1 });
    pageSizes[pageNum] = { w: baseViewport.width, h: baseViewport.height };
    const viewport = page.getViewport({ scale: renderScale });
    const width = Math.ceil(viewport.width);
    const height = Math.ceil(viewport.height);

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const canvasCtx = canvas.getContext('2d');
    if (!canvasCtx) throw new Error('Failed to acquire 2D context for PDF export');

    // Render the PDF page itself.
    await page.render({ canvas, viewport }).promise;

    // Bake the annotations on top — `zoom = renderScale`, `dpr = 1`
    // because we're authoring on a fresh canvas without device pixel
    // ratio scaling.
    renderMeasurementsOnCanvas(canvasCtx, ctx.measurements, {
      pageNumber: pageNum,
      dpr: 1,
      zoom: renderScale,
      scale: ctx.scale,
      groupColorMap: ctx.groupColorMap,
      hiddenGroups: ctx.hiddenGroups,
      hiddenMeasurements,
      measurementSystem: ctx.measurementSystem,
    });
    ctx.paintExtra?.(canvasCtx, pageNum, renderScale);

    const imageData = canvas.toDataURL('image/jpeg', jpegQuality);
    const orientation: 'portrait' | 'landscape' = width > height ? 'landscape' : 'portrait';
    // Page dimensions in pt (1 pt = 1/72 in). We assume the rendered
    // viewport is already in CSS pixels at renderScale; convert by
    // dividing back to base px and treating 1 base px ≈ 1 pt for
    // visual fidelity (PDF-takeoff-tool-style 1:1 scaling).
    const pageWidth = width / renderScale;
    const pageHeight = height / renderScale;
    if (firstPage) {
      pdf.deletePage(1);
      firstPage = false;
    }
    pdf.addPage([pageWidth, pageHeight], orientation);
    pdf.addImage(imageData, 'JPEG', 0, 0, pageWidth, pageHeight, undefined, 'FAST');
  }

  // ── Summary page (always A4 portrait) ─────────────────────────
  if (firstPage) {
    // No annotated pages — keep the auto-generated first page for the summary.
    firstPage = false;
  } else {
    pdf.addPage('a4', 'portrait');
  }
  renderPdfSummary(pdf, ctx);

  // ── Editable-takeoff snapshot (ERP round-trip) ────────────────────
  // Embed the visible measurements + a page map in the PDF metadata so the
  // ERP (or anyone the file is sent to) can reopen this exported PDF with
  // all markups editable instead of burnt-in pixels. Only annotated pages
  // are exported, so original page numbers shift — the map restores them.
  embedTakeoffSnapshot(pdf, ctx, pageNumbers, pageSizes);

  return pdf;
}

/* ── Editable snapshot embedded in the exported PDF ─────────────────── */

export const TAKEOFF_SNAPSHOT_PREFIX = 'OE-TAKEOFF:';

export interface TakeoffSnapshot {
  v: 1;
  app: 'openconstructionerp-takeoff';
  exportedAt: string;
  /** original page -> exported page (only annotated pages are exported). */
  pageMap: Record<string, number>;
  /** original page -> size in PDF points (for coordinate rescaling). */
  pageSizes: Record<string, { w: number; h: number }>;
  measurements: Measurement[];
}

function embedTakeoffSnapshot(
  pdf: JsPDF,
  ctx: PdfExportContext,
  pageNumbers: number[],
  pageSizes: Record<number, { w: number; h: number }>,
): void {
  const hiddenMeasurements = ctx.hiddenMeasurements ?? NO_HIDDEN_MEASUREMENTS;
  const visible = ctx.measurements.filter(
    (m) => !hiddenMeasurements.has(m.id) && !ctx.hiddenGroups.has(m.group),
  );
  if (visible.length === 0) return;
  const pageMap: Record<string, number> = {};
  pageNumbers.forEach((origPage, idx) => {
    pageMap[String(origPage)] = idx + 1;
  });
  const sizes: Record<string, { w: number; h: number }> = {};
  for (const [k, v] of Object.entries(pageSizes)) sizes[k] = v;
  const snapshot: TakeoffSnapshot = {
    v: 1,
    app: 'openconstructionerp-takeoff',
    exportedAt: new Date().toISOString(),
    pageMap,
    pageSizes: sizes,
    measurements: visible,
  };
  try {
    // Best-effort: a metadata write failure must never break the download.
    pdf.setProperties({ keywords: `${TAKEOFF_SNAPSHOT_PREFIX}${JSON.stringify(snapshot)}` });
  } catch {
    /* ignore */
  }
}

/** Read an ERP-embedded takeoff snapshot from a PDF's metadata, if present. */
export async function readTakeoffSnapshot(
  pdfDoc: PdfJsLib.PDFDocumentProxy,
): Promise<TakeoffSnapshot | null> {
  try {
    const meta = await pdfDoc.getMetadata();
    const keywords = (meta?.info as Record<string, unknown> | undefined)?.Keywords;
    if (typeof keywords !== 'string' || !keywords.startsWith(TAKEOFF_SNAPSHOT_PREFIX)) {
      return null;
    }
    const parsed = JSON.parse(
      keywords.slice(TAKEOFF_SNAPSHOT_PREFIX.length),
    ) as TakeoffSnapshot;
    if (!parsed || parsed.v !== 1 || !Array.isArray(parsed.measurements)) return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Remap an embedded snapshot's measurements onto the opened PDF: original
 * page -> exported page, rescaling points when the rasterised page size
 * differs a hair from the original. Server ids are dropped so the rows
 * save as new local measurements, fully editable.
 */
export async function snapshotToMeasurements(
  snapshot: TakeoffSnapshot,
  pdfDoc: PdfJsLib.PDFDocumentProxy,
): Promise<Measurement[]> {
  const out: Measurement[] = [];
  const scaleCache = new Map<number, { sx: number; sy: number }>();
  for (const m of snapshot.measurements) {
    const exportedPage = snapshot.pageMap[String(m.page)] ?? m.page;
    if (!Number.isFinite(exportedPage) || exportedPage < 1 || exportedPage > pdfDoc.numPages) {
      continue;
    }
    let s = scaleCache.get(exportedPage);
    if (!s) {
      const orig = snapshot.pageSizes[String(m.page)];
      let next = { sx: 1, sy: 1 };
      try {
        const page = await pdfDoc.getPage(exportedPage);
        const vp = page.getViewport({ scale: 1 });
        if (orig && orig.w > 0 && orig.h > 0) {
          next = { sx: vp.width / orig.w, sy: vp.height / orig.h };
        }
      } catch {
        /* keep 1:1 */
      }
      s = next;
      scaleCache.set(exportedPage, s);
    }
    const sx = s.sx;
    const sy = s.sy;
    const { serverId: _droppedServerId, ...rest } = m;
    void _droppedServerId;
    out.push({
      ...rest,
      serverId: undefined,
      page: exportedPage,
      points: m.points.map((p) => ({ x: p.x * sx, y: p.y * sy })),
    });
  }
  // OE-DELIVERY: 2026-11-06-pdf-roundtrip — a file saved while the old
  // double-create race had struck carries some markups twice under one id.
  // Restore each id once (an exact copy is dropped; a different markup that
  // shares the id gets its own id) so edits and deletes reach the right row.
  const byId = new Map<string, string>();
  const unique: Measurement[] = [];
  for (const m of out) {
    const sig = JSON.stringify([m.type, m.page, m.points]);
    const prev = byId.get(m.id);
    if (prev === undefined) {
      byId.set(m.id, sig);
      unique.push(m);
    } else if (prev !== sig) {
      let n = 2;
      while (byId.has(`${m.id}_r${n}`)) n++;
      const id = `${m.id}_r${n}`;
      byId.set(id, sig);
      unique.push({ ...m, id });
    }
  }
  return unique;
}

/** Render the summary page (one-shot, A4 portrait, called by `buildTakeoffPdf`). */
function renderPdfSummary(pdf: JsPDF, ctx: PdfExportContext): void {
  const margin = 48;
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(18);
  pdf.text('Takeoff Summary', margin, margin + 8);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(10);
  pdf.text(
    `Project: ${ctx.projectName || 'Untitled'}`,
    margin,
    margin + 28,
  );
  pdf.text(
    `Exported: ${(ctx.exportDate ?? new Date()).toISOString().slice(0, 10)}`,
    margin,
    margin + 42,
  );

  const hiddenMeasurements = ctx.hiddenMeasurements ?? NO_HIDDEN_MEASUREMENTS;
  const visibleMeasurements = ctx.measurements.filter(
    (m) =>
      !ctx.hiddenGroups.has(m.group) &&
      !hiddenMeasurements.has(m.id) &&
      !(isAnnotationType(m.type) && ctx.hiddenGroups.has('__annotations__')),
  );
  const rows = summariseByGroupType(visibleMeasurements, ctx.groupColorMap);

  // Table header
  let y = margin + 72;
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(11);
  pdf.text('Group', margin, y);
  pdf.text('Type', margin + 130, y);
  pdf.text('Count', margin + 240, y);
  pdf.text('Total', margin + 300, y);
  pdf.text('Unit', margin + 400, y);
  y += 6;
  pdf.setDrawColor(180);
  pdf.line(margin, y, margin + 480, y);
  y += 14;

  const system: MeasurementSystem = ctx.measurementSystem ?? 'metric';
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(10);
  for (const r of rows) {
    if (y > 770) {
      pdf.addPage('a4', 'portrait');
      y = margin;
    }
    // Group colour swatch.
    const rgb = hexToRgb(r.color);
    pdf.setFillColor(rgb.r, rgb.g, rgb.b);
    pdf.rect(margin - 14, y - 9, 8, 8, 'F');
    // Convert the canonical-metric total + unit to the export system.
    const disp = convertQuantity(r.total, r.unit, system);
    pdf.text(r.group, margin, y);
    pdf.text(r.type, margin + 130, y);
    pdf.text(String(r.count), margin + 240, y);
    pdf.text(
      isAnnotationType(r.type) ? '—' : formatNumberShort(disp.value),
      margin + 300,
      y,
    );
    pdf.text(disp.unit || '—', margin + 400, y);
    y += 16;
  }
}

/** Convert `#RRGGBB` to `{r, g, b}` channels. Returns black on parse failure. */
function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return { r: 0, g: 0, b: 0 };
  const v = parseInt(m[1]!, 16);
  return { r: (v >> 16) & 0xff, g: (v >> 8) & 0xff, b: v & 0xff };
}

/** Compact numeric formatter matching the legend's precision rules. */
function formatNumberShort(n: number): string {
  if (!Number.isFinite(n)) return '0';
  const precision = Math.abs(n) >= 100 ? 1 : Math.abs(n) >= 1 ? 2 : 3;
  return n.toFixed(precision);
}

/* ── Excel builder ───────────────────────────────────────────────── */

/**
 * Excel column layout for the "Measurements" sheet.  Order is
 * load-bearing — tests assert against it.
 */
export const EXCEL_COLUMNS = [
  { key: 'group', header: 'Group', width: 18 },
  { key: 'type', header: 'Type', width: 14 },
  { key: 'annotation', header: 'Annotation', width: 32 },
  { key: 'page', header: 'Page', width: 8 },
  { key: 'value', header: 'Value', width: 14 },
  { key: 'unit', header: 'Unit', width: 8 },
  { key: 'linkedBoq', header: 'Linked BOQ Position', width: 24 },
  // Where each row's ratio came from. A quantity is only as trustworthy as the
  // scale behind it, and this is the column that lets a reviewer sort a sheet
  // by provenance instead of taking every number on equal footing.
  { key: 'scaleSource', header: 'Scale From', width: 22 },
  // Everything else the Markups list shows or the user typed in.
  { key: 'subject', header: 'Subject', width: 20 },
  { key: 'material', header: 'Material', width: 18 },
  { key: 'qty', header: 'Qty', width: 7 },
  { key: 'slope', header: 'Slope', width: 16 },
  { key: 'pageLabel', header: 'Page Label', width: 12 },
  { key: 'author', header: 'Author', width: 18 },
  { key: 'date', header: 'Date', width: 12 },
  // The user's comment, else the measured value (as the Markups list shows).
  { key: 'comments', header: 'Comments', width: 24 },
] as const;

/** Fields with a built-in column (or not meant for the sheet). */
const BUILT_IN_FIELDS = new Set(['Subject', 'Material', 'Comments']);

/** The user's own columns for the sheet: the list's custom columns in order,
 *  then any other hand-entered field found on a markup (alphabetical). */
export function customExcelColumns(measurements: readonly Measurement[], customColumns: readonly string[] = []): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (name: string) => {
    const n = name.trim();
    if (!n || seen.has(n) || BUILT_IN_FIELDS.has(n)) return;
    seen.add(n);
    out.push(n);
  };
  customColumns.forEach(add);
  const extra = new Set<string>();
  for (const m of measurements) {
    for (const [k, v] of Object.entries(m.customFields ?? {})) {
      if (v != null && String(v).trim() !== '') extra.add(k);
    }
  }
  [...extra].sort((a, b) => a.localeCompare(b)).forEach(add);
  return out;
}

/**
 * Build a takeoff workbook with two sheets:
 *   - Measurements — one row per measurement, grouped + subtotalled.
 *   - Summary — pivot by group × type.
 *
 * exceljs is imported lazily.
 */
export async function buildTakeoffWorkbook(
  ctx: ExcelExportContext,
): Promise<ExcelJS.Workbook> {
  const ExcelJsMod = await import('exceljs');
  const ExcelJsCtor = (ExcelJsMod.Workbook ?? ExcelJsMod.default.Workbook) as typeof ExcelJS.Workbook;
  const wb = new ExcelJsCtor();
  wb.creator = 'Florida Steel Frame & Truss Manufacturing LLC';
  wb.created = ctx.exportDate ?? new Date();
  // Stored quantities are metric-canonical (D-TKC-016); convert values +
  // units to the user's system at the export boundary. Metric is a
  // pass-through, so the sheet is unchanged when no/`metric` system is set.
  const system: MeasurementSystem = ctx.measurementSystem ?? 'metric';

  /* ── Measurements sheet ────────────────────────────────────── */
  const ws = wb.addWorksheet('Measurements');
  const ownCols = customExcelColumns(ctx.measurements, ctx.customColumns);
  ws.columns = [
    ...EXCEL_COLUMNS.map((c) => ({
      header: c.header,
      key: c.key,
      width: c.width,
    })),
    ...ownCols.map((name, i) => ({ header: name, key: `own${i}`, width: Math.min(40, Math.max(12, name.length + 4)) })),
  ];
  const headerRow = ws.getRow(1);
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF1F2937' },
  };
  headerRow.alignment = { vertical: 'middle' };

  // Group measurements by group name so subtotal rows live with their data.
  // Walk the paint-order projection (issue #395), the same one the canvas, the
  // hit-test, the sidebar and the annotated PDF use, so a takeoff the user
  // rearranged exports in the order they arranged it. The projection is taken
  // once over the whole list rather than per group: sortByPaintOrder falls back
  // to the array index for rows with no explicit key, and only the global index
  // reproduces what the canvas paints - bucketing first would restart that
  // fallback inside every group and reorder rows whose explicit key was chosen
  // relative to another group's rows. The group sections themselves stay
  // alphabetical (sorted just below); only the rows within a section move.
  const byGroup = new Map<string, Measurement[]>();
  for (const m of sortByPaintOrder(ctx.measurements, groupBands(ctx.measurements))) {
    const g = m.group || 'General';
    const list = byGroup.get(g) ?? [];
    list.push(m);
    byGroup.set(g, list);
  }
  const sortedGroups = Array.from(byGroup.keys()).sort((a, b) => a.localeCompare(b));

  for (const groupName of sortedGroups) {
    const groupMs = byGroup.get(groupName)!;
    const color = (ctx.groupColorMap[groupName] ?? '#3B82F6').replace('#', 'FF');

    // Group header row.
    const headerRowVals = ws.addRow({
      group: groupName,
      type: '',
      annotation: `${groupMs.length} item(s)`,
      page: '',
      value: '',
      unit: '',
      linkedBoq: '',
      scaleSource: '',
    });
    headerRowVals.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    headerRowVals.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: color },
    };

    // Data rows. A deduction (opening / void) prints its value negative and
    // flags the type so the sheet reconciles with the net subtotal below.
    for (const m of groupMs) {
      const isAnno = isAnnotationType(m.type);
      // Reported (effective) quantity: slope / wastage / multiplier + the
      // deduction sign, so the sheet reconciles with the net subtotal below.
      const signed = effectiveQuantity(m);
      const disp = convertQuantity(signed, effectiveUnit(m) || '', system);
      const cellValue = isAnno ? '' : disp.value;
      ws.addRow({
        group: groupName,
        type: m.isDeduction
          ? `${m.type} (deduction)`
          : isWallMeasurement(m)
            ? `${m.type} (wall)`
            : m.type,
        annotation: m.annotation,
        page: m.page,
        value: cellValue,
        unit: isAnno ? m.unit : disp.unit,
        linkedBoq: m.linkedPositionOrdinal ?? '',
        // Annotations carry no quantity, so no scale stands behind them.
        // Everything else reports its provenance, and a row that never
        // recorded one reports that plainly rather than reading as blank.
        scaleSource: isAnno ? '' : scaleSourceLabel(m.scaleSource),
        subject: m.customFields?.Subject ?? '',
        material: m.customFields?.Material ?? '',
        qty: m.multiplier ?? 1,
        slope: m.slopeFactor != null && m.slopeFactor > 1 ? slopeDisplayText(m.slopeFactor, m.slopeText) : '',
        pageLabel: ctx.pageLabelOf?.(m.page) ?? '',
        author: m.author ?? '',
        date: m.createdAt ? new Date(m.createdAt).toLocaleDateString() : '',
        comments: m.customFields?.Comments || (isAnno ? '' : `${cellValue} ${disp.unit}`.trim()),
        ...Object.fromEntries(ownCols.map((name, i) => [`own${i}`, m.customFields?.[name] ?? ''])),
      });
    }

    // Subtotal rows by type (numeric only).
    const subtotalTypes: Array<'distance' | 'polyline' | 'area' | 'volume' | 'count'> = [
      'distance',
      'polyline',
      'area',
      'volume',
      'count',
    ];
    for (const t of subtotalTypes) {
      // Bucket by the REPORTED type: a wall's m² belongs with the areas.
      const subset = groupMs.filter((m) => reportingType(m) === t);
      if (subset.length === 0) continue;
      // Sum the reported (effective) quantities so the subtotal folds slope /
      // wastage / multiplier and nets out deductions (gross - openings).
      const total = subset.reduce((s, m) => s + effectiveQuantity(m), 0);
      const metricUnit = effectiveUnit(subset[0]!);
      // Counts are unitless tallies (kept as pcs, integer); length / area /
      // volume subtotals convert to the export measurement system.
      const disp = convertQuantity(total, metricUnit, system);
      const subtotalRow = ws.addRow({
        group: `${groupName} - Subtotal`,
        type: t,
        annotation: `Total ${t}`,
        page: '',
        value: t === 'count' ? Math.round(total) : Number(disp.value.toFixed(3)),
        unit: t === 'count' ? 'pcs' : disp.unit,
        linkedBoq: '',
        scaleSource: '',
      });
      subtotalRow.font = { bold: true };
      subtotalRow.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFF3F4F6' },
      };
    }
  }

  // Freeze the header so subtotal scrolling stays anchored.
  ws.views = [{ state: 'frozen', xSplit: 0, ySplit: 1 }];

  /* ── Summary sheet ────────────────────────────────────────── */
  const summary = wb.addWorksheet('Summary');
  summary.columns = [
    { header: 'Group', key: 'group', width: 18 },
    { header: 'Type', key: 'type', width: 14 },
    { header: 'Count', key: 'count', width: 10 },
    { header: 'Total', key: 'total', width: 14 },
    { header: 'Unit', key: 'unit', width: 8 },
  ];
  const sumHeader = summary.getRow(1);
  sumHeader.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  sumHeader.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF1F2937' },
  };

  const aggregated = summariseByGroupType(ctx.measurements, ctx.groupColorMap);
  for (const r of aggregated) {
    const disp = convertQuantity(r.total, r.unit, system);
    const row = summary.addRow({
      group: r.group,
      type: r.type,
      count: r.count,
      total: isAnnotationType(r.type) ? null : Number(disp.value.toFixed(3)),
      unit: (isAnnotationType(r.type) ? r.unit : disp.unit) || '—',
    });
    const color = r.color.replace('#', 'FF');
    row.getCell('group').fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: color },
    };
    row.getCell('group').font = { color: { argb: 'FFFFFFFF' }, bold: true };
  }

  // Grand total row.
  const grandTotalRow = summary.addRow({
    group: 'TOTAL',
    type: '',
    count: aggregated.reduce((s, r) => s + r.count, 0),
    total: null,
    unit: '',
  });
  grandTotalRow.font = { bold: true };
  grandTotalRow.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFE5E7EB' },
  };

  summary.views = [{ state: 'frozen', xSplit: 0, ySplit: 1 }];

  return wb;
}

/* ── Browser download helper ─────────────────────────────────────── */

/**
 * Trigger a browser download for a Blob with the supplied filename.
 *
 * Wrapped so tests can replace it (it touches `document.createElement`
 * and `URL.createObjectURL`, both of which are jsdom-friendly but flaky
 * to spy on inside async test harnesses).
 */
export function triggerDownload(blob: Blob, filename: string): void {
  noteDownload(filename, blob);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  // Defer revoke so the download fires under all browsers.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
