/**
 * Legend Properties, left rail (Props tab): what shows when a legend is the
 * selected markup. Its own sections - General, Appearance (Title, Columns,
 * Table, Cells), Custom, Layout, Options - not the line / area properties of an
 * ordinary markup. Every control changes the legend itself.
 */
import { useState } from 'react';
import clsx from 'clsx';
import { Bold, ChevronDown, ChevronRight, Italic, Underline } from 'lucide-react';
import ColorPicklist from './ColorPicklist';
import NumberCombo from './NumberCombo';
import {
  LEGEND_BORDERS,
  LEGEND_DEFAULT_COLUMNS,
  LEGEND_FONTS,
  legendLook,
  type LegendBorder,
  type LegendSetup,
  type LegendTextStyle,
} from '../data/legend-setup';

export interface LegendRailItem {
  id: string;
  author: string;
  /** ISO time of the last change (or creation). */
  modified: string;
  locked: boolean;
  subject: string;
  comment: string;
  custom: Record<string, string>;
  /** Top-left corner and size on the sheet, PDF units (72 per inch). */
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Props {
  item: LegendRailItem;
  setup: LegendSetup | undefined;
  defaults: { text: string; bg: string; border: LegendBorder };
  columnDefs: { key: string; label: string }[];
  customColumns: string[];
  onSetup: (patch: Partial<LegendSetup>) => void;
  onSubject: (v: string) => void;
  onCustom: (name: string, v: string) => void;
  onLock: (locked: boolean) => void;
  /** Move / resize (PDF units); a field left out keeps its value. */
  onGeometry: (g: { x?: number; y?: number; w?: number; h?: number }) => void;
}

const FONT_SIZES = [6, 7, 8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 40, 48];
const PCT = [0, 10, 20, 25, 30, 40, 50, 60, 70, 75, 80, 90, 100];
const field = 'h-7 w-full min-w-0 rounded border border-border bg-surface-primary px-2 text-[12px] text-content-primary placeholder:text-content-tertiary focus:border-oe-blue focus:outline-none disabled:opacity-60';
const lab = 'select-none text-[12px] font-medium text-content-secondary';
/** Fields a legend can use as its Description column. */
const DESCRIPTION_KEYS = ['subject', 'label', 'material', 'group'];

function Section({ title, open, onToggle, children, testId }: { title: string; open: boolean; onToggle: () => void; children: React.ReactNode; testId: string }) {
  return (
    <section className="border-b border-border" data-testid={testId}>
      <button type="button" onClick={onToggle} aria-expanded={open} className="flex w-full items-center gap-1.5 bg-surface-secondary/70 px-2 py-1.5 text-left text-[12px] font-bold text-content-primary hover:bg-surface-secondary">
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        {title}
      </button>
      {open && <div className="flex flex-col gap-1.5 px-2.5 py-2">{children}</div>}
    </section>
  );
}

function SubHead({ children }: { children: React.ReactNode }) {
  return <div className="mt-1 border-b border-border pb-0.5 text-[12px] font-bold text-content-primary">{children}</div>;
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(72px,34%)_1fr] items-center gap-2">
      <span className={lab}>{label}</span>
      <div className="flex min-w-0 items-center gap-1.5">{children}</div>
    </div>
  );
}

/** A text field that applies on Enter / leaving it. */
function Edit({ value, onCommit, testId, placeholder, disabled }: { value: string; onCommit: (v: string) => void; testId: string; placeholder?: string; disabled?: boolean }) {
  return (
    <input
      key={value}
      defaultValue={value}
      disabled={disabled}
      placeholder={placeholder}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
      onBlur={(e) => { if (e.target.value !== value) onCommit(e.target.value); }}
      className={field}
      data-testid={testId}
    />
  );
}

function Toggles({ st, onChange, testId }: { st: { bold: boolean; italic: boolean; underline: boolean }; onChange: (p: LegendTextStyle) => void; testId: string }) {
  const btn = (on: boolean) => clsx('flex h-7 w-7 items-center justify-center rounded border', on ? 'border-oe-blue bg-oe-blue/15 text-oe-blue' : 'border-border text-content-secondary hover:bg-surface-secondary');
  return (
    <span className="flex items-center gap-1" data-testid={testId}>
      <button type="button" className={btn(st.bold)} aria-pressed={st.bold} onClick={() => onChange({ bold: !st.bold })} title="Bold"><Bold size={13} /></button>
      <button type="button" className={btn(st.italic)} aria-pressed={st.italic} onClick={() => onChange({ italic: !st.italic })} title="Italic"><Italic size={13} /></button>
      <button type="button" className={btn(st.underline)} aria-pressed={st.underline} onClick={() => onChange({ underline: !st.underline })} title="Underline"><Underline size={13} /></button>
    </span>
  );
}

const inches = (pt: number) => Math.round((pt / 72) * 10000) / 10000;
const points = (inch: number) => inch * 72;

export function LegendPropsRail({ item, setup, defaults, columnDefs, customColumns, onSetup, onSubject, onCustom, onLock, onGeometry }: Props) {
  const [open, setOpen] = useState({ general: true, appearance: true, custom: true, layout: true, options: true });
  const [editCols, setEditCols] = useState(false);
  const toggle = (k: keyof typeof open) => setOpen((o) => ({ ...o, [k]: !o[k] }));
  const look = legendLook(setup, defaults);
  const cols = (setup?.columns ?? LEGEND_DEFAULT_COLUMNS).filter((k) => columnDefs.some((c) => c.key === k));
  const labelOf = (k: string) => columnDefs.find((c) => c.key === k)?.label ?? k;
  const description = cols.find((k) => DESCRIPTION_KEYS.includes(k)) ?? 'subject';
  const setDescription = (key: string) => {
    const at = cols.findIndex((k) => DESCRIPTION_KEYS.includes(k));
    const next = [...cols];
    if (at >= 0) next[at] = key;
    else next.push(key);
    onSetup({ columns: [...new Set(next)] });
  };
  const modified = item.modified ? new Date(item.modified) : null;
  const when = modified && !Number.isNaN(modified.getTime()) ? modified.toLocaleString('en-US') : '';
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto" data-testid="legend-props-rail">
      <div className="border-b border-border px-2.5 py-2 text-[13px] font-bold text-content-primary">Legend Properties</div>

      <Section title="General" open={open.general} onToggle={() => toggle('general')} testId="legend-rail-general">
        <Row label="Author:"><input value={item.author} readOnly className={field} data-testid="legend-rail-author" /></Row>
        <Row label="Subject:"><Edit value={item.subject} onCommit={onSubject} testId="legend-rail-subject" placeholder="Legend" /></Row>
        <textarea
          key={item.comment}
          defaultValue={item.comment}
          onKeyDown={(e) => e.stopPropagation()}
          onBlur={(e) => { if (e.target.value !== item.comment) onCustom('Comments', e.target.value); }}
          rows={4}
          placeholder="Comment"
          className="w-full resize-y rounded border border-border bg-surface-primary px-2 py-1 text-[12px] focus:border-oe-blue focus:outline-none"
          data-testid="legend-rail-comment"
        />
        {when && <div className="text-[11px] text-content-tertiary">Modified: {when}</div>}
        <label className="flex items-center gap-1.5 text-[12px] text-content-secondary">
          <input type="checkbox" checked={item.locked} onChange={(e) => onLock(e.target.checked)} data-testid="legend-rail-lock" />
          Lock
        </label>
      </Section>

      <Section title="Appearance" open={open.appearance} onToggle={() => toggle('appearance')} testId="legend-rail-appearance">
        <SubHead>Title</SubHead>
        <Row label="Title:"><Edit value={setup?.title ?? 'Legend'} onCommit={(v) => onSetup({ title: v })} testId="legend-rail-title" /></Row>
        <label className="flex items-center gap-1.5 pl-[calc(34%+8px)] text-[12px] text-content-secondary">
          <input type="checkbox" checked={setup?.showTitle !== false} onChange={(e) => onSetup({ showTitle: e.target.checked })} data-testid="legend-rail-show-title" />
          Show Title
        </label>
        <Row label="Font Size:">
          <NumberCombo value={look.title.size} onChange={(v) => onSetup({ titleStyle: { ...setup?.titleStyle, size: v } })} presets={FONT_SIZES} min={6} max={48} step={1} unit="pt" title="Title font size" testId="legend-rail-title-size" inputClass="w-12" />
        </Row>
        <Row label="Font Style:"><Toggles st={look.title} onChange={(p) => onSetup({ titleStyle: { ...setup?.titleStyle, ...p } })} testId="legend-rail-title-style" /></Row>
        <Row label="Colour:"><ColorPicklist value={look.title.color} onChange={(c) => c && onSetup({ titleStyle: { ...setup?.titleStyle, color: c } })} title="Title colour" testId="legend-rail-title-colour" size={20} /></Row>

        <SubHead>Columns</SubHead>
        <Row label="Description:">
          <select value={description} onChange={(e) => setDescription(e.target.value)} className={field} data-testid="legend-rail-description">
            {DESCRIPTION_KEYS.map((k) => <option key={k} value={k}>{labelOf(k)}</option>)}
          </select>
        </Row>
        <button type="button" onClick={() => setEditCols((v) => !v)} className="h-7 w-full rounded border border-border bg-surface-secondary text-[12px] hover:bg-surface-tertiary" aria-expanded={editCols} data-testid="legend-rail-edit-columns">
          Edit Columns
        </button>
        {editCols && (
          <div className="max-h-48 overflow-y-auto rounded border border-border p-1" data-testid="legend-rail-columns-list">
            {columnDefs.map((c) => (
              <label key={c.key} className="flex items-center gap-1.5 rounded px-1 py-0.5 text-[12px] hover:bg-surface-secondary">
                <input
                  type="checkbox"
                  checked={cols.includes(c.key)}
                  onChange={() => onSetup({ columns: cols.includes(c.key) ? (cols.length > 1 ? cols.filter((x) => x !== c.key) : cols) : [...cols, c.key] })}
                  data-testid={`legend-rail-col-${c.key}`}
                />
                <span className="truncate">{c.label}</span>
              </label>
            ))}
          </div>
        )}

        <SubHead>Table</SubHead>
        <Row label="Color:"><ColorPicklist value={look.lineColor} onChange={(c) => c && onSetup({ lineColor: c })} title="Line colour" testId="legend-rail-line-colour" size={20} /></Row>
        <Row label="Fill Color:"><ColorPicklist value={look.fill} allowNone onChange={(c) => onSetup({ fill: c })} title="Fill colour" testId="legend-rail-fill" size={20} /></Row>
        <Row label="Opacity:"><NumberCombo value={Math.round(look.opacity * 100)} onChange={(v) => onSetup({ opacity: v / 100 })} presets={PCT.filter((p) => p >= 10)} unit="%" min={10} max={100} step={5} title="Opacity" testId="legend-rail-opacity" inputClass="w-12" /></Row>
        <Row label="Fill Opacity:"><NumberCombo value={Math.round(look.fillOpacity * 100)} onChange={(v) => onSetup({ fillOpacity: v / 100 })} presets={PCT} unit="%" min={0} max={100} step={5} title="Fill opacity" testId="legend-rail-fill-opacity" inputClass="w-12" /></Row>
        <Row label="Line Width:"><NumberCombo value={look.lineWidth} onChange={(v) => onSetup({ lineWidth: v })} presets={[0, 0.5, 1, 1.5, 2, 3, 4, 6, 8]} unit="pt" min={0} max={12} step={0.25} title="Line width" testId="legend-rail-line-width" inputClass="w-12" /></Row>
        <Row label="Table Style:">
          <select value={look.border} onChange={(e) => onSetup({ border: e.target.value as LegendBorder })} className={field} data-testid="legend-rail-style">
            {LEGEND_BORDERS.map((b) => <option key={b.key} value={b.key}>{b.label}</option>)}
          </select>
        </Row>
        <Row label="Font:">
          <select value={look.font} onChange={(e) => onSetup({ font: e.target.value })} className={field} data-testid="legend-rail-font">
            {LEGEND_FONTS.map((f) => <option key={f} value={f}>{f}</option>)}
          </select>
        </Row>

        <SubHead>Cells</SubHead>
        <Row label="Font Size:">
          <NumberCombo value={look.cell.size} onChange={(v) => onSetup({ cellStyle: { ...setup?.cellStyle, size: v } })} presets={FONT_SIZES} min={6} max={36} step={1} unit="pt" title="Cell font size" testId="legend-rail-cell-size" inputClass="w-12" />
        </Row>
        <Row label="Font Color:"><ColorPicklist value={look.cell.color} onChange={(c) => c && onSetup({ cellStyle: { ...setup?.cellStyle, color: c } })} title="Cell colour" testId="legend-rail-cell-colour" size={20} /></Row>
        <Row label="Font Style:"><Toggles st={look.cell} onChange={(p) => onSetup({ cellStyle: { ...setup?.cellStyle, ...p } })} testId="legend-rail-cell-style" /></Row>
      </Section>

      {customColumns.length > 0 && (
        <Section title="Custom" open={open.custom} onToggle={() => toggle('custom')} testId="legend-rail-custom">
          {customColumns.map((name) => (
            <Row key={name} label={`${name}:`}><Edit value={item.custom[name] ?? ''} onCommit={(v) => onCustom(name, v)} testId={`legend-rail-custom-${name}`} /></Row>
          ))}
        </Section>
      )}

      <Section title="Layout" open={open.layout} onToggle={() => toggle('layout')} testId="legend-rail-layout">
        {([['X:', 'x'], ['Y:', 'y'], ['Document Width:', 'w'], ['Document Height:', 'h']] as const).map(([name, key]) => (
          <Row key={key} label={name}>
            <NumberCombo
              value={inches(item[key])}
              onChange={(v) => onGeometry({ [key]: points(v) })}
              presets={[]}
              min={key === 'w' || key === 'h' ? 0.5 : -1000}
              max={1000}
              step={0.1}
              unit="in"
              title={name}
              testId={`legend-rail-${key}`}
              inputClass="w-20"
            />
          </Row>
        ))}
      </Section>

      <Section title="Options" open={open.options} onToggle={() => toggle('options')} testId="legend-rail-options">
        <label className="flex items-center gap-1.5 text-[12px] text-content-secondary">
          <input type="checkbox" checked={setup?.live !== false} onChange={(e) => onSetup({ live: e.target.checked })} data-testid="legend-rail-live" />
          Keep it live: markups drawn or changed later on this sheet are listed
        </label>
        {setup?.live !== false && (
          <label className="flex items-center gap-1.5 text-[12px] text-content-secondary">
            <input type="checkbox" checked={!!setup?.allOnPage} onChange={(e) => onSetup({ allOnPage: e.target.checked })} data-testid="legend-rail-all-on-page" />
            List every measuring markup on this sheet
          </label>
        )}
      </Section>
    </div>
  );
}

export default LegendPropsRail;
