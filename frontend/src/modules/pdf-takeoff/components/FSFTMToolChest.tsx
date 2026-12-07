// OE-DELIVERY: 2026-11-02-fsftm-tool-chest
/**
 * FSFTM-style Tool Chest panel: collapsible tool sets with a preview
 * tile per tool, Drawing / Properties mode per set, icon or list view, drag a
 * tool to another set, add the selected markups as tools, rename / delete.
 */
import { useEffect, useState, type ReactNode } from 'react';
import clsx from 'clsx';
import NumberCombo from './NumberCombo';
import ColorPicklist from './ColorPicklist';
import CountShapePicker, { CountShapeIcon } from './CountShapePicker';
import type { CountShape } from '../data/count-shapes';
import type { LineStyle, ToolStyle } from '../data/fsftm-style';
import type { ToolIcon } from './fsftm-icons';
import {
  ChevronDown,
  ChevronRight,
  MoreHorizontal,
  FolderPlus,
  LayoutGrid,
  Info,
  Library,
  SquarePlus,
  List,
  Paintbrush,
  PenTool,
  Pencil,
  Plus,
  Trash2,
  X,
  Copy,
  Palette,
  Hash,
  Check,
  type LucideIcon,
} from 'lucide-react';
import {
  FAMILY_NAMES,
  RECENT_ID,
  addItem,
  addSet,
  displayDesignation,
  newId,
  shapeFamily,
  type ShapeFamily,
  deleteSet,
  moveItem,
  patchItem,
  patchSet,
  removeItem,
  type ChestItem,
  type ChestSet,
} from '../data/tool-chest-sets';

interface Props {
  sets: ChestSet[];
  onChange: (sets: ChestSet[]) => void;
  /** Draw with this tool (Drawing mode, or nothing selected). */
  onUse: (item: ChestItem) => void;
  /** Apply this tool's properties to the selected markups (Properties mode). */
  onApply: (item: ChestItem) => void;
  /** Add the selected markups to a set as tools. */
  onAddSelection: (setId: string) => void;
  selectionCount: number;
  activeItemId: string | null;
  iconFor: (tool: string) => ToolIcon | LucideIcon | undefined;
  typeLabel: (tool: string) => string;
  /** Extra sections under the sets. */
  children?: ReactNode;
  /** Tool types offered by "New tool". */
  toolTypes: { tool: string; label: string }[];
  /** Re-add the structural (W / WT / HSS / L / CFS / deck) tool sets. */
  onAddStructural?: () => void;
}

const DASH: Record<string, string | undefined> = { dashed: '5 3', dotted: '1 3', dashdot: '7 3 1 3' };
const AREAL = new Set(['area', 'rectarea', 'volume', 'polygon', 'rectangle', 'ellipse', 'cloud', 'highlight', 'dynamicFill', 'polygonCutout', 'ellipseCutout']);

/** Cross-section drawing of a member family (structural tools). */
function ShapeGlyph({ fam, color }: { fam: ShapeFamily; color: string }) {
  const sw = { stroke: color, strokeWidth: 3, fill: 'none', strokeLinejoin: 'miter' as const };
  switch (fam) {
    case 'W':
      return (<g fill={color}><rect x="6" y="5" width="18" height="3.5" /><rect x="13.3" y="8.5" width="3.4" height="13" /><rect x="6" y="21.5" width="18" height="3.5" /></g>);
    case 'WT':
      return (<g fill={color}><rect x="6" y="6" width="18" height="3.5" /><rect x="13.3" y="9.5" width="3.4" height="15" /></g>);
    case 'HSS':
      return <rect x="7.5" y="6.5" width="15" height="17" rx="1.5" {...sw} />;
    case 'HSSR':
      return <circle cx="15" cy="15" r="8.5" {...sw} />;
    case 'L':
      return <path d="M9 5 V23.5 H25" {...sw} />;
    case 'C':
      return <path d="M23 6.5 H9.5 V23.5 H23" {...sw} />;
    case 'CFS-S':
      return <path d="M20 10 V6.5 H10 V23.5 H20 V20" {...sw} strokeWidth={2.4} />;
    case 'CFS-T':
      return <path d="M8 8 V23 H22 V8" {...sw} strokeWidth={2.4} />;
    case 'DECK':
      return <path d="M2 19 H6 L8.5 10 H12.5 L15 19 H18 L20.5 10 H24.5 L27 19 H29" {...sw} strokeWidth={2} />;
    case 'HDR':
      return (<g {...sw} strokeWidth={2.2}><path d="M6 7 H24 V23 H6 Z" /><path d="M15 7 V23" /></g>);
    case 'JAMB':
      return (<g {...sw} strokeWidth={2.2}><path d="M13 6 H7 V24 H13" /><path d="M17 6 H23 V24 H17" /></g>);
    case 'HAT':
      return <path d="M3 21 H9 V9 H21 V21 H27" {...sw} strokeWidth={2.2} />;
    case 'JOIST':
      return (<g {...sw} strokeWidth={1.8}><path d="M3 8 H27 M3 22 H27" /><path d="M3 22 L7 8 L11 22 L15 8 L19 22 L23 8 L27 22" /></g>);
    default:
      return null;
  }
}


/** The tool form: "New tool" for a set, and a tool's Properties (its info) when
 *  editing. The Look starts EMPTY: a colour, width or style the user does not
 *  set is left out of the tool, so the colour picked later on the top bar is the
 *  one that shows. A count tool gets a marker shape and size, an area tool a fill. */
function ToolForm({ toolTypes, initial, onSave, onCancel }: { toolTypes: { tool: string; label: string }[]; initial?: ChestItem; onSave: (it: ChestItem) => void; onCancel: () => void }) {
  const st = initial?.style ?? {};
  const [tool, setTool] = useState(initial?.tool ?? (toolTypes.some((t) => t.tool === 'distance') ? 'distance' : toolTypes[0]?.tool ?? 'distance'));
  const [subject, setSubject] = useState(initial?.subject ?? '');
  const [label, setLabel] = useState(initial?.label ?? '');
  const [color, setColor] = useState<string | undefined>(st.color);
  const [width, setWidth] = useState<number | undefined>(st.strokeWidth);
  const [line, setLine] = useState<LineStyle | undefined>(st.lineStyle);
  const [fill, setFill] = useState<string | undefined>(st.fillColor);
  const [shape, setShape] = useState<CountShape | undefined>(st.countShape);
  const [size, setSize] = useState<number | undefined>(st.countSize);
  const isCount = tool === 'count';
  const isAreal = AREAL.has(tool);
  const fam = shapeFamily(label, subject);
  const inp = 'h-6 w-full rounded border border-border bg-surface-primary px-1 text-[11px]';
  return (
    <div className="space-y-1 border-t border-border p-1.5 text-[10px]" data-testid={initial ? 'chest-edit-tool' : 'chest-new-tool'}>
      <div className="grid grid-cols-[52px_1fr] items-center gap-1">
        <span className="text-content-tertiary">Type</span>
        <select value={tool} onChange={(e) => setTool(e.target.value)} className={inp} data-testid="chest-new-type">
          {toolTypes.map((t) => <option key={t.tool} value={t.tool}>{t.label}</option>)}
        </select>
        <span className="text-content-tertiary">Subject</span>
        <input value={subject} onChange={(e) => setSubject(e.target.value)} onKeyDown={(e) => e.stopPropagation()} placeholder="W Beam" className={inp} data-testid="chest-new-subject" />
        <span className="text-content-tertiary">Label</span>
        <input value={label} onChange={(e) => setLabel(e.target.value)} onKeyDown={(e) => e.stopPropagation()} placeholder="W12X26" className={inp} data-testid="chest-new-label" />
        <span className="text-content-tertiary">Look</span>
        <span className="flex flex-wrap items-center gap-1">
          <ColorPicklist value={color ?? '#000000'} onChange={(c) => c && setColor(c)} title="Colour (leave it to use the colour chosen on the top bar)" testId="chest-tool-colour" size={22} />
          {isCount ? (
            <>
              <CountShapePicker value={shape ?? 'circle'} color={color ?? '#000000'} onChange={(s) => setShape(s)} />
              <NumberCombo value={size ?? 30} onChange={(v) => setSize(v)} presets={[10, 15, 20, 25, 30, 40, 50, 60, 80]} unit="size" min={1} max={100} step={1} title="Marker size" testId="chest-new-count-size" inputClass="w-9" />
            </>
          ) : (
            <>
              {isAreal && (
                <ColorPicklist value={fill ?? null} allowNone onChange={(c) => setFill(c ?? undefined)} title="Fill colour (none by default)" testId="chest-tool-fill" size={22} />
              )}
              <NumberCombo value={width ?? 2} onChange={(v) => setWidth(v)} presets={[0.5, 1, 1.5, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20]} unit="px" min={0.5} max={50} step={0.5} title="Line width" testId="chest-new-width" inputClass="w-9" />
              <select value={line ?? 'solid'} onChange={(e) => setLine(e.target.value as LineStyle)} className="h-6 min-w-0 flex-1 rounded border border-border bg-surface-primary px-1 text-[11px]">
                <option value="solid">Solid</option>
                <option value="dashed">Dashed</option>
                <option value="dotted">Dotted</option>
                <option value="dashdot">Dash-dot</option>
              </select>
            </>
          )}
        </span>
      </div>
      {fam && <p className="text-content-tertiary">Shows as: <b>{FAMILY_NAMES[fam]}</b></p>}
      <div className="flex justify-end gap-1 pt-0.5">
        <button type="button" onClick={onCancel} className="rounded px-2 py-0.5 text-content-secondary hover:bg-surface-tertiary">{initial ? 'Close' : 'Cancel'}</button>
        <button
          type="button"
          disabled={!label.trim() && !subject.trim()}
          onClick={() => {
            const lab = label.trim().toUpperCase() || undefined;
            const subj = subject.trim() || (fam ? FAMILY_NAMES[fam] : undefined);
            const style: ToolStyle = { ...(initial?.style ?? {}) };
            // Only what the user set: a field left alone stays out of the tool.
            const put = <K extends keyof ToolStyle>(k: K, v: ToolStyle[K] | undefined) => { if (v === undefined) delete style[k]; else style[k] = v; };
            put('color', color);
            if (isCount) { put('countShape', shape); put('countSize', size); put('strokeWidth', undefined); put('lineStyle', undefined); put('fillColor', undefined); }
            else { put('strokeWidth', width); put('lineStyle', line); put('fillColor', isAreal ? fill : undefined); put('countShape', undefined); put('countSize', undefined); }
            const autoName = lab || subj || tool;
            const keepName = initial && initial.name !== (initial.label || initial.subject || initial.tool) ? initial.name : autoName;
            onSave({
              ...(initial ?? {}),
              id: initial?.id ?? newId('tool'),
              name: keepName,
              tool,
              subject: subj,
              label: lab,
              style,
            });
          }}
          className="rounded bg-oe-blue px-2 py-0.5 font-semibold text-white disabled:opacity-40"
          data-testid="chest-new-save"
        >
          {initial ? 'Save changes' : 'Save tool'}
        </button>
      </div>
    </div>
  );
}

/** Each member family and tool kind has its own colour, so tools are told apart by their look
 *  (interface only - the colour a tool DRAWS with is still the one set on it). */
const FAMILY_TONE: Record<string, string> = {
  W: 'bg-blue-500/15 text-blue-500',
  WT: 'bg-teal-500/15 text-teal-500',
  HSS: 'bg-purple-500/15 text-purple-500',
  HSSR: 'bg-violet-500/15 text-violet-500',
  L: 'bg-orange-500/15 text-orange-500',
  C: 'bg-green-500/15 text-green-500',
  'CFS-S': 'bg-rose-500/15 text-rose-500',
  'CFS-T': 'bg-pink-500/15 text-pink-500',
  DECK: 'bg-amber-500/15 text-amber-500',
  JOIST: 'bg-lime-500/15 text-lime-500',
  HDR: 'bg-cyan-500/15 text-cyan-500',
  JAMB: 'bg-yellow-500/15 text-yellow-500',
  HAT: 'bg-slate-500/15 text-slate-400',
};
function toneFor(item: ChestItem): string {
  const fam = shapeFamily(item.label, item.name, item.subject);
  if (fam && FAMILY_TONE[fam]) return FAMILY_TONE[fam]!;
  if (item.tool === 'count') return 'bg-amber-500/15 text-amber-500';
  if (item.tool === 'distance' || item.tool === 'polyline') return 'bg-oe-blue/15 text-oe-blue';
  if (AREAL.has(item.tool) || item.tool === 'perimeter') return 'bg-emerald-500/15 text-emerald-500';
  if (item.tool === 'text' || item.tool === 'callout' || item.tool === 'stamp') return 'bg-fuchsia-500/15 text-fuchsia-500';
  return 'bg-slate-500/15 text-slate-400';
}

/** The coloured tool badge on a tool's picture: length = blue, count = amber, area / volume = green,
 *  anything else grey - so a length tool and a count tool of the same member are told apart at a glance. */
function ToolBadge({ tool, Icon }: { tool: string; Icon?: ToolIcon | LucideIcon }) {
  if (!Icon) return null;
  const kind = tool === 'count' ? { c: 'bg-amber-500', n: 'Count tool' } : ['distance', 'polyline'].includes(tool) ? { c: 'bg-oe-blue', n: 'Length tool' } : AREAL.has(tool) || tool === 'perimeter' ? { c: 'bg-emerald-600', n: 'Area tool' } : { c: 'bg-slate-500', n: 'Tool' };
  return (
    <span className={clsx('absolute -bottom-1.5 -right-1.5 flex h-4 w-4 items-center justify-center rounded-full border border-white text-white shadow', kind.c)} title={kind.n} data-testid="chest-tool-badge" data-tool={tool}>
      <Icon size={10} />
    </span>
  );
}

/** Small drawing of how the tool's markup looks (colour, line, fill). */
function Preview({ item, Icon, size }: { item: ChestItem; Icon?: ToolIcon | LucideIcon; size: number }) {
  const s = item.style;
  const color = s.color ?? '#3B82F6';
  const fam = shapeFamily(item.label, item.name, item.subject);
  // A count tool is about the COUNT: its picture is the symbol it marks each spot with, several of them
  // - not the member's cross-section - so it can never be mistaken for a length tool.
  if (item.tool === 'count') {
    const shape = s.countShape ?? 'circle';
    const c = s.color ?? '#f59e0b';
    const mark = Math.max(10, Math.round(size * 0.42));
    return (
      <span className="relative inline-flex shrink-0 flex-wrap content-center items-center justify-center gap-0 rounded border border-amber-400 bg-amber-50" style={{ width: size, height: size }} title="Count tool" data-testid="chest-count-preview">
        <span className="flex w-full justify-center"><CountShapeIcon shape={shape} color={c} size={mark} /></span>
        <span className="flex w-full justify-center gap-0.5">
          <CountShapeIcon shape={shape} color={c} size={mark} />
          <CountShapeIcon shape={shape} color={c} size={mark} />
        </span>
        <ToolBadge tool={item.tool} Icon={Icon} />
      </span>
    );
  }
  if (fam) {
    return (
      <span className="relative inline-flex shrink-0 items-center justify-center rounded border border-border bg-white" style={{ width: size, height: size }} title={FAMILY_NAMES[fam]}>
        <svg width={size - 8} height={size - 8} viewBox="0 0 30 30" aria-hidden="true"><ShapeGlyph fam={fam} color={color} /></svg>
        <ToolBadge tool={item.tool} Icon={Icon} />
      </span>
    );
  }
  const w = Math.max(1, Math.min(6, (s.strokeWidth ?? 2) * 0.8));
  const dash = s.lineStyle ? DASH[s.lineStyle] : undefined;
  return (
    <span className="relative inline-flex shrink-0 items-center justify-center rounded border border-border bg-white" style={{ width: size, height: size }}>
      <svg width={size - 6} height={size - 6} viewBox="0 0 30 30" aria-hidden="true">
        {item.tool === 'count' ? (
          <circle cx="15" cy="15" r="7" fill={color} fillOpacity={s.fillAlpha ?? 0.6} stroke={color} strokeWidth={1.5} />
        ) : AREAL.has(item.tool) ? (
          <rect x="4" y="7" width="22" height="16" fill={s.fillColor ?? color} fillOpacity={s.fillAlpha ?? 0.3} stroke={color} strokeWidth={w} strokeDasharray={dash} />
        ) : item.tool === 'text' || item.tool === 'callout' || item.tool === 'stamp' ? (
          <text x="15" y="20" textAnchor="middle" fontSize="14" fontWeight={s.labelBold ? 700 : 500} fontStyle={s.labelItalic ? 'italic' : undefined} fill={s.labelNameColor ?? color}>Aa</text>
        ) : (
          <line x1="4" y1="22" x2="26" y2="8" stroke={color} strokeOpacity={s.strokeAlpha ?? 1} strokeWidth={w} strokeDasharray={dash} strokeLinecap="round" />
        )}
      </svg>
      <ToolBadge tool={item.tool} Icon={Icon} />
    </span>
  );
}

export function FSFTMToolChest({ sets, onChange, onUse, onApply, onAddSelection, selectionCount, activeItemId, iconFor, typeLabel, children, toolTypes, onAddStructural }: Props) {
  const [creatingIn, setCreatingIn] = useState<string | null>(null);
  /** The tool whose Properties (info) are open for editing. */
  const [editing, setEditing] = useState<{ setId: string; itemId: string } | null>(null);
  const [view, setView] = useState<'icons' | 'list'>(() => {
    try { return localStorage.getItem('takeoff.toolChest.view') === 'list' ? 'list' : 'icons'; } catch { return 'icons'; }
  });
  const [renaming, setRenaming] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropSet, setDropSet] = useState<string | null>(null);
  /** Right-click menu on a chest tool (OE-DELIVERY 2026-11-25-fsftm-pdf). */
  const [itemMenu, setItemMenu] = useState<{ x: number; y: number; setId: string; itemId: string } | null>(null);
  const [colorFor, setColorFor] = useState<string | null>(null);
  const openItemMenu = (e: React.MouseEvent, setId: string, itemId: string) => {
    e.preventDefault();
    e.stopPropagation();
    setItemMenu({ x: Math.min(e.clientX, window.innerWidth - 210), y: Math.min(e.clientY, window.innerHeight - 260), setId, itemId });
  };
  const setViewMode = (v: 'icons' | 'list') => {
    setView(v);
    try { localStorage.setItem('takeoff.toolChest.view', v); } catch { /* ignore */ }
    // The top switch changes every set; each set's own menu changes just it.
    if (sets.some((s) => s.view && s.view !== v)) onChange(sets.map((s) => (s.view ? { ...s, view: v } : s)));
  };
  /** Which set's Symbol / Detail menu is open. */
  const [viewMenuFor, setViewMenuFor] = useState<string | null>(null);
  // Esc closes the Symbol / Detail menu (and does not reach the drawing).
  useEffect(() => {
    if (!viewMenuFor) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setViewMenuFor(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [viewMenuFor]);

  const nameInput = (id: string, value: string, commit: (v: string) => void) => (
    <input
      autoFocus
      defaultValue={value}
      onClick={(e) => e.stopPropagation()}
      onBlur={(e) => { commit(e.target.value.trim() || value); setRenaming(null); }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') setRenaming(null);
      }}
      className="w-full min-w-0 rounded border border-oe-blue bg-surface-primary px-1 text-[11px]"
      data-testid={`chest-rename-${id}`}
    />
  );

  return (
    <div className="flex flex-col gap-2" data-testid="fsftm-tool-chest">
      <div className="flex items-center gap-1 border-b border-border pb-1.5">
        <span className="flex-1 text-[11px] font-bold uppercase tracking-wider text-content-tertiary">Tool Chest</span>
        {onAddStructural && (
          <button
            type="button"
            onClick={onAddStructural}
            className="flex h-6 w-6 items-center justify-center rounded text-content-secondary hover:bg-surface-tertiary"
            title="Add the structural tool sets (W, WT, HSS, L, CFS, deck)"
            aria-label="Add structural tool sets"
            data-testid="chest-add-structural"
          >
            <Library size={14} />
          </button>
        )}
        <button
          type="button"
          onClick={() => onChange(addSet(sets, `Tool Set ${sets.length}`))}
          className="flex h-6 w-6 items-center justify-center rounded text-content-secondary hover:bg-surface-tertiary"
          title="New tool set"
          aria-label="New tool set"
          data-testid="chest-add-set"
        >
          <FolderPlus size={14} />
        </button>
        <div className="flex rounded border border-border">
          {(['icons', 'list'] as const).map((v) => {
            const VIcon = v === 'icons' ? LayoutGrid : List;
            return (
              <button
                key={v}
                type="button"
                onClick={() => setViewMode(v)}
                aria-pressed={view === v}
                title={v === 'icons' ? 'Symbol view (every set): tool icons' : 'Detail view (every set): tools as a list with names'}
                className={clsx('flex h-6 w-6 items-center justify-center', view === v ? 'bg-oe-blue text-white' : 'text-content-secondary hover:bg-surface-tertiary')}
                data-testid={`chest-view-${v}`}
              >
                <VIcon size={12} />
              </button>
            );
          })}
        </div>
      </div>

      {sets.map((set) => {
        const open = !set.collapsed;
        return (
          <section
            key={set.id}
            className={clsx('rounded-md border', dropSet === set.id ? 'border-oe-blue bg-oe-blue/5' : 'border-border/70')}
            onDragOver={(e) => {
              if (!dragId || set.id === RECENT_ID) return;
              e.preventDefault();
              setDropSet(set.id);
            }}
            onDragLeave={() => setDropSet((d) => (d === set.id ? null : d))}
            onDrop={(e) => {
              e.preventDefault();
              if (dragId) onChange(moveItem(sets, dragId, set.id));
              setDragId(null);
              setDropSet(null);
            }}
            data-testid={`chest-set-${set.id}`}
          >
            <header className="group flex items-center gap-1 bg-surface-secondary/60 px-1.5 py-1">
              <button
                type="button"
                onClick={() => onChange(patchSet(sets, set.id, { collapsed: open }))}
                className="flex min-w-0 flex-1 items-center gap-1 text-left"
                aria-expanded={open}
              >
                {open ? <ChevronDown size={12} className="shrink-0 text-content-tertiary" /> : <ChevronRight size={12} className="shrink-0 text-content-tertiary" />}
                {renaming === set.id ? (
                  nameInput(set.id, set.name, (v) => onChange(patchSet(sets, set.id, { name: v })))
                ) : (
                  <span className="truncate text-[11px] font-semibold text-content-primary">{set.name}</span>
                )}
                <span className="shrink-0 text-[10px] text-content-tertiary">({set.items.length})</span>
              </button>
              <button
                type="button"
                onClick={() => onChange(patchSet(sets, set.id, { mode: set.mode === 'drawing' ? 'properties' : 'drawing' }))}
                className={clsx('flex h-5 items-center gap-0.5 rounded px-1 text-[9px] font-semibold', set.mode === 'properties' ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300' : 'bg-oe-blue/10 text-oe-blue')}
                title={set.mode === 'properties' ? 'Properties mode: clicking a tool applies its properties to the selected markups' : 'Drawing mode: clicking a tool starts drawing with it'}
                data-testid={`chest-mode-${set.id}`}
              >
                {set.mode === 'properties' ? <Paintbrush size={10} /> : <PenTool size={10} />}
                {set.mode === 'properties' ? 'Properties' : 'Drawing'}
              </button>
              {/* One menu for the set (view, new tool, add selected, rename, delete) - the header stays tidy. */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setViewMenuFor((v) => (v === set.id ? null : set.id))}
                  className="flex h-6 w-6 items-center justify-center rounded text-content-secondary hover:bg-surface-tertiary"
                  title="Set menu: view, new tool, add selected markups, rename, delete"
                  aria-label="Set menu"
                  aria-haspopup="menu"
                  aria-expanded={viewMenuFor === set.id}
                  data-testid={`chest-set-view-${set.id}`}
                >
                  <MoreHorizontal size={14} />
                </button>
                {viewMenuFor === set.id && (
                  <>
                    <div className="fixed inset-0 z-40" onClick={() => setViewMenuFor(null)} aria-hidden="true" />
                    <div role="menu" className="absolute right-0 top-7 z-50 w-48 rounded-md border border-border bg-surface-primary py-1 shadow-xl" data-testid={`chest-set-view-menu-${set.id}`}>
                      <p className="px-2.5 pb-0.5 pt-1 text-[9px] font-semibold uppercase tracking-wide text-content-tertiary">View</p>
                      {(['icons', 'list'] as const).map((v) => {
                        const VIcon = v === 'icons' ? LayoutGrid : List;
                        const on = (set.view ?? view) === v;
                        return (
                          <button
                            key={v}
                            type="button"
                            role="menuitemradio"
                            aria-checked={on}
                            onClick={() => { onChange(patchSet(sets, set.id, { view: v, collapsed: false })); setViewMenuFor(null); }}
                            className={clsx('flex w-full items-center gap-2 px-2.5 py-1 text-left text-[12px]', on ? 'bg-oe-blue/15 text-oe-blue' : 'text-content-primary hover:bg-surface-secondary')}
                            data-testid={`chest-set-view-${v}-${set.id}`}
                          >
                            <VIcon size={13} />
                            {v === 'icons' ? 'Symbol' : 'Detail'}
                          </button>
                        );
                      })}
                      {!set.recent && (
                        <>
                          <div className="my-1 border-t border-border" />
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => { setViewMenuFor(null); setCreatingIn(set.id); if (set.collapsed) onChange(patchSet(sets, set.id, { collapsed: false })); }}
                            className="flex w-full items-center gap-2 px-2.5 py-1 text-left text-[12px] text-content-primary hover:bg-surface-secondary"
                            data-testid={`chest-new-${set.id}`}
                          >
                            <SquarePlus size={13} /> New tool
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            disabled={selectionCount === 0}
                            onClick={() => { setViewMenuFor(null); onAddSelection(set.id); }}
                            className="flex w-full items-center gap-2 px-2.5 py-1 text-left text-[12px] text-content-primary hover:bg-surface-secondary disabled:opacity-40 disabled:hover:bg-transparent"
                            title={selectionCount ? `Add ${selectionCount} selected markup${selectionCount === 1 ? '' : 's'} as tools` : 'Select markups first'}
                            data-testid={`chest-add-selection-${set.id}`}
                          >
                            <Plus size={13} /> Add selected markups{selectionCount ? ` (${selectionCount})` : ''}
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => { setViewMenuFor(null); setRenaming(set.id); }}
                            className="flex w-full items-center gap-2 px-2.5 py-1 text-left text-[12px] text-content-primary hover:bg-surface-secondary"
                          >
                            <Pencil size={12} /> Rename set
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => { setViewMenuFor(null); if (set.items.length === 0 || window.confirm(`Delete tool set "${set.name}" and its ${set.items.length} tools?`)) onChange(deleteSet(sets, set.id)); }}
                            className="flex w-full items-center gap-2 px-2.5 py-1 text-left text-[12px] text-red-600 hover:bg-surface-secondary"
                          >
                            <Trash2 size={12} /> Delete set
                          </button>
                        </>
                      )}
                      {set.recent && set.items.length > 0 && (
                        <>
                          <div className="my-1 border-t border-border" />
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => { setViewMenuFor(null); onChange(patchSet(sets, set.id, { items: [] })); }}
                            className="flex w-full items-center gap-2 px-2.5 py-1 text-left text-[12px] text-red-600 hover:bg-surface-secondary"
                          >
                            <Trash2 size={12} /> Clear recent tools
                          </button>
                        </>
                      )}
                    </div>
                  </>
                )}
              </div>
            </header>
            {colorFor && set.items.some((it) => it.id === colorFor) && (() => {
              const it = set.items.find((x) => x.id === colorFor)!;
              return (
                <div className="flex items-center gap-2 border-b border-border/60 bg-surface-secondary/40 px-2 py-1.5 text-[11px]" data-testid="chest-change-colors">
                  <span className="min-w-0 flex-1 truncate">Colours of <b>{displayDesignation(it.name)}</b></span>
                  <span className="text-content-tertiary">Line</span>
                  <ColorPicklist value={it.style.color ?? '#3B82F6'} onChange={(c) => c && onChange(patchItem(sets, it.id, { style: { ...it.style, color: c } }))} title="Line colour" testId="chest-color-line" />
                  <span className="text-content-tertiary">Fill</span>
                  <ColorPicklist value={it.style.fillColor ?? null} allowNone onChange={(c) => onChange(patchItem(sets, it.id, { style: { ...it.style, fillColor: c ?? undefined } }))} title="Fill colour" testId="chest-color-fill" />
                  <span className="text-content-tertiary">Width</span>
                  <NumberCombo value={it.style.strokeWidth ?? 2} onChange={(v) => onChange(patchItem(sets, it.id, { style: { ...it.style, strokeWidth: v } }))} presets={[0.5, 1, 1.5, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20]} unit="px" min={0.5} max={50} step={0.5} title="Line width" testId="chest-color-width" inputClass="w-9" />
                  <span className="text-content-tertiary">Opacity</span>
                  <NumberCombo value={Math.round((it.style.strokeAlpha ?? 1) * 100)} onChange={(v) => onChange(patchItem(sets, it.id, { style: { ...it.style, strokeAlpha: v / 100 } }))} presets={[10, 20, 25, 30, 40, 50, 60, 70, 75, 80, 90, 100]} unit="%" min={5} max={100} step={5} title="Line opacity" testId="chest-color-opacity" inputClass="w-9" />
                  <button type="button" onClick={() => setColorFor(null)} className="rounded px-1.5 py-0.5 text-[10px] font-semibold text-oe-blue hover:bg-oe-blue/10">Done</button>
                </div>
              );
            })()}
            {creatingIn === set.id && (
              <ToolForm
                toolTypes={toolTypes}
                onCancel={() => setCreatingIn(null)}
                onSave={(it) => { onChange(addItem(sets, set.id, it)); setCreatingIn(null); }}
              />
            )}
            {editing?.setId === set.id && (() => {
              const it = set.items.find((x) => x.id === editing.itemId);
              if (!it) return null;
              return (
                <ToolForm
                  key={it.id}
                  initial={it}
                  toolTypes={toolTypes}
                  onCancel={() => setEditing(null)}
                  onSave={(next) => { onChange(patchItem(sets, it.id, next)); setEditing(null); }}
                />
              );
            })()}
            {open && (
              set.items.length === 0 ? (
                <p className="px-2 py-2 text-[10px] italic text-content-tertiary">
                  {set.recent ? 'Tools you draw with appear here.' : 'Press the new-tool button to make a tool, select markups and press + to add them, or drag a tool here.'}
                </p>
              ) : (set.view ?? view) === 'icons' ? (
                <div className="grid grid-cols-[repeat(auto-fill,minmax(58px,1fr))] gap-1 p-1.5">
                  {set.items.map((item) => (
                    <div key={item.id} className="group relative">
                      <button
                        type="button"
                        draggable
                        onDragStart={() => setDragId(item.id)}
                        onDragEnd={() => { setDragId(null); setDropSet(null); }}
                        onClick={() => (set.mode === 'properties' ? (selectionCount > 0 ? onApply(item) : setEditing({ setId: set.id, itemId: item.id })) : onUse(item))}
                        onDoubleClick={() => setRenaming(item.id)}
                        onContextMenu={(e) => openItemMenu(e, set.id, item.id)}
                        className={clsx(
                          'flex w-full flex-col items-center gap-0.5 rounded p-1 text-center transition-colors',
                          activeItemId === item.id ? 'bg-oe-blue/15 ring-1 ring-oe-blue' : 'hover:bg-surface-secondary',
                        )}
                        title={[displayDesignation(item.name), item.subject && `Subject: ${item.subject}`, typeLabel(item.tool)].filter(Boolean).join('\n')}
                        data-testid={`chest-item-${item.id}`}
                      >
                        <Preview item={item} Icon={iconFor(item.tool)} size={34} />
                        {renaming === item.id ? (
                          nameInput(item.id, item.name, (v) => onChange(patchItem(sets, item.id, { name: v })))
                        ) : (
                          <span className={clsx('line-clamp-2 w-full break-words rounded px-0.5 text-[9px] font-medium leading-tight', toneFor(item))}>{displayDesignation(item.name)}</span>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => onChange(removeItem(sets, item.id))}
                        className="absolute right-0 top-0 hidden h-4 w-4 items-center justify-center rounded-full bg-surface-primary text-content-tertiary shadow hover:text-red-500 group-hover:flex"
                        title="Remove tool"
                        aria-label="Remove tool"
                      >
                        <X size={9} />
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <ul className="divide-y divide-border/50">
                  {set.items.map((item) => (
                    <li
                      key={item.id}
                      draggable
                      onDragStart={() => setDragId(item.id)}
                      onDragEnd={() => { setDragId(null); setDropSet(null); }}
                      onContextMenu={(e) => openItemMenu(e, set.id, item.id)}
                      className={clsx('group flex items-center gap-2 px-1.5 py-1', activeItemId === item.id ? 'bg-oe-blue/10' : 'hover:bg-surface-secondary/60')}
                    >
                      <button
                        type="button"
                        onClick={() => (set.mode === 'properties' ? (selectionCount > 0 ? onApply(item) : setEditing({ setId: set.id, itemId: item.id })) : onUse(item))}
                        className="flex min-w-0 flex-1 items-center gap-2 text-left"
                        data-testid={`chest-item-${item.id}`}
                      >
                        <Preview item={item} Icon={iconFor(item.tool)} size={26} />
                        <span className="min-w-0 flex-1">
                          {renaming === item.id ? (
                            nameInput(item.id, item.name, (v) => onChange(patchItem(sets, item.id, { name: v })))
                          ) : (
                            <span className={clsx('inline-block max-w-full truncate rounded px-1.5 py-0.5 align-middle text-[11px] font-semibold', toneFor(item))}>{displayDesignation(item.name)}</span>
                          )}
                        </span>
                      </button>
                      <button type="button" onClick={() => setRenaming(item.id)} className="hidden text-content-tertiary hover:text-oe-blue group-hover:block" title="Rename" aria-label="Rename">
                        <Pencil size={11} />
                      </button>
                      <button type="button" onClick={() => onChange(removeItem(sets, item.id))} className="hidden text-content-tertiary hover:text-red-500 group-hover:block" title="Remove tool" aria-label="Remove tool">
                        <X size={12} />
                      </button>
                    </li>
                  ))}
                </ul>
              )
            )}
          </section>
        );
      })}
      <p className="text-[10px] leading-snug text-content-tertiary">
        Click a tool to draw with it. Sets in Properties mode apply the tool to the selected markups instead (with nothing selected the tool still draws). Right-click a tool for more. Drag tools between sets; double-click to rename.
      </p>
      {itemMenu && (() => {
        const set = sets.find((x) => x.id === itemMenu.setId);
        const item = set?.items.find((x) => x.id === itemMenu.itemId);
        if (!set || !item) return null;
        const close = () => setItemMenu(null);
        const row = 'flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-content-primary hover:bg-surface-secondary disabled:opacity-40 disabled:hover:bg-transparent';
        const targetSet = set.recent ? (sets.find((x) => !x.recent)?.id ?? set.id) : set.id;
        return (
          <div className="fixed inset-0 z-[90]" onClick={close} onContextMenu={(e) => { e.preventDefault(); close(); }}>
            <div
              className="absolute w-[200px] rounded-md border border-border bg-surface-elevated py-1 shadow-xl"
              style={{ left: itemMenu.x, top: itemMenu.y }}
              onClick={(e) => e.stopPropagation()}
              role="menu"
              data-testid="chest-item-menu"
            >
              <button type="button" role="menuitem" className={row} data-testid="chest-menu-duplicate" onClick={() => {
                onChange(addItem(sets, targetSet, { ...item, id: newId('tool'), name: `${item.name} (copy)`, style: { ...item.style } }));
                close();
              }}>
                <Copy size={13} />Duplicate
              </button>
              <button type="button" role="menuitem" className={row} data-testid="chest-menu-info" onClick={() => { setEditing({ setId: set.id, itemId: item.id }); close(); }}>
                <Info size={13} />Properties…
              </button>
              <button type="button" role="menuitem" className={row} data-testid="chest-menu-colors" onClick={() => { setColorFor(item.id); close(); }}>
                <Palette size={13} />Change Colors…
              </button>
              <button type="button" role="menuitem" className={row} disabled={selectionCount === 0} title={selectionCount ? 'Apply this tool\'s properties to the selected markups' : 'Select markups first'} data-testid="chest-menu-paint" onClick={() => { onApply(item); close(); }}>
                <Paintbrush size={13} />Paint Format{selectionCount ? ` (${selectionCount})` : ''}
              </button>
              <div className="my-1 border-t border-border" />
              <button type="button" role="menuitem" className={row} disabled={item.tool === 'count'} data-testid="chest-menu-count" onClick={() => {
                onChange(addItem(sets, targetSet, { ...item, id: newId('tool'), tool: 'count', name: `${item.name} count`, style: { ...item.style } }));
                close();
              }}>
                <Hash size={13} />Create Count
              </button>
              <button type="button" role="menuitem" className={row} data-testid="chest-menu-draw" onClick={() => { onUse(item); close(); }}>
                <PenTool size={13} />Draw with this tool
              </button>
              <div className="my-1 border-t border-border" />
              <button type="button" role="menuitem" className={row} disabled={!!set.recent} data-testid="chest-menu-delete" onClick={() => { onChange(removeItem(sets, item.id)); close(); }}>
                <X size={13} />Delete
              </button>
              <div className="my-1 border-t border-border" />
              <button type="button" role="menuitemcheckbox" aria-checked={set.mode === 'properties'} className={row} data-testid="chest-menu-properties-mode" onClick={() => {
                onChange(patchSet(sets, set.id, { mode: set.mode === 'properties' ? 'drawing' : 'properties' }));
                close();
              }}>
                {set.mode === 'properties' ? <Check size={13} /> : <span className="inline-block w-[13px]" />}Properties Mode
              </button>
            </div>
          </div>
        );
      })()}
      {children}
    </div>
  );
}
