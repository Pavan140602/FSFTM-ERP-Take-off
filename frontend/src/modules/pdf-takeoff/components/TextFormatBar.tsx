// OE-DELIVERY: 2026-11-07-text-box
/**
 * Text Box properties bar, like FSFTM's text toolbar: font, size, bold /
 * italic / underline / strike-through, alignment, text colour, fill, border
 * and opacity. Floats over the sheet above the text box being edited or
 * selected, and sets the default for new boxes when the Text Box tool is
 * active with nothing selected.
 *
 * Every control keeps focus off itself where it can (buttons use
 * onMouseDown preventDefault) so typing in the box is not interrupted; the
 * editor treats a blur into this bar as "still editing".
 */
import { AlignCenter, AlignLeft, AlignRight, Bold, Italic, Strikethrough, Underline } from 'lucide-react';
import type { BorderStyle, TextAlign, TextStyle } from '../data/text-box';
import { TEXT_FONTS, TEXT_SIZES } from '../data/text-box';
import ColorPicklist from './ColorPicklist';
import NumberCombo from './NumberCombo';

export interface TextFormatBarProps {
  style: TextStyle;
  /** Colour the text follows when it has none of its own. */
  markupColour: string;
  onChange: (patch: Partial<TextStyle>) => void;
  /** What the bar applies to, shown at its start. */
  caption?: string;
  /** Save this look as the project's default for new text boxes. */
  onSetDefault?: () => void;
  /** Back to the plain look for new text boxes. */
  onResetDefault?: () => void;
  /** Callouts: the arrows' colour and width (the box has its own Text /
   *  Fill / Border colours). */
  arrow?: { colour: string; width: number; onColour: (c: string) => void; onWidth: (w: number) => void };
  /** Callouts: start adding arrows to the selected callout. */
  onAddArrow?: () => void;
  /** Add Arrow is on (clicks add arrows). */
  addingArrow?: boolean;
  /** Who Set as Default / Reset speak about (default "text boxes"). */
  noun?: string;
}

const keep = (e: React.MouseEvent) => e.preventDefault();
/** Every control has a name in front of it, so it is clear what it changes. */
const NAME = 'select-none text-[10px] font-medium uppercase tracking-wide text-content-tertiary';
/** One group of related controls in its own rounded card. */
function Card({ children }: { children: React.ReactNode }) {
  return <div className="flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-border bg-surface-primary px-2">{children}</div>;
}
const PCTS = [0, 10, 20, 25, 30, 40, 50, 60, 70, 75, 80, 90, 100];

function Toggle({ on, title, onClick, children, testId }: { on: boolean; title: string; onClick: () => void; children: React.ReactNode; testId: string }) {
  return (
    <button
      type="button"
      title={title}
      aria-pressed={on}
      onMouseDown={keep}
      onClick={onClick}
      data-testid={testId}
      className={`flex h-6 w-6 items-center justify-center rounded ${on ? 'bg-oe-blue/15 text-oe-blue' : 'text-content-secondary hover:bg-surface-secondary'}`}
    >
      {children}
    </button>
  );
}

function Swatch({ value, title, onPick, testId, none }: { value: string | null; title: string; onPick: (v: string | null) => void; testId: string; none?: boolean }) {
  // FSFTM-style colour picklist (OE-DELIVERY 2026-11-08-stud-walls).
  return <ColorPicklist value={value} onChange={onPick} allowNone={none} title={title} testId={testId} />;
}

export function NativeSwatch({ value, title, onPick, testId, none }: { value: string | null; title: string; onPick: (v: string | null) => void; testId: string; none?: boolean }) {
  return (
    <span className="flex items-center gap-0.5" title={title}>
      <label className="relative h-5 w-5 cursor-pointer overflow-hidden rounded border border-border" data-testid={testId}>
        <span className="absolute inset-0" style={value ? { background: value } : { background: 'repeating-linear-gradient(45deg,#fff 0 3px,#e5e7eb 3px 6px)' }} />
        <input
          type="color"
          className="absolute inset-0 cursor-pointer opacity-0"
          value={value ?? '#ffffff'}
          onChange={(e) => onPick(e.target.value)}
        />
      </label>
      {none && (
        <button
          type="button"
          onMouseDown={keep}
          onClick={() => onPick(null)}
          title={`No ${title.toLowerCase()}`}
          className={`rounded px-1 text-[10px] ${value === null ? 'bg-oe-blue/15 text-oe-blue' : 'text-content-tertiary hover:bg-surface-secondary'}`}
          data-testid={`${testId}-none`}
        >
          none
        </button>
      )}
    </span>
  );
}

export default function TextFormatBar({ style, markupColour, onChange, caption, onSetDefault, onResetDefault, arrow, onAddArrow, addingArrow, noun = 'text boxes' }: TextFormatBarProps) {
  const textColour = style.color || markupColour;
  const border = style.border === undefined ? textColour : style.border;
  return (
    <div
      className="flex min-h-[44px] flex-wrap items-center gap-x-2 gap-y-1.5 rounded-lg border border-border bg-surface-secondary/90 px-2 py-1.5 text-[11px] text-content-primary shadow-lg"
      data-testid="text-format-bar"
      data-text-format-bar=""
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      {caption && <span className="flex h-8 shrink-0 items-center rounded-md border border-oe-blue/40 bg-oe-blue/10 px-2.5 text-[12px] font-bold text-oe-blue">{caption}</span>}
      {arrow && (
        <Card>
          <span className={NAME}>Arrow</span>
          <Swatch value={arrow.colour} title="Arrow colour (the arrows and their lines)" onPick={(v) => v && arrow.onColour(v)} testId="callout-arrow-colour" />
          <NumberCombo value={arrow.width} onChange={arrow.onWidth} presets={[0.5, 1, 1.5, 2, 3, 4, 6]} unit="px" min={0.25} max={20} step={0.5} sliderMax={10} title="Arrow line width" testId="callout-arrow-width" inputClass="w-9" />
          {onAddArrow && (
            <button
              type="button"
              onMouseDown={keep}
              onClick={onAddArrow}
              aria-pressed={!!addingArrow}
              className={addingArrow ? 'h-6 rounded border border-oe-blue bg-oe-blue px-2 font-semibold text-white' : 'h-6 rounded border border-border bg-surface-primary px-2 font-semibold hover:bg-surface-secondary'}
              title="Add one more arrow to this callout: then click the point it should point at (Esc cancels)"
              data-testid="callout-add-arrow"
            >
              {addingArrow ? 'Click where it points (Esc)' : '+ Add Arrow'}
            </button>
          )}
        </Card>
      )}
      <Card>
      <span className={NAME}>Font</span>
      <select
        value={TEXT_FONTS.includes(style.font as (typeof TEXT_FONTS)[number]) ? style.font : 'Arial'}
        onChange={(e) => onChange({ font: e.target.value })}
        className="h-6 rounded border border-border bg-surface-primary px-1"
        style={{ fontFamily: style.font }}
        title="Font"
        data-testid="text-font"
      >
        {TEXT_FONTS.map((f) => (
          <option key={f} value={f} style={{ fontFamily: f }}>
            {f}
          </option>
        ))}
      </select>
      <span className={NAME}>Size</span>
      <NumberCombo value={style.size} onChange={(v) => onChange({ size: v })} presets={TEXT_SIZES} unit="pt" min={2} max={400} step={1} sliderMax={72} title="Font size" testId="text-size" />
      </Card>
      <Card>
      <Toggle on={style.bold} title="Bold (Ctrl+B)" onClick={() => onChange({ bold: !style.bold })} testId="text-bold">
        <Bold size={13} />
      </Toggle>
      <Toggle on={style.italic} title="Italic (Ctrl+I)" onClick={() => onChange({ italic: !style.italic })} testId="text-italic">
        <Italic size={13} />
      </Toggle>
      <Toggle on={style.underline} title="Underline (Ctrl+U)" onClick={() => onChange({ underline: !style.underline })} testId="text-underline">
        <Underline size={13} />
      </Toggle>
      <Toggle on={style.strike} title="Strike-through" onClick={() => onChange({ strike: !style.strike })} testId="text-strike">
        <Strikethrough size={13} />
      </Toggle>
      </Card>
      <Card>
      {(['left', 'center', 'right'] as TextAlign[]).map((a) => (
        <Toggle key={a} on={style.align === a} title={`Align ${a}`} onClick={() => onChange({ align: a })} testId={`text-align-${a}`}>
          {a === 'left' ? <AlignLeft size={13} /> : a === 'center' ? <AlignCenter size={13} /> : <AlignRight size={13} />}
        </Toggle>
      ))}
      </Card>
      <Card>
      <span className={NAME}>Text</span>
      <Swatch value={textColour} title="Text colour" onPick={(v) => onChange({ color: v ?? undefined })} testId="text-colour" />
      <span className={NAME}>Fill</span>
      <Swatch value={style.fill} title="Fill" onPick={(v) => onChange({ fill: v })} testId="text-fill" none />
      {style.fill && (
        <NumberCombo value={Math.round(style.fillAlpha * 100)} onChange={(v) => onChange({ fillAlpha: v / 100 })} presets={PCTS} unit="%" min={0} max={100} step={5} title="Fill opacity" testId="text-fill-alpha" inputClass="w-9" />
      )}
      <span className={NAME}>Border</span>
      <Swatch value={border} title="Border" onPick={(v) => onChange({ border: v })} testId="text-border" none />
      {border && (
        <>
          <NumberCombo value={style.borderWidth} onChange={(v) => onChange({ borderWidth: v })} presets={[0.5, 1, 1.5, 2, 3, 4, 6, 8, 10]} unit="pt" min={0.25} max={20} step={0.5} sliderMax={10} title="Border width" testId="text-border-width" inputClass="w-9" />
          <select
            value={style.borderStyle}
            onChange={(e) => onChange({ borderStyle: e.target.value as BorderStyle })}
            className="h-6 rounded border border-border bg-surface-primary px-0.5"
            title="Border style"
            data-testid="text-border-style"
          >
            <option value="solid">Solid</option>
            <option value="dashed">Dashed</option>
            <option value="dotted">Dotted</option>
            <option value="cloud">Cloud</option>
          </select>
        </>
      )}

      </Card>
      <Card>
      <button
        type="button"
        onMouseDown={keep}
        onClick={() => onChange({ autoSize: !style.autoSize })}
        aria-pressed={!!style.autoSize}
        className={
          style.autoSize
            ? 'h-6 rounded border border-oe-blue bg-oe-blue/10 px-2 text-oe-blue'
            : 'h-6 rounded border border-border bg-surface-primary px-2 hover:bg-surface-secondary'
        }
        title="Auto size: the box grows and shrinks to fit its text (dragging a size handle turns it off)"
        data-testid="text-auto-size"
      >
        Auto size
      </button>
      {onSetDefault && (
        <button type="button" onMouseDown={keep} onClick={onSetDefault} className="h-6 rounded border border-border bg-surface-primary px-2 hover:bg-surface-secondary" title={`New ${noun} in this project start with this look`} data-testid="text-set-default">
          Set as Default
        </button>
      )}
      {onResetDefault && (
        <button type="button" onMouseDown={keep} onClick={onResetDefault} className="h-6 rounded px-1.5 text-content-tertiary hover:bg-surface-secondary hover:text-content-primary" title={`New ${noun} start plain again (black text, thin border, no fill)`} data-testid="text-reset-default">
          Reset
        </button>
      )}
      </Card>
    </div>
  );
}
