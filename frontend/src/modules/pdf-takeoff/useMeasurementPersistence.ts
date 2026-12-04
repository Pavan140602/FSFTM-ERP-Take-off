// DDC-CWICR-OE: DataDrivenConstruction · OpenConstructionERP
// Copyright (c) 2026 Artem Boiko / DataDrivenConstruction
import { isCountShape } from './data/count-shapes';
import { isLineEnding, type LineEnding } from './data/line-endings';

/** A stored label offset is two finite numbers. */
function isLabelOffset(v: unknown): v is { dx: number; dy: number } {
  const o = v as { dx?: unknown; dy?: unknown } | null;
  return !!o && typeof o === 'object' && Number.isFinite(o.dx) && Number.isFinite(o.dy);
}
/** Stored cut-out holes: lists of 3+ finite points. */
function cleanHoles(v: unknown): { x: number; y: number }[][] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out = v
    .filter((h): h is unknown[] => Array.isArray(h))
    .map((h) =>
      h
        .map((p) => p as { x?: unknown; y?: unknown })
        .filter((p) => !!p && Number.isFinite(p.x) && Number.isFinite(p.y))
        .map((p) => ({ x: p.x as number, y: p.y as number })),
    )
    .filter((h) => h.length >= 3);
  return out.length > 0 ? out : undefined;
}
import { cleanLegendSetup } from './data/legend-setup';
import { cleanLabelStyle, labelStyleOf } from '../../features/takeoff/lib/takeoff-fsftm-props';
import { cleanTextStyle } from './data/text-box';
import {
  type Dispatch,
  type SetStateAction,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { QueryClientContext } from '@tanstack/react-query';
import { useHasPermission } from '@/shared/lib/permissionGates';
import {
  takeoffApi,
  type MeasurementCreate,
  type MeasurementResponse,
  type ScaleSource,
} from '@/features/takeoff/api';
import {
  isScaleSource,
  attributeScaleSource,
  inferredCalibrationPages,
} from '@/features/takeoff/lib/scaleSource';
import { normalizeOpening } from '@/features/takeoff/lib/takeoff-quantity';
import { isLabelMode, isLineStyle } from './data/fsftm-style';
import { type AutoTag, isAutoTag } from './data/auto-takeoff';
import type { WallOpening } from '@/features/takeoff/lib/takeoff-types';
import {
  type PageScales,
  defaultScaleConfig,
  hydratePageScales,
  pageIsCalibrated,
  pageScalesHaveCalibration,
  reconcilePageScales,
  // Viewport-aware scale per measurement (OE-DELIVERY 2026-11-02-fsftm-viewports-sketch).
  scaleForMeasurement,
} from './data/page-scales';

/* ── Types (mirrored from TakeoffViewerModule) ──────────────────────── */

interface Point {
  x: number;
  y: number;
}

interface Measurement {
  id: string;
  type: 'distance' | 'polyline' | 'area' | 'volume' | 'count'
    | 'cloud' | 'arrow' | 'text' | 'rectangle' | 'highlight'
    | 'perimeter' | 'diameter' | 'radiusCenter' | 'radius3Point' | 'angle'
    // FSFTM markup + arc tools (OE-DELIVERY 2026-10-30-fsftm-markup-tools).
    | 'line' | 'polygon' | 'ellipse' | 'pen' | 'callout' | 'stamp' | 'arc'
    | 'polygonCutout' | 'ellipseCutout' | 'dynamicFill' | 'legend';
  points: Point[];
  value: number;
  unit: string;
  label: string;
  annotation: string;
  page: number;
  group: string;
  /** Mirrored copy of the group's band (issue #393); see takeoff-types.ts. */
  groupBand?: number;
  depth?: number;
  area?: number;
  text?: string;
  textStyle?: Partial<import("./data/text-box").TextStyle>;
  /** FSFTM legend setup (OE-DELIVERY 2026-11-12-fsftm-ui). */
  legendSetup?: import("./data/legend-setup").LegendSetup;
  color?: string;
  width?: number;
  height?: number;
  /** Per-measurement fill opacity override (issue #311, 0..1). Round-trips via
   *  metadata; falls back to the per-type default alpha when unset. */
  fillAlpha?: number;
  /** Per-measurement stroke width override in CSS px (issue #312). Round-trips
   *  via metadata; falls back to the 2px hairline when unset. */
  strokeWidth?: number;
  /** Per-measurement stroke width in canonical METRES (issue #339). When set (and
   *  the page is calibrated) the band renders at the element's true real-world
   *  width via ``strokeWidthReal * pixelsPerUnit``, staying consistent across
   *  pages calibrated at different scales. Round-trips via metadata as
   *  ``stroke_width_real``; mutually exclusive with `strokeWidth`. */
  strokeWidthReal?: number;
  /** Per-measurement STROKE (line) opacity for linear types (issue #332).
   *  Round-trips via metadata; falls back to fully opaque when unset. */
  strokeAlpha?: number;
  /** Count marker symbol (circle when unset). */
  countShape?: import('./data/count-shapes').CountShape;
  /** Count marker size (radius, PDF units). */
  countSize?: number;
  /** Markups that move / select as one (Cloud+ cloud and its comment, highlight lines). */
  markupGroupId?: string;
  /** Who drew it and when: read back after a reload for the Author / Date columns. */
  author?: string;
  createdAt?: string;
  /** Callout: the box's turn (radians) and the knee lengths dragged, per box side. */
  calloutRot?: number;
  calloutKnees?: Partial<Record<'left' | 'right' | 'top' | 'bottom', number>>;
  /** FSFTM-style per-markup properties (OE-DELIVERY 2026-11-02-fsftm-properties):
   *  line pattern, a fill colour independent of the line colour, and which
   *  label parts show on the drawing. Undefined = previous behaviour. */
  lineStyle?: 'solid' | 'dashed' | 'dotted' | 'dashdot';
  lineStart?: LineEnding;
  lineEnd?: LineEnding;
  labelOffset?: { dx: number; dy: number };
  labelRotation?: number;
  holes?: { x: number; y: number }[][];
  fillColor?: string;
  labelMode?: 'all' | 'value' | 'name' | 'none';
  /** FSFTM Properties toolbar (OE-DELIVERY 2026-11-02-fsftm-properties-bar):
   *  caption units, caption pick list and caption text style per markup. */
  dispUnit?: 'in' | 'ft' | 'ftin' | 'mm' | 'cm' | 'm' | 'km';
  dispAreaUnit?: 'sq in' | 'sq ft' | 'sq cm' | 'sq m' | 'sq mm';
  captions?: ('label' | 'subject' | 'length' | 'area' | 'perimeter' | 'wallArea' | 'depth' | 'volume' | 'count')[];
  labelFont?: string;
  labelBold?: boolean;
  labelItalic?: boolean;
  labelUnderline?: boolean;
  labelTextSize?: number;
  labelMaterialSize?: number;
  labelDimSize?: number;
  labelNameColor?: string;
  labelMaterialColor?: string;
  labelDimColor?: string;
  /** Auto Takeoff provenance (OE-DELIVERY 2026-11-02-auto-takeoff); metadata ``auto_takeoff``. */
  auto?: AutoTag;
  /** Column height in metres (OE-DELIVERY 2026-11-02-auto-takeoff-columns); metadata ``column_height``. */
  columnHeight?: number;
  /** Markups-list Label / Material columns (ledger custom fields); metadata
   *  ``custom_fields`` (the field was missing from this local type). */
  customFields?: Record<string, string>;
  /** True-surface slope / pitch factor for an area measurement (issue #332
   *  wave). Round-trips via metadata; falls back to 1 (flat) when unset. */
  slopeFactor?: number;
  /** The slope as entered ("22.6°", "5/12", "42%"), for the caption. */
  slopeText?: string;
  /** Material wastage / allowance percent (issue #332 wave). Round-trips via
   *  metadata; falls back to 0 when unset. */
  wastagePct?: number;
  /** Typical-multiplier count of repeats (issue #332 wave). Round-trips via
   *  metadata; falls back to 1 when unset. */
  multiplier?: number;
  /** Wall height (canonical metres) on a linear measurement; when set the row
   *  reports wall area. Round-trips via metadata as ``wall_height``. */
  wallHeight?: number;
  /** Openings deducted from the wall area. Round-trips via metadata as
   *  ``openings`` (``[{width, height, count}]`` in metres). */
  openings?: WallOpening[];
  /** Custom colour of this measurement's GROUP (issue #313), distinct from the
   *  per-measurement `color` override. Round-trips via the metadata blob the
   *  same way `fillAlpha` / `strokeWidth` do, so a re-coloured group survives a
   *  server sync and is visible to other users (not localStorage-only). */
  groupColor?: string;
  /** Explicit paint (z) order key (issue #379). Round-trips via the metadata
   *  blob like the appearance overrides so a bring-to-front / send-to-back
   *  survives a server sync. Undefined = fall back to array (creation) order. */
  order?: number;
  /** Opening deduction (area void). Stored as positive gross area; the
   *  rollup subtracts it. Round-trips so a void survives a server sync. */
  isDeduction?: boolean;
  /** Server-side ID (set after first sync). */
  serverId?: string;
  /** BOQ link metadata carried through persistence. */
  linkedPositionId?: string;
  linkedPositionOrdinal?: string;
  linkedBoqId?: string;
  linkedPositionLabel?: string;
  /** AI-suggested but unconfirmed (issue #194).
   *
   *  The row itself already exists server-side: every detector stores what it
   *  proposes as `review_status='proposed'` before answering. This flag is
   *  what keeps it OUT of the ordinary create/PATCH sync and out of
   *  localStorage, because its lifecycle belongs to the review endpoint, not
   *  to the canvas autosave. Accepting clears the flag and hands the row back
   *  to the normal sync; rejecting takes it off the canvas entirely. */
  suggested?: boolean;
  /** Recognition confidence 0..1 on AI-sourced measurements. */
  confidence?: number;
  /** Capture provenance for the scale this measurement was computed with,
   *  read back off the server row so the properties panel can say where a
   *  ratio came from. Mirrors the field of the same name on the shared
   *  `Measurement` in `features/takeoff/lib/takeoff-types.ts`. */
  scaleSource?: ScaleSource;
}

interface ScaleConfig {
  pixelsPerUnit: number;
  unitLabel: string;
}

interface PersistedDocument {
  measurements: Measurement[];
  /** New per-page scale model. Optional so an older document (which only
   *  carried ``scale``) still parses; ``hydratePageScales`` migrates it. */
  pageScales?: PageScales;
  /** Legacy single document-wide scale. Kept for backward-compatible reads
   *  (and still written so a downgrade to an older build keeps working). */
  scale: ScaleConfig;
  savedAt: number;
}

/* ── localStorage helpers (fallback) ─────────────────────────────────── */

const STORAGE_PREFIX = 'oe_takeoff_';
const INDEX_KEY = 'oe_takeoff_index';

/**
 * Stable storage key for a document's measurements (issue #238).
 *
 * Identity is ``project_id`` + a stable document UUID, never the PDF
 * filename: two same-named PDFs (in one project, or across projects via the
 * old filename-only key) used to collide in one namespace. The composite
 * ``<projectId>__<documentId>`` key isolates them. Both halves are sanitised
 * so a stray char in an id can never break the key shape.
 */
function compositeKey(projectId: string, documentId: string): string {
  const safe = (s: string) => s.replace(/[^a-zA-Z0-9._-]/g, '_');
  return `${STORAGE_PREFIX}${safe(projectId)}__${safe(documentId)}`;
}

/**
 * Legacy filename-only key. Read-only: used once on load to migrate a
 * user's locally-saved measurements into the new composite key so an
 * upgrade doesn't lose them. Never written to any more.
 */
function legacyDocKey(fileName: string): string {
  return `${STORAGE_PREFIX}${fileName.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
}

function readKey(key: string): PersistedDocument | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as PersistedDocument;
  } catch {
    return null;
  }
}

/**
 * One-time read of the legacy ``oe_takeoff_<filename>`` key. Returns the
 * parsed document if present so the caller can migrate it into the new
 * composite key. Read-only - it does not delete the legacy entry (a
 * downgrade to an older build would still find it).
 */
function loadLegacyFromStorage(fileName: string | null): PersistedDocument | null {
  if (!fileName) return null;
  return readKey(legacyDocKey(fileName));
}

function saveToStorage(projectId: string, documentId: string, data: PersistedDocument): void {
  try {
    const key = compositeKey(projectId, documentId);
    localStorage.setItem(key, JSON.stringify(data));
    const index = getDocumentIndex();
    if (!index.includes(key)) {
      index.push(key);
      localStorage.setItem(INDEX_KEY, JSON.stringify(index));
    }
  } catch {
    // localStorage full — silently fail
  }
}

/** A callout's dragged knee lengths read back from storage (valid sides, positive numbers). */
function cleanKnees(raw: unknown): Partial<Record<'left' | 'right' | 'top' | 'bottom', number>> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const out: Partial<Record<'left' | 'right' | 'top' | 'bottom', number>> = {};
  for (const k of ['left', 'right', 'top', 'bottom'] as const) {
    const v = (raw as Record<string, unknown>)[k];
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) out[k] = v;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function removeFromStorage(projectId: string, documentId: string): void {
  try {
    const key = compositeKey(projectId, documentId);
    localStorage.removeItem(key);
    const index = getDocumentIndex().filter((n) => n !== key);
    localStorage.setItem(INDEX_KEY, JSON.stringify(index));
  } catch {
    // ignore
  }
}

export function getDocumentIndex(): string[] {
  try {
    const raw = localStorage.getItem(INDEX_KEY);
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    return [];
  }
}

/* ── Pending server-side deletions (issue #282) ──────────────────────────
 * A measurement deleted in the viewer must also be deleted on the server,
 * but the delete is debounced (it batches with the create/update sync). Until
 * it has been applied we remember the deleted ``serverId``s so that:
 *   - the next load does NOT resurrect a row we are about to delete, and
 *   - a reload BEFORE the debounced delete fired still removes it on the
 *     next sync (the set is persisted per document, keyed off the local key).
 * Stored under ``<localKey>__pending_deletes`` as a JSON array of serverIds.
 */
function pendingDeletesKey(localKey: string): string {
  return `${localKey}__pending_deletes`;
}

function readPendingDeletes(localKey: string | null): string[] {
  if (!localKey) return [];
  try {
    const raw = localStorage.getItem(pendingDeletesKey(localKey));
    if (!raw) return [];
    const arr = JSON.parse(raw) as unknown;
    return Array.isArray(arr) ? (arr.filter((x) => typeof x === 'string') as string[]) : [];
  } catch {
    return [];
  }
}

function writePendingDeletes(localKey: string | null, ids: Set<string>): void {
  if (!localKey) return;
  try {
    const key = pendingDeletesKey(localKey);
    if (ids.size === 0) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(Array.from(ids)));
  } catch {
    // localStorage full / unavailable - the in-memory ref still drives the
    // delete this session; only the cross-reload guarantee is lost.
  }
}

/* ── Unit canonicalization ───────────────────────────────────────────── */

/**
 * Map the display-glyph unit the viewer emits (`m²` / `m³` via the
 * superscript U+00B2 / U+00B3) to the canonical BOQ unit string
 * (`m2` / `m3`).
 *
 * Even though the backend now accepts the superscript form verbatim
 * (D-TKC-001 backend pairing), cross-module quantity sync — bim_hub
 * `_sync_boq_quantity_from_links`, BOQ linking, the catalogue/cost
 * matchers — keys on the canonical `m`/`m2`/`m3`/`pcs` vocabulary.
 * Persisting the canonical form keeps the server copy aligned with the
 * Export-to-BOQ / link-to-position paths (which already canonicalize),
 * and {@link displayUnit} restores the glyph on round-trip so the UI is
 * unchanged.
 */
function canonicalUnit(unit: string): string {
  switch (unit) {
    case 'm²':
      return 'm2';
    case 'm³':
      return 'm3';
    default:
      return unit || 'm';
  }
}

/** Inverse of {@link canonicalUnit}: restore the superscript display
 *  glyph from the canonical stored unit so a server round-trip renders
 *  identically to a freshly-drawn measurement. */
function displayUnit(unit: string): string {
  switch (unit) {
    case 'm2':
      return 'm²';
    case 'm3':
      return 'm³';
    default:
      return unit;
  }
}

/* ── Convert between frontend Measurement and backend API format ─────── */

/** Quantity types whose `label` is a machine-derived string (built by
 *  `formatMeasurement` from value + geometry). */
const QUANTITY_TYPES = new Set(['distance', 'polyline', 'area', 'volume']);

/** The annotation to persist for a measurement (audit case-2 K-13).
 *
 *  Quantity labels stopped being safe to bake into `annotation`: since
 *  K-12 they render in the AUTHOR's app language, so persisting them
 *  froze "248,5 m²" into data a reader in another locale then saw next
 *  to freshly recomputed "248.5 m²". The viewer recomputes quantity
 *  labels from `value` + geometry anyway (`measurementLabel` never reads
 *  `m.label`), so only a real user-typed `annotation` goes to the wire.
 *
 *  Non-quantity marks (counts, text / cloud / arrow markups) keep the
 *  label fallback: there the label IS the user's content, not a number
 *  render.
 */
function annotationForWire(m: Measurement): string | null {
  if (QUANTITY_TYPES.has(m.type)) return m.annotation || null;
  return m.annotation || m.label || null;
}

function toApiFormat(
  m: Measurement,
  projectId: string,
  documentId: string,
  pageScales?: PageScales,
  inferredCalibrations?: ReadonlySet<number>,
): MeasurementCreate {
  // Area measurements carry the polygon area in `m.value`; volume
  // measurements carry the area separately in `m.area`. Persist the
  // canonical dimension fields so bim_hub quantity sync / BOQ linking
  // can pick the right quantity instead of guessing from the unit
  // string alone (D-TKC-031).
  const areaValue =
    m.type === 'area' ? m.value : m.type === 'volume' ? (m.area ?? null) : null;
  // Per-page scale: send the scale of THIS measurement's page, not a single
  // document-wide ratio, so a sheet at 1:500 and a sheet at 1:50 each get
  // their own px-per-unit for the server-side B8 recompute.
  // A measurement inside a viewport sends that viewport's ratio instead
  // (OE-DELIVERY 2026-11-02-fsftm-viewports-sketch).
  const scale = pageScales ? scaleForMeasurement(pageScales, m.page, m.points) : undefined;
  const ppu =
    scale && scale.pixelsPerUnit > 0 ? scale.pixelsPerUnit : null;
  // Whether THIS measurement's page was explicitly calibrated by the user.
  // Persisted so a reload can tell a real per-sheet calibration apart from a
  // page still on the factory default - without it every measured page shows
  // a phantom "calibrated 1:N" badge after reload (issue #277).
  const scaleCalibrated = pageScales
    ? pageIsCalibrated(pageScales, m.page)
    : false;
  return {
    project_id: projectId,
    document_id: documentId,
    page: m.page,
    type: m.type,
    group_name: m.group || 'General',
    // Persist a colour ONLY when the user actually chose one (issue #299).
    // Injecting a default here used to make every reloaded measurement carry a
    // colour, which - now that the renderers honour `m.color` over the group
    // default - would wrongly override the group colour on a measurement the
    // user never recoloured.
    group_color: m.color || undefined,
    annotation: annotationForWire(m),
    points: m.points,
    measurement_value: m.value || null,
    measurement_unit: canonicalUnit(m.unit),
    depth: m.depth ?? null,
    volume: m.type === 'volume' ? m.value : null,
    perimeter: m.type === 'polyline' ? m.value : null,
    count_value: m.type === 'count' ? Math.round(m.value) : null,
    // Send the calibration so the server-side recompute can verify the
    // client value against the raw geometry (Audit B8) instead of
    // trusting it blindly.
    scale_pixels_per_unit: ppu,
    // Where that ratio came from, so a sheet later found to be mis-scaled can
    // be narrowed to the rows that inherited the bad one. Only the drawing
    // surface knows this, so the client has to state it - but it states NULL
    // rather than a guess when it cannot attribute the calibration, because a
    // wrong provenance is the one a re-scale would trust.
    scale_source: attributeScaleSource({
      pixelsPerUnit: ppu,
      pageHasOwnCalibration: scaleCalibrated,
      calibrationIsInferred: inferredCalibrations?.has(m.page) ?? false,
    }),
    // Opening deduction only applies to an area; the server enforces this
    // too but we keep the payload honest.
    is_deduction: m.type === 'area' ? Boolean(m.isDeduction) : false,
    linked_boq_position_id: m.linkedPositionId ?? null,
    metadata: {
      text: m.text,
      width: m.width,
      height: m.height,
      // FSFTM-style text box look (OE-DELIVERY 2026-11-07-text-box).
      text_style: m.textStyle,
      legend_setup: m.legendSetup,
      // Per-measurement appearance overrides (issues #311/#312/#332); round-trip
      // so a re-styled measurement survives a server sync.
      fill_alpha: m.fillAlpha,
      stroke_width: m.strokeWidth,
      // Real-world stroke width in canonical metres (issue #339); round-trips so a
      // true-width line survives a server sync and renders per each page's scale.
      stroke_width_real: m.strokeWidthReal,
      stroke_alpha: m.strokeAlpha,
      count_shape: m.countShape,
      count_size: m.countSize,
      markup_group_id: m.markupGroupId,
      author: m.author,
      callout_rot: m.calloutRot,
      callout_knees: m.calloutKnees,
      // FSFTM-style properties (OE-DELIVERY 2026-11-02-fsftm-properties).
      line_style: m.lineStyle,
      line_start: m.lineStart,
      label_offset: m.labelOffset,
      label_rotation: m.labelRotation,
      holes: m.holes,
      line_end: m.lineEnd,
      fill_color: m.fillColor,
      label_mode: m.labelMode,
      label_style: labelStyleOf(m) ?? undefined,
      auto_takeoff: m.auto,
      column_height: m.columnHeight,
      // Reported-quantity adjustments (issue #332 wave): slope / wastage /
      // typical-multiplier ride the metadata blob like the appearance overrides
      // so the effective quantity is reproduced after a server sync.
      slope_factor: m.slopeFactor,
      slope_text: m.slopeText,
      wastage_pct: m.wastagePct,
      multiplier: m.multiplier,
      // Wall area on a linear measurement: height and openings ride the same
      // blob, so the reported wall area is reproduced after a server sync.
      wall_height: m.wallHeight,
      openings: m.openings,
      // Group colour (issue #313): mirrored onto each measurement so the group
      // colour scheme round-trips server-side like the per-measurement styles.
      group_custom_color: m.groupColor,
      // Group band (issue #393): mirrored like the group colour so a pinned
      // group order round-trips server-side. Without it a reload re-derives the
      // bands from first appearance, and a document where a measurement has
      // changed group derives a different answer than the one on screen.
      group_band: m.groupBand,
      // Paint (z) order key (issue #379); round-trips so a reorder survives a
      // server sync and a cache-less reload.
      order: m.order,
      area: areaValue ?? undefined,
      // User-defined ledger columns (custom fields), edited inline in the
      // ledger; round-trip so they survive a server sync.
      custom_fields: m.customFields ?? undefined,
      frontend_id: m.id,
      // Per-page calibration intent (issue #277): distinguishes a real
      // calibration from a page left on the factory default on reload.
      scale_calibrated: scaleCalibrated,
      linked_boq_id: m.linkedBoqId,
      linked_position_ordinal: m.linkedPositionOrdinal,
      linked_position_label: m.linkedPositionLabel,
    },
  };
}

/**
 * Sync signature for a synced measurement (issue #282): every field an edit
 * can change that the server must hear about. When this string changes for a
 * row that already has a `serverId`, the row was edited and must be PATCHed.
 *
 * It deliberately covers BOTH the geometry-bearing fields that feed the
 * server-side recompute (Audit B8) AND the non-geometry properties (group,
 * colour, annotation/label, notes) that used to be state-only and never
 * persisted. {@link toApiUpdate} PATCHes the same union of fields, so a
 * change to any of them re-syncs the server copy.
 */
function syncSignature(m: Measurement): string {
  return JSON.stringify({
    // Geometry / quantity-bearing fields (server recomputes the value).
    p: m.points,
    d: m.depth ?? null,
    c: m.type === 'count' ? Math.round(m.value) : null,
    t: m.type,
    // The deduction flag flips a measurement between gross and void without
    // changing its geometry; include it so toggling it triggers a PATCH and
    // the server row stays in sync.
    x: m.type === 'area' ? Boolean(m.isDeduction) : false,
    // Non-geometry properties (issue #282): these never moved the billed
    // quantity, so the old geometry-only signature ignored them and they
    // never reached the server. They are now part of the signature so a
    // group / colour / annotation / notes edit re-syncs.
    g: m.group || 'General',
    // Per-measurement colour override (issues #299/#396). Unset must NOT fold
    // into the default hex here: a row pinned to '#3B82F6' and the same row
    // with the pin cleared used to hash identically, so clearing an override
    // back to "follow the group" never marked the row dirty and no PATCH was
    // ever sent. Null is the honest encoding of "no override" and it is what
    // {@link toApiUpdate} puts on the wire.
    col: m.color || null,
    // Appearance overrides (issues #311/#312/#332): an opacity or stroke-width
    // edit must re-sync so the server copy carries it.
    fa: m.fillAlpha ?? null,
    sw: m.strokeWidth ?? null,
    // Real-world stroke width (issue #339): a true-width edit is appearance-only
    // (no geometry move), so include it here or the PATCH would never fire.
    swr: m.strokeWidthReal ?? null,
    sa: m.strokeAlpha ?? null,
    csh: m.countShape ?? null,
    csz: m.countSize ?? null,
    mgi: m.markupGroupId ?? null,
    crot: m.calloutRot ?? null,
    ckn: m.calloutKnees ?? null,
    ls: m.lineStyle ?? null,
    lnS: m.lineStart ?? null,
    lo: m.labelOffset ? `${m.labelOffset.dx.toFixed(2)},${m.labelOffset.dy.toFixed(2)}` : null,
    lr: typeof m.labelRotation === 'number' ? m.labelRotation.toFixed(1) : null,
    ho: m.holes && m.holes.length ? m.holes.map((h) => h.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ')).join('|') : null,
    lnE: m.lineEnd ?? null,
    fc: m.fillColor ?? null,
    lm: m.labelMode ?? null,
    lst: labelStyleOf(m),
    at: m.auto ?? null,
    // Markups-list Label / Material (custom fields) edits must re-sync; they
    // were only written on create before (OE-DELIVERY 2026-11-02-fsftm-markups-list).
    cf: m.customFields ?? null,
    ch: m.columnHeight ?? null,
    // Reported-quantity adjustments (issue #332 wave): a slope / wastage /
    // multiplier edit changes the reported quantity, so it must re-sync.
    sf: m.slopeFactor ?? null,
    st: m.slopeText ?? null,
    wp: m.wastagePct ?? null,
    mul: m.multiplier ?? null,
    // Wall height / openings change the reported quantity (length -> area).
    wh: m.wallHeight ?? null,
    op: m.openings ?? null,
    // The BOQ link: every PATCH carries linked_boq_position_id from local state,
    // so a PATCH that raced a link would unlink the row on the server. Hashing
    // the link makes the row dirty again once the link lands locally, and the
    // next PATCH writes it back.
    lp: m.linkedPositionId ?? null,
    // Group colour (issue #313): a group re-colour restyles every measurement
    // in the group, so include it here to trigger the PATCH that persists it.
    gc: m.groupColor ?? null,
    // Group band (issue #393): pinning the group order rewrites only this key
    // on every row, so include it here or the pin would never re-sync and the
    // next load would re-derive a different group order.
    gb: m.groupBand ?? null,
    // Paint (z) order (issue #379): a bring-to-front / send-to-back changes
    // only this key, so include it here or the reorder would never re-sync.
    ord: m.order ?? null,
    // Same rule as the wire (K-13): a quantity label is not content, so
    // it must not mark the row dirty either - signature and PATCH body
    // have to agree or edits would re-sync forever / never.
    a: annotationForWire(m),
    n: m.text ?? null,
    // Text box look and size: a restyle or resize must re-save
    // (OE-DELIVERY 2026-11-07-text-box).
    ts: m.textStyle ?? null,
    lgs: m.legendSetup ?? null,
    bw: m.type === 'text' ? m.width ?? null : null,
    bh: m.type === 'text' ? m.height ?? null : null,
  });
}

/**
 * Geometry-only signature (issue #334): just the fields that feed the
 * server-side value / volume / perimeter recompute (points, depth, count,
 * type). When this is unchanged for a synced row, an edit touched only
 * non-geometry properties (colour / label / opacity / group), so the PATCH must
 * NOT re-send the page scale or the ``scale_calibrated`` flag - re-stamping the
 * live view scale onto a row the user only recoloured is exactly how a real
 * calibration used to get wiped.
 */
function geometrySignature(m: Measurement): string {
  return JSON.stringify({
    p: m.points,
    d: m.depth ?? null,
    c: m.type === 'count' ? Math.round(m.value) : null,
    t: m.type,
  });
}

/** Build the PATCH body for a synced measurement (issue #282). Carries the
 *  geometry-bearing fields (the server recomputes `measurement_value` /
 *  `volume` / `perimeter` from these, so a client cannot inflate a quantity
 *  through this path) PLUS the non-geometry properties (group, colour,
 *  annotation/label, notes) that must now persist on an in-place edit.
 *
 *  The server MERGES the incoming metadata over the stored blob rather than
 *  replacing it (``new = {**existing, **incoming}``), which it does so that
 *  server-stamped keys the client never echoes back (recognition run id,
 *  verdict, compare key) survive a client PATCH. Two consequences for anything
 *  written here: re-sending the fields {@link toApiFormat} writes on create is
 *  harmless, and an omitted key does NOT clear the stored one. Clearing a
 *  metadata value therefore has to be an explicit ``null`` - ``undefined`` is
 *  dropped by ``JSON.stringify`` and leaves the old value in place. */
function toApiUpdate(
  m: Measurement,
  scale?: ScaleConfig,
  scaleCalibrated = false,
  geometryChanged = true,
  calibrationIsInferred = false,
): Partial<MeasurementCreate> {
  const ppu = scale && scale.pixelsPerUnit > 0 ? scale.pixelsPerUnit : null;
  const areaValue =
    m.type === 'area' ? m.value : m.type === 'volume' ? (m.area ?? null) : null;
  const metadata: Record<string, unknown> = {
    text: m.text,
    width: m.width,
    height: m.height,
    text_style: m.textStyle ?? null,
    legend_setup: m.legendSetup ?? null,
    // Per-measurement appearance overrides (issues #311/#312/#332); re-sent on
    // PATCH because the server replaces the metadata blob wholesale.
    fill_alpha: m.fillAlpha,
    stroke_width: m.strokeWidth,
    // Real-world stroke width in canonical metres (issue #339); re-sent on PATCH
    // because the server replaces the metadata blob wholesale.
    stroke_width_real: m.strokeWidthReal,
    stroke_alpha: m.strokeAlpha,
    count_shape: m.countShape ?? null,
    count_size: m.countSize ?? null,
    markup_group_id: m.markupGroupId ?? null,
    callout_rot: m.calloutRot ?? null,
    callout_knees: m.calloutKnees ?? null,
    // FSFTM-style properties (OE-DELIVERY 2026-11-02-fsftm-properties); NULL clears.
    line_style: m.lineStyle ?? null,
    line_start: m.lineStart ?? null,
    label_offset: m.labelOffset ?? null,
    label_rotation: typeof m.labelRotation === 'number' ? m.labelRotation : null,
    holes: m.holes && m.holes.length ? m.holes : null,
    line_end: m.lineEnd ?? null,
    fill_color: m.fillColor ?? null,
    label_mode: m.labelMode ?? null,
    label_style: labelStyleOf(m),
    auto_takeoff: m.auto ?? null,
    column_height: m.columnHeight ?? null,
    custom_fields: m.customFields ?? null,
    // Reported-quantity adjustments (issue #332 wave). Explicitly NULL when
    // unset: the server MERGES metadata, so an omitted (undefined) key would
    // keep the old factor and a reset would come back on the next load.
    slope_factor: m.slopeFactor ?? null,
    slope_text: m.slopeText ?? null,
    wastage_pct: m.wastagePct ?? null,
    multiplier: m.multiplier ?? null,
    // Wall height / openings: NULL on clear for the same merge reason.
    wall_height: m.wallHeight ?? null,
    openings: m.openings ?? null,
    // Group colour (issues #313/#397): re-sent on PATCH so a group re-colour /
    // rename persists server-side. Explicitly NULL when the row has no
    // mirrored colour, because the server merges metadata: omitting the key
    // would leave the previous group's colour stored, and the next load would
    // fold that stale value back in and repaint the destination group.
    group_custom_color: m.groupColor ?? null,
    // Group band (issue #393): explicitly NULL for the same reason as the
    // colour above. The server merges metadata, so omitting the key on a row
    // whose group was never pinned would leave a band from an earlier state
    // stored, and the next load would fold it back in and reorder the groups.
    group_band: m.groupBand ?? null,
    // Paint (z) order key (issue #379): re-sent on PATCH so a bring-to-front /
    // send-to-back persists (the server replaces the metadata blob wholesale).
    order: m.order,
    area: areaValue ?? undefined,
    frontend_id: m.id,
    linked_boq_id: m.linkedBoqId,
    linked_position_ordinal: m.linkedPositionOrdinal,
    linked_position_label: m.linkedPositionLabel,
  };
  // Always-safe, non-geometry properties (issue #282). These never move the
  // billed quantity and never touch the page scale.
  const body: Partial<MeasurementCreate> = {
    group_name: m.group || 'General',
    // Per-measurement colour override (issues #299/#396). On CREATE an omitted
    // key and a null mean the same thing, so toApiFormat omits it. On UPDATE
    // they do not: the update schema is exclude_unset, so an omitted key means
    // "leave unchanged" and would preserve a pin the user just cleared. Send
    // the clear explicitly.
    group_color: m.color || null,
    annotation: annotationForWire(m),
    linked_boq_position_id: m.linkedPositionId ?? null,
    is_deduction: m.type === 'area' ? Boolean(m.isDeduction) : false,
    metadata,
  };
  // Geometry-bearing fields + the page-scale stamp are sent ONLY when the
  // geometry actually moved (issue #334). On a pure colour / label / opacity
  // edit we omit them so the PATCH cannot rewrite ``scale_pixels_per_unit`` /
  // ``scale_calibrated`` (which used to wipe a real calibration by stamping the
  // live view scale) or trigger a needless server-side value recompute. The
  // calibration itself now lives at the document level, so the per-measurement
  // stamp is capture provenance only.
  if (geometryChanged) {
    body.points = m.points;
    body.type = m.type;
    body.depth = m.depth ?? null;
    body.count_value = m.type === 'count' ? Math.round(m.value) : null;
    body.scale_pixels_per_unit = ppu;
    // The source describes the ratio on the line above, so the two are always
    // written together and never apart. A reshape re-captures the geometry at
    // whatever the page reads now, so its provenance is re-attributed now too;
    // sending the ratio alone would leave a label describing a capture that no
    // longer happened, which is exactly what the server-side guard clears.
    body.scale_source = attributeScaleSource({
      pixelsPerUnit: ppu,
      pageHasOwnCalibration: scaleCalibrated,
      calibrationIsInferred,
    });
    // Per-page calibration intent (issue #277): re-sent with the geometry so a
    // reshape keeps the row's calibration provenance, but never on a
    // non-geometry edit (the server merges metadata, so omitting it preserves
    // the stored flag instead of overwriting it).
    metadata.scale_calibrated = scaleCalibrated;
  }
  return body;
}

/** Read the stored openings list back, dropping anything malformed. */
function readOpenings(raw: unknown): WallOpening[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const list = raw
    .filter((o): o is Record<string, unknown> => o !== null && typeof o === 'object')
    .map((o) => normalizeOpening(o as Partial<WallOpening>));
  return list.length > 0 ? list : undefined;
}

function fromApiFormat(r: MeasurementResponse): Measurement {
  const meta = r.metadata || {};
  return {
    id: (meta.frontend_id as string) || r.id,
    serverId: r.id,
    // Carry the review state across the reload. Without this a stored
    // proposal came back looking exactly like agreed work: still translucent
    // nowhere, still in the review bar nowhere, and no way left to reject it.
    suggested: r.review_status === 'proposed' ? true : undefined,
    confidence: r.confidence ?? undefined,
    // Read-only provenance of the row's captured scale; the properties panel
    // and the exports render a missing value as "Unknown" rather than blank.
    // Narrowed rather than asserted: a value the server has that this build
    // does not know about is treated as unknown, which is what the surfaces
    // already render, instead of reaching a label lookup that assumes it.
    scaleSource: isScaleSource(r.scale_source) ? r.scale_source : undefined,
    type: r.type as Measurement['type'],
    points: r.points as Point[],
    value: r.measurement_value ?? r.count_value ?? 0,
    unit: displayUnit(r.measurement_unit),
    label: r.annotation || '',
    annotation: r.annotation || '',
    page: r.page,
    group: r.group_name,
    depth: r.depth ?? undefined,
    // Prefer the dedicated metadata.area; fall back to the canonical
    // server `volume`/`measurement_value` so an area survives even when
    // it was persisted before the dedicated field existed (D-TKC-031).
    area:
      (meta.area as number) ??
      (r.type === 'area' ? r.measurement_value ?? undefined : undefined),
    text: (meta.text as string) ?? undefined,
    textStyle: cleanTextStyle(meta.text_style),
    legendSetup: cleanLegendSetup(meta.legend_setup),
    color: r.group_color || undefined,
    width: (meta.width as number) ?? undefined,
    height: (meta.height as number) ?? undefined,
    fillAlpha: (meta.fill_alpha as number) ?? undefined,
    strokeWidth: (meta.stroke_width as number) ?? undefined,
    strokeWidthReal: (meta.stroke_width_real as number) ?? undefined,
    strokeAlpha: (meta.stroke_alpha as number) ?? undefined,
    countShape: isCountShape(meta.count_shape) ? meta.count_shape : undefined,
    countSize: typeof meta.count_size === 'number' && meta.count_size > 0 ? (meta.count_size as number) : undefined,
    author: typeof meta.author === 'string' && meta.author ? (meta.author as string) : undefined,
    createdAt: r.created_at || undefined,
    markupGroupId: typeof meta.markup_group_id === 'string' && meta.markup_group_id ? (meta.markup_group_id as string) : undefined,
    calloutRot: typeof meta.callout_rot === 'number' && Number.isFinite(meta.callout_rot) && meta.callout_rot !== 0 ? (meta.callout_rot as number) : undefined,
    calloutKnees: cleanKnees(meta.callout_knees),
    lineStyle: isLineStyle(meta.line_style) ? meta.line_style : undefined,
    lineStart: isLineEnding(meta.line_start) ? meta.line_start : undefined,
    labelOffset: isLabelOffset(meta.label_offset) ? meta.label_offset : undefined,
    holes: cleanHoles(meta.holes),
    labelRotation: Number.isFinite(meta.label_rotation) ? (meta.label_rotation as number) : undefined,
    lineEnd: isLineEnding(meta.line_end) ? meta.line_end : undefined,
    fillColor: typeof meta.fill_color === 'string' ? meta.fill_color : undefined,
    labelMode: isLabelMode(meta.label_mode) ? meta.label_mode : undefined,
    ...cleanLabelStyle(meta.label_style),
    auto: isAutoTag(meta.auto_takeoff) ? meta.auto_takeoff : undefined,
    columnHeight:
      typeof meta.column_height === 'number' && meta.column_height > 0 ? meta.column_height : undefined,
    slopeFactor: (meta.slope_factor as number) ?? undefined,
    slopeText: typeof meta.slope_text === 'string' && meta.slope_text ? meta.slope_text : undefined,
    wastagePct: (meta.wastage_pct as number) ?? undefined,
    multiplier: (meta.multiplier as number) ?? undefined,
    wallHeight:
      typeof meta.wall_height === 'number' && meta.wall_height > 0 ? meta.wall_height : undefined,
    openings: readOpenings(meta.openings),
    groupColor: (meta.group_custom_color as string) ?? undefined,
    groupBand: (meta.group_band as number) ?? undefined,
    order: (meta.order as number) ?? undefined,
    customFields:
      meta.custom_fields && typeof meta.custom_fields === 'object'
        ? (meta.custom_fields as Record<string, string>)
        : undefined,
    isDeduction: r.is_deduction ?? undefined,
    linkedPositionId: r.linked_boq_position_id ?? undefined,
    linkedBoqId: (meta.linked_boq_id as string) ?? undefined,
    linkedPositionOrdinal: (meta.linked_position_ordinal as string) ?? undefined,
    linkedPositionLabel: (meta.linked_position_label as string) ?? undefined,
  };
}

/**
 * Reconcile the server's measurements (the base) with the localStorage copy's
 * locally-pending work (issue #281/#282).
 *
 * Merge rule (kept deliberately simple so it is auditable):
 *   - Server rows are the base, keyed by ``serverId``.
 *   - A local row WITHOUT a ``serverId`` is an unsynced create -> appended.
 *   - A local row WITH a ``serverId`` that also exists on the server is an
 *     edit that may not have synced yet. We prefer the LOCAL copy (it is at
 *     least as new as the server's) but keep the server's ``serverId``. The
 *     load effect seeds the sync baseline from the SERVER signature, so if the
 *     local copy differs it is re-PATCHed on the next tick - never lost.
 *   - A local row whose ``serverId`` is no longer on the server was deleted
 *     elsewhere; we drop it (the server is authoritative on existence).
 *
 * When there is no local copy we just return the server rows unchanged.
 */
function reconcileWithLocal(
  serverRows: Measurement[],
  localRows: Measurement[] | undefined,
): Measurement[] {
  if (!localRows || localRows.length === 0) return serverRows;
  const serverById = new Map(
    serverRows.filter((m) => m.serverId).map((m) => [m.serverId as string, m]),
  );
  // Start from the server rows, swapping in the local copy for any synced row
  // the user edited locally (prefer local, keep the serverId).
  const merged = serverRows.map((srv) => {
    if (!srv.serverId) return srv;
    const localEdit = localRows.find((l) => l.serverId === srv.serverId);
    return localEdit ? { ...localEdit, serverId: srv.serverId } : srv;
  });
  // Append unsynced local creates (no serverId, and not already represented).
  for (const l of localRows) {
    if (l.serverId) continue; // handled above (or deleted server-side)
    if (merged.some((m) => m.id === l.id)) continue;
    merged.push(l);
  }
  // Defensive: a local row pointing at a serverId the server no longer returns
  // was deleted elsewhere - it is simply not added back (serverById guards the
  // edit branch above).
  void serverById;
  return merged;
}

/**
 * Reconstruct a {@link PageScales} from server measurements.
 *
 * Each row carries the ``scale_pixels_per_unit`` of the page it was drawn on
 * plus a ``metadata.scale_calibrated`` flag recording whether the user
 * actually calibrated that sheet. We restore a page's scale ONLY when it was
 * genuinely calibrated, so a page still on the factory default never comes
 * back wearing a phantom "calibrated 1:N" badge (issue #277). Rows written
 * before the flag existed carry no field: those are inferred from the ratio
 * (the factory default is exactly 100 px/unit, so a legacy row still at 100
 * was uncalibrated, while any other ratio is a real calibration) - that keeps
 * an existing per-sheet calibration without resurrecting the phantom badge.
 *
 * Returns ``null`` when nothing was calibrated, so the caller keeps its own
 * (default) state and every page correctly reads "not calibrated". This
 * restores per-page calibration for a project opened on a device that has no
 * localStorage copy.
 */
function pageScalesFromServer(rows: MeasurementResponse[]): PageScales | null {
  const byPage: Record<number, ScaleConfig> = {};
  let sawCalibratedPage = false;
  for (const r of rows) {
    const ppu = r.scale_pixels_per_unit;
    if (typeof ppu !== 'number' || !Number.isFinite(ppu) || ppu <= 0) continue;
    const flag = (r.metadata as Record<string, unknown> | null | undefined)
      ?.scale_calibrated;
    // Explicit flag wins; a legacy row without one is calibrated unless it is
    // still sitting on the exact factory-default ratio (100 px/unit).
    const calibrated =
      flag === true ? true : flag === false ? false : ppu !== 100;
    if (calibrated) {
      // Scale is metric-canonical (always metres); only the ratio differs.
      byPage[r.page] = { pixelsPerUnit: ppu, unitLabel: 'm' };
      sawCalibratedPage = true;
    }
  }
  if (!sawCalibratedPage) return null;
  return { defaultScale: defaultScaleConfig(), byPage };
}

/* ── Hook ─────────────────────────────────────────────────────────────── */

interface UseMeasurementPersistenceOptions {
  /** Display-only filename. Used for the legacy-key migration on load and
   *  for the unsaved-changes UX; NEVER used as a storage or server key. */
  fileName: string | null;
  /** What the dropped file's bytes look like (a hash and its page count). Two different
   *  drawings with the same file name get different local keys, so one never loads the
   *  other's markups or scale. Null for a server document. */
  localFingerprint?: string | null;
  /** Stable document UUID (issue #238). Measurement identity is
   *  ``projectId`` + this id. ``null`` when no server document exists yet
   *  (a freshly dropped local file) - in that state we persist locally only
   *  and do NOT sync to the server. */
  documentId: string | null;
  measurements: Measurement[];
  /** The React state setter. Typed as the full dispatch (not just a plain
   *  ``(m: Measurement[]) => void``) so the sync-result merges below can pass a
   *  FUNCTIONAL updater and compute from the freshest state instead of a stale
   *  render snapshot, preserving a concurrent user edit (issue #382). */
  setMeasurements: Dispatch<SetStateAction<Measurement[]>>;
  /** Per-page (per-sheet) scale model. Persisted whole; a legacy
   *  single-scale document is migrated into the default on load. */
  pageScales: PageScales;
  setPageScales: (pageScales: PageScales) => void;
  /** The current page's effective scale, sent as ``scale_pixels_per_unit``
   *  on measurements so the server B8 recompute uses the same ratio.
   *  (Per-measurement page scale is resolved from ``pageScales``.) */
  scale: ScaleConfig;
  /** Live collaboration (OE-DELIVERY 2026-11-27-fsftm-pdf): fetch the
   *  drawing's markups from the server every this many ms and merge what
   *  OTHER people added, changed or deleted. 0 / undefined = off. */
  liveSyncMs?: number;
  /** Active project ID for backend sync. */
  projectId?: string | null;
}

interface UseMeasurementPersistenceResult {
  /** Where the markups are kept: on the server (project + document) and/or
   *  in this browser under `localKey`. */
  storageInfo: { server: boolean; localKey: string | null; projectId: string | null; documentId: string | null };
  hasPersistedData: boolean;
  saveNow: () => void;
  clearPersisted: () => void;
  savedDocumentCount: number;
  /** Whether data is being synced to the server. */
  syncing: boolean;
  /** Whether server sync has been done at least once. */
  syncedToServer: boolean;
  /**
   * Record that a measurement was deleted in the viewer so the server copy
   * is removed too (issue #282). Pass the deleted measurement's ``serverId``
   * if it had one (the row exists on the server -> schedule a DELETE) or
   * ``undefined`` for a never-synced row (nothing to do server-side). The
   * caller still removes it from React state; this only handles the server +
   * the resurrection guard. Safe to call for clear-all (one call per row).
   */
  registerDeletion: (serverId: string | undefined) => void;
  /**
   * Live check (issue #336) for whether any local-or-server write is still
   * pending: the debounced local-write / server-sync / edit-PATCH timers, the
   * document page-scale PUT, the in-flight PATCH set, or the queued server
   * deletes. A stable callback that reads the refs at call time so a
   * beforeunload handler can gate its "leave site?" prompt on genuinely unsaved
   * work instead of firing on every navigation.
   */
  hasUnsavedChanges: () => boolean;
}

export function useMeasurementPersistence({
  fileName,
  localFingerprint,
  documentId,
  measurements,
  setMeasurements,
  pageScales,
  setPageScales,
  scale,
  projectId,
  liveSyncMs = 0,
}: UseMeasurementPersistenceOptions): UseMeasurementPersistenceResult {
  // Server identity (issue #238): both a project AND a stable document UUID
  // must be present before we touch the server or use the composite local
  // key. Filename alone never qualifies.
  const canSync = Boolean(projectId && documentId);
  // Writing the document's calibration needs takeoff.update (editor and up).
  // A viewer still calibrates and measures in the browser; the scale just
  // stays in the local copy instead of being pushed to a server that refuses
  // it. Without this, opening an already calibrated drawing as a viewer fired
  // the PATCH on load and failed.
  const canPersistScales = useHasPermission('takeoff.update');
  // Local-storage key. With a server UUID this is the project+document
  // composite (shared with the server-load path). A freshly dropped local
  // file has no UUID yet, so it gets a stable local-only key derived from
  // its filename - persisted locally, never synced - which migrates into
  // the composite key once a real UUID arrives.
  const localKey =
    projectId && documentId
      ? compositeKey(projectId, documentId)
      : fileName
        ? `${STORAGE_PREFIX}local__${fileName.replace(/[^a-zA-Z0-9._-]/g, '_')}${localFingerprint ? `__${localFingerprint}` : ''}`
        : null;
  // Identity used to detect when a *different* document is opened (so the
  // load effect re-runs). Filename is included so two unsynced local drops
  // with different names don't share a load.
  const identity = `${projectId ?? ''}|${documentId ?? ''}|${fileName ?? ''}|${localFingerprint ?? ''}`;

  const hasPersistedRef = useRef(false);
  const lastIdentityRef = useRef<string | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncedToServer, setSyncedToServer] = useState(false);
  const serverSyncRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Edit-PATCH tracking (#194 Feature 1, broadened for #282). `syncSigRef`
  // remembers the last full sync-signature we know the server has for each
  // `serverId` (geometry AND non-geometry props), so we only PATCH a row that
  // actually changed. `patchTimerRef` debounces and `inFlightPatchRef`
  // coalesces rapid edits of the same row (last-write-wins) so mid-drag churn
  // never floods the network.
  const syncSigRef = useRef<Map<string, string>>(new Map());
  // Geometry-only signature per serverId (issue #334). A PATCH re-stamps a
  // row's ``scale_pixels_per_unit`` / calibration flag - and triggers the
  // server-side value recompute - ONLY when the geometry actually moved. This
  // baseline lets the edit-PATCH effect tell a geometry reshape from a pure
  // colour / label / opacity edit so the latter never rewrites a calibration.
  const geomSigRef = useRef<Map<string, string>>(new Map());
  /** Pages whose per-page calibration we only INFERRED while restoring, so a
   *  measurement drawn on them is stamped with no scale source rather than
   *  with a calibration nobody stated. Empty whenever the document carries an
   *  authoritative page_scales column, because then nothing was guessed. */
  const inferredCalibrationsRef = useRef<ReadonlySet<number>>(new Set<number>());
  const patchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlightPatchRef = useRef<Set<string>>(new Set());
  // OE-DELIVERY: 2026-11-06-pdf-roundtrip — one create pass at a time.
  // Ctrl+S, the 3 s auto-sync, the close-tab flush and a restored PDF snapshot
  // could each start runServerSync while another's bulkCreate was still in
  // flight; both then POSTed the same unsynced rows and the server ended up
  // with every markup twice (an edit then changed only one copy, and the stale
  // copy came back on reload). `syncInFlightRef` serialises the passes,
  // `syncAgainRef` re-runs once when a pass was requested meanwhile, and
  // `createdRef` remembers rows already created (document + frontend id ->
  // serverId) so a row that lost its serverId stamp is stamped, never re-created.
  const syncInFlightRef = useRef(false);
  const syncAgainRef = useRef(false);
  const createdRef = useRef<Map<string, string>>(new Map());
  // Pending server-side deletions (issue #282): serverIds of rows deleted in
  // the viewer whose DELETE has not yet been applied. Seeded from localStorage
  // on the load effect so a reload before the debounced delete fired still
  // removes the row. Doubles as the load-reconciliation guard (a server row
  // whose id is in here is dropped instead of resurrected).
  const pendingDeletesRef = useRef<Set<string>>(new Set());
  // Document-level page-scale persistence (issue #334). ``pageScalesSyncRef``
  // holds the last serialisation we believe the server has, so a genuine
  // recalibration PATCHes the document once while a no-op re-render does not.
  // ``pageScalesPutTimerRef`` debounces that PUT. ``prevCanSyncRef`` catches a
  // local drop gaining a server UUID so a calibration made before sync is
  // persisted once the document becomes syncable.
  const pageScalesSyncRef = useRef<string | null>(null);
  const pageScalesPutTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevCanSyncRef = useRef(false);
  // Read the QueryClient directly from context — ``useContext`` returns
  // ``undefined`` instead of throwing when the provider is absent (e.g. in
  // unit tests that render the hook in isolation). When present, we use
  // it to broadcast a refresh to the unified Markups hub.
  const qc = useContext(QueryClientContext);

  // Keep the latest setters in refs so the load effect can depend ONLY on the
  // document ``identity`` (issue #276). A caller may pass an inline-arrow
  // setter whose identity changes on every render; if such a setter sat in the
  // load effect's dependency array, a re-render WHILE the initial server fetch
  // was still in flight tore the effect down (cancelled = true) and the
  // resolved measurements were silently dropped - the saved takeoff failed to
  // reappear on reload.
  const setMeasurementsRef = useRef(setMeasurements);
  setMeasurementsRef.current = setMeasurements;
  const setPageScalesRef = useRef(setPageScales);
  setPageScalesRef.current = setPageScales;

  // Latest-value refs (issue #281/#282). The teardown flush and registerDeletion
  // run from event handlers / cleanup where a stale closure would persist the
  // wrong document's state. These mirror the current render's values so a flush
  // always writes the latest measurements under the latest key. Kept in sync on
  // every render (cheap; refs do not trigger re-renders).
  const measurementsRef = useRef(measurements);
  measurementsRef.current = measurements;
  const pageScalesRef = useRef(pageScales);
  pageScalesRef.current = pageScales;
  const scaleRef = useRef(scale);
  scaleRef.current = scale;
  const projectIdRef = useRef(projectId);
  projectIdRef.current = projectId;
  const documentIdRef = useRef(documentId);
  documentIdRef.current = documentId;
  const localKeyRef = useRef(localKey);
  localKeyRef.current = localKey;
  const canSyncRef = useRef(canSync);
  canSyncRef.current = canSync;

  // Load persisted data when the document identity changes — try server
  // first (keyed by the stable document UUID, issue #238), fallback to
  // localStorage.
  //
  // Load reconciliation (issue #281/#282): the server copy is the BASE, but
  // it is never trusted blindly. We:
  //   1. drop any server row whose serverId is in the persisted pending-delete
  //      set, so a locally-deleted row never resurrects, and
  //   2. overlay the localStorage copy's locally-pending work on top - rows
  //      that have no serverId yet (unsynced creates) and edits to a synced
  //      row that the local copy made more recently than the last sync.
  // The merge keys on serverId for synced rows and on the frontend id for
  // unsynced ones, so local edits/creates survive a reload even when the
  // server has not caught up yet.
  useEffect(() => {
    if (!fileName || identity === lastIdentityRef.current) return;
    lastIdentityRef.current = identity;

    // Seed pending deletions for THIS document from localStorage so a reload
    // before the debounced DELETE fired still removes the row (and the load
    // below does not resurrect it).
    pendingDeletesRef.current = new Set(readPendingDeletes(localKey));

    let cancelled = false;

    async function loadData() {
      // The localStorage copy for this document, if any. Used both as the
      // offline fallback and as the source of local-pending overlay edits.
      const local = localKey ? readKey(localKey) : null;

      // Try server first, but only with BOTH a project and a stable document
      // UUID. Filename is never sent as the document key any more.
      if (canSync && projectId && documentId) {
        try {
          // Fetch the measurements AND the document in parallel: the document
          // carries the authoritative per-page calibration (issue #334). A
          // failed document fetch degrades to the legacy per-measurement stamps.
          const [serverData, doc] = await Promise.all([
            takeoffApi.list(projectId, documentId),
            takeoffApi.getDocument(documentId).catch(() => null),
          ]);
          if (!cancelled && serverData.length > 0) {
            hasPersistedRef.current = true;
            setSyncedToServer(true);
            // Drop rows we have locally deleted but not yet synced (#282).
            const pending = pendingDeletesRef.current;
            // Array order is the implicit paint / hit-test / list z-order, and
            // in-session new draws are APPENDED (newest on top). The list
            // endpoint returns rows newest-first (created_at DESC), so hydrating
            // it verbatim inverted the stacking on every reload (issue #375).
            // Sort back to ascending creation order (id as a deterministic
            // tie-break for rows sharing an exact timestamp) so a reload paints
            // in the same order the session drew.
            const ordered = [...serverData].sort((a, b) => {
              const ta = Date.parse(a.created_at) || 0;
              const tb = Date.parse(b.created_at) || 0;
              if (ta !== tb) return ta - tb;
              return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
            });
            // OE-DELIVERY: 2026-11-06-pdf-roundtrip — server copies of one
            // markup (same frontend id, left by the old double-create race):
            // keep the most recently updated copy and queue the stale ones for
            // deletion, so an edit is never shadowed by an old copy on reload
            // and quantities are not counted twice.
            const newest = new Map<string, MeasurementResponse>();
            for (const r of ordered) {
              const fid = ((r.metadata || {}).frontend_id as string) || r.id;
              const have = newest.get(fid);
              const t = (x: MeasurementResponse) => Date.parse((x as { updated_at?: string }).updated_at || x.created_at) || 0;
              if (!have || t(r) > t(have)) newest.set(fid, r);
            }
            const staleCopies = ordered.filter((r) => {
              const fid = ((r.metadata || {}).frontend_id as string) || r.id;
              return newest.get(fid) !== r;
            });
            if (staleCopies.length > 0) {
              for (const r of staleCopies) pending.add(r.id);
              writePendingDeletes(localKey, pending);
            }
            const mapped = ordered
              // A rejected proposal is kept server-side as the record of a
              // decision, not as work: putting it back on the canvas would
              // undo the rejection every time somebody reloaded.
              .filter((r) => r.review_status !== 'rejected')
              .map(fromApiFormat)
              .filter((m) => !(m.serverId && pending.has(m.serverId)));

            // Overlay local-pending work (#281/#282): start from the server
            // rows, then apply the localStorage copy's unsynced creates and
            // any locally-newer edits to a synced row.
            const merged = reconcileWithLocal(mapped, local?.measurements);

            // Seed the sync baseline from the SERVER copy of each synced row
            // (not the merged copy), so a locally-newer edit still looks dirty
            // and re-PATCHes on the next tick rather than being lost (#282).
            syncSigRef.current = new Map(
              mapped
                .filter((m) => m.serverId)
                .map((m) => [m.serverId as string, syncSignature(m)]),
            );
            // Geometry baseline (#334): remember each row's geometry so a later
            // pure-appearance edit does NOT re-stamp its page scale.
            geomSigRef.current = new Map(
              mapped
                .filter((m) => m.serverId)
                .map((m) => [m.serverId as string, geometrySignature(m)]),
            );
            // Restore the per-page calibration (issue #334). The DOCUMENT
            // page_scales column is the authoritative source; a document saved
            // before that column existed falls back to the per-measurement
            // scale stamps. Reconcile with the localStorage copy so a real
            // calibration on either side survives while a stale local DEFAULT
            // never overrides an explicit server one.
            // Only the per-measurement fallback guesses: it treats any legacy
            // row off the factory ratio as calibrated. The document column
            // states its calibrations outright, so nothing there is inferred.
            inferredCalibrationsRef.current = doc?.page_scales
              ? new Set<number>()
              : inferredCalibrationPages(serverData);
            const serverScales = doc?.page_scales
              ? hydratePageScales(doc.page_scales, null)
              : pageScalesFromServer(serverData);
            const localScales =
              local?.pageScales || local?.scale
                ? hydratePageScales(local.pageScales, local.scale)
                : null;
            const chosen = reconcilePageScales(localScales, serverScales);
            if (chosen) setPageScalesRef.current(chosen);
            setMeasurementsRef.current(merged);
            return;
          }
        } catch {
          // Server unavailable — fall through to localStorage
        }
      }

      // Fallback to localStorage (the composite project+document key, or the
      // local-only key for an unsynced fresh drop).
      if (!cancelled) {
        let data = local;
        // Back-compat (issue #238): nothing under the new composite key yet?
        // A user upgrading from a filename-keyed build still has their
        // measurements under ``oe_takeoff_<filename>``. Read it once and
        // rewrite it under the composite key so they don't lose local work.
        // Read-only on the legacy key (a downgrade still finds it).
        if (!data && projectId && documentId) {
          const legacy = loadLegacyFromStorage(fileName);
          if (legacy) {
            data = legacy;
            saveToStorage(projectId, documentId, legacy);
          }
        }
        // A PDF that had no project (markups kept in this browser only under
        // its file name) and was then put in a project - e.g. by a Studio
        // session: carry those markups over; the sync then saves them to the
        // server for everyone (OE-DELIVERY 2026-11-27-fsftm-pdf).
        if (!data && projectId && documentId && fileName) {
          const loose = readKey(`${STORAGE_PREFIX}local__${fileName.replace(/[^a-zA-Z0-9._-]/g, '_')}${localFingerprint ? `__${localFingerprint}` : ''}`);
          if (loose && loose.measurements?.length) {
            data = loose;
            saveToStorage(projectId, documentId, loose);
          }
        }
        // Work saved on this computer BEFORE drawings were told apart by their
        // contents lives under the file name alone. If this drawing could be that
        // one (its sheets cover every page the old markups sit on), ask once and
        // bring them in; the old copy is left where it is.
        if (!data && !(projectId && documentId) && fileName && localFingerprint && localKey) {
          const oldKey = `${STORAGE_PREFIX}local__${fileName.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
          const askedKey = `${localKey}__legacy_asked`;
          const old = readKey(oldKey);
          const pagesHere = Number(/p(\d+)$/.exec(localFingerprint)?.[1] ?? 0);
          const maxPage = old?.measurements ? Math.max(0, ...old.measurements.map((m) => m.page || 0)) : 0;
          let asked = false;
          try { asked = localStorage.getItem(askedKey) === '1'; } catch { /* ignore */ }
          if (old && old.measurements?.length && !asked && pagesHere > 0 && maxPage <= pagesHere) {
            let yes = false;
            try {
              yes = window.confirm(
                `Markups saved earlier on this computer under the file name "${fileName}" were found (${old.measurements.length} markup${old.measurements.length === 1 ? '' : 's'}, saved ${new Date(old.savedAt).toLocaleDateString('en-US')}).

Are they for this drawing?
OK = bring them in.  Cancel = start with none.`,
              );
            } catch { /* no dialogs: leave them */ }
            try { localStorage.setItem(askedKey, '1'); } catch { /* ignore */ }
            if (yes) data = old;
          }
        }
        if (data) {
          hasPersistedRef.current = true;
          // Even with no server rows, honour a pending delete: a row deleted
          // offline must not reappear from the localStorage copy either.
          const pending = pendingDeletesRef.current;
          const rows = pending.size
            ? data.measurements.filter((m) => !(m.serverId && pending.has(m.serverId)))
            : data.measurements;
          // Seed the sync baseline so a localStorage-loaded synced row does
          // not immediately re-PATCH on mount (its signature is known).
          syncSigRef.current = new Map(
            rows
              .filter((m) => m.serverId)
              .map((m) => [m.serverId as string, syncSignature(m)]),
          );
          // Geometry baseline (#334) alongside the full one.
          geomSigRef.current = new Map(
            rows
              .filter((m) => m.serverId)
              .map((m) => [m.serverId as string, geometrySignature(m)]),
          );
          setMeasurementsRef.current(rows);
          // Graceful migration: a document saved before per-page scale only
          // carried ``data.scale``; hydratePageScales promotes it to the
          // document default so every page reads the same number it always
          // did until the user re-calibrates an individual sheet.
          setPageScalesRef.current(hydratePageScales(data.pageScales, data.scale));
        } else {
          hasPersistedRef.current = false;
        }
      }
    }

    loadData();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identity]);

  // Synchronous localStorage write of the LATEST state (issue #281). Shared by
  // the debounced auto-save, the manual ``saveNow`` button, and the teardown
  // flush so leaving a document always persists its latest measurements under
  // the right key. Reads refs (not the render closure) so a flush fired from a
  // cleanup writes the correct document. Never persists AI suggestions: those
  // rows live on the server under the review endpoint, so a localStorage copy
  // would only be a second, staler answer about their state.
  const writeLocalNow = useCallback(() => {
    const key = localKeyRef.current;
    if (!key) return;
    const projectIdNow = projectIdRef.current;
    const documentIdNow = documentIdRef.current;
    // Persist BOTH the new per-page model and the legacy single ``scale`` (the
    // current page's, as a best-effort default) so a downgrade to an older
    // build that only reads ``scale`` still finds a usable value.
    const payload: PersistedDocument = {
      measurements: measurementsRef.current.filter((m) => !m.suggested),
      pageScales: pageScalesRef.current,
      scale: scaleRef.current,
      savedAt: Date.now(),
    };
    if (projectIdNow && documentIdNow) {
      saveToStorage(projectIdNow, documentIdNow, payload);
    } else {
      // Local-only key (fresh drop, no server UUID yet) - written directly and
      // not added to the document index (it isn't a synced document).
      try {
        localStorage.setItem(key, JSON.stringify(payload));
      } catch {
        // localStorage full — silently fail
      }
    }
  }, []);

  // Auto-save to localStorage with debounce (500ms). Keyed by the stable
  // project+document composite (issue #238), or a local-only key for an
  // unsynced fresh drop.
  useEffect(() => {
    if (!localKey) return;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      // Debounce fired: the latest state is now in localStorage, so the local
      // write is no longer pending (issue #336).
      debounceRef.current = null;
      writeLocalNow();
    }, 500);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [localKey, projectId, documentId, measurements, pageScales, scale, writeLocalNow]);

  // Apply pending server-side deletions (issue #282). A row is deleted on the
  // server ONLY when its serverId is still in the pending set AND it is no
  // longer present in ``measurements`` - so an undo that restored the deleted
  // measurement (it reappears in state with its serverId) cancels the delete
  // instead of orphaning the row. On success we clear it from the pending set
  // (+ localStorage mirror); on failure we leave it so the next pass retries.
  const applyPendingDeletes = useCallback(
    async (current: Measurement[]): Promise<boolean> => {
      const pending: Set<string> = pendingDeletesRef.current;
      if (pending.size === 0) return false;
      const liveServerIds = new Set(
        current.filter((m) => m.serverId).map((m) => m.serverId as string),
      );
      let changed = false;
      await Promise.all(
        Array.from(pending).map(async (serverId: string) => {
          // Undo brought it back -> cancel the delete.
          if (liveServerIds.has(serverId)) {
            pending.delete(serverId);
            changed = true;
            return;
          }
          try {
            await takeoffApi.delete(serverId);
            pending.delete(serverId);
            syncSigRef.current.delete(serverId);
            changed = true;
          } catch {
            // Leave it pending; the next sync pass retries.
          }
        }),
      );
      if (changed) writePendingDeletes(localKeyRef.current, pending);
      return changed;
    },
    [],
  );

  // The actual create + delete sync, callable from both the debounced effect
  // and the teardown flush. Reads the latest state via refs so a flush during
  // unmount writes the right document's rows. Returns nothing; updates state
  // (serverId stamps), the sync baseline, and the pending-delete set.
  const runServerSync = useCallback(async () => {
    const projectIdNow = projectIdRef.current;
    const documentIdNow = documentIdRef.current;
    if (!canSyncRef.current || !projectIdNow || !documentIdNow) return;
    // OE-DELIVERY: 2026-11-06-pdf-roundtrip — never two create passes at once.
    if (syncInFlightRef.current) {
      syncAgainRef.current = true;
      return;
    }
    syncInFlightRef.current = true;
    const current = measurementsRef.current;
    const pageScalesNow = pageScalesRef.current;
    const createdKey = (frontendId: string) => `${documentIdNow}::${frontendId}`;

    setSyncing(true);
    try {
      // Rows created by an earlier pass whose serverId stamp was lost (e.g. a
      // restored snapshot re-applied over them): stamp them, do not re-create.
      const restamp = new Map<string, string>();
      for (const m of current) {
        if (m.serverId || m.suggested) continue;
        const known = createdRef.current.get(createdKey(m.id));
        if (known) restamp.set(m.id, known);
      }
      if (restamp.size > 0) {
        setMeasurementsRef.current((prev) =>
          prev.map((m) => (m.serverId ? m : restamp.has(m.id) ? { ...m, serverId: restamp.get(m.id)! } : m)),
        );
      }
      // Creates and deletes act on disjoint rows, so dispatch BOTH up front
      // (their network calls are invoked synchronously here) and await them
      // together. Invoking the create synchronously matters: callers that
      // advance a debounce inside a synchronous tick expect bulkCreate to have
      // been called by the time control returns.
      const deletePromise = applyPendingDeletes(current);

      const seenIds = new Set<string>();
      const toCreate = current
        // Suggested-but-unconfirmed measurements are excluded; accepting a
        // suggestion clears `suggested` and the next tick syncs it (#194).
        .filter((m) => !m.serverId && !m.suggested)
        // Already created (awaiting its stamp) or listed twice: create once.
        .filter((m) => {
          if (restamp.has(m.id) || seenIds.has(m.id)) return false;
          seenIds.add(m.id);
          return true;
        })
        // Per-page scale: toApiFormat resolves each row's own page scale
        // from pageScales, so a multi-sheet set syncs correct ratios. The
        // document_id sent is the stable UUID, never the filename (#238).
        .map((m) =>
          toApiFormat(
            m,
            projectIdNow,
            documentIdNow,
            pageScalesNow,
            inferredCalibrationsRef.current,
          ),
        );
      const createPromise =
        toCreate.length > 0 ? takeoffApi.bulkCreate(toCreate) : null;

      await deletePromise;

      if (createPromise) {
        const created = await createPromise;
        // Map each created row's frontend id -> its new serverId.
        const newIdByFrontendId = new Map(
          created.map((c) => [c.metadata?.frontend_id as string, c.id]),
        );
        for (const [fid, sid] of newIdByFrontendId) {
          if (fid) createdRef.current.set(createdKey(fid), sid);
        }
        // Seed the sync + geometry baselines for each freshly-synced row from
        // the SNAPSHOT we actually sent (``current``), NOT from the live state:
        // if the user edited the row during the round-trip, seeding from the
        // sent snapshot leaves the row looking dirty so the edit re-PATCHes on
        // the next tick instead of being lost (#194/#282/#382). The geometry
        // baseline (#334) prevents the first appearance-only edit re-stamping
        // the page scale.
        for (const m of current) {
          if (m.serverId || m.suggested) continue;
          const newId = newIdByFrontendId.get(m.id);
          if (!newId) continue;
          syncSigRef.current.set(newId, syncSignature(m));
          geomSigRef.current.set(newId, geometrySignature(m));
        }
        // Stamp the serverId with a FUNCTIONAL update (issue #382) so we merge
        // into the FRESHEST state by id: a plain-value dispatch built from the
        // stale ``measurementsRef`` snapshot would discard any user edit that
        // landed while bulkCreate was in flight. Only the serverId is written;
        // every other field is preserved from ``prev``.
        setMeasurementsRef.current((prev) => {
          // A markup deleted WHILE its create was on the way exists on the
          // server now but no longer here: delete it there too, or it comes
          // back on the next load (OE-DELIVERY 2026-11-27-fsftm-pdf).
          const stillHere = new Set(prev.map((m) => m.id));
          let orphaned = false;
          for (const [fid, sid] of newIdByFrontendId) {
            if (fid && sid && !stillHere.has(fid)) {
              pendingDeletesRef.current.add(sid);
              orphaned = true;
            }
          }
          if (orphaned) {
            writePendingDeletes(localKeyRef.current, pendingDeletesRef.current);
            syncAgainRef.current = true;
          }
          return prev.map((m) => {
            if (m.serverId) return m;
            const newId = newIdByFrontendId.get(m.id);
            return newId ? { ...m, serverId: newId } : m;
          });
        });
        // Surface the new measurements in the unified Markups hub.
        qc?.invalidateQueries({ queryKey: ['unified-markups'] });
      }
      setSyncedToServer(true);
    } catch {
      // Server sync failed — data safe in localStorage
    } finally {
      setSyncing(false);
      syncInFlightRef.current = false;
      // A pass asked for while this one ran: run it now, against the stamped state.
      if (syncAgainRef.current) {
        syncAgainRef.current = false;
        setTimeout(() => { void runServerSyncRef.current(); }, 0);
      }
    }
  }, [applyPendingDeletes, qc]);
  const runServerSyncRef = useRef(runServerSync);
  runServerSyncRef.current = runServerSync;

  // Auto-sync to server with debounce (3s). Both measurement and annotation
  // types persist now (v2.6.7) — backend schema accepts the full set.
  // Gated on a stable document UUID + project (issue #238): a filename alone
  // never triggers server sync, so an unsynced local drop stays local-only.
  // Runs even with zero measurements so a clear-all's pending deletions are
  // applied (the create pass is then a no-op).
  useEffect(() => {
    if (!canSync || !projectId || !documentId) return;
    const hasCreates = measurements.some((m) => !m.serverId && !m.suggested);
    if (!hasCreates && pendingDeletesRef.current.size === 0) return;

    if (serverSyncRef.current) clearTimeout(serverSyncRef.current);
    serverSyncRef.current = setTimeout(() => {
      // Debounce fired: no longer pending (issue #336). The in-flight network
      // phase is tracked separately (syncing + the PATCH/delete refs).
      serverSyncRef.current = null;
      void runServerSync();
    }, 3000);

    return () => {
      if (serverSyncRef.current) clearTimeout(serverSyncRef.current);
    };
  }, [canSync, projectId, documentId, measurements, runServerSync]);

  // Edit PATCH (#194 Feature 1, broadened for #282). When a measurement that
  // already has a `serverId` is edited - geometry reshaped in-canvas (Audit
  // B8) OR a non-geometry property changed (group / colour / annotation /
  // notes) - PATCH just that row so the server stays in sync. The dirty check
  // keys on {@link syncSignature}, which now spans both, so a colour or label
  // change is caught where the old geometry-only signature missed it.
  // Debounced 400ms off the last change; mid-drag churn never reaches the
  // network because the viewer only commits points on mouseup. Coalesced per
  // `serverId`: if a row is already in-flight we skip it this tick and the
  // changed signature keeps it dirty for the next pass (last-write-wins per
  // row). Gated on canSync (#238): a serverId only exists after a sync, but
  // gate explicitly so a stale row can't PATCH once the document id is gone.
  useEffect(() => {
    if (!canSync) return;
    if (measurements.length === 0) return;

    // Find synced rows whose sync-signature drifted from the server baseline.
    const dirty = measurements.filter((m) => {
      if (!m.serverId || m.suggested) return false;
      const prevSig = syncSigRef.current.get(m.serverId);
      // No baseline yet (e.g. a row hydrated before its baseline seeded)
      // -> record the current signature without firing a PATCH.
      if (prevSig === undefined) {
        syncSigRef.current.set(m.serverId, syncSignature(m));
        geomSigRef.current.set(m.serverId, geometrySignature(m));
        return false;
      }
      return prevSig !== syncSignature(m);
    });
    if (dirty.length === 0) return;

    if (patchTimerRef.current) clearTimeout(patchTimerRef.current);
    patchTimerRef.current = setTimeout(async () => {
      // The debounce has fired: no longer pending (issue #336 unsaved-changes).
      patchTimerRef.current = null;
      const reconciled: { frontendId: string; value: number; area?: number }[] = [];
      await Promise.all(
        dirty.map(async (m) => {
          const serverId = m.serverId!;
          if (inFlightPatchRef.current.has(serverId)) return; // coalesce
          inFlightPatchRef.current.add(serverId);
          const sig = syncSignature(m);
          // Only re-stamp the page scale when the geometry actually moved
          // (issue #334); a pure colour / label / opacity edit leaves the
          // stored calibration untouched.
          const geometryChanged =
            geomSigRef.current.get(serverId) !== geometrySignature(m);
          try {
            // Per-page scale: on a geometry change, PATCH with the measurement's
            // own page scale so the server B8 recompute uses the ratio that
            // sheet was drawn at, plus the page's calibration intent so the
            // metadata round-trips without resurrecting the #277 phantom badge.
            const updated = await takeoffApi.update(
              serverId,
              toApiUpdate(
                m,
                scaleForMeasurement(pageScales, m.page, m.points),
                pageIsCalibrated(pageScales, m.page),
                geometryChanged,
                inferredCalibrationsRef.current.has(m.page),
              ),
            );
            // Mark this signature as known-on-server so we don't re-PATCH it.
            syncSigRef.current.set(serverId, sig);
            geomSigRef.current.set(serverId, geometrySignature(m));
            // Overwrite the optimistic value with the server-authoritative
            // recompute so the displayed quantity can never exceed what the
            // geometry justifies.
            const serverValue =
              updated.measurement_value ?? updated.volume ?? updated.count_value ?? m.value;
            reconciled.push({
              frontendId: m.id,
              value: serverValue,
              area: (updated.metadata?.area as number) ?? updated.measurement_value ?? undefined,
            });
          } catch {
            // PATCH failed - keep the optimistic value + the localStorage
            // copy (the 500ms effect above already persisted it). Leave the
            // signature stale so the next tick retries.
          } finally {
            inFlightPatchRef.current.delete(serverId);
          }
        }),
      );

      if (reconciled.length > 0) {
        const reconciledById = new Map(reconciled.map((r) => [r.frontendId, r]));
        // Functional update (issue #382): merge the server-authoritative value
        // back into the FRESHEST state by id, so a concurrent edit to any other
        // field (or any other row) made while the PATCH was in flight survives.
        // A plain-value dispatch from the stale ``measurementsRef`` snapshot
        // would overwrite the array wholesale and drop that edit.
        setMeasurementsRef.current((prev) =>
          prev.map((m) => {
            const r = reconciledById.get(m.id);
            if (!r) return m;
            return {
              ...m,
              value: r.value,
              ...(m.type === 'volume' && r.area !== undefined ? { area: r.area } : {}),
            };
          }),
        );
        qc?.invalidateQueries({ queryKey: ['unified-markups'] });
      }
    }, 400);

    return () => {
      if (patchTimerRef.current) clearTimeout(patchTimerRef.current);
    };
  }, [canSync, projectId, documentId, measurements, pageScales, qc]);

  // A local drop that later gains a server UUID (canSync flips false -> true):
  // reset the page-scale baseline so a calibration made before the document was
  // syncable gets persisted to the new server document (issue #334). Defined
  // BEFORE the PUT effect so the reset lands before that effect re-evaluates.
  useEffect(() => {
    if (canSync && !prevCanSyncRef.current) {
      pageScalesSyncRef.current = null;
    }
    prevCanSyncRef.current = canSync;
  }, [canSync]);

  // Persist the per-page calibration to the DOCUMENT (issue #334). Calibration
  // is authoritative at the document level now (not a per-measurement echo), so
  // a reload / a second device restores the exact scales instead of losing them
  // or letting a stale local default win. Debounced. The first observed value
  // persists only when it already carries a real calibration (restored on load)
  // so an uncalibrated default never writes an empty scale; every later change
  // is a genuine recalibration and always persists.
  useEffect(() => {
    if (!canSync || !documentId || !canPersistScales) return;
    const sig = JSON.stringify(pageScales);
    const firstRun = pageScalesSyncRef.current === null;
    if (pageScalesSyncRef.current === sig) return;
    pageScalesSyncRef.current = sig;
    if (firstRun && !pageScalesHaveCalibration(pageScales)) return;
    if (pageScalesPutTimerRef.current) clearTimeout(pageScalesPutTimerRef.current);
    pageScalesPutTimerRef.current = setTimeout(() => {
      pageScalesPutTimerRef.current = null;
      void takeoffApi.saveDocumentScales(documentId, pageScales).catch(() => {
        // Offline / server down: the localStorage copy keeps the calibration
        // and the next load reconciles it back up.
      });
    }, 800);
    return () => {
      if (pageScalesPutTimerRef.current) clearTimeout(pageScalesPutTimerRef.current);
    };
  }, [canSync, documentId, pageScales, canPersistScales]);

  // Manual save (the toolbar Save button). Persists locally now AND triggers
  // the server sync immediately rather than waiting out the 3s debounce, so a
  // deliberate Save reliably pushes creates/edits/deletes.
  const saveNow = useCallback(() => {
    writeLocalNow();
    void runServerSync();
  }, [writeLocalNow, runServerSync]);

  // Whether any local-or-server write is still pending (issue #336). ORs the
  // real pending sources - the debounced local-write + server-sync + edit-PATCH
  // timers, the document page-scale PUT, the in-flight PATCH set, and the queued
  // server deletes - so the "leave site?" prompt fires only when work is
  // genuinely unsaved, not on every navigation. A stable callback that reads the
  // refs live, so the beforeunload handler sees the freshest state at fire time
  // rather than a value snapshotted at render. Deliberately NOT derived from the
  // `syncing` boolean alone.
  const hasUnsavedChanges = useCallback(
    () =>
      debounceRef.current !== null ||
      serverSyncRef.current !== null ||
      patchTimerRef.current !== null ||
      pageScalesPutTimerRef.current !== null ||
      inFlightPatchRef.current.size > 0 ||
      pendingDeletesRef.current.size > 0,
    [],
  );

  /**
   * Record a viewer-side deletion (issue #282). For a synced row (has a
   * ``serverId``) we queue a server DELETE - persisted to localStorage so a
   * reload before the debounced sync still removes it, and tracked so the next
   * load does not resurrect it. The caller removes it from React state; the
   * debounced server-sync effect (or saveNow / the teardown flush) applies the
   * DELETE. A never-synced row has nothing on the server, so we only make sure
   * its localStorage copy is rewritten (handled by the auto-save effect when
   * state changes) - here it is a no-op.
   */
  /* Live collaboration: someone else's work shows up here within seconds.
   * Merge rules (server = what others saved; our own unsaved work wins):
   *  - a server row we have never seen is ADDED (unless we deleted it and the
   *    delete is still pending, or it is our own create awaiting its stamp);
   *  - a row we know that changed on the server is REPLACED - but only when we
   *    have not changed it ourselves since the last sync (then ours is newer
   *    and will be saved over it: last change wins);
   *  - a row of ours that is no longer on the server was DELETED by someone
   *    else and goes here too.
   * Skipped while one of our own create passes is on the way. */
  const pullRemote = useCallback(async () => {
    const pid = projectIdRef.current;
    const did = documentIdRef.current;
    if (!canSyncRef.current || !pid || !did || syncInFlightRef.current) return;
    let rows: Measurement[];
    try {
      rows = (await takeoffApi.list(pid, did)).map(fromApiFormat);
    } catch {
      return;
    }
    if (syncInFlightRef.current || documentIdRef.current !== did) return;
    const server = new Map(rows.filter((r) => r.serverId).map((r) => [r.serverId as string, r]));
    const pending = pendingDeletesRef.current;
    const stampedByUs = new Set(createdRef.current.values());
    setMeasurementsRef.current((prev) => {
      let changed = false;
      const out: Measurement[] = [];
      const seen = new Set<string>();
      const localIds = new Set(prev.map((m) => m.id));
      for (const m of prev) {
        if (!m.serverId) {
          out.push(m);
          continue;
        }
        seen.add(m.serverId);
        const srv = server.get(m.serverId);
        if (!srv) {
          if (pending.has(m.serverId)) {
            out.push(m);
            continue;
          }
          // Deleted by someone else.
          syncSigRef.current.delete(m.serverId);
          geomSigRef.current.delete(m.serverId);
          changed = true;
          continue;
        }
        const base = syncSigRef.current.get(m.serverId);
        const mine = syncSignature(m);
        const theirs = syncSignature({ ...srv, id: m.id });
        if (base !== undefined && theirs !== base && mine === base) {
          out.push({ ...srv, id: m.id });
          syncSigRef.current.set(m.serverId, theirs);
          geomSigRef.current.set(m.serverId, geometrySignature(srv));
          changed = true;
        } else {
          out.push(m);
        }
      }
      for (const [sid, srv] of server) {
        if (seen.has(sid) || pending.has(sid) || stampedByUs.has(sid) || localIds.has(srv.id)) continue;
        out.push(srv);
        syncSigRef.current.set(sid, syncSignature(srv));
        geomSigRef.current.set(sid, geometrySignature(srv));
        changed = true;
      }
      return changed ? out : prev;
    });
  }, []);
  useEffect(() => {
    if (!liveSyncMs || liveSyncMs < 1000 || !canSync) return;
    const t = window.setInterval(() => { void pullRemote(); }, liveSyncMs);
    return () => window.clearInterval(t);
  }, [liveSyncMs, canSync, pullRemote]);

  const registerDeletion = useCallback((serverId: string | undefined) => {
    if (!serverId) return;
    pendingDeletesRef.current.add(serverId);
    writePendingDeletes(localKeyRef.current, pendingDeletesRef.current);
  }, []);

  const clearPersisted = useCallback(() => {
    if (projectId && documentId) {
      removeFromStorage(projectId, documentId);
    } else if (localKey) {
      try {
        localStorage.removeItem(localKey);
      } catch {
        // ignore
      }
    }
    hasPersistedRef.current = false;
  }, [projectId, documentId, localKey]);

  // Teardown flush (issue #281). All the debounced writes above only
  // clearTimeout on cleanup, so a measurement made just before leaving a
  // document used to be lost: SPA navigation never fires beforeunload, and the
  // viewer is remounted per-document (TakeoffPage keys it by document id), so
  // leaving a document unmounts this hook. The empty dependency array means
  // this cleanup runs ONLY on true unmount, at which point the refs still hold
  // the leaving-document's latest state. We flush it synchronously to
  // localStorage and kick a best-effort server sync (fire-and-forget; a
  // cleanup cannot await) so creates / edits / queued deletes are not stranded.
  // In-place identity changes (e.g. a local drop that later gains a server
  // UUID) keep the same measurements and are covered by the debounced
  // localStorage + server-sync effects above.
  useEffect(() => {
    return () => {
      writeLocalNow();
      void runServerSync();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return {
    hasPersistedData: hasPersistedRef.current,
    saveNow,
    clearPersisted,
    savedDocumentCount: getDocumentIndex().length,
    syncing,
    syncedToServer,
    registerDeletion,
    hasUnsavedChanges,
    // Where the markups live, for the viewer's "Where is my work saved?" info
    // (OE-DELIVERY 2026-11-25-fsftm-pdf).
    storageInfo: { server: canSync, localKey, projectId: projectId ?? null, documentId },
  };
}
