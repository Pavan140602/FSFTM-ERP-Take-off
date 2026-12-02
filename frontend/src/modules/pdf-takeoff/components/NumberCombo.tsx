/**
 * A number the user can set three ways (line width, opacity ...):
 *  - type any value in the box (Enter / Tab / click away commits, Esc reverts,
 *    Up / Down step it),
 *  - open the arrow and pick a preset,
 *  - or drag the slider in the same drop-down.
 * Values are clamped to [min, max].
 */
import { useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import { ChevronDown } from 'lucide-react';

interface Props {
  value: number;
  onChange: (v: number) => void;
  presets: readonly number[];
  unit: string;
  min: number;
  max: number;
  step?: number;
  /** Slider range when it differs from [min, max] (e.g. widths 0.25 - 20). */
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

export default function NumberCombo({ value, onChange, presets, unit, min, max, step = 1, sliderMax, disabled, testId, title, inputClass = 'w-11' }: Props) {
  const [draft, setDraft] = useState(fmt(value));
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLSpanElement>(null);
  useEffect(() => setDraft(fmt(value)), [value]);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  const clamp = (v: number) => Math.max(min, Math.min(max, v));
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
    <span ref={wrapRef} className="relative inline-flex items-center" title={title}>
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
      <button
        type="button"
        disabled={disabled}
        onClick={(e) => {
          e.preventDefault();
          setOpen((o) => !o);
        }}
        className="flex h-6 w-4 items-center justify-center rounded-r border border-l-0 border-border bg-surface-primary text-content-tertiary hover:bg-surface-secondary disabled:opacity-40"
        aria-label={`${title ?? 'Value'} options`}
        aria-expanded={open}
        data-testid={`${testId}-menu`}
      >
        <ChevronDown size={10} />
      </button>
      <span className="ml-0.5 select-none text-[10px] text-content-tertiary">{unit}</span>
      {open && (
        <span
          className="absolute left-0 top-full z-50 mt-1 flex w-36 flex-col rounded-md border border-border bg-surface-elevated p-1.5 shadow-xl"
          role="listbox"
          data-testid={`${testId}-list`}
        >
          <input
            type="range"
            min={min}
            max={sliderMax ?? max}
            step={step}
            value={Math.min(sliderMax ?? max, value)}
            onChange={(e) => onChange(clamp(Number(e.target.value)))}
            className="mb-1 w-full accent-oe-blue"
            aria-label={`${title ?? 'Value'} slider`}
            data-testid={`${testId}-slider`}
          />
          <span className="max-h-56 overflow-y-auto">
            {presets.map((p) => (
              <button
                key={p}
                type="button"
                role="option"
                aria-selected={p === value}
                onClick={() => {
                  onChange(clamp(p));
                  setOpen(false);
                }}
                className={clsx(
                  'block w-full rounded px-2 py-0.5 text-left text-[11px] tabular-nums',
                  p === value ? 'bg-oe-blue text-white' : 'text-content-primary hover:bg-surface-secondary',
                )}
                data-testid={`${testId}-preset-${fmt(p)}`}
              >
                {fmt(p)} {unit}
              </button>
            ))}
          </span>
        </span>
      )}
    </span>
  );
}
