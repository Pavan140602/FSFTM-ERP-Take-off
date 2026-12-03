/**
 * Properties of several selected markups at once (left rail, under Studio).
 *
 * The selection is summarised by Material / Subject / Label / Type / Layer;
 * pointing at a group narrows the selection to it (25 markups with one
 * material, 30 with another: pick one group), and the fields below edit every
 * markup that is selected - a field whose value differs across them reads
 * "Mixed" until it is typed over.
 */
import { useMemo, useState } from 'react';
import clsx from 'clsx';
import ColorPicklist from './ColorPicklist';

export interface BulkItem {
  id: string;
  /** Tool kind label (Polylength, Cloud ...). */
  kind: string;
  subject: string;
  label: string;
  material: string;
  layer: string;
  colour: string;
  custom: Record<string, string>;
  locked: boolean;
}

type GroupBy = 'material' | 'subject' | 'label' | 'kind' | 'layer';
const GROUP_LABEL: Record<GroupBy, string> = { material: 'Material', subject: 'Subject', label: 'Label', kind: 'Type', layer: 'Layer' };

interface Props {
  items: BulkItem[];
  customColumns: string[];
  layers: string[];
  onSubject: (v: string) => void;
  onLabel: (v: string) => void;
  onMaterial: (v: string) => void;
  onCustom: (name: string, v: string) => void;
  onLayer: (v: string) => void;
  onColour: (c: string) => void;
  /** Narrow the selection to these markups. */
  onSelectIds: (ids: string[]) => void;
}

const field = 'h-7 w-full rounded border border-border bg-surface-primary px-2 text-[12px] text-content-primary placeholder:text-content-tertiary focus:border-oe-blue focus:outline-none';
const lab = 'select-none text-[11px] font-semibold text-content-secondary';

/** The value all items share, or null when they differ. */
function common(items: BulkItem[], get: (i: BulkItem) => string): string | null {
  const first = get(items[0]!);
  return items.every((i) => get(i) === first) ? first : null;
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="grid grid-cols-[84px_1fr] items-center gap-2">
      <span className={lab}>{label}</span>
      {children}
    </label>
  );
}

/** A text field that applies on Enter / leaving it; shows "Mixed" when the selection differs. */
function Edit({ value, onCommit, sig, testId }: { value: string | null; onCommit: (v: string) => void; sig: string; testId: string }) {
  return (
    <input
      key={`${sig}|${value ?? '\u0000mixed'}`}
      defaultValue={value ?? ''}
      placeholder={value === null ? 'Mixed' : ''}
      onBlur={(e) => {
        const v = e.target.value.trim();
        // Untouched "Mixed" stays as it is.
        if (value === null && v === '') return;
        if (value !== null && v === value) return;
        onCommit(v);
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
      }}
      className={field}
      data-testid={testId}
    />
  );
}

export default function BulkPropertiesPanel({ items, customColumns, layers, onSubject, onLabel, onMaterial, onCustom, onLayer, onColour, onSelectIds }: Props) {
  const [by, setBy] = useState<GroupBy>('material');
  const editable = useMemo(() => items.filter((i) => !i.locked), [items]);
  const sig = useMemo(() => items.map((i) => i.id).join(','), [items]);
  const groups = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const i of items) {
      const k = (by === 'kind' ? i.kind : by === 'layer' ? i.layer : i[by]).trim() || '(none)';
      m.set(k, [...(m.get(k) ?? []), i.id]);
    }
    return [...m.entries()].sort((a, b) => b[1].length - a[1].length);
  }, [items, by]);

  if (items.length === 0) {
    return (
      <div className="p-4 text-[12px] text-content-secondary" data-testid="bulk-props-empty">
        <p className="mb-1 text-[13px] font-semibold text-content-primary">Properties</p>
        Select markups on the sheet (drag a box round them, or Shift / Ctrl + click) to see and edit them together here.
      </div>
    );
  }
  const list = editable.length ? editable : items;
  const colour = common(list, (i) => i.colour);
  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto" data-testid="bulk-props">
      <div className="border-b border-border px-3 py-2">
        <p className="text-[13px] font-semibold text-content-primary">Properties</p>
        <p className="text-[11px] text-content-secondary" data-testid="bulk-props-count">
          {items.length} markup{items.length === 1 ? '' : 's'} selected{items.length !== editable.length ? ` · ${items.length - editable.length} locked (not changed)` : ''}
        </p>
      </div>

      <div className="border-b border-border px-3 py-2">
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <span className={lab}>Group the selection by</span>
          <select value={by} onChange={(e) => setBy(e.target.value as GroupBy)} className="h-6 rounded border border-border bg-surface-primary px-1 text-[11px]" data-testid="bulk-group-by">
            {(Object.keys(GROUP_LABEL) as GroupBy[]).map((k) => <option key={k} value={k}>{GROUP_LABEL[k]}</option>)}
          </select>
        </div>
        <div className="flex max-h-40 flex-col gap-1 overflow-y-auto" data-testid="bulk-groups">
          {groups.map(([name, ids]) => (
            <button
              key={name}
              type="button"
              onClick={() => onSelectIds(ids)}
              className={clsx(
                'flex items-center justify-between gap-2 rounded border px-2 py-1 text-left text-[12px]',
                ids.length === items.length ? 'border-oe-blue/50 bg-oe-blue/5' : 'border-border hover:border-oe-blue/50 hover:bg-oe-blue/5',
              )}
              title="Select only these"
            >
              <span className="truncate">{name}</span>
              <span className="shrink-0 rounded bg-surface-secondary px-1.5 text-[11px] font-semibold tabular-nums text-content-secondary">{ids.length}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-2 px-3 py-2">
        <p className={lab}>Edit all {list.length} together</p>
        <Row label="Subject"><Edit sig={sig} value={common(list, (i) => i.subject)} onCommit={onSubject} testId="bulk-subject" /></Row>
        <Row label="Label"><Edit sig={sig} value={common(list, (i) => i.label)} onCommit={onLabel} testId="bulk-label" /></Row>
        <Row label="Material"><Edit sig={sig} value={common(list, (i) => i.material)} onCommit={onMaterial} testId="bulk-material" /></Row>
        <Row label="Layer">
          <select
            value={common(list, (i) => i.layer) ?? '\u0000mixed'}
            onChange={(e) => e.target.value !== '\u0000mixed' && onLayer(e.target.value)}
            className={field}
            data-testid="bulk-layer"
          >
            {common(list, (i) => i.layer) === null && <option value={'\u0000mixed'}>Mixed</option>}
            {Array.from(new Set([...layers, ...list.map((i) => i.layer)])).filter(Boolean).map((g) => <option key={g} value={g}>{g}</option>)}
          </select>
        </Row>
        <Row label="Colour">
          <span className="flex items-center gap-2">
            <ColorPicklist value={colour ?? '#000000'} onChange={(c) => c && onColour(c)} title="Colour" testId="bulk-colour" size={22} />
            {colour === null && <span className="text-[11px] text-content-tertiary">Mixed</span>}
          </span>
        </Row>
        {customColumns.length > 0 && <p className={clsx(lab, 'mt-1')}>Your columns</p>}
        {customColumns.map((name) => (
          <Row key={name} label={name}><Edit sig={sig} value={common(list, (i) => i.custom[name] ?? '')} onCommit={(v) => onCustom(name, v)} testId={`bulk-custom-${name}`} /></Row>
        ))}
      </div>
    </div>
  );
}
