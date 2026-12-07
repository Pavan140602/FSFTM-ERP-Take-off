/**
 * Properties of the selected markups (left rail, under Studio): one markup or
 * many, like a spreadsheet - change a field and every selected markup takes it.
 *
 * Sections fold shut (General / Appearance / Layout / Options); the panel is
 * as wide as the left panel is pulled. A field whose value differs across the
 * selection reads "Mixed" until it is typed over. The selection can be
 * grouped (Material / Subject / Label / Type / Layer) and narrowed to one
 * group - 25 markups with one material, 30 with another.
 */
import { useMemo, useState } from 'react';
import clsx from 'clsx';
import { Bold, ChevronDown, ChevronRight, Italic, Underline } from 'lucide-react';
import ColorPicklist from './ColorPicklist';
import LineEndingPicker from './LineEndingPicker';
import NumberCombo from './NumberCombo';
import type { LineEnding } from '../data/line-endings';
import type { PropsBarPatch } from './FSFTMPropertiesBar';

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
  author: string;
  /** ISO time of the last change (or creation). */
  modified: string;
  fillColour: string | null;
  /** 0..1 */
  fillAlpha: number;
  strokeAlpha: number;
  strokeWidth: number;
  lineStyle: string;
  lineStart: string;
  lineEnd: string;
  /** Caption shown on the sheet (false = every caption line off). */
  showCaption: boolean;
  font: string;
  fontSize: number;
  fontColour: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  /** Box round the markup, PDF units. */
  box: { x0: number; y0: number; x1: number; y1: number } | null;
  /** The caption as it reads on the sheet (preview). */
  preview: string;
}

type GroupBy = 'material' | 'subject' | 'label' | 'kind' | 'layer';
const GROUP_LABEL: Record<GroupBy, string> = { material: 'Material', subject: 'Subject', label: 'Label', kind: 'Type', layer: 'Layer' };
const FONTS = ['Arial', 'Helvetica', 'Calibri', 'Segoe UI', 'Tahoma', 'Verdana', 'Times New Roman', 'Georgia', 'Courier New', 'Consolas'];
const FONT_SIZES = [6, 7, 8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 40, 48];
const WIDTHS = [0.5, 1, 1.5, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20];
const OPACITIES = [0, 10, 20, 25, 30, 40, 50, 60, 70, 75, 80, 90, 100];
const PT_TO_CM = 2.54 / 72;

interface Props {
  items: BulkItem[];
  customColumns: string[];
  layers: string[];
  onSubject: (v: string) => void;
  onLabel: (v: string) => void;
  onCustom: (name: string, v: string) => void;
  onLayer: (v: string) => void;
  /** Appearance changes (colour, fill, line, font ...) for every selected markup. */
  onPatch: (patch: PropsBarPatch) => void;
  onLock: (locked: boolean) => void;
  /** Move the selection so its box's top-left sits at (x, y) PDF units. */
  onMoveTo: (x: number | undefined, y: number | undefined) => void;
  /** Turn the selection about its own centre by this many degrees (clockwise on the sheet). */
  onRotate?: (deg: number) => void;
  onAddToChest: () => void;
  /** Narrow the selection to these markups. */
  onSelectIds: (ids: string[]) => void;
}

const field = 'h-7 w-full min-w-0 rounded border border-border bg-surface-primary px-2 text-[12px] text-content-primary placeholder:text-content-tertiary focus:border-oe-blue focus:outline-none disabled:opacity-60';
const lab = 'select-none text-[12px] font-medium text-content-secondary';

/** The value all items share, or null when they differ. */
function common<T>(items: BulkItem[], get: (i: BulkItem) => T): T | null {
  const first = get(items[0]!);
  return items.every((i) => get(i) === first) ? first : null;
}

function Section({ title, open, onToggle, children, testId }: { title: string; open: boolean; onToggle: () => void; children: React.ReactNode; testId: string }) {
  return (
    <section className="border-b border-border" data-testid={testId}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full items-center gap-1.5 bg-surface-secondary/70 px-2 py-1.5 text-left text-[12px] font-bold text-content-primary hover:bg-surface-secondary"
      >
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        {title}
      </button>
      {open && <div className="flex flex-col gap-1.5 px-2.5 py-2">{children}</div>}
    </section>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(72px,34%)_1fr] items-center gap-2">
      <span className={lab}>{label}</span>
      <div className="flex min-w-0 items-center gap-1.5">{children}</div>
    </div>
  );
}

/** A text field that applies on Enter / leaving it; shows "Mixed" when the selection differs. */
function Edit({ value, onCommit, sig, testId, disabled }: { value: string | null; onCommit: (v: string) => void; sig: string; testId: string; disabled?: boolean }) {
  return (
    <input
      key={`${sig}|${value ?? '\u0000mixed'}`}
      defaultValue={value ?? ''}
      placeholder={value === null ? 'Mixed' : ''}
      disabled={disabled}
      onBlur={(e) => {
        const v = e.target.value.trim();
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

/** A number box (cm) for the Layout section. */
function Cm({ value, onCommit, sig, testId, readOnly }: { value: number | null; onCommit?: (cm: number) => void; sig: string; testId: string; readOnly?: boolean }) {
  return (
    <input
      key={`${sig}|${value ?? 'm'}`}
      defaultValue={value === null ? '' : value.toFixed(4)}
      placeholder={value === null ? 'Mixed' : ''}
      readOnly={readOnly}
      inputMode="decimal"
      onBlur={(e) => {
        if (readOnly || !onCommit) return;
        const n = parseFloat(e.target.value);
        if (Number.isFinite(n) && (value === null || Math.abs(n - value) > 1e-6)) onCommit(n);
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
      }}
      className={clsx(field, readOnly && 'bg-surface-secondary/60')}
      data-testid={testId}
    />
  );
}

export default function BulkPropertiesPanel({ items, customColumns, layers, onSubject, onLabel, onCustom, onLayer, onPatch, onLock, onMoveTo, onRotate, onAddToChest, onSelectIds }: Props) {
  const [rotDeg, setRotDeg] = useState('90');
  const [by, setBy] = useState<GroupBy>('subject');
  const [open, setOpen] = useState<Record<string, boolean>>({ selection: true, general: true, appearance: true, layout: false, options: true });
  const flip = (k: string) => setOpen((o) => ({ ...o, [k]: !o[k] }));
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
        Select markups on the sheet (drag a box round them, or Shift / Ctrl + click) to see and edit them here - one markup or many, like a spreadsheet.
      </div>
    );
  }
  const list = editable.length ? editable : items;
  const kinds = [...new Set(items.map((i) => i.kind))];
  const title = kinds.length === 1 ? `${kinds[0]} Properties` : `${items.length} Markups Properties`;
  const latest = items.map((i) => i.modified).filter(Boolean).sort().pop() ?? '';
  const colour = common(list, (i) => i.colour);
  const fillColour = common(list, (i) => i.fillColour);
  const fillAlpha = common(list, (i) => Math.round(i.fillAlpha * 100));
  const lineAlpha = common(list, (i) => Math.round(i.strokeAlpha * 100));
  const width = common(list, (i) => i.strokeWidth);
  const lineStyle = common(list, (i) => i.lineStyle);
  const showCaption = common(list, (i) => i.showCaption);
  const font = common(list, (i) => i.font);
  const fontSize = common(list, (i) => i.fontSize);
  const fontColour = common(list, (i) => i.fontColour);
  const boxes = list.map((i) => i.box).filter((b): b is NonNullable<BulkItem['box']> => !!b);
  const bx0 = boxes.length ? Math.min(...boxes.map((b) => b.x0)) : null;
  const by0 = boxes.length ? Math.min(...boxes.map((b) => b.y0)) : null;
  const bx1 = boxes.length ? Math.max(...boxes.map((b) => b.x1)) : null;
  const by1 = boxes.length ? Math.max(...boxes.map((b) => b.y1)) : null;
  const allLocked = items.every((i) => i.locked);
  const anyLocked = items.some((i) => i.locked);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto" data-testid="bulk-props">
      <div className="border-b border-border px-2.5 py-2">
        <p className="truncate text-[13px] font-bold text-content-primary" data-testid="bulk-props-title">{title}</p>
        <p className="text-[11px] text-content-secondary" data-testid="bulk-props-count">
          {items.length} selected{items.length !== editable.length ? ` · ${items.length - editable.length} locked (not changed)` : ''}
        </p>
      </div>

      {items.length > 1 && (
        <Section title="Selection" open={open.selection!} onToggle={() => flip('selection')} testId="bulk-sec-selection">
          <div className="flex items-center justify-between gap-2">
            <span className={lab}>Group by</span>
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
        </Section>
      )}

      <Section title="General" open={open.general!} onToggle={() => flip('general')} testId="bulk-sec-general">
        <Row label="Author"><Edit sig={sig} value={common(items, (i) => i.author)} onCommit={() => undefined} testId="bulk-author" disabled /></Row>
        <Row label="Subject"><Edit sig={sig} value={common(list, (i) => i.subject)} onCommit={onSubject} testId="bulk-subject" /></Row>
        <Row label="Label"><Edit sig={sig} value={common(list, (i) => i.label)} onCommit={onLabel} testId="bulk-label" /></Row>
        <div className="max-h-16 overflow-y-auto rounded border border-border bg-surface-secondary/60 px-2 py-1 text-center text-[11px] leading-snug text-content-secondary" data-testid="bulk-preview">
          {items.length === 1 ? items[0]!.preview || ' ' : `${items.length} markups`}
        </div>
        <p className="text-[11px] text-content-secondary">Modified: {latest ? new Date(latest).toLocaleString() : '-'}</p>
        <label className="flex cursor-pointer items-center gap-1.5 text-[12px] text-content-primary">
          <input
            type="checkbox"
            checked={allLocked}
            ref={(el) => { if (el) el.indeterminate = anyLocked && !allLocked; }}
            onChange={(e) => onLock(e.target.checked)}
            className="h-3.5 w-3.5 accent-oe-blue"
            data-testid="bulk-lock"
          />
          Lock
        </label>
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
        {customColumns.length > 0 && <p className="pt-1 text-[11px] font-bold uppercase tracking-wide text-content-secondary">Your columns</p>}
        {customColumns.map((name) => (
          <Row key={name} label={name}><Edit sig={sig} value={common(list, (i) => i.custom[name] ?? '')} onCommit={(v) => onCustom(name, v)} testId={`bulk-custom-${name}`} /></Row>
        ))}
      </Section>

      <Section title="Appearance" open={open.appearance!} onToggle={() => flip('appearance')} testId="bulk-sec-appearance">
        <Row label="Color">
          <ColorPicklist value={colour ?? '#000000'} onChange={(c) => c && onPatch({ color: c })} title="Colour" testId="bulk-colour" size={22} />
          {colour === null && <span className="text-[11px] text-content-tertiary">Mixed</span>}
        </Row>
        <Row label="Fill Color">
          <ColorPicklist
            value={fillColour}
            allowNone
            onChange={(c) => onPatch(c ? { fillColor: c, fillAlpha: (fillAlpha ?? 0) > 0 ? undefined : 0.3 } : { fillAlpha: 0 })}
            title="Fill colour"
            testId="bulk-fill"
            size={22}
          />
          {fillColour === null && fillAlpha !== 0 && <span className="text-[11px] text-content-tertiary">None / Mixed</span>}
        </Row>
        <Row label="Fill Opacity">
          <NumberCombo value={fillAlpha ?? 0} onChange={(pct) => onPatch({ fillAlpha: Math.max(0, Math.min(100, pct)) / 100 })} presets={OPACITIES} unit="%" min={0} max={100} step={5} title="Fill opacity" testId="bulk-fill-opacity" />
        </Row>
        <Row label="Opacity">
          <NumberCombo value={lineAlpha ?? 100} onChange={(pct) => onPatch({ strokeAlpha: Math.max(0, Math.min(100, pct)) / 100 })} presets={OPACITIES} unit="%" min={0} max={100} step={5} title="Markup opacity" testId="bulk-opacity" />
        </Row>
        <Row label="Line Width">
          <NumberCombo value={width ?? 2} onChange={(v) => onPatch({ strokeWidth: v })} presets={WIDTHS} unit="px" min={0.1} max={50} step={0.5} sliderMax={20} title="Line width" testId="bulk-width" />
        </Row>
        <Row label="Style">
          <select value={lineStyle ?? '\u0000mixed'} onChange={(e) => e.target.value !== '\u0000mixed' && onPatch({ lineStyle: e.target.value as 'solid' | 'dashed' | 'dotted' | 'dashdot' })} className={field} data-testid="bulk-linestyle">
            {lineStyle === null && <option value={'\u0000mixed'}>Mixed</option>}
            <option value="solid">━━ Solid</option>
            <option value="dashed">╍╍ Dashed</option>
            <option value="dotted">┈┈ Dotted</option>
            <option value="dashdot">━·━ Dash-dot</option>
          </select>
        </Row>
        <Row label="Start">
          <LineEndingPicker label="Start" flip value={(common(list, (i) => i.lineStart) ?? undefined) as LineEnding | undefined} onChange={(v) => onPatch({ lineStart: v })} testId="bulk-line-start" />
        </Row>
        <Row label="End">
          <LineEndingPicker label="End" value={(common(list, (i) => i.lineEnd) ?? undefined) as LineEnding | undefined} onChange={(v) => onPatch({ lineEnd: v })} testId="bulk-line-end" />
        </Row>
        <label className="flex cursor-pointer items-center gap-1.5 text-[12px] text-content-primary">
          <input type="checkbox" checked={showCaption ?? true} onChange={(e) => onPatch({ captions: e.target.checked ? undefined : [] })} className="h-3.5 w-3.5 accent-oe-blue" data-testid="bulk-show-caption" />
          Show Caption
        </label>
        <Row label="Font">
          <select value={font ?? '\u0000mixed'} onChange={(e) => e.target.value !== '\u0000mixed' && onPatch({ labelFont: e.target.value })} className={field} data-testid="bulk-font">
            {font === null && <option value={'\u0000mixed'}>Mixed</option>}
            {Array.from(new Set([...FONTS, ...(font ? [font] : [])])).map((f) => <option key={f} value={f}>{f}</option>)}
          </select>
        </Row>
        <Row label="Font Size">
          <NumberCombo value={fontSize ?? 8} onChange={(s) => onPatch({ labelTextSize: s, labelMaterialSize: s, labelDimSize: s })} presets={FONT_SIZES} unit="pt" min={4} max={96} step={1} sliderMax={48} title="Caption text size" testId="bulk-font-size" />
        </Row>
        <Row label="Font Color">
          <ColorPicklist value={fontColour ?? '#000000'} onChange={(c) => c && onPatch({ labelNameColor: c, labelMaterialColor: c, labelDimColor: c })} title="Caption text colour" testId="bulk-font-colour" size={22} />
        </Row>
        <Row label="Font Style">
          <div className="flex items-center rounded border border-border bg-surface-primary">
            {([
              ['labelBold', Bold, 'Bold', common(list, (i) => i.bold)],
              ['labelItalic', Italic, 'Italic', common(list, (i) => i.italic)],
              ['labelUnderline', Underline, 'Underline', common(list, (i) => i.underline)],
            ] as const).map(([k, Icon, name, on]) => (
              <button
                key={k}
                type="button"
                onClick={() => onPatch({ [k]: !on })}
                aria-pressed={!!on}
                title={name}
                aria-label={name}
                className={clsx('flex h-6 w-7 items-center justify-center', on ? 'bg-oe-blue text-white' : 'text-content-secondary hover:bg-surface-tertiary')}
                data-testid={`bulk-${name.toLowerCase()}`}
              >
                <Icon size={13} />
              </button>
            ))}
          </div>
        </Row>
      </Section>

      <Section title="Layout" open={open.layout!} onToggle={() => flip('layout')} testId="bulk-sec-layout">
        <Row label="X">
          <Cm sig={sig} value={bx0 === null ? null : bx0 * PT_TO_CM} onCommit={(cm) => onMoveTo(cm / PT_TO_CM, undefined)} testId="bulk-x" />
          <span className="shrink-0 text-[11px] text-content-secondary">cm</span>
        </Row>
        <Row label="Y">
          <Cm sig={sig} value={by0 === null ? null : by0 * PT_TO_CM} onCommit={(cm) => onMoveTo(undefined, cm / PT_TO_CM)} testId="bulk-y" />
          <span className="shrink-0 text-[11px] text-content-secondary">cm</span>
        </Row>
        {onRotate && (
          <Row label="Rotate">
            <input
              type="number"
              step="any"
              value={rotDeg}
              onChange={(e) => setRotDeg(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { const d = parseFloat(rotDeg); if (Number.isFinite(d) && d !== 0) onRotate(d); } }}
              className="h-6 w-16 rounded border border-border bg-surface-primary px-1.5 text-right text-[12px] tabular-nums"
              title="Degrees, any angle. Positive turns clockwise, negative anticlockwise."
              data-testid="bulk-rotate-deg"
            />
            <span className="shrink-0 text-[11px] text-content-secondary">deg</span>
            <button
              type="button"
              onClick={() => { const d = parseFloat(rotDeg); if (Number.isFinite(d) && d !== 0) onRotate(d); }}
              className="h-6 rounded border border-border bg-surface-primary px-2 text-[11px] font-medium hover:border-oe-blue hover:text-oe-blue"
              title="Turn every selected markup together about the middle of the selection (one undo)"
              data-testid="bulk-rotate-apply"
            >
              Rotate
            </button>
          </Row>
        )}
        <Row label="Width">
          <Cm sig={sig} value={bx0 === null || bx1 === null ? null : (bx1 - bx0) * PT_TO_CM} testId="bulk-w" readOnly />
          <span className="shrink-0 text-[11px] text-content-secondary">cm</span>
        </Row>
        <Row label="Height">
          <Cm sig={sig} value={by0 === null || by1 === null ? null : (by1 - by0) * PT_TO_CM} testId="bulk-h" readOnly />
          <span className="shrink-0 text-[11px] text-content-secondary">cm</span>
        </Row>
      </Section>

      <Section title="Options" open={open.options!} onToggle={() => flip('options')} testId="bulk-sec-options">
        <button type="button" onClick={onAddToChest} className="h-7 rounded border border-border bg-surface-primary px-2 text-left text-[12px] hover:border-oe-blue hover:text-oe-blue" data-testid="bulk-add-chest">
          Add to Tool Chest
        </button>
      </Section>
    </div>
  );
}
