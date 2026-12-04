// OE-DELIVERY: 2026-11-02-fsftm-properties-bar
/**
 * FSFTM Properties toolbar: one row above the drawing that edits whatever is
 * selected (every selected markup at once) or, with nothing selected, the
 * armed tool's defaults for the next markup. Label, colour, line type,
 * thickness, fill, opacity %, length and area units, caption pick list,
 * caption font / size / colour / style, and the selection totals.
 */
import type { ComponentType } from 'react';
import { useEffect, useRef, useState } from 'react';
import ColorPicklist from './ColorPicklist';
import CountShapePicker from './CountShapePicker';
import { COUNT_MARK_R, COUNT_SIZE_MIN, COUNT_SIZE_MAX, type CountShape } from '../data/count-shapes';
import { tidyName, blockExtraSpace } from '../data/text-box';
import clsx from 'clsx';
import { Bold, Briefcase, ChevronDown, Circle, Italic, Scissors, Underline, FlipHorizontal2, FlipVertical2 } from 'lucide-react';
import {
  AREA_DISP_UNITS,
  CAPTION_LABELS,
  DISP_UNITS,
  captionOptionsFor,
  hasAreaUnit,
  hasLengthUnit,
  type AreaDispUnit,
  type CaptionKey,
  type DispUnit,
} from '../../../features/takeoff/lib/takeoff-fsftm-props';
import { FT_TO_M, formatFeetInches, parseFeetInches } from '../data/auto-takeoff';
import { LINE_ENDING_TYPES, type LineEnding } from '../data/line-endings';
import LineEndingPicker from './LineEndingPicker';
import NumberCombo from './NumberCombo';

export interface PropsBarValue {
  color?: string;
  fillColor?: string;
  strokeWidth?: number;
  lineStyle?: 'solid' | 'dashed' | 'dotted' | 'dashdot';
  /** Start / End line endings (OE-DELIVERY 2026-11-25-fsftm-pdf). */
  lineStart?: LineEnding;
  lineEnd?: LineEnding;
  fillAlpha?: number;
  strokeAlpha?: number;
  dispUnit?: DispUnit;
  dispAreaUnit?: AreaDispUnit;
  captions?: CaptionKey[];
  labelFont?: string;
  labelBold?: boolean;
  labelItalic?: boolean;
  labelUnderline?: boolean;
  labelTextSize?: number;
  labelNameColor?: string;
  labelMode?: 'all' | 'value' | 'name' | 'none';
  /** Wall height in metres (linear measurements; drives Wall Area). */
  wallHeight?: number;
  /** Callout / Cloud+ comment box fits its text exactly. */
  autoSize?: boolean;
  /** Count marker symbol. */
  countShape?: CountShape;
  /** Count marker size (radius, PDF units). */
  countSize?: number;
}

export type PropsBarPatch = Partial<PropsBarValue> & {
  labelMaterialSize?: number;
  labelDimSize?: number;
  labelMaterialColor?: string;
  labelDimColor?: string;
};

/** FSFTM's tool popover (update 15): Subject, Label, Layer, Set as Default,
 *  Add to Tool Chest. */
export interface ToolPopover {
  icon?: ComponentType<{ size?: number | string; className?: string }>;
  subject: string;
  label: string;
  layer: string;
  layers: string[];
  onSubject: (v: string) => void;
  onLabel: (v: string) => void;
  onLayer: (v: string) => void;
  onSetDefault: () => void;
  /** Back to the plain starting look for this tool (this project). */
  onResetDefault?: () => void;
  chestSets: { id: string; name: string }[];
  onAddToChest: (setId: string) => void;
}

interface Props {
  popover?: ToolPopover;
  /** 'selection' edits the selected markups, 'tool' the armed tool's defaults. */
  mode: 'selection' | 'tool' | 'none';
  /** Markup type the bar is showing (first selected, or the armed tool). */
  type: string;
  /** Human name of what is being edited ("3 markups", "Length tool"). */
  title: string;
  value: PropsBarValue;
  /** Subject (the markup's category, e.g. "Beam") and Label (the text shown
   *  on the sheet, e.g. "W12X26"), as in FSFTM. Undefined hides the field. */
  subject?: string;
  onSubject?: (v: string) => void;
  label?: string;
  onLabel?: (v: string) => void;
  /** Wall height edit, metres (undefined clears). */
  onWallHeight?: (m: number | undefined) => void;
  onPatch: (patch: PropsBarPatch) => void;
  /** FSFTM "Add to Tool Chest" for the selection. */
  onAddToChest?: () => void;
  /** Lay out framing across the selected outline (OE-DELIVERY 2026-11-04-framing-layout). */
  onLayoutFraming?: () => void;
  /** Cut an opening (stairs, shafts ...) out of the selected area (OE-DELIVERY 2026-11-26-fsftm-pdf). */
  onCutout?: (shape: 'polygon' | 'ellipse') => void;
  /** Selection totals, already formatted. */
  totals?: string;
  /** Extra controls for the Units group (area / volume: units, depth, slope). */
  extra?: React.ReactNode;
  /** Mirror the selection left-right (``h``) or top-bottom (``v``): in place, or a mirrored copy. */
  onMirror?: (axis: 'h' | 'v', makeCopy: boolean) => void;
  /** Fallbacks shown when the markup has no override. */
  defaults: { color: string; font: string; size: number; textColor: string; bold: boolean; italic: boolean };
}

/** Text field that commits on Enter / blur, Esc reverts. */
function TextField({ value, onCommit, placeholder, width, testId }: { value: string; onCommit: (v: string) => void; placeholder: string; width: string; testId: string }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <input
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        // Extra spaces are removed when the name is kept.
        const clean = tidyName(draft);
        setDraft(clean);
        if (clean !== value) onCommit(clean);
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        blockExtraSpace(e);
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') setDraft(value);
      }}
      className={clsx(sel, width)}
      placeholder={placeholder}
      data-testid={testId}
    />
  );
}

/** Which controls a markup type has (FSFTM shows only what applies). */
const MEASURE = new Set(['distance', 'polyline', 'area', 'volume', 'count', 'perimeter', 'diameter', 'radiusCenter', 'radius3Point', 'angle', 'arc', 'polygonCutout', 'ellipseCutout', 'dynamicFill', 'rectarea']);
const NO_STROKE = new Set(['text', 'stamp', 'highlight', 'count']);
// Text boxes style their text from the Text Box bar on the sheet (OE-DELIVERY 2026-11-07-text-box).
const NO_TEXT = new Set(['highlight', 'text']);
const WALLABLE = new Set(['distance', 'polyline']);

const AREAL = new Set(['area', 'rectarea', 'volume', 'count', 'rectangle', 'highlight', 'polygon', 'ellipse', 'cloud', 'dynamicFill', 'polygonCutout', 'ellipseCutout', 'callout']);
const FONTS = ['Arial', 'Helvetica', 'Calibri', 'Segoe UI', 'Tahoma', 'Verdana', 'Times New Roman', 'Georgia', 'Courier New', 'Consolas'];
const WIDTHS = [0.5, 1, 1.5, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20];
const OPACITIES = [0, 10, 20, 25, 30, 40, 50, 60, 70, 75, 80, 90, 100];
const SIZES = [6, 7, 8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 40, 48, 64, 72];

const sel = 'h-6 rounded border border-border bg-surface-primary px-1 text-[11px] text-content-primary focus:border-oe-blue focus:outline-none disabled:opacity-40';
const lab = 'select-none text-[11px] font-semibold text-content-secondary';

/** Captions the control itself makes clear (a colour swatch, "Solid", a filled-in name): read by screen readers only. */
const QUIET_CAPTIONS = new Set(['Colour', 'Style', 'Subject', 'Label', 'Caption', 'Label Font', 'Label Size']);
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex shrink-0 items-center gap-0.5" title={QUIET_CAPTIONS.has(label) ? label : undefined}>
      <span className={QUIET_CAPTIONS.has(label) ? 'sr-only' : lab}>{label}</span>
      {children}
    </label>
  );
}

function Sep() {
  return <span className="mx-0.5 h-5 w-px shrink-0 bg-border" aria-hidden="true" />;
}

/** A titled group of related controls, so the bar reads in meaningful parts. */
function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex shrink-0 items-center gap-x-1 border-l border-border pl-1.5" title={title} data-testid={`props-group-${title.toLowerCase()}`}>
      {/* The group's name is a tooltip and read aloud; the divider shows where it starts. */}
      <span className="sr-only">{title}</span>
      {children}
    </div>
  );
}

/** "Label" button on the bar: the caption / font / size / colour / B I U controls open under it,
 *  so the whole bar fits on one row. Closes on an outside click. */
function LabelPopover({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);
  return (
    <div ref={ref} className="relative shrink-0 border-l border-border pl-1.5" data-testid="props-group-label">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className={clsx('flex h-6 items-center gap-1 rounded border px-1.5 text-[11px] font-semibold', open ? 'border-oe-blue bg-oe-blue/10 text-oe-blue' : 'border-border bg-surface-primary text-content-primary hover:bg-surface-secondary')}
        title="Label: caption, font, size, colour, bold / italic / underline"
        data-testid="props-label-button"
      >
        Label <ChevronDown size={11} />
      </button>
      {open && (
        <div className="absolute left-0 top-full z-50 mt-1 flex w-[380px] flex-wrap items-center gap-x-2 gap-y-1.5 rounded-md border border-border bg-surface-elevated p-2 shadow-xl" data-testid="props-label-popover">
          {children}
        </div>
      )}
    </div>
  );
}

/** Caption pick list: tick what the caption shows; closes on outside click. */
function CaptionPicker({
  options,
  value,
  labelMode,
  onChange,
  disabled,
}: {
  options: CaptionKey[];
  value: CaptionKey[] | undefined;
  labelMode?: 'all' | 'value' | 'name' | 'none';
  onChange: (v: CaptionKey[] | undefined) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);
  // With no pick list yet, tick what the markup shows today.
  const primary = options.filter((o) => o !== 'label' && o !== 'subject').slice(0, 1);
  const current =
    value ??
    (labelMode === 'none' ? [] : labelMode === 'name' ? ['label' as CaptionKey] : labelMode === 'value' ? primary : (['label', ...primary] as CaptionKey[]));
  const summary = value ? (value.length ? value.map((c) => CAPTION_LABELS[c]).join(', ') : 'None') : 'Default';
  return (
    <div className="relative shrink-0" ref={ref}>
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        className={clsx(sel, 'inline-flex max-w-[150px] items-center gap-1')}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={summary}
        data-testid="props-caption"
      >
        <span className="truncate">{summary}</span>
        <ChevronDown size={11} className="shrink-0" />
      </button>
      {open && (
        <div className="absolute left-0 top-full z-50 mt-1 w-44 rounded-md border border-border bg-surface-elevated p-1 shadow-lg" role="listbox" data-testid="props-caption-list">
          {options.map((c) => {
            const on = current.includes(c);
            return (
              <label key={c} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-[11px] hover:bg-surface-secondary">
                <input
                  type="checkbox"
                  checked={on}
                  onChange={() => {
                    const next = on ? current.filter((x) => x !== c) : [...current, c];
                    onChange(options.filter((o) => next.includes(o)));
                  }}
                  data-testid={`props-caption-${c}`}
                />
                {CAPTION_LABELS[c]}
              </label>
            );
          })}
          <div className="mt-1 flex justify-between border-t border-border px-1 pt-1">
            <button type="button" className="text-[10px] text-content-tertiary underline hover:text-content-primary" onClick={() => { onChange(undefined); setOpen(false); }}>
              Default
            </button>
            <button type="button" className="rounded bg-oe-blue px-2 py-0.5 text-[10px] font-semibold text-white" onClick={() => setOpen(false)} data-testid="props-caption-close">
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function FSFTMPropertiesBar({ mode, type, title, value, subject, onSubject, label, onLabel, onWallHeight, onPatch, totals, defaults, onAddToChest, onLayoutFraming, onCutout, popover, extra, onMirror }: Props) {
  const [popOpen, setPopOpen] = useState(false);
  const [chestOpen, setChestOpen] = useState(false);
  const [mirrorCopy, setMirrorCopy] = useState(true);
  const off = mode === 'none';
  const areal = AREAL.has(type) && type !== 'count';
  /** A highlighter has only its colour and opacity. */
  const hl = type === 'highlight';
  const measure = MEASURE.has(type);
  const stroke = !NO_STROKE.has(type);
  const textCtl = !NO_TEXT.has(type);
  const opacity = Math.round(((areal ? value.fillAlpha : value.strokeAlpha) ?? (hl ? 0.4 : areal ? 0.3 : 1)) * 100);
  const toggle = (k: 'labelBold' | 'labelItalic' | 'labelUnderline', fallback: boolean) => onPatch({ [k]: !(value[k] ?? fallback) });
  const metricHeight = value.dispUnit === 'mm' || value.dispUnit === 'cm' || value.dispUnit === 'm' || value.dispUnit === 'km';
  const heightText = value.wallHeight
    ? metricHeight
      ? `${+(value.wallHeight).toFixed(3)} m`
      : formatFeetInches(value.wallHeight / FT_TO_M)
    : '';
  const commitHeight = (txt: string) => {
    const t = txt.trim();
    if (!t) return onWallHeight?.(undefined);
    const metric = t.match(/^(\d+(?:\.\d+)?)\s*(mm|cm|m)$/i);
    if (metric) {
      const v = Number(metric[1]) * ({ mm: 0.001, cm: 0.01, m: 1 } as Record<string, number>)[metric[2]!.toLowerCase()]!;
      if (v > 0) onWallHeight?.(v);
      return;
    }
    const ft = parseFeetInches(/['"]/.test(t) || !metricHeight ? t : `${t}'`);
    if (ft && ft > 0) onWallHeight?.(ft * FT_TO_M);
  };
  return (
    <div
      className={clsx(
        // One compact row (wraps only when the window is too narrow for it).
        'flex min-h-[30px] flex-wrap items-center gap-x-1 gap-y-0.5 rounded-md border border-border bg-surface-secondary/60 px-1.5 py-0.5',
        off && 'opacity-70',
      )}
      role="toolbar"
      aria-label="Properties"
      data-testid="fsftm-properties-bar"
      data-mode={mode}
    >
      {/* FSFTM tool button: icon + name; the arrow opens Subject / Label /
          Layer / Set as Default / Add to Tool Chest (update 15). */}
      <div className="relative -my-0.5 shrink-0">
        <button
          type="button"
          disabled={off || !popover}
          onClick={() => { setPopOpen((v) => !v); setChestOpen(false); }}
          className="flex select-none items-center gap-1 rounded-t-md border-b-2 border-oe-blue bg-surface-primary px-2 pt-1 pb-0.5 text-[11px] font-bold text-oe-blue disabled:cursor-default"
          title={popover ? `${title} - Subject, Label, Layer, Set as Default, Add to Tool Chest` : title}
          data-testid="props-tab"
          aria-expanded={popOpen}
        >
          {popover?.icon && <popover.icon size={15} />}
          <span>{off ? 'Properties' : title}</span>
          {popover && !off && <ChevronDown size={11} />}
        </button>
        {popOpen && popover && !off && (
          <div className="absolute left-0 top-full z-50 mt-1 w-[330px] rounded-md border border-border bg-surface-elevated p-2.5 shadow-xl" data-testid="props-tool-popover">
            <div className="grid grid-cols-[52px_1fr] items-center gap-x-2 gap-y-1.5 text-[11px]">
              {/* Only what this tool has: a highlighter has no name or label; a text box or arrow has no measured label. */}
              {!hl && (
                <>
                  <span className="text-right text-content-secondary">Subject:</span>
                  <TextField value={popover.subject} onCommit={popover.onSubject} placeholder={`e.g. ${title} Measurement`} width="w-full" testId="pop-subject" />
                </>
              )}
              {!hl && (label !== undefined || mode === 'tool') && (
                <>
                  <span className="text-right text-content-secondary">Label:</span>
                  <TextField value={popover.label} onCommit={popover.onLabel} placeholder="e.g. W12x26" width="w-full" testId="pop-label" />
                </>
              )}
              {measure && (
                <>
                  <span className="text-right text-content-secondary">Measures:</span>
                  <span className="text-content-primary" data-testid="pop-measures">
                    {type === 'count' ? 'Count (each)' : type === 'volume' ? 'Volume' : areal ? 'Area and perimeter' : type === 'angle' ? 'Angle' : 'Length'}
                  </span>
                </>
              )}
              <span className="text-right text-content-secondary">Layer:</span>
              <select value={popover.layer} onChange={(e) => popover.onLayer(e.target.value)} className={clsx(sel, 'w-full')} data-testid="pop-layer">
                {Array.from(new Set([popover.layer, ...popover.layers])).filter(Boolean).map((g) => <option key={g} value={g}>{g}</option>)}
              </select>
            </div>
            <div className="mt-2.5 grid grid-cols-2 gap-2">
              <button type="button" onClick={() => { popover.onSetDefault(); setPopOpen(false); }} className="h-7 rounded border border-border bg-surface-primary text-[11px] hover:bg-surface-secondary" data-testid="pop-set-default">
                Set as Default
              </button>
              <div className="relative">
                <button type="button" onClick={() => setChestOpen((v) => !v)} className="flex h-7 w-full items-center justify-center gap-1 rounded border border-border bg-surface-primary text-[11px] hover:bg-surface-secondary" data-testid="pop-add-chest">
                  Add to Tool Chest <ChevronDown size={11} />
                </button>
                {chestOpen && (
                  <div className="absolute right-0 top-full z-50 mt-1 max-h-64 w-52 overflow-y-auto rounded border border-border bg-surface-elevated py-1 shadow-lg" data-testid="pop-chest-list">
                    {popover.chestSets.map((cs) => (
                      <button key={cs.id} type="button" onClick={() => { popover.onAddToChest(cs.id); setChestOpen(false); setPopOpen(false); }} className="block w-full truncate px-2 py-1 text-left text-[11px] hover:bg-oe-blue hover:text-white">
                        {cs.name}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
      {!hl && (subject !== undefined || label !== undefined) && (
        <Group title="Name">
      {!hl && subject !== undefined && (
        <Field label="Subject">
          <TextField value={subject} onCommit={(v) => onSubject?.(v)} placeholder="Subject" width="w-20" testId="props-subject" />
        </Field>
      )}
      {!hl && label !== undefined && (
        <Field label="Label">
          <TextField value={label} onCommit={(v) => onLabel?.(v)} placeholder="Label" width="w-20" testId="props-label" />
        </Field>
      )}
        </Group>
      )}
      <Group title={type === 'count' ? 'Marker' : hl ? 'Highlight' : 'Line'}>
      <Field label="Colour">
        {off ? (
          <input type="color" disabled value={value.color ?? defaults.color} readOnly className="h-6 w-7 rounded border border-border bg-transparent p-0 opacity-40" data-testid="props-color" />
        ) : (
          // FSFTM-style colour picklist (OE-DELIVERY 2026-11-08-stud-walls).
          <ColorPicklist value={value.color ?? defaults.color} onChange={(c) => c && onPatch({ color: c })} title="Colour" testId="props-color" size={22} />
        )}
      </Field>
      {type === 'count' && (
        <Field label="Shape">
          <CountShapePicker value={value.countShape ?? 'circle'} color={value.color ?? defaults.color} onChange={(s) => onPatch({ countShape: s })} disabled={off} />
        </Field>
      )}
      {type === 'count' && (
        <Field label="Size">
          <NumberCombo
            value={value.countSize ?? COUNT_MARK_R}
            onChange={(v) => onPatch({ countSize: v })}
            presets={[5, 10, 15, 20, 25, 30, 40, 50, 60, 80, 100]}
            unit="pt"
            min={COUNT_SIZE_MIN}
            max={COUNT_SIZE_MAX}
            step={1}
            disabled={off}
            title="Count marker size: type a value, or step it up / down"
            testId="props-count-size"
            inputClass="w-9"
          />
        </Field>
      )}
      {stroke && (<>
      <Field label="Style">
        <select disabled={off} value={value.lineStyle ?? 'solid'} onChange={(e) => onPatch({ lineStyle: e.target.value as PropsBarValue['lineStyle'] })} className={sel} data-testid="props-linestyle">
          <option value="solid">━━ Solid</option>
          <option value="dashed">╍╍ Dashed</option>
          <option value="dotted">┈┈ Dotted</option>
          <option value="dashdot">━·━ Dash-dot</option>
        </select>
      </Field>
      {LINE_ENDING_TYPES.has(type) && (
        <span className="inline-flex items-center gap-2" data-testid="props-line-endings">
          <LineEndingPicker label="Start" flip value={value.lineStart} onChange={(v) => onPatch({ lineStart: v })} disabled={off} testId="props-line-start" />
          <LineEndingPicker label="End" value={value.lineEnd} onChange={(v) => onPatch({ lineEnd: v })} disabled={off} testId="props-line-end" />
        </span>
      )}
      <Field label="Width">
        <NumberCombo
          value={value.strokeWidth ?? 2}
          onChange={(v) => onPatch({ strokeWidth: v })}
          presets={WIDTHS}
          unit="px"
          min={0.1}
          max={50}
          step={0.5}
          sliderMax={20}
          disabled={off}
          title="Line width: type a value, or pick one from the list"
          testId="props-width"
        />
      </Field>
      </>)}
      {(!areal || hl) && (
      <Field label="Opacity">
        <NumberCombo
          value={opacity}
          onChange={(pct) => {
            const v = Math.max(0, Math.min(100, pct)) / 100;
            onPatch(areal ? { fillAlpha: v } : { strokeAlpha: v });
          }}
          presets={OPACITIES}
          unit="%"
          min={0}
          max={100}
          step={5}
          disabled={off}
          title={areal ? 'Fill opacity: type a value, pick one, or drag the slider' : 'Opacity: type a value, pick one, or drag the slider'}
          testId="props-opacity"
        />
      </Field>
      )}
      </Group>
      {areal && !hl && type !== 'count' && (
        <Group title="Fill">
      {(
        <Field label="Colour">
          {off ? (
            <input type="color" disabled value={value.fillColor ?? value.color ?? defaults.color} readOnly className="h-6 w-7 rounded border border-border bg-transparent p-0 opacity-40" data-testid="props-fill" />
          ) : (
            <ColorPicklist value={value.fillColor ?? value.color ?? defaults.color} onChange={(c) => c && onPatch({ fillColor: c })} title="Fill" testId="props-fill" size={22} />
          )}
        </Field>
      )}
      <Field label="Opacity">
        <NumberCombo
          value={opacity}
          onChange={(pct) => {
            const v = Math.max(0, Math.min(100, pct)) / 100;
            onPatch(areal ? { fillAlpha: v } : { strokeAlpha: v });
          }}
          presets={OPACITIES}
          unit="%"
          min={0}
          max={100}
          step={5}
          disabled={off}
          title={areal ? 'Fill opacity: type a value, pick one, or drag the slider' : 'Opacity: type a value, pick one, or drag the slider'}
          testId="props-opacity"
        />
      </Field>
        </Group>
      )}
      {type === 'count' && (
        <Group title="Fill">
      {type === 'count' && (
        <Field label="Fill">
          {/* No fill by default: plain outlines. Picking a colour fills the
              markers (solid unless Fill Opacity is lowered); None clears it. */}
          <ColorPicklist
            value={(value.fillAlpha ?? 0) > 0 ? (value.fillColor ?? value.color ?? defaults.color) : null}
            allowNone
            onChange={(c) => onPatch(c ? { fillColor: c, ...((value.fillAlpha ?? 0) > 0 ? {} : { fillAlpha: 1 }) } : { fillAlpha: 0 })}
            title="Fill"
            testId="props-count-fill"
            size={22}
          />
        </Field>
      )}
      {type === 'count' && (value.fillAlpha ?? 0) > 0 && (
        <Field label="Fill Opacity">
          <NumberCombo
            value={Math.round((value.fillAlpha ?? 0) * 100)}
            onChange={(pct) => onPatch({ fillAlpha: Math.max(0, Math.min(100, pct)) / 100 })}
            presets={OPACITIES}
            unit="%"
            min={0}
            max={100}
            step={5}
            disabled={off}
            title="Fill opacity of the count markers"
            testId="props-count-fill-opacity"
          />
        </Field>
      )}
        </Group>
      )}
      {(((measure && type !== 'angle' && type !== 'count' && type !== 'area' && type !== 'volume' && (hasLengthUnit(type) || hasAreaUnit(type))) || (WALLABLE.has(type) && !!onWallHeight)) || !!extra) && (
        <Group title="Units">
      {measure && type !== 'angle' && type !== 'count' && type !== 'area' && type !== 'volume' && hasLengthUnit(type) && (
        <Field label="Units">
          <select disabled={off} value={value.dispUnit ?? ''} onChange={(e) => onPatch({ dispUnit: (e.target.value || undefined) as DispUnit | undefined })} className={sel} data-testid="props-unit">
            <option value="">Default</option>
            {DISP_UNITS.map((u) => (
              <option key={u.id} value={u.id}>{u.label}</option>
            ))}
          </select>
        </Field>
      )}
      {measure && type !== 'area' && type !== 'volume' && hasAreaUnit(type) && (WALLABLE.has(type) ? Boolean(value.wallHeight) : true) && (
        <Field label="Area">
          <select disabled={off} value={value.dispAreaUnit ?? ''} onChange={(e) => onPatch({ dispAreaUnit: (e.target.value || undefined) as AreaDispUnit | undefined })} className={sel} data-testid="props-area-unit">
            <option value="">Default</option>
            {AREA_DISP_UNITS.map((u) => (
              <option key={u.id} value={u.id}>{u.label}</option>
            ))}
          </select>
        </Field>
      )}
      {WALLABLE.has(type) && onWallHeight && (
        <Field label="Height">
          <TextField value={heightText} onCommit={commitHeight} placeholder={metricHeight ? '2.7 m' : "9'-0\""} width="w-20" testId="props-height" />
        </Field>
      )}
      {extra}
        </Group>
      )}
      {(measure || textCtl) && (
        <LabelPopover>
      {measure && (
      <Field label="Caption">
        <CaptionPicker disabled={off} options={captionOptionsFor(type)} value={value.captions} labelMode={value.labelMode} onChange={(c) => onPatch({ captions: c })} />
      </Field>
      )}
      {textCtl && (<>
      <Field label="Label Font">
        <select disabled={off} value={value.labelFont ?? defaults.font} onChange={(e) => onPatch({ labelFont: e.target.value })} className={clsx(sel, 'w-24')} data-testid="props-font">
          {Array.from(new Set([...FONTS, value.labelFont ?? defaults.font])).map((f) => (
            <option key={f} value={f}>{f}</option>
          ))}
        </select>
      </Field>
      <Field label="Label Size">
        <NumberCombo
          value={Math.round((value.labelTextSize ?? defaults.size) * 2) / 2}
          onChange={(s) => onPatch({ labelTextSize: s, labelMaterialSize: s, labelDimSize: s })}
          presets={SIZES}
          unit="pt"
          min={4}
          max={96}
          step={1}
          sliderMax={48}
          disabled={off}
          title="Text size: type a value, step it, or pick one"
          testId="props-text-size"
        />
      </Field>
      {off ? (
        <span className="h-6 w-7 shrink-0 rounded border border-border opacity-40" style={{ background: value.labelNameColor ?? value.color ?? defaults.textColor }} data-testid="props-text-color" />
      ) : (
        <ColorPicklist value={value.labelNameColor ?? value.color ?? defaults.textColor} onChange={(c) => c && onPatch({ labelNameColor: c, labelMaterialColor: c, labelDimColor: c })} title="Text colour" testId="props-text-color" size={22} />
      )}
      <div className="flex shrink-0 items-center rounded border border-border bg-surface-primary">
        {([
          ['labelBold', Bold, 'Bold', defaults.bold],
          ['labelItalic', Italic, 'Italic', defaults.italic],
          ['labelUnderline', Underline, 'Underline', false],
        ] as const).map(([k, Icon, name, fb]) => {
          const on = value[k] ?? fb;
          return (
            <button
              key={k}
              type="button"
              disabled={off}
              onClick={() => toggle(k, fb)}
              aria-pressed={on}
              title={name}
              aria-label={name}
              className={clsx('flex h-6 w-6 items-center justify-center disabled:opacity-40', on ? 'bg-oe-blue text-white' : 'text-content-secondary hover:bg-surface-tertiary')}
              data-testid={`props-${name.toLowerCase()}`}
            >
              <Icon size={12} />
            </button>
          );
        })}
      </div>
      </>)}
        </LabelPopover>
      )}
      {totals && !hl && (
        <>
          <Sep />
          <span className="shrink-0 select-none whitespace-nowrap text-[12px] font-bold tabular-nums text-content-primary" data-testid="props-totals">
            {type !== 'count' && <span className={lab}>Totals </span>}
            {totals}
          </span>
        </>
      )}
      {onCutout && mode === 'selection' && (type === 'area' || type === 'volume') && (
        <span className="flex shrink-0 items-center gap-1" data-testid="props-cutout">
          <span className={lab}>Cut out:</span>
          <button
            type="button"
            onClick={() => onCutout('polygon')}
            className="flex h-6 items-center gap-1 rounded border border-border px-2 text-[11px] font-semibold text-content-primary hover:border-oe-blue/60 hover:bg-oe-blue/5"
            title="Cut a hole out of this area (stairs, shafts ...): click its corners inside the area, double-click to finish"
            data-testid="props-cutout-polygon"
          >
            <Scissors size={11} />Hole
          </button>
          <button
            type="button"
            onClick={() => onCutout('ellipse')}
            className="flex h-6 items-center gap-1 rounded border border-border px-2 text-[11px] font-semibold text-content-primary hover:border-oe-blue/60 hover:bg-oe-blue/5"
            title="Cut a round hole out of this area: click its centre, then its edge"
            data-testid="props-cutout-ellipse"
          >
            <Circle size={11} />Round
          </button>
        </span>
      )}
      {(type === 'callout' || type === 'cloudPlus') && (
        <button
          type="button"
          disabled={off}
          onClick={() => onPatch({ autoSize: !value.autoSize })}
          aria-pressed={!!value.autoSize}
          className={clsx(
            'h-6 shrink-0 rounded border px-2 text-[11px] disabled:opacity-40',
            value.autoSize ? 'border-oe-blue bg-oe-blue/10 text-oe-blue' : 'border-border bg-surface-primary hover:bg-surface-secondary',
          )}
          title="Auto size: the comment box fits its text exactly (grows and shrinks with it)"
          data-testid="props-auto-size"
        >
          Auto size
        </button>
      )}
      {onLayoutFraming && mode === 'selection' && (type === 'area' || type === 'polygon') && (
        <button
          type="button"
          onClick={onLayoutFraming}
          className="flex h-6 shrink-0 items-center gap-1 rounded border border-oe-blue/50 bg-oe-blue/5 px-2 text-[11px] font-semibold text-oe-blue hover:bg-oe-blue/10"
          title="Place trusses / joists / hat channels across this outline at a spacing"
          data-testid="props-layout-framing"
        >
          Lay out framing
        </button>
      )}
      {popover && !off && (
        <span className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            onClick={popover.onSetDefault}
            className="h-6 rounded border border-border bg-surface-primary px-2 text-[11px] hover:bg-surface-secondary"
            title={mode === 'selection' ? 'New markups of this kind start with this look (this project)' : 'This tool starts with this look every time (this project)'}
            data-testid="props-set-default"
          >
            Set as Default
          </button>
          {popover.onResetDefault && (
            <button type="button" onClick={popover.onResetDefault} className="h-6 rounded px-1.5 text-[11px] font-medium text-content-secondary hover:bg-surface-secondary hover:text-content-primary" title="Back to the plain look (black line, no fill)" data-testid="props-reset-default">
              Reset
            </button>
          )}
        </span>
      )}
      {onMirror && mode === 'selection' && (
        <Group title="Mirror">
          <button
            type="button"
            onClick={() => onMirror('h', mirrorCopy)}
            className="flex h-6 items-center gap-1 rounded border border-border bg-surface-primary px-1.5 text-[11px] font-semibold text-content-primary hover:border-oe-blue/60 hover:bg-oe-blue/5"
            title={mirrorCopy ? 'Mirror a copy to the right of the selection (left-right)' : 'Flip the selection left-right in place'}
            data-testid="props-mirror-h"
          >
            <FlipHorizontal2 size={13} /><span className="sr-only">Left-Right</span>
          </button>
          <button
            type="button"
            onClick={() => onMirror('v', mirrorCopy)}
            className="flex h-6 items-center gap-1 rounded border border-border bg-surface-primary px-1.5 text-[11px] font-semibold text-content-primary hover:border-oe-blue/60 hover:bg-oe-blue/5"
            title={mirrorCopy ? 'Mirror a copy below the selection (top-bottom)' : 'Flip the selection top-bottom in place'}
            data-testid="props-mirror-v"
          >
            <FlipVertical2 size={13} /><span className="sr-only">Top-Bottom</span>
          </button>
          <label className="flex shrink-0 cursor-pointer items-center gap-1" title="On: the mirror image is a new copy beside the original. Off: the selection itself is flipped.">
            <input type="checkbox" checked={mirrorCopy} onChange={(e) => setMirrorCopy(e.target.checked)} className="h-3 w-3 accent-[#1f6fd1]" data-testid="props-mirror-copy" />
            <span className={lab}>Copy</span>
          </label>
        </Group>
      )}
      {onAddToChest && mode === 'selection' && (
        <button
          type="button"
          onClick={onAddToChest}
          className="ml-auto flex h-6 shrink-0 items-center gap-1 rounded border border-border bg-surface-primary px-2 text-[11px] font-semibold text-content-secondary hover:border-oe-blue hover:text-oe-blue"
          title="Add the selected markups to the Tool Chest"
          data-testid="props-add-to-chest"
        >
          <Briefcase size={12} /><span className="sr-only">Add to Tool Chest</span>
        </button>
      )}
      {off && <span className="ml-1 shrink-0 text-[11px] text-content-secondary">Select a markup or pick a tool to change its properties</span>}
    </div>
  );
}
