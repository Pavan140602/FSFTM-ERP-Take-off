// OE-DELIVERY: 2026-10-09-ledger-prop-fix
// DDC-CWICR-OE: DataDrivenConstruction · OpenConstructionERP
// Copyright (c) 2026 Artem Boiko / DataDrivenConstruction
/**
 * Measurement Ledger — sortable, filterable table of ALL measurements.
 *
 * Rendered in the right sidebar when the "Ledger" tab is active.  Uses
 * the pure helpers in `lib/takeoff-ledger.ts` for sort/filter/subtotal
 * math so the component itself stays purely presentational.
 */

import { Fragment, memo, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  FileSpreadsheet,
  HelpCircle,
  Link2,
  Plus,
} from 'lucide-react';
import type { Measurement } from '../lib/takeoff-types';
import {
  groupSubtotals,
  sortMeasurements,
  typeGrandTotals,
  withOrdinals,
  type GroupSubtotal,
  type LedgerSortColumn,
  type SortDirection,
} from '../lib/takeoff-ledger';
import { usePreferencesStore } from '@/stores/usePreferencesStore';
import { noteDownload } from '@/shared/lib/downloadNotice';
import { openInExcel } from '../lib/open-in-excel';
import { convertQuantity } from '../lib/takeoff-display-units';
import { formatCountQuantity, formatQuantity } from '../lib/measurement-format';
import { displayGroupName } from '../lib/group-labels';
import { localizedUnitCode } from '@/shared/lib/unitLabels';
import { EXTRA_COLUMNS, PICKER_ORDER, OTHER_KEYS, applyColumnOrder, moveColumn, cleanColumnValue, COLUMN_TYPES } from '../lib/ledger-columns';
import {
  slopeDisplayText,
  effectiveQuantity,
  quantityFactor,
  effectiveUnit,
  isWallMeasurement,
  quantityAdjustmentLabel,
  wallOpeningsCount,
} from '../lib/takeoff-quantity';

export interface MeasurementLedgerProps {
  measurements: Measurement[];
  /** Header title (default "Ledger"); PDF Measurements shows "Markups list". */
  title?: string;
  /** No card of its own (border, padding): it sits in a panel that has one. */
  bare?: boolean;
  /** Units to read in, overriding the account preference (PDF
   *  Measurements passes 'imperial': FSFTM works in US units only). */
  measurementSystem?: import('@/stores/usePreferencesStore').MeasurementSystem;
  /** Map of group name → hex color, for the row chip. */
  groupColorMap: Readonly<Record<string, string>>;
  /** Called when a row is clicked — parent navigates to the measurement. */
  onRowClick?: (measurement: Measurement) => void;
  /** Right-click on a row: the parent opens its markup menu for the
   *  selection (FSFTM markups-list menu, OE-DELIVERY 2026-11-12-fsftm-ui). */
  onRowContextMenu?: (e: React.MouseEvent, measurement: Measurement) => void;
  /** Extra controls beside the title. */
  headerExtra?: React.ReactNode;
  /** File name (no extension) the CSV is saved under: the drawing's name. */
  exportBaseName?: string;
  /** Current selection, to highlight the matching row. */
  selectedMeasurementId?: string | null;
  /** Multi-selection for bulk export. When provided (with onToggleSelect),
   *  a checkbox column appears; the parent owns the Set of selected ids. */
  selectedIds?: ReadonlySet<string>;
  /** Toggle one row's multi-selection. */
  onToggleSelect?: (id: string) => void;
  /** Toggle select-all / clear over the currently filtered rows. */
  onToggleSelectAll?: () => void;
  /** Replace the whole selection (Excel-style list selection: a plain click
   *  selects one row, Shift+click the run from the last row clicked). */
  onSetSelection?: (ids: string[]) => void;
  /** Tick boxes in front of each row (default on). Off: rows are selected
   *  by clicking them - plain, Ctrl and Shift - like a spreadsheet. */
  checkboxes?: boolean;
  /** Group subtotal rows and the per-type total rows (default on). */
  showTotals?: boolean;
  /** Per-measurement "Add to BOQ" action. When provided, a trailing
   *  action column appears on measurable rows (distance / polyline /
   *  area / volume / count) so a calibrated measurement can be pushed
   *  into a BOQ position straight from the ledger. */
  onAddToBoq?: (measurement: Measurement) => void;
  /** Bulk "Add all to BOQ" over the currently filtered, linkable rows
   *  (unconfirmed AI suggestions and annotation rows are excluded). */
  onAddAllToBoq?: (measurements: Measurement[]) => void;
  /** Per-measurement "Create RFI" action. When provided, a second trailing
   *  action button appears on linkable rows so an estimator can raise a
   *  request for information tied to the measurement straight from the
   *  ledger. Gated the same way as {@link onAddToBoq}. */
  onCreateRfi?: (measurement: Measurement) => void;
  /** User-defined column names (managed + persisted per document by the
   *  parent). Rendered after the built-in columns; each cell is editable. */
  customColumns?: string[];
  /** Every markup of the drawing (all sheets). When given, CSV / Open in
   *  Excel can export all of them, not only the rows listed. */
  exportAllMeasurements?: Measurement[];
  /** The sheet open in the viewer, for the CSV's "this page" choice. */
  currentPage?: number;
  /** Add a user-defined column. */
  onAddCustomColumn?: (name: string, type?: string) => void;
  /** Delete a user-defined column (and its cell values). */
  onDeleteCustomColumn?: (name: string) => void;
  /** A custom-column cell was edited. */
  onCustomFieldChange?: (id: string, column: string, value: string) => void;
  /** A predefined editable field was edited. */
  onFieldChange?: (id: string, field: 'annotation' | 'group' | 'qty' | 'label' | 'material' | 'subject', value: string) => void;
  /** FSFTM-style column visibility. Keys of hidden built-in columns. */
  hiddenColumns?: ReadonlySet<string>;
  /** The columns' order (keys), saved by the parent; set by dragging the headers. */
  columnOrder?: string[];
  onColumnOrderChange?: (order: string[]) => void;
  /** What each of the user's own columns holds: text / number / date / checkbox. */
  customColumnTypes?: Record<string, string>;
  /** Choose which built-in columns show (the column picker). */
  onHiddenColumnsChange?: (hidden: Set<string>) => void;
  /** Open the Manage Columns dialog. */
  onOpenManageColumns?: () => void;
  /** PDF page labels (e.g. "T1.0") indexed by 0-based page; null when unknown. */
  pageLabels?: string[] | null;
  /** Area display unit from the area tool popup (e.g. "sf"). */
  areaUnit?: string;
  /** Length display unit from the area tool popup (e.g. "ft"). */
  lengthUnit?: string;
  /** Formats a quantity exactly as the sheet caption does (the markup's own
   *  units, else the chosen display unit, else the page calibration). Returns
   *  the number and the unit separately. (OE-DELIVERY 2026-11-02-fsftm-markups-units) */
  formatQuantityCell?: (m: Measurement, kind: 'length' | 'area' | 'volume', metricValue: number) => { num: string; unit: string };
}

/** Measurement types that carry a pushable quantity. Annotation types
 *  (cloud / arrow / text / rectangle / highlight) have no value to send
 *  to a BOQ. Mirrors the backend's measurable-type set. */
const LINKABLE_TYPES: ReadonlySet<string> = new Set([
  'distance',
  'polyline',
  'area',
  'volume',
  'count',
]);

/** A row the BOQ actions apply to: measurable type, human-confirmed. */
function isLinkable(m: Measurement): boolean {
  return LINKABLE_TYPES.has(m.type) && !m.suggested;
}

/** Shorten a PDF page label to just the sheet code (e.g. "G1.0" from
 *  "[2] 010 TBX_V3.0_G1.0 - Green Checklist Sheet-G1.0"). Matches a trailing
 *  discipline code like G1.0 / A2.1 / T1.0; falls back to the full label. */
export function shortPageLabel(label: string | undefined | null, fallback: string): string {
  if (!label) return fallback;
  const m = label.match(/\b([A-Z]{1,3}\d+(?:\.\d+)?)\s*$/);
  return m ? m[1]! : label;
}

/** Convert an area value to the popup's selected area unit.
 *  `value` is in `fromUnit` (e.g. "mm\u00B2"); returns [converted, shortLabel]. */
export function convertAreaTo(value: number, fromUnit: string, toLabel: string): [number, string] {
  const toM2: Record<string, number> = {
    'mm\u00B2': 1e-6, 'mm2': 1e-6, 'cm\u00B2': 1e-4, 'cm2': 1e-4, 'm\u00B2': 1, 'm2': 1, 'km\u00B2': 1e6, 'km2': 1e6,
    'in\u00B2': 0.00064516, 'in2': 0.00064516, 'ft\u00B2': 0.092903, 'ft2': 0.092903,
    'yd\u00B2': 0.836127, 'yd2': 0.836127, 'mi\u00B2': 2589988, 'mi2': 2589988,
  };
  const fromM2: Record<string, [number, string]> = {
    'sq in': [0.00064516, 'sq in'], 'sf': [0.092903, 'sf'], 'sq yd': [0.836127, 'sq yd'],
    'sq mi': [2589988, 'sq mi'], 'sq mm': [1e-6, 'sq mm'], 'sq cm': [1e-4, 'sq cm'],
    'sq m': [1, 'sq m'], 'sq km': [1e6, 'sq km'], 'ac': [4046.86, 'ac'],
    'ha': [10000, 'ha'], 'tsubo (\u5733)': [3.30579, 'tsubo'],
  };
  const m2 = value * (toM2[fromUnit.trim()] ?? 1);
  const [factor, short] = fromM2[toLabel] ?? [0.092903, 'sf'];
  return [m2 / factor, short];
}

/** Convert a length value (in metres) to the popup's selected length unit.
 *  Returns [converted, shortLabel]. */
export function convertLengthTo(valueM: number, toLabel: string): [number, string] {
  const perM: Record<string, [number, string]> = {
    'mm': [1000, 'mm'], 'cm': [100, 'cm'], 'm': [1, 'm'], 'km': [0.001, 'km'],
    'in': [39.3701, 'in'], 'in"': [39.3701, 'in'], 'ft': [3.28084, 'ft'],
    'ft in"': [3.28084, 'ft'], 'yd': [1.09361, 'yd'], 'mi': [0.000621371, 'mi'],
  };
  const [factor, short] = perM[toLabel] ?? [1, 'm'];
  return [valueM * factor, short];
}

/** Column definitions — i18n key, sort key, right-alignment.  Labels
 *  are resolved at render time so the table follows the active locale.
 *  Exported so the Legend panel can derive its columns from the same
 *  source (future ledger columns appear in the legend automatically). */
/** Types whose Length cell follows the length-unit override. */
const LINEAR_KINDS = new Set(['distance', 'polyline', 'perimeter', 'arc']);
/** Markup-only kinds: no measured figure to format. */
const ANNOTATION_KINDS = new Set(['cloud', 'arrow', 'text', 'highlight', 'line', 'polygon', 'ellipse', 'pen', 'callout', 'stamp', 'legend', 'angle']);

export const COLUMNS: {
  key: LedgerSortColumn;
  i18nKey: string;
  fallback: string;
  align: 'left' | 'right';
}[] = [
  { key: 'ordinal', i18nKey: 'takeoff_viewer.col_ordinal', fallback: '#', align: 'right' },
  { key: 'type', i18nKey: 'takeoff_viewer.col_type', fallback: 'Kind', align: 'left' },
  // FSFTM Markups list: Subject (category) and Label (text on the sheet).
  { key: 'subject', i18nKey: 'takeoff_viewer.col_subject', fallback: 'Subject', align: 'left' },
  { key: 'label', i18nKey: 'takeoff_viewer.col_label', fallback: 'Label', align: 'left' },
  { key: 'material', i18nKey: 'takeoff_viewer.col_material', fallback: 'Material/Profile', align: 'left' },
  { key: 'length', i18nKey: 'takeoff_viewer.col_length', fallback: 'Length', align: 'right' },
  { key: 'qty', i18nKey: 'takeoff_viewer.col_qty', fallback: 'Qty', align: 'right' },
  { key: 'area', i18nKey: 'takeoff_viewer.col_area', fallback: 'Area', align: 'right' },
  { key: 'slope', i18nKey: 'takeoff_viewer.col_slope', fallback: 'Slope', align: 'left' },
  { key: 'unit', i18nKey: 'takeoff_viewer.col_unit', fallback: 'Unit', align: 'left' },
  { key: 'page', i18nKey: 'takeoff_viewer.col_page', fallback: 'Page Label', align: 'left' },
  { key: 'author', i18nKey: 'takeoff_viewer.col_author', fallback: 'Author', align: 'left' },
  { key: 'date', i18nKey: 'takeoff_viewer.col_date', fallback: 'Date', align: 'left' },
  { key: 'group', i18nKey: 'takeoff_viewer.col_group', fallback: 'Group', align: 'left' },
  // Comments: what the user typed, else the measured value (filled in by itself).
  { key: 'comments', i18nKey: 'takeoff_viewer.col_comments', fallback: 'Comments', align: 'left' },
];

/** A number with its unit; feet-inches already carry theirs in the text (15'-0"), so no "ft-in" after it. */
const joinQty = (num: string, unit: string): string => (!unit || unit === 'ft-in' ? num : `${num} ${unit}`);
/** mm/dd/yy, the US way. */
const usDate = (iso?: string): string => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}/${p(d.getDate())}/${p(d.getFullYear() % 100)}`;
};

/** The columns a list shows when nothing was chosen (the classic list). */
const LEGACY_ORDER = ['ordinal', 'type', 'subject', 'label', 'material', 'length', 'qty', 'area', 'slope', 'unit', 'page', 'author', 'date', 'group', 'comments'];

const PT_TO_CM = 2.54 / 72;
/** The markup's box in cm (PDF units / 72 * 2.54): x, y, width, height. */
function boxCm(m: Measurement): { x: number; y: number; docw: number; doch: number } | null {
  if (!m.points || m.points.length === 0) return null;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of m.points) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  // A text box / stamp / callout box has a size of its own.
  const w = m.width ?? 0;
  const h = m.height ?? 0;
  if (w > 0 && (m.type === 'text' || m.type === 'stamp')) {
    x1 = Math.max(x1, m.points[0]!.x + w);
    y1 = Math.max(y1, m.points[0]!.y + h);
  }
  return { x: x0 * PT_TO_CM, y: y0 * PT_TO_CM, docw: (x1 - x0) * PT_TO_CM, doch: (y1 - y0) * PT_TO_CM };
}

/** Custom-field names the free-text extra columns are kept under. */
const EXTRA_FIELD: Record<string, string> = {
  capture: 'Capture',
  legend: 'Legend',
  risedrop: 'Rise/Drop',
  space: 'Space',
  view3d: '3D View',
  gocanvas: 'GoCanvas Status',
};

/** Columns whose values are numbers: sorting by them orders rows, it does not make a new group per value. */
const NUMBER_COLUMNS = new Set(['length', 'area', 'value', 'qty', 'count', 'slope', 'page', 'pageindex', 'date', 'created', 'x', 'y', 'docw', 'doch', 'depth', 'height', 'width', 'sequence', 'volume', 'perimeter']);

/** A number out of what a cell shows: 12.5, 1,200, 19'-3 5/8" (feet and inches become feet). */
function numberIn(text: string): number | null {
  const ft = text.match(/(-?\d+(?:\.\d+)?)\s*'(?:\s*-?\s*(\d+)(?:\s+(\d+)\/(\d+))?\s*")?/);
  if (ft) {
    const f = parseFloat(ft[1]!);
    const inch = ft[2] ? parseFloat(ft[2]) + (ft[3] && ft[4] ? parseFloat(ft[3]) / parseFloat(ft[4]) : 0) : 0;
    return f + (f < 0 ? -inch : inch) / 12;
  }
  const m = text.replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
  return m ? parseFloat(m[0]) : null;
}

/** One column filter: plain text contains it; "!text" leaves those out; for numbers
 *  ">10", ">=10", "<5", "<=5", "=7" or "5..20" (a range). */
function matchesColumnFilter(cell: string, raw: string): boolean {
  const f = raw.trim();
  if (!f) return true;
  const op = f.match(/^(>=|<=|>|<|=)\s*(-?[\d.,]+)\s*$/);
  if (op) {
    const v = numberIn(cell);
    const n = parseFloat(op[2]!.replace(/,/g, ''));
    if (v === null || !Number.isFinite(n)) return false;
    switch (op[1]) {
      case '>': return v > n;
      case '>=': return v >= n;
      case '<': return v < n;
      case '<=': return v <= n;
      default: return Math.abs(v - n) < 1e-9;
    }
  }
  const range = f.match(/^(-?[\d.,]+)\s*\.\.\s*(-?[\d.,]+)$/);
  if (range) {
    const v = numberIn(cell);
    const a = parseFloat(range[1]!.replace(/,/g, ''));
    const b = parseFloat(range[2]!.replace(/,/g, ''));
    return v !== null && Number.isFinite(a) && Number.isFinite(b) && v >= Math.min(a, b) && v <= Math.max(a, b);
  }
  if (f.startsWith('!')) {
    const q = f.slice(1).trim().toLowerCase();
    return !q || !cell.toLowerCase().includes(q);
  }
  return cell.toLowerCase().includes(f.toLowerCase());
}

/** The text of an extra (Markups-list only) column, where it needs nothing from the list. */
function extraValue(m: Measurement, key: string, ordinal?: number): string {
  const flags = m as Measurement & { locked?: boolean; status?: string };
  switch (key) {
    case 'pageindex': return String(m.page);
    case 'lock': return flags.locked ? 'Locked' : '';
    case 'checkmark': return m.customFields?.Checkmark === '1' ? 'Yes' : '';
    case 'created': return m.createdAt ? new Date(m.createdAt).toLocaleString() : '';
    case 'x': case 'y': case 'docw': case 'doch': {
      const b = boxCm(m);
      return b ? b[key].toFixed(2) : '';
    }
    case 'count': return m.type === 'count' ? String(m.points.length) : '';
    case 'measurement': return m.label ?? '';
    case 'sequence': return ordinal != null ? String(ordinal) : '';
    case 'depth': return m.depth != null && m.depth !== 0 ? String(m.depth) : '';
    case 'status': return flags.status ?? '';
    case 'color': return m.color ?? '';
    case 'height': return m.wallHeight ? `${m.wallHeight.toFixed(2)} m` : '';
    case 'width': return m.type === 'rectangle' && m.width ? m.width.toFixed(2) : '';
    default: {
      const field = EXTRA_FIELD[key];
      return field ? (m.customFields?.[field] ?? '') : '';
    }
  }
}

/** A cell of one of the user's own columns, as its kind: text, number, date or check box. */
function TypedCell({ type, value, onCommit, testId }: { type?: string; value: string; onCommit: (v: string) => void; testId: string }) {
  if (type === 'checkbox') {
    return (
      <input
        type="checkbox"
        checked={value === '1'}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => onCommit(e.target.checked ? '1' : '')}
        className="h-3.5 w-3.5 accent-oe-blue align-middle"
        data-testid={testId}
      />
    );
  }
  if (type === 'date') {
    return (
      <input
        type="date"
        value={value}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => onCommit(cleanColumnValue('date', e.target.value))}
        className="h-6 rounded-sm border border-border bg-transparent px-1 text-[11px] text-content-primary"
        data-testid={testId}
      />
    );
  }
  return (
    <EditableCell
      value={value}
      onCommit={(v) => onCommit(cleanColumnValue(type, v))}
      placeholder={type === 'number' ? '0' : '—'}
      testId={testId}
      className={clsx('truncate', type === 'number' && 'text-right font-mono')}
    />
  );
}

/** Inline-editable ledger cell. Click to edit; Enter/blur commits,
 *  Escape cancels. Stops propagation so the row click never fires. */
function EditableCell({
  value,
  onCommit,
  placeholder,
  testId,
  className,
}: {
  value: string;
  onCommit: (v: string) => void;
  placeholder?: string;
  testId?: string;
  className?: string;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  if (!editing) {
return (
  <button
    type="button"
    onDoubleClick={(e) => {
      e.stopPropagation();
      setDraft(value);
      setEditing(true);
    }}
    title={placeholder ? `${placeholder} (double-click to edit)` : 'Double-click to edit'}
    data-testid={testId}
    className={clsx(
      'block w-full rounded-sm px-0.5 py-0.5 text-left transition-colors hover:bg-oe-blue/10 hover:outline hover:outline-1 hover:outline-oe-blue/40',
      className,
    )}
  >
    {value || (
      <span className="text-content-quaternary">{placeholder ?? '—'}</span>
    )}
  </button>
);
  }
  return (
<input
  autoFocus
  value={draft}
  onChange={(e) => setDraft(e.target.value)}
  onBlur={() => {
    setEditing(false);
    if (draft !== value) onCommit(draft);
  }}
  onKeyDown={(e) => {
    e.stopPropagation();
    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
    else if (e.key === 'Escape') {
      setDraft(value);
      setEditing(false);
    }
  }}
  onClick={(e) => e.stopPropagation()}
  data-testid={testId ? `${testId}-input` : undefined}
  className="w-full min-w-[64px] rounded-sm border border-oe-blue bg-surface-elevated px-1 py-0.5 text-[11px] text-content-primary focus:outline-none"
/>
  );
}

function MeasurementLedgerBase({
  measurements,
  title,
  bare = false,
  measurementSystem: measurementSystemProp,
  groupColorMap,
  onRowClick,
  onRowContextMenu,
  headerExtra,
  exportBaseName,
  selectedMeasurementId,
  selectedIds,
  onToggleSelect,
  onToggleSelectAll,
  onSetSelection,
  checkboxes = true,
  showTotals = true,
  onAddToBoq,
  onAddAllToBoq,
  onCreateRfi,
  customColumns = [],
  columnOrder,
  onColumnOrderChange,
  customColumnTypes,
  onHiddenColumnsChange,
  onOpenManageColumns,
  exportAllMeasurements,
  currentPage,
  onAddCustomColumn,
  onCustomFieldChange,
  onFieldChange,
  hiddenColumns,
  pageLabels,
  areaUnit = 'sf',
  lengthUnit,
  formatQuantityCell,
}: MeasurementLedgerProps) {
  const { t, i18n } = useTranslation();
  const multiSelect = Boolean(onToggleSelect) && checkboxes;
  /** Last row clicked: the start of a Shift+click run. */
  const anchorRef = useRef<string | null>(null);
  /** Ctrl / Cmd + click adds or removes one row from the selection; Shift +
   *  click selects every row from the last one clicked to this one, as
   *  listed (OE-DELIVERY 2026-11-07-multi-select). A plain click opens the
   *  markup as before. */
  /** Press on a row and drag over others: the rows from the first to the one
   *  under the mouse are selected, like dragging over cells in a spreadsheet. */
  const dragRef = useRef<{ anchor: string; moved: boolean } | null>(null);
  const dragMovedRef = useRef(false);
  const handleRowDragStart = (e: React.MouseEvent, m: Measurement): boolean => {
    if (!onSetSelection || e.button !== 0 || e.shiftKey || e.ctrlKey || e.metaKey) return false;
    const el = e.target as HTMLElement;
    if (el.closest('select,a,[type="checkbox"]')) return false;
    // Editable cells (buttons that turn into text boxes) keep their own press; dragging over other rows still selects them.
    const typing = !!el.closest('input,textarea,button,[contenteditable="true"]');
    dragRef.current = { anchor: m.id, moved: false };
    // A press inside a text box keeps the mouse captured there, so the row under
    // the pointer is looked up from where the pointer is, not from mouseenter.
    const move = (ev: MouseEvent) => {
      const id = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest('tr[data-measurement-id]')?.getAttribute('data-measurement-id');
      if (id) handleRowDragOver(id);
    };
    const up = () => {
      dragMovedRef.current = !!dragRef.current?.moved;
      dragRef.current = null;
      window.removeEventListener('mouseup', up);
      window.removeEventListener('mousemove', move);
      window.setTimeout(() => { dragMovedRef.current = false; }, 0);
    };
    window.addEventListener('mouseup', up);
    window.addEventListener('mousemove', move);
    return !typing;
  };
  function handleRowDragOver(id: string) {
    const d = dragRef.current;
    if (!d || !onSetSelection) return;
    if (id === d.anchor && !d.moved) return;
    d.moved = true;
    (document.activeElement as HTMLElement | null)?.blur?.();
    window.getSelection?.()?.removeAllRanges();
    const order = rowsByGroup.flatMap(([, gr]) => gr.map((r) => r.measurement.id));
    const a = order.indexOf(d.anchor);
    const b = order.indexOf(id);
    if (a < 0 || b < 0) return;
    onSetSelection(order.slice(Math.min(a, b), Math.max(a, b) + 1));
    anchorRef.current = d.anchor;
  }
  const handleRowClickEvent = (e: React.MouseEvent, m: Measurement) => {
    if (dragMovedRef.current) { dragMovedRef.current = false; return; }
    // Excel-style (user request 2026-12-01): Shift+click selects exactly the
    // run from the last row clicked to this one (Ctrl+Shift adds the run to
    // the selection); a plain click selects just this row.
    if (onSetSelection && e.shiftKey) {
      e.preventDefault();
      window.getSelection?.()?.removeAllRanges();
      const order = rowsByGroup.flatMap(([, gr]) => gr.map((r) => r.measurement.id));
      const from = anchorRef.current ?? selectedMeasurementId ?? null;
      const a = from ? order.indexOf(from) : -1;
      const b = order.indexOf(m.id);
      if (b >= 0) {
        const [lo, hi] = a >= 0 ? (a < b ? [a, b] : [b, a]) : [b, b];
        const run = order.slice(lo, hi + 1);
        const keep = e.ctrlKey || e.metaKey ? [...(selectedIds ?? [])].filter((id) => !run.includes(id)) : [];
        onSetSelection([...keep, ...run]);
        if (!anchorRef.current) anchorRef.current = m.id;
        return;
      }
    }
    if (onSetSelection && (e.ctrlKey || e.metaKey)) {
      // Ctrl+click: add / remove just this row (row 1, then Ctrl+row 10 =
      // exactly those two).
      e.preventDefault();
      const cur = new Set(selectedIds ?? []);
      if (cur.size === 0 && selectedMeasurementId) cur.add(selectedMeasurementId);
      if (cur.has(m.id)) cur.delete(m.id);
      else cur.add(m.id);
      onSetSelection([...cur]);
      anchorRef.current = m.id;
      return;
    }
    if (onToggleSelect && (e.ctrlKey || e.metaKey) && !e.shiftKey) {
      e.preventDefault();
      // The row picked with a plain click stays in the selection when Ctrl
      // adds more, like FSFTM / Windows lists (OE-DELIVERY 2026-11-12-fsftm-ui).
      if ((!selectedIds || selectedIds.size === 0) && selectedMeasurementId && selectedMeasurementId !== m.id) {
        onToggleSelect(selectedMeasurementId);
      }
      onToggleSelect(m.id);
      anchorRef.current = m.id;
      return;
    }
    if (onToggleSelect && e.shiftKey && anchorRef.current) {
      e.preventDefault();
      window.getSelection?.()?.removeAllRanges();
      const order = rowsByGroup.flatMap(([, gr]) => gr.map((r) => r.measurement.id));
      const a = order.indexOf(anchorRef.current);
      const b = order.indexOf(m.id);
      if (a >= 0 && b >= 0) {
        const [lo, hi] = a < b ? [a, b] : [b, a];
        for (const id of order.slice(lo, hi + 1)) {
          if (!selectedIds?.has(id)) onToggleSelect(id);
        }
        return;
      }
    }
    anchorRef.current = m.id;
    onSetSelection?.([m.id]);
    onRowClick?.(m);
  };
  /** Every column key, in the order the user set by dragging the headers. */
  const legacyView = hiddenColumns === undefined;
  const allKeys = useMemo(
    () => [...(legacyView ? [...LEGACY_ORDER, ...PICKER_ORDER.filter((k) => !LEGACY_ORDER.includes(k)), ...OTHER_KEYS.filter((k) => !LEGACY_ORDER.includes(k))] : [...PICKER_ORDER, ...OTHER_KEYS]), ...customColumns.map((n) => `custom:${n}`)],
    [customColumns, legacyView],
  );
  const orderedAll = useMemo(() => applyColumnOrder(columnOrder, allKeys), [columnOrder, allKeys]);
  /** The columns showing, left to right (with no saved choice: the classic set). */
  const orderedKeys = useMemo(
    () => orderedAll.filter((k) => (legacyView ? LEGACY_ORDER.includes(k) || k.startsWith('custom:') : !hiddenColumns?.has(k))),
    [orderedAll, hiddenColumns, legacyView],
  );
  /** Name and alignment of a column. */
  const colMeta = (key: string): { label: string; align: 'left' | 'right' } => {
    if (key.startsWith('custom:')) return { label: key.slice(7), align: customColumnTypes?.[key.slice(7)] === 'number' ? 'right' : 'left' };
    const b = COLUMNS.find((c) => c.key === key);
    if (b) return { label: key === 'group' ? 'Layer' : t(b.i18nKey, { defaultValue: b.fallback }), align: b.align };
    const x = EXTRA_COLUMNS.find((c) => c.key === key);
    return { label: x?.fallback ?? key, align: x?.align ?? 'left' };
  };
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [dropKey, setDropKey] = useState<string | null>(null);
  const [colPickerOpen, setColPickerOpen] = useState(false);
  const [newColumnType, setNewColumnType] = useState<string>('text');
  // Display the canonical-metric quantities in the user's preferred system.
  // Storage stays metric (D-TKC-016); this only converts at the view +
  // CSV-export boundary, matching how QuantityDisplay reads the preference.
  const preferredSystem = usePreferencesStore((s) => s.measurementSystem);
  const measurementSystem = measurementSystemProp ?? preferredSystem;
  const [sortCol, setSortCol] = useState<LedgerSortColumn>('ordinal');
  const [sortDir, setSortDir] = useState<SortDirection>('asc');
  /** The last text column sorted by: it keeps cutting the list into groups (same Label = one list)
   *  while a number column (Length, Area ...) only orders the rows inside each group. */
  const [dividerCol, setDividerCol] = useState<string | null>(null);
  /** New custom-column name draft (null = the add-column input is hidden). */
  const [newColumnDraft, setNewColumnDraft] = useState<string | null>(null);
  /** A filter per column (typed in the row under the headers); every filled one must match. */
  const [colFilters, setColFilters] = useState<Record<string, string>>({});
  const activeFilters = Object.entries(colFilters).filter(([, v]) => v.trim() !== '');
  /** CSV export: the column picker (null = closed) and its ticked columns. */
  const [csvCols, setCsvCols] = useState<Set<string> | null>(null);
  /** CSV export rows: every markup of the drawing, or just the rows listed. */
  const [csvAllRows, setCsvAllRows] = useState(true);
  /** Which sheets the CSV covers: all of them, the one open, or a typed list like 1,3-5. */
  const [csvScope, setCsvScope] = useState<'all' | 'page' | 'pages'>('all');
  const [csvPages, setCsvPages] = useState('');
  /** The list is grouped by Group; sorting by another column divides it by that column instead. */
  const groupBy = 'group' as string;
  /** Groups folded shut (by their name). */
  const [collapsedGroups, setCollapsedGroups] = useState<ReadonlySet<string>>(new Set());

  /** Every column shown at the bottom, in order: built-in ones not hidden,
   *  then the user's own columns. */
  const listColumns = useMemo(
    () => orderedKeys.map((k) => ({ key: k, label: colMeta(k).label })),
    // colMeta only reads t, customColumnTypes and the fixed column lists.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [orderedKeys, customColumnTypes, t],
  );

  /** Columns the CSV can export: every built-in one (hidden ones too), the
   *  user's own columns, then any other hand-entered field found on a markup,
   *  so nothing typed into the ERP is left out of the file. */
  const exportColumns = useMemo(() => {
    const own = new Set(customColumns);
    const extra = new Set<string>();
    for (const m of exportAllMeasurements ?? measurements) {
      for (const [k, v] of Object.entries(m.customFields ?? {})) {
        if (!own.has(k) && k !== 'Subject' && k !== 'Material' && k !== 'Comments' && v != null && String(v).trim() !== '') extra.add(k);
      }
    }
    return [
      ...COLUMNS.map((c) => ({ key: c.key as string, label: t(c.i18nKey, { defaultValue: c.fallback }), hidden: !!hiddenColumns?.has(c.key) })),
      ...EXTRA_COLUMNS.map((c) => ({ key: c.key, label: c.fallback, hidden: !!hiddenColumns?.has(c.key) })),
      ...customColumns.map((name) => ({ key: `custom:${name}`, label: name, hidden: false })),
      ...[...extra].sort((a, b) => a.localeCompare(b)).map((name) => ({ key: `custom:${name}`, label: name, hidden: false })),
    ];
  }, [customColumns, exportAllMeasurements, measurements, hiddenColumns, t]);

  /** A row's quantity cells as the list shows them (Length, Unit, Area). */
  const quantityCells = (m: Measurement): { length: string; unit: string; area: string } => {
    const signed = effectiveQuantity(m);
    const disp = convertQuantity(signed, effectiveUnit(m) || '', measurementSystem);
    if (formatQuantityCell && m.type !== 'count' && !ANNOTATION_KINDS.has(m.type)) {
      const sign = signed < 0 ? '-' : '';
      const fmt = (kind: 'length' | 'area' | 'volume', v: number) => {
        const r = formatQuantityCell(m, kind, Math.abs(v));
        return { num: sign && Math.abs(v) > 0 ? `${sign}${r.num}` : r.num, unit: r.unit };
      };
      const trueArea = (m.value || 0) * quantityFactor(m);
      if (m.type === 'area' || m.type === 'rectangle') {
        const a = fmt('area', signed < 0 ? -trueArea : trueArea);
        return { length: a.num, unit: a.unit, area: joinQty(a.num, a.unit) };
      }
      if (m.type === 'volume') {
        const v = fmt('volume', signed);
        return { length: v.num, unit: v.unit, area: '' };
      }
      if (isWallMeasurement(m)) {
        const l = fmt('length', m.value || 0);
        const a = fmt('area', signed);
        return { length: l.num, unit: l.unit, area: joinQty(a.num, a.unit) };
      }
      const l = fmt('length', signed);
      return { length: l.num, unit: l.unit, area: '' };
    }
    if (m.type === 'count') return { length: formatCountQuantity(disp.value), unit: disp.unit, area: '' };
    return { length: formatQuantity(disp.value), unit: disp.unit, area: '' };
  };

  /** The Comments cell: only what the user wrote. */
  const commentAuto = (): string => '';
  const commentText = (m: Measurement): string => m.customFields?.Comments ?? '';

  /** The text of one cell, as listed (used by the text filter and the CSV). */
  const cellText = (m: Measurement, key: string, ordinal?: number): string => {
    if (key.startsWith('custom:')) {
      const v = m.customFields?.[key.slice(7)] ?? '';
      return customColumnTypes?.[key.slice(7)] === 'checkbox' ? (v === '1' ? 'Yes' : '') : v;
    }
    switch (key) {
      case 'ordinal': return ordinal != null ? String(ordinal) : '';
      case 'type': return m.isDeduction ? `${m.type} (deduction)` : m.type;
      case 'subject': return m.customFields?.Subject ?? '';
      case 'label': return m.annotation ?? '';
      case 'material': return m.customFields?.Material ?? '';
      case 'length': return quantityCells(m).length;
      case 'qty': return String(m.multiplier ?? 1);
      case 'area': return quantityCells(m).area;
      case 'slope': return m.slopeFactor != null && m.slopeFactor > 1 ? slopeDisplayText(m.slopeFactor, m.slopeText) : '';
      case 'unit': return quantityCells(m).unit;
      case 'page': return shortPageLabel(pageLabels?.[m.page - 1], `p.${m.page}`);
      case 'author': return m.author ?? '';
      case 'date': return usDate(m.createdAt);
      case 'group': return displayGroupName(m.group || 'General');
      case 'comments': return commentText(m);
      case 'wallarea': return isWallMeasurement(m) ? quantityCells(m).area : '';
      case 'volume': return m.type === 'volume' ? joinQty(quantityCells(m).length, quantityCells(m).unit).trim() : '';
      default: return extraValue(m, key, ordinal);
    }
  };

  const filtered = useMemo(() => {
    const base = measurements;
    if (activeFilters.length === 0) return base;
    return base.filter((m) => activeFilters.every(([k, f]) => matchesColumnFilter(cellText(m, k), f)));
    // cellText reads the props it formats with; the list re-renders with them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [measurements, colFilters, listColumns, pageLabels, formatQuantityCell, measurementSystem]);

  const sorted = useMemo(
    () => {
      const builtin = ['ordinal', 'type', 'subject', 'label', 'material', 'group', 'value', 'length', 'qty', 'area', 'slope', 'unit', 'page', 'author', 'date', 'comments'];
      if (builtin.includes(sortCol)) return sortMeasurements(filtered, sortCol, sortDir);
      // The other columns sort by what they show: numbers as numbers, the rest as text.
      const mult = sortDir === 'asc' ? 1 : -1;
      return [...filtered].sort((a, b) => {
        const x = cellText(a, sortCol);
        const y = cellText(b, sortCol);
        const nx = Number(x);
        const ny = Number(y);
        const c = x !== '' && y !== '' && Number.isFinite(nx) && Number.isFinite(ny) ? nx - ny : x.localeCompare(y, undefined, { numeric: true });
        return c * mult || a.id.localeCompare(b.id);
      });
    },
    // cellText reads the props it formats with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filtered, sortCol, sortDir, pageLabels, formatQuantityCell, measurementSystem],
  );

  const numberSort = NUMBER_COLUMNS.has(String(sortCol));
  const sortedGrouped = useMemo(() => {
    if (!numberSort || !dividerCol) return sorted;
    // Stable: equal labels keep the length order set by the sort above.
    return [...sorted].sort((a, b) => cellText(a, dividerCol).localeCompare(cellText(b, dividerCol), undefined, { numeric: true }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sorted, numberSort, dividerCol, pageLabels, formatQuantityCell, measurementSystem]);
  const rows = useMemo(() => withOrdinals(sortedGrouped), [sortedGrouped]);
  const footers = useMemo(() => typeGrandTotals(sortedGrouped), [sortedGrouped]);

  /** Rows the bulk "Add all to BOQ" action applies to (respects the
   *  active filters so "add all" means "add everything I'm looking at"). */
  const linkableRows = useMemo(() => sorted.filter(isLinkable), [sorted]);
  const hasActionColumn = Boolean(onAddToBoq) || Boolean(onCreateRfi);
  const columnCount =
orderedKeys.length + (hasActionColumn ? 1 : 0) + (multiSelect ? 1 : 0);
  /** Select-all checkbox state over the currently filtered rows. */
  const allFilteredSelected =
multiSelect && rows.length > 0 && rows.every((r) => selectedIds?.has(r.measurement.id));

  // Sorted by a text column with no grouping chosen: the list is cut into
  // runs of the same value, each closed by a heavy line and its totals.
  const sortDivides = String(sortCol) !== 'ordinal' && (!numberSort || !!dividerCol);
  // A column picked under "Group by" wins; the default (Group / none) gives way to the sorted column,
  // and a number column keeps the text column it was sorted inside of.
  const effGroupBy = (groupBy === 'none' || groupBy === 'group') && sortDivides ? (numberSort ? dividerCol! : String(sortCol)) : groupBy;
  // Build a grouped structure so we can slot subtotal rows between groups.
  const groupKeyOf = (m: Measurement): string => {
    if (effGroupBy === 'none') return '';
    if (effGroupBy === 'group') return m.group || 'General';
    if (effGroupBy === 'type') return m.type;
    return cellText(m, effGroupBy).trim() || '(blank)';
  };
  const rowsByGroup = useMemo(() => {
const map = new Map<string, typeof rows>();
for (const row of rows) {
  const g = groupKeyOf(row.measurement);
  if (!map.has(g)) map.set(g, []);
  map.get(g)!.push(row);
}
return Array.from(map.entries());
    // groupKeyOf reads groupBy and the cell formatters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, effGroupBy, pageLabels, formatQuantityCell, measurementSystem]);

  /** Ctrl+A in the list: select every listed row. */
  const onListKeyDown = (e: React.KeyboardEvent) => {
    if (!onSetSelection || !(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'a') return;
    const tag = (e.target as HTMLElement).tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    e.preventDefault();
    onSetSelection(rows.map((r) => r.measurement.id));
  };

  /** Subtotals per shown group, whatever column the list is grouped by. */
  const subtotalByGroup = useMemo(() => {
const map = new Map<string, ReturnType<typeof groupSubtotals>[number]>();
for (const [g, gr] of rowsByGroup) {
  const s = groupSubtotals(gr.map((r) => ({ ...r.measurement, group: g || 'All' })))[0];
  if (s) map.set(g, s);
}
return map;
  }, [rowsByGroup]);
  const groupByLabel = effGroupBy === 'none' ? '' : effGroupBy === 'group' ? 'Group' : (listColumns.find((c) => c.key === effGroupBy)?.label ?? COLUMNS.find((c) => c.key === effGroupBy)?.fallback ?? effGroupBy);

  /* ── Scroll the selected row into view + brief flash ──────────────────
   * Triggered when ``selectedMeasurementId`` changes from outside (e.g.
   * the /markups deep-link or programmatic selection from the viewer
   * canvas). The flash class is removed after the CSS animation has had
   * time to play so a subsequent re-select on the same row re-runs it. */
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  /* ── Only the rows in view are drawn ──────────────────────────────────
   * With hundreds of markups the browser spent seconds laying out every row each
   * time one was added. A long list now draws the rows on screen (plus a few above
   * and below) and keeps the rest as blank space of the right height, so the
   * scroll bar, Ctrl+A, sorting and export still cover every row. A short list,
   * or one not measured yet, is drawn whole. */
  const WINDOW_MIN_ROWS = 120;
  const OVERSCAN = 14;
  const [rowH, setRowH] = useState(28);
  const [view, setView] = useState({ top: 0, h: 0 });
  const listEmpty = rows.length === 0;
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    let raf = 0;
    const read = () => {
      raf = 0;
      setView((v) => (v.top === el.scrollTop && v.h === el.clientHeight ? v : { top: el.scrollTop, h: el.clientHeight }));
    };
    const queue = () => { if (!raf) raf = requestAnimationFrame(read); };
    read();
    el.addEventListener('scroll', queue, { passive: true });
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(queue) : null;
    ro?.observe(el);
    return () => {
      el.removeEventListener('scroll', queue);
      ro?.disconnect();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [listEmpty]);
  useEffect(() => {
    if (rows.length <= WINDOW_MIN_ROWS) return;
    const tr = scrollContainerRef.current?.querySelector<HTMLElement>('tr[data-measurement-id]');
    const h = tr ? Math.round(tr.getBoundingClientRect().height) : 0;
    if (h >= 16 && h !== rowH) setRowH(h);
  }, [rows.length, view.h, rowH]);
  const windowed = rows.length > WINDOW_MIN_ROWS && view.h > 0;
  const winFirst = Math.max(0, Math.floor(Math.max(0, view.top - 32) / rowH) - OVERSCAN);
  const winLast = Math.ceil((view.top + view.h) / rowH) + OVERSCAN;
  /** Each group's place in the drawn sequence: header, rows (unless folded), subtotal rows. */
  const groupMeta = (() => {
    let cur = 0;
    return rowsByGroup.map(([group, groupRows]) => {
      const folded = collapsedGroups.has(group);
      const hd = effGroupBy !== 'none' && effGroupBy !== 'group' ? 1 : 0;
      const n = folded ? 0 : groupRows.length;
      const sub = showTotals && effGroupBy !== 'none' ? Object.keys(subtotalByGroup.get(group)?.totals ?? {}).length : 0;
      const start = cur;
      cur += hd + n + sub;
      return { start, hd, n, len: hd + n + sub };
    });
  })();
  /** Props every group of rows takes (the same for a real group and for the hidden width rows). */
  const rowProps = {
    colorOf: (g: string) => groupColorMap[g] ?? '#3B82F6',
    commentAuto,
    selectedId: selectedMeasurementId ?? null,
    selectedIds,
    onToggleSelect: checkboxes ? onToggleSelect : undefined,
    onRowClick,
    onRowClickEvent: handleRowClickEvent,
    onRowDragStart: handleRowDragStart,
    onRowContextMenu,
    onAddToBoq,
    onCreateRfi,
    measurementSystem,
    onCustomFieldChange,
    onFieldChange,
    orderedKeys,
    customColumnTypes,
    pageLabels,
    areaUnit,
    lengthUnit,
    formatQuantityCell,
  };
  /** The row with the widest text in each column. They are kept in the table, hidden, so the
   *  columns keep the same widths whichever rows happen to be drawn (otherwise they jump
   *  while you scroll or select). */
  const sizerRows = useMemo(() => {
    if (!windowed) return [];
    const widest = (m: Measurement, key: string): number => {
      if (key.startsWith('custom:')) return (m.customFields?.[key.slice(7)] ?? '').length;
      switch (key) {
        case 'subject': return (m.customFields?.Subject ?? '').length;
        case 'label': return (m.annotation ?? '').length;
        case 'material': return (m.customFields?.Material ?? '').length;
        case 'comments': return (m.customFields?.Comments ?? '').length;
        case 'author': return (m.author ?? '').length;
        case 'group': return (m.group ?? '').length;
        case 'length':
        case 'area':
        case 'value':
        case 'qty': return String(Math.round(Math.abs(Number(m.value) || 0) * 1000)).length;
        default: return 0;
      }
    };
    const best = new Map<string, { len: number; row: (typeof rows)[number] }>();
    for (const r of rows) {
      for (const key of orderedKeys) {
        const len = widest(r.measurement, key);
        const cur = best.get(key);
        if (!cur || len > cur.len) best.set(key, { len, row: r });
      }
    }
    return [...new Set([...best.values()].map((b) => b.row))];
  }, [windowed, rows, orderedKeys]);
  /** Where a row sits in the drawn sequence (to scroll to a row that is not drawn). */
  const indexOfRow = (id: string): number => {
    for (let gi = 0; gi < rowsByGroup.length; gi++) {
      const at = rowsByGroup[gi]![1].findIndex((r) => r.measurement.id === id);
      if (at >= 0) return groupMeta[gi]!.start + groupMeta[gi]!.hd + at;
    }
    return -1;
  };
  useEffect(() => {
if (!selectedMeasurementId) return;
const container = scrollContainerRef.current;
if (!container) return;
// The selection came from a click in this list: the row is under the mouse, so the list
// must not slide it away (re-centring on every click made the list jump). Only a selection
// made elsewhere - a click on the drawing, a deep link - scrolls the list to its row.
if (container.contains(document.activeElement)) return;
const row = container.querySelector<HTMLTableRowElement>(
  `tr[data-measurement-id="${CSS.escape(selectedMeasurementId)}"]`,
);
if (!row) {
  // Not drawn (outside the window): scroll to where it is, and it is drawn.
  const at = indexOfRow(selectedMeasurementId);
  if (at >= 0 && windowed) container.scrollTop = Math.max(0, at * rowH - container.clientHeight / 2);
  return;
}
row.scrollIntoView({ behavior: 'smooth', block: 'center' });
row.classList.add('ledger-row-flash');
const timer = window.setTimeout(() => {
  row.classList.remove('ledger-row-flash');
}, 1600);
return () => window.clearTimeout(timer);
  }, [selectedMeasurementId, rows]);

  const toggleSort = (col: LedgerSortColumn) => {
if (sortCol === col) {
  setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
} else {
  setSortCol(col);
  setSortDir('asc');
  if (String(col) !== 'ordinal' && !NUMBER_COLUMNS.has(String(col))) setDividerCol(String(col));
  else if (String(col) === 'ordinal') setDividerCol(null);
}
  };

  /** CSV of the listed (filtered, sorted) rows with the chosen columns, in
   *  the list's order and wording. */
  const handleExport = (keys: string[], toExcel = false) => {
    const cols = exportColumns.filter((c) => keys.includes(c.key));
    if (cols.length === 0) return;
    const esc = (v: string) => {
      // A cell starting with = + @ would run as a formula in a spreadsheet.
      const safe = /^[=+@\t\r]/.test(v) ? `'${v}` : v;
      return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
    };
    const lines = [cols.map((c) => esc(c.label)).join(',')];
    let outRows = csvAllRows && exportAllMeasurements ? withOrdinals(sortMeasurements(exportAllMeasurements, sortCol, sortDir)) : rows;
    if (csvAllRows && exportAllMeasurements && csvScope !== 'all') {
      const want = new Set<number>();
      if (csvScope === 'page') {
        if (currentPage) want.add(currentPage);
      } else {
        for (const part of csvPages.split(/[,;\s]+/).filter(Boolean)) {
          const mm = /^(\d+)(?:-(\d+))?$/.exec(part);
          if (!mm) continue;
          const a = Number(mm[1]);
          const b = mm[2] ? Number(mm[2]) : a;
          for (let p = Math.min(a, b); p <= Math.max(a, b) && p - Math.min(a, b) < 2000; p++) want.add(p);
        }
      }
      outRows = withOrdinals(sortMeasurements(exportAllMeasurements.filter((m) => want.has(m.page)), sortCol, sortDir));
    }
    outRows.forEach(({ ordinal, measurement }) => {
      lines.push(cols.map((c) => esc(cellText(measurement, c.key, ordinal))).join(','));
    });
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    if (toExcel) {
      void openInExcel(blob, `${exportBaseName || 'takeoff-markups'}.csv`);
      return;
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${exportBaseName || 'takeoff-markups'}.csv`;
    noteDownload(link.download, blob);
    link.click();
    URL.revokeObjectURL(url);
  };

  /** Add the column name(s) typed in the New column form, with the chosen kind. */
  const addColumnsFromDraft = () => {
    const names = [...new Set((newColumnDraft ?? '').split(',').map((x) => x.trim()).filter(Boolean))];
    for (const name of names) if (!customColumns.includes(name)) onAddCustomColumn?.(name, newColumnType);
    setNewColumnDraft(null);
  };

  /** One column heading: click sorts, drag moves the column (like a spreadsheet). */
  const headerCell = (key: string) => {
    const meta = colMeta(key);
    const isActive = sortCol === key;
    const SortIcon = isActive && sortDir === 'asc' ? ArrowUp : isActive && sortDir === 'desc' ? ArrowDown : ArrowUpDown;
    const customName = key.startsWith('custom:') ? key.slice(7) : null;
    return (
      <th
        key={key}
        scope="col"
        draggable
        onDragStart={(e) => {
          setDragKey(key);
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', key);
        }}
        onDragOver={(e) => {
          if (!dragKey || dragKey === key) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          if (dropKey !== key) setDropKey(key);
        }}
        onDragLeave={() => setDropKey((d) => (d === key ? null : d))}
        onDrop={(e) => {
          e.preventDefault();
          if (dragKey && dragKey !== key) onColumnOrderChange?.(moveColumn(orderedAll, dragKey, key));
          setDragKey(null);
          setDropKey(null);
        }}
        onDragEnd={() => {
          setDragKey(null);
          setDropKey(null);
        }}
        onClick={() => toggleSort(key)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            toggleSort(key);
          }
        }}
        tabIndex={0}
        role="columnheader"
        aria-sort={isActive ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}
        title="Click to sort - drag to move this column"
        className={clsx(
          'px-1.5 py-1 font-semibold text-content-secondary cursor-pointer select-none hover:bg-surface-secondary transition-colors whitespace-nowrap',
          'focus:outline-none focus-visible:ring-2 focus-visible:ring-oe-blue/40 focus-visible:ring-inset',
          meta.align === 'right' ? 'text-right' : 'text-left',
          dragKey === key && 'opacity-40',
          dropKey === key && 'border-l-2 border-l-oe-blue',
        )}
        data-testid={customName ? `ledger-header-custom-${customName}` : `ledger-header-${key}`}
        data-sort={isActive ? sortDir : undefined}
      >
        <span className="inline-flex items-center gap-0.5">
          {meta.label}
          <SortIcon size={9} aria-hidden className={clsx('shrink-0', isActive ? 'text-oe-blue' : 'text-content-quaternary')} />
        </span>
      </th>
    );
  };

  return (
<div
  className={bare ? 'flex min-h-0 flex-1 flex-col' : 'rounded-md border border-border/80 bg-surface-primary/80 backdrop-blur-sm p-3 shadow-sm'}
  data-testid="measurement-ledger"
>
  {/* One header row: title and count, the panel's own controls, then
      filter / Filters / Column / CSV on the right. */}
  <div className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
    <p className="whitespace-nowrap text-xs font-semibold text-content-primary">
      {title ?? t('takeoff_viewer.ledger', { defaultValue: 'Ledger' })}{' '}
      <span className="font-normal text-content-tertiary tabular-nums">
        {rows.length === measurements.length ? measurements.length : `${rows.length} of ${measurements.length}`}
      </span>
    </p>
    {headerExtra}
    <div className="ml-auto flex flex-wrap items-center gap-1">
      {/* Columns: tick what the list shows (like the Markups list of a PDF editor). */}
      {onHiddenColumnsChange && (
        <div className="relative">
          <button
            type="button"
            onClick={() => setColPickerOpen((v) => !v)}
            className={clsx(
              'flex h-6 items-center gap-1 rounded border px-2 text-[11px] transition-colors',
              colPickerOpen ? 'border-oe-blue/40 bg-oe-blue/10 text-oe-blue' : 'border-border text-content-secondary hover:bg-surface-secondary hover:text-content-primary',
            )}
            aria-expanded={colPickerOpen}
            title="Choose the columns to show"
            data-testid="ledger-columns-picker"
          >
            Columns
          </button>
          {colPickerOpen && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setColPickerOpen(false)} />
              <div className="absolute right-0 top-full z-50 mt-1 max-h-[60vh] w-52 overflow-y-auto rounded-md border border-border bg-surface-elevated py-1 shadow-xl" role="menu" data-testid="ledger-columns-menu">
                {[...PICKER_ORDER, ...OTHER_KEYS, ...customColumns.map((n) => `custom:${n}`)].map((k) => {
                  const on = !hiddenColumns?.has(k);
                  return (
                    <button
                      key={k}
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={on}
                      onClick={() => {
                        const next = new Set(hiddenColumns ?? []);
                        if (on) next.add(k);
                        else next.delete(k);
                        onHiddenColumnsChange(next);
                      }}
                      className="flex w-full items-center gap-2 px-2 py-1 text-left text-[12px] text-content-primary hover:bg-surface-secondary"
                      data-testid={`ledger-col-${k}`}
                    >
                      <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">{on && <Check size={12} />}</span>
                      <span className="truncate">{colMeta(k).label}</span>
                    </button>
                  );
                })}
                <div className="my-1 border-t border-border" />
                <button type="button" onClick={() => onHiddenColumnsChange(new Set())} className="flex w-full items-center gap-2 px-2 py-1 text-left text-[12px] text-content-primary hover:bg-surface-secondary" data-testid="ledger-col-all">
                  <span className="w-3.5" />Select All
                </button>
                {onOpenManageColumns && (
                  <button type="button" onClick={() => { setColPickerOpen(false); onOpenManageColumns(); }} className="flex w-full items-center gap-2 px-2 py-1 text-left text-[12px] text-content-primary hover:bg-surface-secondary" data-testid="ledger-col-manage">
                    <span className="w-3.5" />Manage Columns…
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      )}
      {onAddCustomColumn && (
        <div className="relative">
          <button
            type="button"
            onClick={() => setNewColumnDraft((v) => (v === null ? '' : null))}
            className={clsx(
              'flex h-6 items-center gap-1 rounded border px-2 text-[11px] transition-colors',
              newColumnDraft !== null ? 'border-oe-blue/40 bg-oe-blue/10 text-oe-blue' : 'border-border text-content-secondary hover:bg-surface-secondary hover:text-content-primary',
            )}
            title={t('takeoff_viewer.ledger_add_column_hint', { defaultValue: 'Add your own column to the ledger' })}
            data-testid="ledger-add-column"
          >
            <Plus size={10} />
            {t('takeoff_viewer.ledger_add_column', { defaultValue: 'Column' })}
          </button>
          {newColumnDraft !== null && (
            <div className="absolute right-0 top-full z-50 mt-1 w-64 rounded-md border border-border bg-surface-elevated p-2.5 shadow-xl" data-testid="ledger-add-column-form">
              <p className="mb-1.5 text-[11px] font-bold text-content-primary">New column</p>
              <label className="mb-1.5 block text-[11px] text-content-secondary">
                Name
                <input
                  autoFocus
                  value={newColumnDraft}
                  onChange={(e) => setNewColumnDraft(e.target.value)}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === 'Enter') addColumnsFromDraft();
                    else if (e.key === 'Escape') setNewColumnDraft(null);
                  }}
                  placeholder="e.g. Cost code (comma for several)"
                  data-testid="ledger-add-column-input"
                  className="mt-0.5 block h-7 w-full rounded border border-border bg-surface-primary px-2 text-[12px] text-content-primary focus:border-oe-blue focus:outline-none"
                />
              </label>
              <label className="mb-2 block text-[11px] text-content-secondary">
                What goes in it
                <select
                  value={newColumnType}
                  onChange={(e) => setNewColumnType(e.target.value)}
                  className="mt-0.5 block h-7 w-full rounded border border-border bg-surface-primary px-1 text-[12px] text-content-primary"
                  data-testid="ledger-add-column-type"
                >
                  {COLUMN_TYPES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                </select>
              </label>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setNewColumnDraft(null)} className="rounded border border-border px-3 py-1 text-[11px] text-content-secondary hover:bg-surface-secondary">Cancel</button>
                <button type="button" onClick={addColumnsFromDraft} disabled={!newColumnDraft.trim()} className="rounded bg-oe-blue px-3 py-1 text-[11px] font-semibold text-white hover:bg-oe-blue-dark disabled:opacity-40" data-testid="ledger-add-column-ok">Add</button>
              </div>
            </div>
          )}
        </div>
      )}
      <button
        type="button"
        onClick={() => setCsvCols(new Set(exportColumns.map((c) => c.key)))}
        disabled={rows.length === 0 && !(exportAllMeasurements && exportAllMeasurements.length > 0)}
        className="flex h-6 items-center gap-1 rounded border px-2 text-[11px] transition-colors border-border text-content-secondary hover:bg-surface-secondary hover:text-content-primary disabled:pointer-events-none disabled:opacity-40"
        title={t('takeoff_viewer.export_filtered_csv', {
          defaultValue: 'Export filtered view as CSV',
        })}
        data-testid="ledger-export-csv"
      >
        <FileSpreadsheet size={10} />
        CSV
      </button>
      {onAddAllToBoq && (
        <button
          type="button"
          onClick={() => onAddAllToBoq(linkableRows)}
          disabled={linkableRows.length === 0}
          className="flex items-center gap-1 px-1.5 py-1 rounded text-[10px] bg-oe-blue/10 text-oe-blue border border-oe-blue/30 hover:bg-oe-blue/20 disabled:opacity-40 disabled:pointer-events-none transition-colors"
          title={t('takeoff_viewer.ledger_add_all_to_boq_hint', {
            defaultValue:
              'Send every filtered measurement to a BOQ as new positions',
          })}
          data-testid="ledger-add-all-to-boq"
        >
          <Link2 size={10} />
          {t('takeoff_viewer.ledger_add_all_to_boq', {
            defaultValue: 'Add to BOQ',
          })}{' '}
          ({linkableRows.length})
        </button>
      )}
    </div>
  </div>

  {csvCols && (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/30" onMouseDown={() => setCsvCols(null)}>
      <div
        className="w-[300px] rounded-lg border border-border bg-surface-elevated p-3 shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Export to CSV"
        data-testid="ledger-csv-dialog"
      >
        <p className="text-xs font-semibold text-content-primary">Export to CSV</p>
        {exportAllMeasurements && (
          <div className="mb-2 mt-1 space-y-0.5 text-[11px] text-content-primary" role="radiogroup" aria-label="Rows to export">
            <label className="flex cursor-pointer items-center gap-2">
              <input type="radio" name="ledger-csv-rows" checked={csvAllRows} onChange={() => setCsvAllRows(true)} className="accent-oe-blue" data-testid="ledger-csv-rows-all" />
              Whole drawing ({exportAllMeasurements.length} markups), by sheet:
            </label>
            {csvAllRows && (
              <div className="ml-6 space-y-0.5 pb-0.5">
                <label className="flex cursor-pointer items-center gap-2">
                  <input type="radio" name="ledger-csv-scope" checked={csvScope === 'all'} onChange={() => setCsvScope('all')} className="accent-oe-blue" data-testid="ledger-csv-scope-all" />
                  All sheets
                </label>
                {currentPage ? (
                  <label className="flex cursor-pointer items-center gap-2">
                    <input type="radio" name="ledger-csv-scope" checked={csvScope === 'page'} onChange={() => setCsvScope('page')} className="accent-oe-blue" data-testid="ledger-csv-scope-page" />
                    This sheet (page {currentPage})
                  </label>
                ) : null}
                <label className="flex cursor-pointer items-center gap-2">
                  <input type="radio" name="ledger-csv-scope" checked={csvScope === 'pages'} onChange={() => setCsvScope('pages')} className="accent-oe-blue" data-testid="ledger-csv-scope-pages" />
                  Chosen sheets
                  <input
                    value={csvPages}
                    onChange={(e) => { setCsvPages(e.target.value); setCsvScope('pages'); }}
                    placeholder="e.g. 1, 3-5"
                    className="h-5 w-24 rounded border border-border bg-surface-primary px-1 text-[11px] focus:border-oe-blue focus:outline-none"
                    data-testid="ledger-csv-pages-input"
                  />
                </label>
              </div>
            )}
            <label className="flex cursor-pointer items-center gap-2">
              <input type="radio" name="ledger-csv-rows" checked={!csvAllRows} onChange={() => setCsvAllRows(false)} className="accent-oe-blue" data-testid="ledger-csv-rows-listed" />
              Only the rows listed ({rows.length})
            </label>
          </div>
        )}
        <p className="mb-2 text-[10px] text-content-tertiary">
          Columns to export{exportAllMeasurements ? '' : ` (${rows.length} row${rows.length === 1 ? '' : 's'}, as listed)`}:
        </p>
        <div className="mb-2 flex gap-2 text-[10px]">
          <button type="button" className="text-oe-blue hover:underline" onClick={() => setCsvCols(new Set(exportColumns.map((c) => c.key)))}>All</button>
          <button type="button" className="text-oe-blue hover:underline" onClick={() => setCsvCols(new Set())}>None</button>
        </div>
        <div className="max-h-60 space-y-0.5 overflow-y-auto">
          {exportColumns.map((c) => (
            <label key={c.key} className="flex cursor-pointer items-center gap-2 rounded px-1 py-0.5 text-[11px] text-content-primary hover:bg-surface-secondary">
              <input
                type="checkbox"
                checked={csvCols.has(c.key)}
                onChange={() => setCsvCols((prev) => {
                  const next = new Set(prev ?? []);
                  if (next.has(c.key)) next.delete(c.key);
                  else next.add(c.key);
                  return next;
                })}
                className="accent-oe-blue"
                data-testid={`ledger-csv-col-${c.key}`}
              />
              {c.label}
              {c.hidden && <span className="text-[10px] text-content-tertiary">(hidden in the list)</span>}
            </label>
          ))}
        </div>
        <div className="mt-3 flex justify-end gap-2">
          <button type="button" onClick={() => setCsvCols(null)} className="rounded border border-border px-3 py-1 text-[11px] text-content-secondary hover:bg-surface-secondary">Cancel</button>
          <button
            type="button"
            disabled={csvCols.size === 0}
            onClick={() => { handleExport(exportColumns.map((c) => c.key).filter((k) => csvCols.has(k)), true); setCsvCols(null); }}
            className="rounded border border-oe-blue px-3 py-1 text-[11px] font-semibold text-oe-blue hover:bg-oe-blue/10 disabled:opacity-40"
            title="Open the CSV straight in desktop Excel (save it from Excel)"
            data-testid="ledger-csv-open-excel"
          >
            Open in Excel
          </button>
          <button
            type="button"
            disabled={csvCols.size === 0}
            onClick={() => { handleExport(exportColumns.map((c) => c.key).filter((k) => csvCols.has(k))); setCsvCols(null); }}
            className="rounded bg-oe-blue px-3 py-1 text-[11px] font-semibold text-white hover:bg-oe-blue-dark disabled:opacity-40"
            data-testid="ledger-csv-export"
          >
            Export
          </button>
        </div>
      </div>
    </div>
  )}

  {measurements.length === 0 ? (
    <p
      className="py-3 text-center text-xs text-content-tertiary"
      data-testid="ledger-empty"
    >
      {t('takeoff_viewer.ledger_empty', {
        defaultValue: 'No measurements yet - pick a tool to start.',
      })}
    </p>
  ) : (
    <div ref={scrollContainerRef} className={bare ? 'min-h-0 flex-1 overflow-auto' : 'max-h-[500px] overflow-auto'} onKeyDown={onListKeyDown}>
      <table
        className="w-full text-[11px] tabular-nums"
        data-testid="ledger-table"
      >
        {/* The column headers stay put while the rows scroll under them. */}
        <thead className="sticky top-0 z-10 bg-surface-primary shadow-[0_1px_0_0_var(--oe-border,rgba(128,128,128,0.35))]">
          <tr className="border-b border-border">
            {multiSelect && (
              <th scope="col" className="w-7 px-1 py-1 text-center" data-testid="ledger-header-select">
                <input
                  type="checkbox"
                  checked={Boolean(allFilteredSelected)}
                  onChange={() => onToggleSelectAll?.()}
                  aria-label={t('takeoff_viewer.ledger_select_all', { defaultValue: 'Select all measurements' })}
                  className="h-3.5 w-3.5 accent-oe-blue align-middle"
                />
              </th>
            )}
            {orderedKeys.map((key) => headerCell(key))}
            {hasActionColumn && (
              <th
                scope="col"
                className="px-1.5 py-1 font-semibold text-content-secondary text-right"
                aria-label={t('takeoff_viewer.col_actions', {
                  defaultValue: 'Actions',
                })}
                data-testid="ledger-header-actions"
              />
            )}
          </tr>
          <tr className="border-b border-border" data-testid="ledger-filter-row">
            {multiSelect && <th className="w-7" />}
            {orderedKeys.map((key) => (
              <th key={key} className="px-1 py-0.5 font-normal">
                <input
                  type="text"
                  value={colFilters[key] ?? ''}
                  onChange={(e) => setColFilters((p) => ({ ...p, [key]: e.target.value }))}
                  onClick={(e) => e.stopPropagation()}
                  onKeyDown={(e) => e.stopPropagation()}
                  placeholder="Filter"
                  title="Text, or for numbers: >10  >=10  <5  <=5  =7  5..20.  Start with ! to leave a word out. Filters on several columns work together."
                  className="h-5 w-full min-w-[44px] rounded border border-border bg-surface-primary px-1 text-[10px] font-normal text-content-primary placeholder:text-content-quaternary"
                  data-testid={`ledger-filter-${key}`}
                />
              </th>
            ))}
            {hasActionColumn && (
              <th className="px-1 py-0.5 text-right font-normal">
                {activeFilters.length > 0 && (
                  <button type="button" onClick={() => setColFilters({})} className="text-[10px] text-oe-blue underline" data-testid="ledger-filters-clear" title="Clear every column filter">
                    Clear
                  </button>
                )}
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td
                colSpan={columnCount}
                className="text-center text-content-tertiary py-4"
                data-testid="ledger-no-matches"
              >
                {t('takeoff_viewer.ledger_no_matches', {
                  defaultValue: 'No measurements match the current filters.',
                })}
              </td>
            </tr>
          )}
          {rowsByGroup.map(([group, groupRows], gi) => {
            const mt = groupMeta[gi]!;
            // A group wholly above or below the window is blank space of its height.
            if (windowed && (mt.start + mt.len < winFirst || mt.start > winLast)) {
              return (
                <tr key={group || 'all'} aria-hidden="true" style={{ height: mt.len * rowH }}>
                  <td colSpan={columnCount} className="p-0" />
                </tr>
              );
            }
            const rowLo = windowed ? Math.max(0, winFirst - (mt.start + mt.hd)) : 0;
            const rowHi = windowed ? Math.min(mt.n, winLast - (mt.start + mt.hd) + 1) : mt.n;
            const color = groupColorMap[group] ?? '#3B82F6';
            const sub = subtotalByGroup.get(group);
            const folded = collapsedGroups.has(group);
            const showHead = effGroupBy !== 'none' && effGroupBy !== 'group';
            const shownName = effGroupBy === 'group' ? displayGroupName(group) : group;
            return (
              <Fragment key={group || 'all'}>
              {showHead && (
                <tr
                  className="cursor-pointer border-b border-border bg-surface-secondary/70 hover:bg-surface-secondary"
                  onClick={() => setCollapsedGroups((prev) => {
                    const next = new Set(prev);
                    if (next.has(group)) next.delete(group);
                    else next.add(group);
                    return next;
                  })}
                  data-testid="ledger-group-header"
                  data-group={group}
                  aria-expanded={!folded}
                >
                  <td colSpan={columnCount} className="px-1.5 py-1 font-semibold text-content-primary">
                    <span className="inline-flex items-center gap-1">
                      <span className="w-3 text-content-tertiary">{folded ? '▸' : '▾'}</span>
                      <span className="text-content-tertiary font-normal">{groupByLabel}:</span>
                      {shownName}
                      <span className="font-normal text-content-tertiary">({groupRows.length})</span>
                    </span>
                  </td>
                </tr>
              )}
              <GroupRows
                group={effGroupBy === 'none' ? 'All' : group}
                groupRows={folded ? [] : windowed ? groupRows.slice(rowLo, Math.max(rowLo, rowHi)) : groupRows}
                qtyTotal={groupRows.reduce((n, r) => n + (r.measurement.multiplier ?? 1), 0)}
                spaceBefore={windowed && !folded ? rowLo * rowH : 0}
                spaceAfter={windowed && !folded ? Math.max(0, mt.n - Math.max(rowLo, rowHi)) * rowH : 0}
                spanCols={columnCount}
                color={color}
                subtotal={showTotals && effGroupBy !== 'none' ? sub : undefined}
                {...rowProps}
              />
              </Fragment>
            );
          })}
        </tbody>
        {sizerRows.length > 0 && (
          <tbody aria-hidden="true" style={{ visibility: 'collapse' }} data-testid="ledger-width-rows">
            <GroupRows sizer group="All" groupRows={sizerRows} color="#3B82F6" spanCols={columnCount} {...rowProps} />
          </tbody>
        )}
        {showTotals && footers.length > 0 && (
          <tfoot className="border-t-2 border-border bg-surface-secondary/40">
            {footers.map((gt) => {
              const disp = convertQuantity(gt.total, gt.unit, measurementSystem);
              return (
              <tr
                key={gt.type}
                data-testid="ledger-grand-total"
                data-type={gt.type}
              >
                {multiSelect && <td className="px-1.5 py-1" />}
                {orderedKeys.map((k, i) => {
                  const totalName = t('takeoff_viewer.total_of_type', { defaultValue: 'Total {{type}}', type: gt.type });
                  const itemsText = `${gt.count} ${t('takeoff_viewer.items', { defaultValue: 'items' })}`;
                  const valueText = gt.type === 'count' ? formatCountQuantity(disp.value) : formatQuantity(disp.value);
                  const unitText = localizedUnitCode(disp.unit, i18n.language);
                  const anchored = orderedKeys.some((x) => x === 'type' || x === 'subject' || x === 'length' || x === 'unit');
                  return (
                    <td
                      key={k}
                      className={clsx(
                        'px-1.5 py-1',
                        (k === 'type' || (!anchored && i === 0)) && 'whitespace-nowrap font-semibold capitalize text-content-primary',
                        k === 'length' && 'text-right font-semibold text-content-primary',
                        k === 'unit' && 'text-content-secondary',
                        k === 'subject' && 'text-content-tertiary',
                      )}
                    >
                      {k === 'type' ? `${totalName}${orderedKeys.includes('length') ? '' : ` · ${valueText} ${unitText}`}`
                        : k === 'subject' ? (orderedKeys.includes('type') ? itemsText : `${totalName} · ${itemsText}${orderedKeys.includes('length') ? '' : ` · ${valueText} ${unitText}`}`)
                        : k === 'length' ? valueText
                        : k === 'unit' ? unitText
                        : !anchored && i === 0 ? `${totalName} · ${itemsText} · ${valueText} ${unitText}`
                        : ''}
                    </td>
                  );
                })}
                {hasActionColumn && <td className="px-1.5 py-1" />}
              </tr>
              );
            })}
          </tfoot>
        )}
      </table>
    </div>
  )}
</div>
  );
}

/** Rows for a single group, followed by subtotal rows (one per unit). */
function GroupRows({
  sizer,
  qtyTotal,
  spaceBefore,
  spaceAfter,
  spanCols,
  group,
  groupRows,
  color: _bucketColor,
  colorOf,
  commentAuto,
  subtotal,
  selectedId,
  selectedIds,
  onToggleSelect,
  onRowClick,
  onRowClickEvent,
  onRowDragStart,
  onRowContextMenu,
  onAddToBoq,
  onCreateRfi,
  measurementSystem,
  onCustomFieldChange,
  onFieldChange,
  orderedKeys,
  customColumnTypes,
  pageLabels,
  areaUnit = 'sf',
  lengthUnit,
  formatQuantityCell,
}: {
  group: string;
  groupRows: { ordinal: number; measurement: Measurement }[];
  color: string;
  /** Colour of a markup's own group (the list may be grouped by another column). */
  colorOf?: (group: string) => string;
  /** The measured value the Comments cell shows when nothing is typed. */
  commentAuto?: (m: Measurement) => string;
  subtotal?: GroupSubtotal;
  /** A hidden width row: no ids, not focusable. */
  sizer?: boolean;
  /** Windowed list: the multiplier total of the whole group, and blank space for the rows not drawn. */
  qtyTotal?: number;
  spaceBefore?: number;
  spaceAfter?: number;
  spanCols?: number;
  selectedId: string | null;
  selectedIds?: ReadonlySet<string>;
  onToggleSelect?: (id: string) => void;
  onRowClick?: (m: Measurement) => void;
  /** Row click with its keys: Ctrl / Cmd toggles, Shift selects a run
   *  (OE-DELIVERY 2026-11-07-multi-select). */
  onRowClickEvent?: (e: React.MouseEvent, m: Measurement) => void;
  onRowDragStart?: (e: React.MouseEvent, m: Measurement) => boolean;
  onRowContextMenu?: (e: React.MouseEvent, m: Measurement) => void;
  onAddToBoq?: (m: Measurement) => void;
  onCreateRfi?: (m: Measurement) => void;
  measurementSystem: import('@/stores/usePreferencesStore').MeasurementSystem;
  onCustomFieldChange?: (id: string, column: string, value: string) => void;
  onFieldChange?: (id: string, field: 'annotation' | 'group' | 'qty' | 'label' | 'material' | 'subject', value: string) => void;
  orderedKeys: string[];
  customColumnTypes?: Record<string, string>;
  /** PDF page labels (e.g. "T1.0") indexed by 0-based page; null when unknown. */
  pageLabels?: string[] | null;
  /** Area display unit from the area tool popup (e.g. "sf"). */
  areaUnit?: string;
  /** Length display unit from the area tool popup (e.g. "ft"). */
  lengthUnit?: string;
  formatQuantityCell?: (m: Measurement, kind: 'length' | 'area' | 'volume', metricValue: number) => { num: string; unit: string };
}) {
  const { t, i18n } = useTranslation();
  const hasRowActions = Boolean(onAddToBoq) || Boolean(onCreateRfi);
  return (
<>
  {spaceBefore ? <tr aria-hidden="true" style={{ height: spaceBefore }}><td colSpan={spanCols} className="p-0" /></tr> : null}
  {groupRows.map(({ ordinal, measurement }) => {
    const selected = selectedId === measurement.id || Boolean(selectedIds?.has(measurement.id));
    // The markup's own group (the list may be grouped by another column).
    const rowGroup = measurement.group || 'General';
    const color = colorOf ? colorOf(rowGroup) : _bucketColor;
    // Reported (effective) quantity: folds slope / wastage / typical-
    // multiplier and the opening-deduction sign, so the row reconciles with
    // the net subtotal below and matches the export.
    const signed = effectiveQuantity(measurement);
    const adjustment = quantityAdjustmentLabel(measurement);
    // Paired with the REPORTED unit: a wall row reads m², not m.
    const disp = convertQuantity(signed, effectiveUnit(measurement) || '', measurementSystem);
    const isWall = isWallMeasurement(measurement);
    const openingCount = isWall ? wallOpeningsCount(measurement) : 0;
    // Same figures and units as the sheet caption (OE-DELIVERY 2026-11-02-fsftm-markups-units).
    const sheet = (() => {
      if (!formatQuantityCell || measurement.type === 'count' || ANNOTATION_KINDS.has(measurement.type)) return null;
      const sign = signed < 0 ? '-' : '';
      const fmt = (kind: 'length' | 'area' | 'volume', v: number) => {
        const r = formatQuantityCell(measurement, kind, Math.abs(v));
        return { num: sign && Math.abs(v) > 0 ? `${sign}${r.num}` : r.num, unit: r.unit };
      };
      const trueArea = (measurement.value || 0) * quantityFactor(measurement);
      if (measurement.type === 'area' || measurement.type === 'rectangle') {
        const a = fmt('area', signed < 0 ? -trueArea : trueArea);
        return { primary: a, area: a };
      }
      if (measurement.type === 'volume') return { primary: fmt('volume', signed), area: null };
      if (isWall) {
        // A wall: Length column is its run, Area column its (net) wall area.
        return { primary: fmt('length', measurement.value || 0), area: fmt('area', signed) };
      }
      return { primary: fmt('length', signed), area: null };
    })();
    const cells: Record<string, React.ReactNode> = {};
    cells['ordinal'] = (
      <Fragment key="ordinal">
        <td className="px-1.5 py-1 text-right text-content-tertiary font-mono">
          {ordinal}
        </td>
      </Fragment>
    );
    cells['type'] = (
      <Fragment key="type">
        <td className="px-1.5 py-1 capitalize">
          {measurement.type}
          {measurement.isDeduction && (
            <span
              className="ml-1 text-[9px] font-semibold uppercase text-semantic-error"
              data-testid="ledger-deduction-badge"
            >
              {t('takeoff_viewer.deduction', { defaultValue: 'deduction' })}
            </span>
          )}
          {isWall && (
            <span
              className="ml-1 text-[9px] font-semibold uppercase text-oe-blue"
              data-testid="ledger-wall-badge"
              title={t('takeoff_wall.ledger_badge_hint', {
                defaultValue: 'Wall area: length x height, minus openings',
              })}
            >
              {openingCount > 0
                ? t('takeoff_wall.ledger_badge_openings', {
                    defaultValue: 'wall, {{count}} openings',
                    count: openingCount,
                  })
                : t('takeoff_wall.ledger_badge', { defaultValue: 'wall' })}
            </span>
          )}
          {adjustment && (
            <span
              className="ml-1 text-[9px] font-semibold text-oe-blue tabular-nums"
              data-testid="ledger-adjustment-badge"
              title={t('takeoff_viewer.adjustment_hint', {
                defaultValue:
                  'Reported quantity adjusted (slope / wastage / typical multiplier)',
              })}
            >
              {adjustment}
            </span>
          )}
        </td>
      </Fragment>
    );
    cells['subject'] = (
      <Fragment key="subject">
        <td
          className="px-1.5 py-1 text-content-primary truncate max-w-[140px]"
          title={measurement.customFields?.Subject || ''}
        >
          {onFieldChange ? (
            <EditableCell
              value={measurement.customFields?.Subject || ''}
              onCommit={(v) => onFieldChange(measurement.id, 'subject', v)}
              placeholder="Add subject…"
              testId={`ledger-subject-${measurement.id}`}
              className="truncate"
            />
          ) : (
            measurement.customFields?.Subject || '—'
          )}
        </td>
      </Fragment>
    );
    cells['label'] = (
      <Fragment key="label">
        <td
          className="px-1.5 py-1 text-content-primary truncate max-w-[140px]"
          title={measurement.annotation || ''}
        >
          {/* Label = the text on the sheet, as in FSFTM. */}
          {onFieldChange ? (
            <EditableCell
              value={measurement.annotation || ''}
              onCommit={(v) => onFieldChange(measurement.id, 'label', v)}
              placeholder="Add label…"
              testId={`ledger-label-${measurement.id}`}
              className="truncate"
            />
          ) : (
            measurement.annotation || '—'
          )}
        </td>
      </Fragment>
    );
    cells['material'] = (
      <Fragment key="material">
        <td
          className="px-1.5 py-1 text-content-primary truncate max-w-[140px]"
          title={measurement.customFields?.Material || ''}
        >
          {onFieldChange ? (
            <EditableCell
              value={measurement.customFields?.Material || ''}
              onCommit={(v) => onFieldChange(measurement.id, 'material', v)}
              placeholder="Add material…"
              testId={`ledger-material-${measurement.id}`}
              className="truncate"
            />
          ) : (
            measurement.customFields?.Material || '—'
          )}
        </td>
      </Fragment>
    );
    cells['length'] = (
      <Fragment key="length">
        <td
          className={clsx(
            'px-1.5 py-1 text-right font-mono',
            measurement.isDeduction && 'text-semantic-error',
          )}
        >
          {/* Voids display as a negative so the column reconciles with the
              net subtotal below (gross - openings). Value is shown in the
              user's measurement system (stored metric, D-TKC-016), unless the
              area popup's length unit overrides it. Counts are whole pieces,
              never "17,00" (K-14). */}
          {sheet
            ? sheet.primary.num
            : measurement.type === 'count'
            ? formatCountQuantity(disp.value)
            : lengthUnit
              ? (() => {
                  // signed is in canonical metres for linear/area types.
                  const [v] = convertLengthTo(signed, lengthUnit);
                  return formatQuantity(v);
                })()
              : formatQuantity(disp.value)}
        </td>
      </Fragment>
    );
    cells['qty'] = (
      <Fragment key="qty">
        <td className="px-1.5 py-1 text-right font-mono text-content-primary">
          {onFieldChange ? (
            <EditableCell
              value={String(measurement.multiplier ?? 1)}
              onCommit={(v) => {
                const n = parseInt(v, 10);
                if (Number.isFinite(n) && n >= 1) onFieldChange(measurement.id, 'qty', String(n));
              }}
              placeholder="1"
              testId={`ledger-qty-${measurement.id}`}
            />
          ) : (
            String(measurement.multiplier ?? 1)
          )}
        </td>
      </Fragment>
    );
    cells['area'] = (
      <Fragment key="area">
        <td className="px-1.5 py-1 text-right font-mono text-content-secondary">
          {sheet
            ? sheet.area
              ? `${sheet.area.num}${sheet.area.unit === 'ft-in' ? '' : ` ${sheet.area.unit}`}`
              : '—'
            : measurement.type === 'area' || measurement.type === 'rectangle'
            ? (() => {
                const trueArea = (measurement.value || 0) * quantityFactor(measurement);
                const [v, u] = convertAreaTo(trueArea, measurement.unit || 'm2', areaUnit);
                return `${formatQuantity(v)} ${u}`;
              })()
            : '—'}
        </td>
      </Fragment>
    );
    cells['slope'] = (
      <Fragment key="slope">
        <td className="px-1.5 py-1 text-content-secondary">
          {measurement.slopeFactor != null && measurement.slopeFactor > 1
            ? slopeDisplayText(measurement.slopeFactor, measurement.slopeText)
            : '—'}
        </td>
      </Fragment>
    );
    cells['unit'] = (
      <Fragment key="unit">
        <td className="px-1.5 py-1 text-content-secondary">
          {/* A linear row's Length is shown in the chosen length unit (mm by
              default), so the Unit column must name that unit, not the
              stored metre (OE-DELIVERY 2026-11-02-fsftm-markups-list). */}
          {sheet
            ? sheet.primary.unit
            : localizedUnitCode(
                lengthUnit && LINEAR_KINDS.has(measurement.type) ? lengthUnit : disp.unit,
                i18n.language,
              )}
        </td>
      </Fragment>
    );
    cells['page'] = (
      <Fragment key="page">
        <td className="px-1.5 py-1 text-left text-content-tertiary whitespace-nowrap">
          {shortPageLabel(pageLabels?.[measurement.page - 1], `p.${measurement.page}`)}
        </td>
      </Fragment>
    );
    cells['author'] = (
      <Fragment key="author">
        <td className="px-1.5 py-1 text-content-secondary truncate max-w-[100px]">
          {measurement.author || '—'}
        </td>
      </Fragment>
    );
    cells['date'] = (
      <Fragment key="date">
        <td className="px-1.5 py-1 text-content-tertiary whitespace-nowrap">
          {usDate(measurement.createdAt) || '—'}
        </td>
      </Fragment>
    );
    cells['group'] = (
      <Fragment key="group">
        <td className="px-1.5 py-1">
          {onFieldChange ? (
            <span className="inline-flex items-center gap-1">
              <span
                className="h-2 w-2 rounded-full shrink-0"
                style={{ backgroundColor: color }}
              />
              <EditableCell
                value={rowGroup}
                onCommit={(v) => {
                  const name = v.trim();
                  if (name && name !== rowGroup) onFieldChange(measurement.id, 'group', name);
                }}
                placeholder="Group…"
                testId={`ledger-group-${measurement.id}`}
              />
            </span>
          ) : (
            <span className="inline-flex items-center gap-1">
              <span
                className="h-2 w-2 rounded-full shrink-0"
                style={{ backgroundColor: color }}
              />
              {displayGroupName(rowGroup)}
            </span>
          )}
        </td>
      </Fragment>
    );
    cells['comments'] = (
      <Fragment key="comments">
        <td className="px-1.5 py-1 max-w-[160px] text-content-primary" title={measurement.customFields?.Comments ? undefined : 'Filled in with the value; click to type your own comment'}>
          {onCustomFieldChange ? (
            <EditableCell
              value={measurement.customFields?.Comments || commentAuto?.(measurement) || ''}
              onCommit={(v) => {
                const auto = commentAuto?.(measurement) ?? '';
                const typed = v.trim() === auto ? '' : v;
                if (typed !== (measurement.customFields?.Comments ?? '')) onCustomFieldChange(measurement.id, 'Comments', typed);
              }}
              placeholder="Comment…"
              testId={`ledger-comments-${measurement.id}`}
            />
          ) : (
            <span className={measurement.customFields?.Comments ? undefined : 'text-content-tertiary'}>{measurement.customFields?.Comments || commentAuto?.(measurement) || ''}</span>
          )}
        </td>
      </Fragment>
    );
    const flagsM = measurement as Measurement & { locked?: boolean };
    for (const k of orderedKeys) {
      if (cells[k] !== undefined) continue;
      if (k.startsWith('custom:')) {
        const col = k.slice(7);
        const ctype = customColumnTypes?.[col];
        cells[k] = (
          <td key={k} className={clsx('px-1.5 py-1 text-content-primary max-w-[140px]', ctype === 'number' && 'text-right')}>
            {onCustomFieldChange ? (
              <TypedCell type={ctype} value={measurement.customFields?.[col] ?? ''} onCommit={(v) => onCustomFieldChange(measurement.id, col, v)} testId={`ledger-custom-${measurement.id}-${col}`} />
            ) : (
              <span className="block truncate">{ctype === 'checkbox' ? (measurement.customFields?.[col] === '1' ? 'Yes' : '') : (measurement.customFields?.[col] ?? '—')}</span>
            )}
          </td>
        );
        continue;
      }
      const ex = EXTRA_COLUMNS.find((c) => c.key === k);
      const text =
        k === 'wallarea' ? (isWall && sheet?.area ? joinQty(sheet.area.num, sheet.area.unit) : '')
        : k === 'volume' ? (measurement.type === 'volume' && sheet ? joinQty(sheet.primary.num, sheet.primary.unit) : '')
        : extraValue(measurement, k, ordinal);
      if (k === 'checkmark') {
        cells[k] = (
          <td key={k} className="px-1.5 py-1" onClick={(e) => e.stopPropagation()}>
            <input
              type="checkbox"
              checked={measurement.customFields?.Checkmark === '1'}
              disabled={!onCustomFieldChange}
              onChange={(e) => onCustomFieldChange?.(measurement.id, 'Checkmark', e.target.checked ? '1' : '')}
              className="h-3.5 w-3.5 accent-oe-blue align-middle"
              data-testid={`ledger-checkmark-${measurement.id}`}
            />
          </td>
        );
      } else if (k === 'color') {
        cells[k] = (
          <td key={k} className="px-1.5 py-1 whitespace-nowrap">
            <span className="inline-flex items-center gap-1">
              <span className="h-3 w-3 shrink-0 rounded-sm border border-border" style={{ backgroundColor: measurement.color || color }} />
              <span className="text-content-tertiary">{measurement.color ?? ''}</span>
            </span>
          </td>
        );
      } else if (k === 'lock') {
        cells[k] = <td key={k} className="px-1.5 py-1 text-content-secondary">{flagsM.locked ? 'Locked' : ''}</td>;
      } else if (EXTRA_FIELD[k] && onCustomFieldChange) {
        cells[k] = (
          <td key={k} className="px-1.5 py-1 text-content-primary max-w-[140px]">
            <EditableCell value={text} onCommit={(v) => onCustomFieldChange(measurement.id, EXTRA_FIELD[k]!, v)} placeholder="—" testId={`ledger-${k}-${measurement.id}`} className="truncate" />
          </td>
        );
      } else {
        cells[k] = (
          <td key={k} className={clsx('px-1.5 py-1 whitespace-nowrap text-content-secondary', ex?.align === 'right' && 'text-right font-mono')}>
            {text || '—'}
          </td>
        );
      }
    }
    return (
      <tr
        key={measurement.id}
        // Pressing a row keeps the focus in the list (so Ctrl+A, arrows and Delete act on the list).
        onMouseDown={(e) => { if (e.shiftKey || onRowDragStart?.(e, measurement)) { e.preventDefault(); (e.currentTarget as HTMLElement).focus({ preventScroll: true }); } }}
        onClick={(e) => (onRowClickEvent ? onRowClickEvent(e, measurement) : onRowClick?.(measurement))}
        onContextMenu={onRowContextMenu ? (e) => { e.preventDefault(); onRowContextMenu(e, measurement); } : undefined}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onRowClick?.(measurement);
          }
        }}
        tabIndex={sizer ? -1 : 0}
        role="row"
        aria-selected={selected}
        className={clsx(
          'border-b border-border-light cursor-pointer transition-colors',
          'focus:outline-none focus-visible:ring-2 focus-visible:ring-oe-blue/40 focus-visible:ring-inset',
          // Selected rows: one solid highlight across the row, as in a
          // spreadsheet / markups list (every selected row the same).
          selected
            ? 'bg-[#1f5f99] text-white hover:bg-[#1f5f99] [&_*]:!text-white'
            : 'hover:bg-surface-secondary/60',
        )}
        data-testid={sizer ? undefined : 'ledger-row'}
        data-measurement-id={sizer ? undefined : measurement.id}
        data-selected={selected}
      >
        {onToggleSelect && (
          <td className="px-1 py-1 text-center" onClick={(e) => e.stopPropagation()}>
            <input
              type="checkbox"
              checked={Boolean(selectedIds?.has(measurement.id))}
              onChange={() => onToggleSelect(measurement.id)}
              aria-label={`Select measurement ${ordinal}`}
              data-testid={`ledger-select-${measurement.id}`}
              className="h-3.5 w-3.5 accent-oe-blue align-middle"
            />
          </td>
        )}
        {orderedKeys.map((k) => cells[k] ?? null)}
        {hasRowActions && (
          <td className="px-1 py-1 text-end">
            {isLinkable(measurement) && (
              <span className="inline-flex items-center justify-end gap-0.5">
                {onAddToBoq && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onAddToBoq(measurement);
                    }}
                    className={clsx(
                      'p-0.5 rounded transition-colors',
                      measurement.linkedPositionId
                        ? 'text-emerald-600 dark:text-emerald-400 hover:bg-emerald-100 dark:hover:bg-emerald-900/30'
                        : 'text-content-tertiary hover:text-oe-blue hover:bg-oe-blue/10',
                    )}
                    aria-label={t('takeoff_viewer.ledger_add_to_boq', {
                      defaultValue: 'Add to BOQ',
                    })}
                    title={
                      measurement.linkedPositionId
                        ? t('takeoff_viewer.ledger_relink_to_boq', {
                            // "ordinal" is a reserved i18next option
                            // (ordinal plurals) - use posOrdinal.
                            defaultValue:
                              'Linked to {{posOrdinal}} - re-link or unlink',
                            posOrdinal: measurement.linkedPositionOrdinal ?? '',
                          })
                        : t('takeoff_viewer.ledger_add_to_boq_hint', {
                            defaultValue:
                              "Send this measurement's quantity to a BOQ position",
                          })
                    }
                    data-testid="ledger-add-to-boq"
                  >
                    <Link2 size={11} />
                  </button>
                )}
                {onCreateRfi && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onCreateRfi(measurement);
                    }}
                    className="p-0.5 rounded text-content-tertiary hover:text-oe-blue hover:bg-oe-blue/10 transition-colors"
                    aria-label={t('takeoff_crosslink.create_rfi', {
                      defaultValue: 'Create RFI',
                    })}
                    title={t('takeoff_crosslink.create_rfi_hint', {
                      defaultValue: 'Raise an RFI tied to this measurement',
                    })}
                    data-testid="ledger-create-rfi"
                  >
                    <HelpCircle size={11} />
                  </button>
                )}
              </span>
            )}
          </td>
        )}
      </tr>
    );
  })}
  {spaceAfter ? <tr aria-hidden="true" style={{ height: spaceAfter }}><td colSpan={spanCols} className="p-0" /></tr> : null}
  {subtotal && Object.keys(subtotal.totals).length > 0 && (
    <>
      {Object.entries(subtotal.totals).map(([unit, total], ui, all) => {
        const disp = convertQuantity(total, unit, measurementSystem);
        const qtySum = qtyTotal ?? groupRows.reduce((n, r) => n + (r.measurement.multiplier ?? 1), 0);
        const isCount = subtotal.countOnly[unit] === true;
        return (
        <tr
          key={`${group}-subtotal-${unit}`}
          className={clsx('bg-surface-secondary/40 italic', ui === all.length - 1 ? 'border-b-2 border-content-tertiary/60' : 'border-b border-border-light')}
          data-testid="ledger-subtotal"
          data-group={group}
          data-unit={disp.unit}
        >
          {onToggleSelect && <td />}
          {orderedKeys.map((k, i) => {
            const valueText = isCount ? formatCountQuantity(disp.value) : formatQuantity(disp.value);
            const unitText = localizedUnitCode(disp.unit, i18n.language);
            const subText = t('takeoff_viewer.subtotal', { defaultValue: 'subtotal' });
            const groupText = `${displayGroupName(group)} · ${subtotal.count}`;
            const anchored = orderedKeys.some((x) => x === 'type' || x === 'subject' || x === 'length' || x === 'unit');
            return (
              <td
                key={k}
                className={clsx(
                  'px-1.5 py-1',
                  k === 'type' && 'text-content-tertiary',
                  k === 'subject' && 'text-content-secondary',
                  k === 'length' && 'text-right font-semibold text-content-primary',
                  k === 'qty' && 'text-right font-semibold text-content-primary',
                  k === 'unit' && 'text-content-secondary',
                  !anchored && i === 0 && 'whitespace-nowrap text-content-secondary',
                )}
              >
                {k === 'type' ? subText
                  : k === 'subject' ? (orderedKeys.includes('type') || orderedKeys.includes('length') ? groupText : `${subText} · ${groupText} · ${valueText} ${unitText}`)
                  : k === 'length' ? valueText
                  : k === 'qty' ? (ui === 0 ? String(qtySum) : '')
                  : k === 'unit' ? unitText
                  : !anchored && i === 0 ? `${subText} · ${groupText} · ${valueText} ${unitText}`
                  : ''}
              </td>
            );
          })}
          {hasRowActions && <td />}
        </tr>
        );
      })}
    </>
  )}
</>
  );
}

/** Memoised: the viewer re-renders on every mouse move while a markup is drawn, and with
 *  hundreds of markups redrawing every row of the list each time froze the page. The list
 *  now redraws only when its own data or settings change. */
export const MeasurementLedger = memo(MeasurementLedgerBase);

export default MeasurementLedger;
