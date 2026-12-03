/**
 * Columns of the Markups list (bottom ledger): which exist, in what order
 * they are offered, which show by default, and the kinds a user's own column
 * can have.
 */

/** Columns that exist only in the Markups list (the built-in ones are in the ledger itself). */
export const EXTRA_COLUMNS: { key: string; fallback: string; align: 'left' | 'right' }[] = [
  { key: 'pageindex', fallback: 'Page Index', align: 'right' },
  { key: 'lock', fallback: 'Lock', align: 'left' },
  { key: 'checkmark', fallback: 'Checkmark', align: 'left' },
  { key: 'created', fallback: 'Creation Date', align: 'left' },
  { key: 'x', fallback: 'X', align: 'right' },
  { key: 'y', fallback: 'Y', align: 'right' },
  { key: 'docw', fallback: 'Document Width', align: 'right' },
  { key: 'doch', fallback: 'Document Height', align: 'right' },
  { key: 'wallarea', fallback: 'Wall Area', align: 'right' },
  { key: 'volume', fallback: 'Volume', align: 'right' },
  { key: 'count', fallback: 'Quantity', align: 'right' },
  { key: 'measurement', fallback: 'Measurement', align: 'left' },
  { key: 'sequence', fallback: 'Sequence', align: 'right' },
  { key: 'capture', fallback: 'Capture', align: 'left' },
  { key: 'depth', fallback: 'Depth', align: 'right' },
  { key: 'status', fallback: 'Status', align: 'left' },
  { key: 'color', fallback: 'Color', align: 'left' },
  { key: 'legend', fallback: 'Legend', align: 'left' },
  { key: 'height', fallback: 'Height', align: 'right' },
  { key: 'width', fallback: 'Width', align: 'right' },
  { key: 'risedrop', fallback: 'Rise/Drop', align: 'left' },
  { key: 'space', fallback: 'Space', align: 'left' },
  { key: 'view3d', fallback: '3D View', align: 'left' },
  { key: 'gocanvas', fallback: 'GoCanvas Status', align: 'left' },
];

/** The order columns are offered in the picker (and shown in by default). */
export const PICKER_ORDER: string[] = [
  'subject', 'page', 'comments', 'pageindex', 'lock', 'checkmark', 'author', 'date', 'created',
  'x', 'y', 'docw', 'doch', 'length', 'area', 'wallarea', 'volume', 'count', 'measurement', 'label',
  'sequence', 'capture', 'depth', 'status', 'color', 'group', 'legend', 'height', 'width', 'risedrop',
  'slope', 'space', 'unit', 'view3d', 'gocanvas',
];

/** Also available, after the list above. */
export const OTHER_KEYS: string[] = ['ordinal', 'type', 'material', 'qty'];

/** Showing until the user picks otherwise. */
export const DEFAULT_VISIBLE: ReadonlySet<string> = new Set([
  'subject', 'page', 'comments', 'author', 'date', 'count', 'label', 'status', 'color', 'group', 'legend', 'space', 'gocanvas',
]);

/** Every built-in column key, in picker order. */
export const ALL_BUILTIN_KEYS: string[] = [...PICKER_ORDER, ...OTHER_KEYS];

/** The hidden set that gives the default view. */
export function defaultHiddenColumns(): Set<string> {
  return new Set(ALL_BUILTIN_KEYS.filter((k) => !DEFAULT_VISIBLE.has(k)));
}

/** What a column of the user's own holds. */
export const COLUMN_TYPES = [
  { id: 'text', label: 'Text' },
  { id: 'number', label: 'Number' },
  { id: 'date', label: 'Date' },
  { id: 'checkbox', label: 'Check box (yes / no)' },
] as const;
export type CustomColumnType = (typeof COLUMN_TYPES)[number]['id'];

export function isColumnType(v: unknown): v is CustomColumnType {
  return v === 'text' || v === 'number' || v === 'date' || v === 'checkbox';
}

/** Apply a saved order to the columns that exist: saved ones first (still
 *  existing), then any not yet placed, in their default order. */
export function applyColumnOrder(saved: readonly string[] | undefined, all: readonly string[]): string[] {
  const have = new Set(all);
  const first = (saved ?? []).filter((k, i, a) => have.has(k) && a.indexOf(k) === i);
  const placed = new Set(first);
  return [...first, ...all.filter((k) => !placed.has(k))];
}

/** Move ``key`` so it sits before ``before`` (or last when ``before`` is null). */
export function moveColumn(order: readonly string[], key: string, before: string | null): string[] {
  const rest = order.filter((k) => k !== key);
  if (before === null) return [...rest, key];
  const i = rest.indexOf(before);
  if (i < 0) return [...rest, key];
  return [...rest.slice(0, i), key, ...rest.slice(i)];
}

/** A user's column value cleaned for its kind (empty stays empty; a number must be one). */
export function cleanColumnValue(type: string | undefined, raw: string): string {
  const v = raw.trim();
  if (v === '') return '';
  if (type === 'number') {
    const n = Number(v.replace(/,/g, ''));
    return Number.isFinite(n) ? String(n) : '';
  }
  if (type === 'checkbox') return v === '1' || v.toLowerCase() === 'true' || v.toLowerCase() === 'yes' ? '1' : '';
  if (type === 'date') return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '';
  return v;
}
