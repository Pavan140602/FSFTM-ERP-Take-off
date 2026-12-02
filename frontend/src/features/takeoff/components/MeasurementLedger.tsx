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

import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  FileSpreadsheet,
  Filter,
  HelpCircle,
  Link2,
  Plus,
  Search,
  X,
} from 'lucide-react';
import type { Measurement } from '../lib/takeoff-types';
import {
  emptyFilter,
  filterMeasurements,
  groupSubtotals,
  sortMeasurements,
  typeGrandTotals,
  uniqueFilterOptions,
  withOrdinals,
  type GroupSubtotal,
  type LedgerFilter,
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
  /** Extra controls beside the title (e.g. This sheet / All sheets). */
  headerExtra?: React.ReactNode;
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
  /** Add a user-defined column. */
  onAddCustomColumn?: (name: string) => void;
  /** Delete a user-defined column (and its cell values). */
  onDeleteCustomColumn?: (name: string) => void;
  /** A custom-column cell was edited. */
  onCustomFieldChange?: (id: string, column: string, value: string) => void;
  /** A predefined editable field was edited. */
  onFieldChange?: (id: string, field: 'annotation' | 'group' | 'qty' | 'label' | 'material' | 'subject', value: string) => void;
  /** FSFTM-style column visibility. Keys of hidden built-in columns. */
  hiddenColumns?: ReadonlySet<string>;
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

const GROUP_BY_KEY = 'oe.ledger.groupBy';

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

export function MeasurementLedger({
  measurements,
  title,
  bare = false,
  measurementSystem: measurementSystemProp,
  groupColorMap,
  onRowClick,
  onRowContextMenu,
  headerExtra,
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
  exportAllMeasurements,
  onAddCustomColumn,
  onDeleteCustomColumn,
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
  const handleRowClickEvent = (e: React.MouseEvent, m: Measurement) => {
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
  /** Check if a built-in column key is visible. */
  const isColVisible = (key: string): boolean => !hiddenColumns?.has(key);
  // Display the canonical-metric quantities in the user's preferred system.
  // Storage stays metric (D-TKC-016); this only converts at the view +
  // CSV-export boundary, matching how QuantityDisplay reads the preference.
  const preferredSystem = usePreferencesStore((s) => s.measurementSystem);
  const measurementSystem = measurementSystemProp ?? preferredSystem;
  const [sortCol, setSortCol] = useState<LedgerSortColumn>('ordinal');
  const [sortDir, setSortDir] = useState<SortDirection>('asc');
  const [filter, setFilter] = useState<LedgerFilter>(emptyFilter());
  const [showFilters, setShowFilters] = useState(false);
  /** New custom-column name draft (null = the add-column input is hidden). */
  const [newColumnDraft, setNewColumnDraft] = useState<string | null>(null);
  /** Text filter: rows whose chosen column (or any column) contains it. */
  const [textFilter, setTextFilter] = useState('');
  const [textFilterCol, setTextFilterCol] = useState<string>('all');
  /** CSV export: the column picker (null = closed) and its ticked columns. */
  const [csvCols, setCsvCols] = useState<Set<string> | null>(null);
  /** CSV export rows: every markup of the drawing, or just the rows listed. */
  const [csvAllRows, setCsvAllRows] = useState(true);
  /** Group the list by a column ('none' = one flat list). Remembered. */
  const [groupBy, setGroupByState] = useState<string>(() => {
    try {
      return localStorage.getItem(GROUP_BY_KEY) || 'group';
    } catch {
      return 'group';
    }
  });
  const setGroupBy = (v: string) => {
    setGroupByState(v);
    setCollapsedGroups(new Set());
    try {
      localStorage.setItem(GROUP_BY_KEY, v);
    } catch {
      /* private window */
    }
  };
  /** Groups folded shut (by their name). */
  const [collapsedGroups, setCollapsedGroups] = useState<ReadonlySet<string>>(new Set());

  /** Every column shown at the bottom, in order: built-in ones not hidden,
   *  then the user's own columns. */
  const listColumns = useMemo(
    () => [
      ...COLUMNS.filter((c) => !hiddenColumns?.has(c.key)).map((c) => ({ key: c.key as string, label: t(c.i18nKey, { defaultValue: c.fallback }) })),
      ...customColumns.map((name) => ({ key: `custom:${name}`, label: name })),
    ],
    [hiddenColumns, customColumns, t],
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
        return { length: a.num, unit: a.unit, area: `${a.num} ${a.unit}` };
      }
      if (m.type === 'volume') {
        const v = fmt('volume', signed);
        return { length: v.num, unit: v.unit, area: '' };
      }
      if (isWallMeasurement(m)) {
        const l = fmt('length', m.value || 0);
        const a = fmt('area', signed);
        return { length: l.num, unit: l.unit, area: `${a.num} ${a.unit}` };
      }
      const l = fmt('length', signed);
      return { length: l.num, unit: l.unit, area: '' };
    }
    if (m.type === 'count') return { length: formatCountQuantity(disp.value), unit: disp.unit, area: '' };
    return { length: formatQuantity(disp.value), unit: disp.unit, area: '' };
  };

  /** The Comments cell: the user's comment, else the measured value. */
  const commentAuto = (m: Measurement): string => {
    if (ANNOTATION_KINDS.has(m.type)) return '';
    const q = quantityCells(m);
    return `${q.length} ${q.unit}`.trim();
  };
  const commentText = (m: Measurement): string => m.customFields?.Comments || commentAuto(m);

  /** The text of one cell, as listed (used by the text filter and the CSV). */
  const cellText = (m: Measurement, key: string, ordinal?: number): string => {
    if (key.startsWith('custom:')) return m.customFields?.[key.slice(7)] ?? '';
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
      case 'date': return m.createdAt ? new Date(m.createdAt).toLocaleDateString() : '';
      case 'group': return displayGroupName(m.group || 'General');
      case 'comments': return commentText(m);
      default: return '';
    }
  };

  const options = useMemo(() => uniqueFilterOptions(measurements), [measurements]);

  const filtered = useMemo(() => {
    const base = filterMeasurements(measurements, filter);
    const q = textFilter.trim().toLowerCase();
    if (!q) return base;
    const keys = textFilterCol === 'all' ? listColumns.map((c) => c.key).filter((k) => k !== 'ordinal') : [textFilterCol];
    return base.filter((m) => keys.some((k) => cellText(m, k).toLowerCase().includes(q)));
    // cellText reads the props it formats with; the list re-renders with them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [measurements, filter, textFilter, textFilterCol, listColumns, pageLabels, formatQuantityCell, measurementSystem]);

  const sorted = useMemo(
() => sortMeasurements(filtered, sortCol, sortDir),
[filtered, sortCol, sortDir],
  );

  const rows = useMemo(() => withOrdinals(sorted), [sorted]);
  const footers = useMemo(() => typeGrandTotals(sorted), [sorted]);

  /** Rows the bulk "Add all to BOQ" action applies to (respects the
   *  active filters so "add all" means "add everything I'm looking at"). */
  const linkableRows = useMemo(() => sorted.filter(isLinkable), [sorted]);
  const hasActionColumn = Boolean(onAddToBoq) || Boolean(onCreateRfi);
  const columnCount =
COLUMNS.length + customColumns.length + (hasActionColumn ? 1 : 0) + (multiSelect ? 1 : 0);
  /** Select-all checkbox state over the currently filtered rows. */
  const allFilteredSelected =
multiSelect && rows.length > 0 && rows.every((r) => selectedIds?.has(r.measurement.id));

  // Build a grouped structure so we can slot subtotal rows between groups.
  const groupKeyOf = (m: Measurement): string => {
    if (groupBy === 'none') return '';
    if (groupBy === 'group') return m.group || 'General';
    if (groupBy === 'type') return m.type;
    return cellText(m, groupBy).trim() || '(blank)';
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
  }, [rows, groupBy, pageLabels, formatQuantityCell, measurementSystem]);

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
  const groupByLabel = groupBy === 'none' ? '' : groupBy === 'group' ? 'Group' : (listColumns.find((c) => c.key === groupBy)?.label ?? COLUMNS.find((c) => c.key === groupBy)?.fallback ?? groupBy);

  /* ── Scroll the selected row into view + brief flash ──────────────────
   * Triggered when ``selectedMeasurementId`` changes from outside (e.g.
   * the /markups deep-link or programmatic selection from the viewer
   * canvas). The flash class is removed after the CSS animation has had
   * time to play so a subsequent re-select on the same row re-runs it. */
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
if (!selectedMeasurementId) return;
const container = scrollContainerRef.current;
if (!container) return;
const row = container.querySelector<HTMLTableRowElement>(
  `tr[data-measurement-id="${CSS.escape(selectedMeasurementId)}"]`,
);
if (!row) return;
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
}
  };

  const toggleInSet = <T,>(set: Set<T>, value: T): Set<T> => {
const next = new Set(set);
if (next.has(value)) next.delete(value);
else next.add(value);
return next;
  };

  const clearFilters = () => {
    setFilter({ groups: new Set(), types: new Set(), pages: new Set() });
    setTextFilter('');
  };

  const hasFilters =
filter.groups.size > 0 || filter.types.size > 0 || filter.pages.size > 0 || textFilter.trim() !== '';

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
    const outRows = csvAllRows && exportAllMeasurements ? withOrdinals(sortMeasurements(exportAllMeasurements, sortCol, sortDir)) : rows;
    outRows.forEach(({ ordinal, measurement }) => {
      lines.push(cols.map((c) => esc(cellText(measurement, c.key, ordinal))).join(','));
    });
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    if (toExcel) {
      void openInExcel(blob, `takeoff-markups-${new Date().toISOString().slice(0, 10)}.csv`);
      return;
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `takeoff-markups-${new Date().toISOString().slice(0, 10)}.csv`;
    noteDownload(link.download, blob);
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
<div
  className={bare ? '' : 'rounded-md border border-border/80 bg-surface-primary/80 backdrop-blur-sm p-3 shadow-sm'}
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
      {/* Filter by any column (Label, Subject, ...), user request 2026-12-01. */}
      <div className="flex h-6 items-center rounded border border-border bg-surface-primary focus-within:border-oe-blue" data-testid="ledger-text-filter">
        <Search size={11} className="ml-1.5 shrink-0 text-content-tertiary" aria-hidden="true" />
        <input
          value={textFilter}
          onChange={(e) => setTextFilter(e.target.value)}
          placeholder="Filter markups..."
          className="w-28 bg-transparent px-1.5 text-[11px] text-content-primary placeholder:text-content-tertiary focus:outline-none"
          data-testid="ledger-text-filter-input"
        />
        {textFilter && (
          <button type="button" onClick={() => setTextFilter('')} className="px-1 text-content-tertiary hover:text-content-primary" aria-label="Clear the text filter">
            <X size={10} />
          </button>
        )}
        <select
          value={textFilterCol}
          onChange={(e) => setTextFilterCol(e.target.value)}
          className="h-full max-w-[96px] border-l border-border bg-transparent px-1 text-[11px] text-content-secondary focus:outline-none"
          title="Column to filter on"
          data-testid="ledger-text-filter-column"
        >
          <option value="all">All columns</option>
          {listColumns.filter((c) => c.key !== 'ordinal').map((c) => (
            <option key={c.key} value={c.key}>{c.label}</option>
          ))}
        </select>
      </div>
      <label className="flex h-6 items-center gap-1 rounded border border-border bg-surface-primary px-1 text-[11px] text-content-secondary" title="Group the list by a column; click a group's heading to fold it">
        Group by
        <select
          value={groupBy}
          onChange={(e) => setGroupBy(e.target.value)}
          className="h-full max-w-[110px] bg-transparent text-[11px] text-content-primary focus:outline-none"
          data-testid="ledger-group-by"
        >
          <option value="none">None</option>
          <option value="group">Group</option>
          {COLUMNS.filter((c) => c.key !== 'ordinal' && c.key !== 'group').map((c) => (
            <option key={c.key} value={c.key}>{t(c.i18nKey, { defaultValue: c.fallback })}</option>
          ))}
          {customColumns.map((name) => (
            <option key={`custom:${name}`} value={`custom:${name}`}>{name}</option>
          ))}
        </select>
      </label>
      <button
        type="button"
        onClick={() => setShowFilters((v) => !v)}
        className={clsx(
          'flex h-6 items-center gap-1 rounded border px-2 text-[11px] transition-colors',
          showFilters || hasFilters
            ? 'border-oe-blue/40 bg-oe-blue/10 text-oe-blue'
            : 'border-border text-content-secondary hover:bg-surface-secondary hover:text-content-primary',
        )}
        aria-pressed={showFilters}
        data-testid="ledger-filter-toggle"
      >
        <Filter size={10} />
        {t('takeoff_viewer.filters', { defaultValue: 'Filters' })}
        {hasFilters && (
          <span className="ml-0.5 h-1.5 w-1.5 rounded-full bg-oe-blue" />
        )}
      </button>
      {onAddCustomColumn && (
        newColumnDraft === null ? (
          <button
            type="button"
            onClick={() => setNewColumnDraft('')}
            className="flex h-6 items-center gap-1 rounded border px-2 text-[11px] transition-colors border-border text-content-secondary hover:bg-surface-secondary hover:text-content-primary"
            title={t('takeoff_viewer.ledger_add_column_hint', {
              defaultValue: 'Add your own column to the ledger',
            })}
            data-testid="ledger-add-column"
          >
            <Plus size={10} />
            {t('takeoff_viewer.ledger_add_column', { defaultValue: 'Column' })}
          </button>
        ) : (
          <input
            autoFocus
            value={newColumnDraft}
            onChange={(e) => setNewColumnDraft(e.target.value)}
            onBlur={() => setNewColumnDraft(null)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                // Several columns at once: "Cost code, Phase, Notes".
                const names = [...new Set(newColumnDraft.split(',').map((x) => x.trim()).filter(Boolean))];
                for (const name of names) if (!customColumns.includes(name)) onAddCustomColumn(name);
                setNewColumnDraft(null);
              } else if (e.key === 'Escape') {
                setNewColumnDraft(null);
              }
            }}
            placeholder={t('takeoff_viewer.ledger_column_names', {
              defaultValue: 'Names, comma separated…',
            })}
            data-testid="ledger-add-column-input"
            className="w-40 rounded-sm border border-oe-blue bg-surface-elevated px-1.5 py-1 text-[10px] text-content-primary focus:outline-none"
          />
        )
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

  {showFilters && (
    <div
      className="mb-2 rounded border border-border-light bg-surface-secondary/50 p-2 space-y-1.5"
      data-testid="ledger-filters"
    >
      <FilterChipGroup
        label={t('takeoff_viewer.filter_groups', { defaultValue: 'Groups' })}
        options={options.groups}
        active={filter.groups}
        onToggle={(v) =>
          setFilter((f) => ({ ...f, groups: toggleInSet(f.groups, v) }))
        }
        renderLabel={(g) => g}
        dataTestId="filter-group"
      />
      <FilterChipGroup
        label={t('takeoff_viewer.filter_types', { defaultValue: 'Types' })}
        options={options.types}
        active={filter.types}
        onToggle={(v) =>
          setFilter((f) => ({ ...f, types: toggleInSet(f.types, v) }))
        }
        renderLabel={(tp) => tp}
        dataTestId="filter-type"
      />
      <FilterChipGroup
        label={t('takeoff_viewer.filter_pages', { defaultValue: 'Pages' })}
        options={options.pages}
        active={filter.pages}
        onToggle={(v) =>
          setFilter((f) => ({ ...f, pages: toggleInSet(f.pages, v) }))
        }
        renderLabel={(p) => `p${p}`}
        dataTestId="filter-page"
      />
      {hasFilters && (
        <button
          type="button"
          onClick={clearFilters}
          className="flex items-center gap-1 text-[10px] text-content-tertiary hover:text-content-primary transition-colors"
        >
          <X size={9} />
          {t('takeoff_viewer.clear_filters', { defaultValue: 'Clear filters' })}
        </button>
      )}
    </div>
  )}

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
              All markups in the drawing ({exportAllMeasurements.length})
            </label>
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
    <div ref={scrollContainerRef} className="max-h-[500px] overflow-auto" onKeyDown={onListKeyDown}>
      <table
        className="w-full text-[11px] tabular-nums"
        data-testid="ledger-table"
      >
        <thead className="sticky top-0 bg-surface-primary/95 backdrop-blur-sm z-10">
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
            {COLUMNS.map((col) => {
              const isActive = sortCol === col.key;
              const Arrow =
                isActive && sortDir === 'asc'
                  ? ArrowUp
                  : isActive && sortDir === 'desc'
                    ? ArrowDown
                    : ArrowUpDown;
              const label = t(col.i18nKey, { defaultValue: col.fallback });
              return (
                <th
                  key={col.key}
                  onClick={() => toggleSort(col.key)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      toggleSort(col.key);
                    }
                  }}
                  tabIndex={0}
                  role="columnheader"
                  scope="col"
                  aria-sort={
                    isActive
                      ? sortDir === 'asc'
                        ? 'ascending'
                        : 'descending'
                      : 'none'
                  }
                  className={clsx(
                    'px-1.5 py-1 font-semibold text-content-secondary cursor-pointer select-none hover:bg-surface-secondary transition-colors',
                    'focus:outline-none focus-visible:ring-2 focus-visible:ring-oe-blue/40 focus-visible:ring-inset',
                    col.align === 'right' ? 'text-right' : 'text-left',
                  )}
                  data-testid={`ledger-header-${col.key}`}
                  data-sort={isActive ? sortDir : undefined}
                  style={isColVisible(col.key) ? undefined : { display: 'none' }}
                >
                  <span className="inline-flex items-center gap-0.5">
                    {label}
                    <Arrow
                      size={9}
                      aria-hidden
                      className={clsx(
                        'shrink-0',
                        isActive ? 'text-oe-blue' : 'text-content-quaternary',
                      )}
                    />
                  </span>
                </th>
              );
            })}
            {customColumns.map((col) => {
              const isActive = sortCol === col;
              const SortIcon =
                isActive && sortDir === 'asc'
                  ? ArrowUp
                  : isActive && sortDir === 'desc'
                    ? ArrowDown
                    : ArrowUpDown;
              return (
                <th
                  key={`custom-${col}`}
                  scope="col"
                  onClick={() => toggleSort(col)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      toggleSort(col);
                    }
                  }}
                  tabIndex={0}
                  className="px-1.5 py-1 font-semibold text-content-secondary text-left cursor-pointer select-none"
                  data-testid={`ledger-header-custom-${col}`}
                >
                  <span className="inline-flex items-center gap-0.5">
                    {col}
                    <SortIcon
                      size={9}
                      className={clsx(
                        'shrink-0',
                        isActive ? 'text-oe-blue' : 'text-content-quaternary',
                      )}
                    />
                    {onDeleteCustomColumn && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteCustomColumn(col);
                        }}
                        title={t('takeoff_viewer.ledger_delete_column', {
                          defaultValue: 'Delete column',
                        })}
                        aria-label={t('takeoff_viewer.ledger_delete_column_named', {
                          defaultValue: 'Delete column {{name}}',
                          name: col,
                        })}
                        data-testid={`ledger-delete-column-${col}`}
                        className="rounded-sm p-0.5 text-content-quaternary opacity-60 transition-all hover:bg-red-100 hover:text-red-600 hover:opacity-100"
                      >
                        <X size={9} />
                      </button>
                    )}
                  </span>
                </th>
              );
            })}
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
          {rowsByGroup.map(([group, groupRows]) => {
            const color = groupColorMap[group] ?? '#3B82F6';
            const sub = subtotalByGroup.get(group);
            const folded = collapsedGroups.has(group);
            const showHead = groupBy !== 'none' && groupBy !== 'group';
            const shownName = groupBy === 'group' ? displayGroupName(group) : group;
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
                group={groupBy === 'none' ? 'All' : group}
                groupRows={folded ? [] : groupRows}
                color={color}
                colorOf={(g) => groupColorMap[g] ?? '#3B82F6'}
                commentAuto={commentAuto}
                subtotal={showTotals && groupBy !== 'none' ? sub : undefined}
                selectedId={selectedMeasurementId ?? null}
                selectedIds={selectedIds}
                onToggleSelect={checkboxes ? onToggleSelect : undefined}
                onRowClick={onRowClick}
                onRowClickEvent={handleRowClickEvent}
                onRowContextMenu={onRowContextMenu}
                onAddToBoq={onAddToBoq}
                onCreateRfi={onCreateRfi}
                measurementSystem={measurementSystem}
                customColumns={customColumns}
                onCustomFieldChange={onCustomFieldChange}
                onFieldChange={onFieldChange}
                hiddenColumns={hiddenColumns}
                pageLabels={pageLabels}
                areaUnit={areaUnit}
                lengthUnit={lengthUnit}
                formatQuantityCell={formatQuantityCell}
              />
              </Fragment>
            );
          })}
        </tbody>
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
                <td className="px-1.5 py-1 text-right text-content-tertiary" />
                <td className="px-1.5 py-1 font-semibold text-content-primary capitalize">
                  {t('takeoff_viewer.total_of_type', {
                    defaultValue: 'Total {{type}}',
                    type: gt.type,
                  })}
                </td>
                <td className="px-1.5 py-1 text-content-tertiary">
                  {gt.count} {t('takeoff_viewer.items', { defaultValue: 'items' })}
                </td>
                <td className="px-1.5 py-1" />
                <td className="px-1.5 py-1 text-right font-semibold text-content-primary">
                  {/* Count totals are whole pieces (K-14). */}
                  {gt.type === 'count'
                    ? formatCountQuantity(disp.value)
                    : formatQuantity(disp.value)}
                </td>
                <td className="px-1.5 py-1 text-content-secondary">
                  {localizedUnitCode(disp.unit, i18n.language)}
                </td>
                <td className="px-1.5 py-1" />
                <td className="px-1.5 py-1" />
                {customColumns.map((col) => (
                  <td key={`custom-total-${col}`} className="px-1.5 py-1" />
                ))}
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
  onRowContextMenu,
  onAddToBoq,
  onCreateRfi,
  measurementSystem,
  customColumns,
  onCustomFieldChange,
  onFieldChange,
  hiddenColumns,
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
  selectedId: string | null;
  selectedIds?: ReadonlySet<string>;
  onToggleSelect?: (id: string) => void;
  onRowClick?: (m: Measurement) => void;
  /** Row click with its keys: Ctrl / Cmd toggles, Shift selects a run
   *  (OE-DELIVERY 2026-11-07-multi-select). */
  onRowClickEvent?: (e: React.MouseEvent, m: Measurement) => void;
  onRowContextMenu?: (e: React.MouseEvent, m: Measurement) => void;
  onAddToBoq?: (m: Measurement) => void;
  onCreateRfi?: (m: Measurement) => void;
  measurementSystem: import('@/stores/usePreferencesStore').MeasurementSystem;
  customColumns: string[];
  onCustomFieldChange?: (id: string, column: string, value: string) => void;
  onFieldChange?: (id: string, field: 'annotation' | 'group' | 'qty' | 'label' | 'material' | 'subject', value: string) => void;
  hiddenColumns?: ReadonlySet<string>;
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
  /** Check if a built-in column key is visible. */
  const isColVisible = (key: string): boolean => !hiddenColumns?.has(key);
  return (
<>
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
    return (
      <tr
        key={measurement.id}
        onMouseDown={(e) => { if (e.shiftKey) e.preventDefault(); }}
        onClick={(e) => (onRowClickEvent ? onRowClickEvent(e, measurement) : onRowClick?.(measurement))}
        onContextMenu={onRowContextMenu ? (e) => { e.preventDefault(); onRowContextMenu(e, measurement); } : undefined}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onRowClick?.(measurement);
          }
        }}
        tabIndex={0}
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
        data-testid="ledger-row"
        data-measurement-id={measurement.id}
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
        {isColVisible('ordinal') && (
        <td className="px-1.5 py-1 text-right text-content-tertiary font-mono">
          {ordinal}
        </td>
        )}
        {isColVisible('type') && (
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
        )}
        {isColVisible('subject') && (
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
        )}
        {isColVisible('label') && (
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
        )}
        {isColVisible('material') && (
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
        )}
        {isColVisible('length') && (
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
        )}
        {isColVisible('qty') && (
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
        )}
        {isColVisible('area') && (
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
        )}
        {isColVisible('slope') && (
        <td className="px-1.5 py-1 text-content-secondary">
          {measurement.slopeFactor != null && measurement.slopeFactor > 1
            ? slopeDisplayText(measurement.slopeFactor, measurement.slopeText)
            : '—'}
        </td>
        )}
        {isColVisible('unit') && (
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
        )}
        {isColVisible('page') && (
        <td className="px-1.5 py-1 text-left text-content-tertiary whitespace-nowrap">
          {shortPageLabel(pageLabels?.[measurement.page - 1], `p.${measurement.page}`)}
        </td>
        )}
        {isColVisible('author') && (
        <td className="px-1.5 py-1 text-content-secondary truncate max-w-[100px]">
          {measurement.author || '—'}
        </td>
        )}
        {isColVisible('date') && (
        <td className="px-1.5 py-1 text-content-tertiary whitespace-nowrap">
          {measurement.createdAt
            ? new Date(measurement.createdAt).toLocaleDateString()
            : '—'}
        </td>
        )}
        {isColVisible('group') && (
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
        )}
        {isColVisible('comments') && (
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
        )}
        {customColumns.map((col) => (
          <td key={`custom-${col}`} className="px-1.5 py-1 text-content-primary max-w-[120px]">
            {onCustomFieldChange ? (
              <EditableCell
                value={measurement.customFields?.[col] ?? ''}
                onCommit={(v) => onCustomFieldChange(measurement.id, col, v)}
                placeholder="—"
                testId={`ledger-custom-${measurement.id}-${col}`}
                className="truncate"
              />
            ) : (
              <span className="truncate block">{measurement.customFields?.[col] ?? '—'}</span>
            )}
          </td>
        ))}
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
  {subtotal && Object.keys(subtotal.totals).length > 0 && (
    <>
      {Object.entries(subtotal.totals).map(([unit, total]) => {
        const disp = convertQuantity(total, unit, measurementSystem);
        const isCount = subtotal.countOnly[unit] === true;
        return (
        <tr
          key={`${group}-subtotal-${unit}`}
          className="bg-surface-secondary/40 border-b border-border-light italic"
          data-testid="ledger-subtotal"
          data-group={group}
          data-unit={disp.unit}
        >
          {onToggleSelect && <td />}
          <td />
          <td className="px-1.5 py-1 text-content-tertiary">
            {t('takeoff_viewer.subtotal', { defaultValue: 'subtotal' })}
          </td>
          <td className="px-1.5 py-1 text-content-secondary">
            {displayGroupName(group)} · {subtotal.count}
          </td>
          <td />
          <td className="px-1.5 py-1 text-right font-semibold text-content-primary">
            {isCount ? formatCountQuantity(disp.value) : formatQuantity(disp.value)}
          </td>
          <td className="px-1.5 py-1 text-content-secondary">
            {localizedUnitCode(disp.unit, i18n.language)}
          </td>
          <td />
          <td />
          {customColumns.map((col) => (
            <td key={`custom-subtotal-${col}`} />
          ))}
          {hasRowActions && <td />}
        </tr>
        );
      })}
    </>
  )}
</>
  );
}

function FilterChipGroup<T extends string | number>({
  label,
  options,
  active,
  onToggle,
  renderLabel,
  dataTestId,
}: {
  label: string;
  options: T[];
  active: Set<T>;
  onToggle: (value: T) => void;
  renderLabel: (value: T) => string;
  dataTestId: string;
}) {
  if (options.length === 0) return null;
  return (
<div>
  <p className="text-[9px] font-bold uppercase tracking-wider text-content-tertiary mb-0.5">
    {label}
  </p>
  <div className="flex flex-wrap gap-1">
    {options.map((opt) => {
      const on = active.has(opt);
      return (
        <button
          key={String(opt)}
          type="button"
          onClick={() => onToggle(opt)}
          className={clsx(
            'px-1.5 py-0.5 rounded-full text-[10px] border transition-colors',
            on
              ? 'bg-oe-blue/15 text-oe-blue border-oe-blue/30'
              : 'bg-surface-primary text-content-secondary border-border hover:border-oe-blue/40',
          )}
          data-testid={dataTestId}
          data-value={String(opt)}
          data-active={on}
        >
          {renderLabel(opt)}
        </button>
      );
    })}
  </div>
</div>
  );
}

export default MeasurementLedger;
