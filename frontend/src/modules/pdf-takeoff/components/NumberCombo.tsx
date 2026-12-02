/**
 * A number the user can set three ways (line width, opacity ...):
 *  - type any value in the box (Enter / Tab / click away commits, Esc reverts,
 *    Up / Down step it),
 *  - or step it with the small up / down buttons (hold to keep stepping).
 * Values are clamped to [min, max].
 */
import { useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import { ChevronDown, ChevronUp } from 'lucide-react';

interface Props {
  value: number;
  onChange: (v: number) => void;
  /** Kept for callers (no drop-down list any more). */
  presets?: readonly number[];
  unit: string;
  min: number;
  max: number;
  step?: number;
  /** Kept for callers; the drop-down is a plain list now (no slider). */
  sliderMax?: number;
  disabled?: boolean;
  testId: string;
  title?: string;
  /** Width class of the typing box. */
  inputClass?: string;
}

const box =
  'h-6 rounded-l border border-border bg-surface-primary px-1 text-right text-[11px] tabular-nums text-content-primary focus:border-oe-blue focus:outline-none disabled:opacity-40';

const fmt = (v: number) => String(Math.round(v * 100) / 100);

export default function NumberCombo({ value, onChange, unit, min, max, step = 1, disabled, testId, title, inputClass = 'w-11' }: Props) {
  const [draft, setDraft] = useState(fmt(value));
  /** Latest value for the hold-to-repeat stepper. */
  const valueRef = useRef(value);
  valueRef.current = value;
  const holdRef = useRef<{ t?: number; i?: number }>({});
  const stopHold = () => {
    window.clearTimeout(holdRef.current.t);
    window.clearInterval(holdRef.current.i);
    holdRef.current = {};
  };
  useEffect(() => stopHold, []);
  useEffect(() => setDraft(fmt(value)), [value]);

  const clamp = (v: number) => Math.max(min, Math.min(max, v));
  /** One step up or down, snapped to the step so 1.3 + 0.5 reads 1.5. */
  const stepBy = (dir: 1 | -1) => {
    const cur = valueRef.current;
    const snapped = dir > 0 ? Math.floor(cur / step + 1e-9) * step + step : Math.ceil(cur / step - 1e-9) * step - step;
    const v = clamp(Math.round(snapped * 1000) / 1000);
    valueRef.current = v;
    setDraft(fmt(v));
    if (v !== cur) onChange(v);
  };
  const startHold = (dir: 1 | -1) => {
    stopHold();
    stepBy(dir);
    holdRef.current.t = window.setTimeout(() => {
      holdRef.current.i = window.setInterval(() => stepBy(dir), 70);
    }, 380);
  };
  const commit = (txt: string) => {
    const n = Number(String(txt).replace(',', '.').replace(/[^\d.+-]/g, ''));
    if (!Number.isFinite(n) || txt.trim() === '') {
      setDraft(fmt(value));
      return;
    }
    const v = clamp(n);
    setDraft(fmt(v));
    if (v !== value) onChange(v);
  };

  return (
    <span className="relative inline-flex items-center" title={title}>
      <input
        type="text"
        inputMode="decimal"
        disabled={disabled}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => commit(draft)}
        onFocus={(e) => e.target.select()}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') {
            commit(draft);
            (e.target as HTMLInputElement).blur();
          } else if (e.key === 'Escape') {
            setDraft(fmt(value));
            (e.target as HTMLInputElement).blur();
          } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            const v = clamp((Number(draft) || value) + (e.key === 'ArrowUp' ? step : -step));
            setDraft(fmt(v));
            onChange(v);
          }
        }}
        className={clsx(box, inputClass)}
        aria-label={title}
        data-testid={testId}
      />
      <span className="flex h-6 w-3.5 flex-col overflow-hidden rounded-r border border-l-0 border-border bg-surface-primary">
        {([1, -1] as const).map((dir) => (
          <button
            key={dir}
            type="button"
            tabIndex={-1}
            disabled={disabled || (dir > 0 ? value >= max : value <= min)}
            onMouseDown={(e) => e.preventDefault()}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.preventDefault();
              startHold(dir);
            }}
            onPointerUp={stopHold}
            onPointerLeave={stopHold}
            onPointerCancel={stopHold}
            className="flex flex-1 items-center justify-center text-content-tertiary hover:bg-surface-secondary hover:text-content-primary disabled:opacity-30"
            aria-label={`${dir > 0 ? 'Increase' : 'Decrease'} ${title ?? 'value'}`}
            data-testid={`${testId}-${dir > 0 ? 'up' : 'down'}`}
          >
            {dir > 0 ? <ChevronUp size={8} /> : <ChevronDown size={8} />}
          </button>
        ))}
      </span>
      <span className="ml-0.5 select-none text-[10px] text-content-tertiary">{unit}</span>
    </span>
  );
}
