/** Pick the symbol a count marks each spot with (Properties bar). */
import { useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import { ChevronDown } from 'lucide-react';
import { COUNT_SHAPES, COUNT_SHAPE_LABELS, countShapeSvgPath, isLineShape, type CountShape } from '../data/count-shapes';

export function CountShapeIcon({ shape, color = 'currentColor', size = 16 }: { shape: CountShape; color?: string; size?: number }) {
  const line = isLineShape(shape);
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path d={countShapeSvgPath(shape)} fill={line ? 'none' : color} fillOpacity={0.45} stroke={color} strokeWidth={line ? 2.5 : 1.8} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

export default function CountShapePicker({ value, color, onChange, disabled }: { value: CountShape; color?: string; onChange: (s: CountShape) => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close, true);
    return () => document.removeEventListener('mousedown', close, true);
  }, [open]);
  return (
    <span ref={ref} className="relative inline-flex">
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        className="flex h-6 items-center gap-0.5 rounded border border-border bg-surface-primary px-1 hover:bg-surface-secondary disabled:opacity-40"
        title={`Count shape: ${COUNT_SHAPE_LABELS[value]}`}
        aria-expanded={open}
        data-testid="props-count-shape"
      >
        <span className="text-content-primary"><CountShapeIcon shape={value} size={18} /></span>
        {color && <span className="h-2.5 w-2.5 rounded-sm border border-border" style={{ background: color }} aria-hidden="true" />}
        <ChevronDown size={10} className="text-content-tertiary" />
      </button>
      {open && (
        <span className="absolute left-0 top-full z-50 mt-1 grid w-52 grid-cols-2 gap-1 rounded-md border border-border bg-surface-elevated p-1.5 shadow-xl" role="listbox" data-testid="props-count-shape-list">
          {COUNT_SHAPES.map((s) => (
            <button
              key={s}
              type="button"
              role="option"
              aria-selected={s === value}
              onClick={() => {
                onChange(s);
                setOpen(false);
              }}
              className={clsx(
                'flex items-center gap-2 whitespace-nowrap rounded px-2 py-1.5 text-left text-[12px] font-medium',
                s === value ? 'bg-oe-blue text-white' : 'text-content-primary hover:bg-surface-secondary',
              )}
              data-testid={`props-count-shape-${s}`}
            >
              <CountShapeIcon shape={s} size={18} />
              {COUNT_SHAPE_LABELS[s]}
            </button>
          ))}
        </span>
      )}
    </span>
  );
}
