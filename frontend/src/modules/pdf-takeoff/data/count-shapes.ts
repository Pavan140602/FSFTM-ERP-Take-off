/**
 * Count marker shapes: the symbol drawn at every counted spot (circle,
 * square, triangle, diamond, wide flange, star, cross, check). Offsets are in
 * marker radii, screen orientation (y down).
 */
/** Marker radius in PDF units: it scales with the sheet like a printed
 *  symbol (never smaller than a few screen pixels). */
export const COUNT_MARK_R = 30;

/** Marker size limits (radius, PDF units) for the Size box. */
export const COUNT_SIZE_MIN = 1;
export const COUNT_SIZE_MAX = 100;

/** A count's marker radius: its own Size, else the default. */
export function countRadius(m: { countSize?: number }): number {
  const v = m.countSize;
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(COUNT_SIZE_MAX, Math.max(COUNT_SIZE_MIN, v)) : COUNT_MARK_R;
}

/** Outline width for a marker of radius ``r`` (thin, so shapes stay crisp). */
export function countMarkLineWidth(shape: CountShape, r: number, minPx: number): number {
  return Math.max(minPx, r * (isLineShape(shape) ? 0.22 : 0.1));
}

export const COUNT_SHAPES = ['circle', 'square', 'triangle', 'diamond', 'wideFlange', 'star', 'cross', 'check'] as const;
export type CountShape = (typeof COUNT_SHAPES)[number];

export const COUNT_SHAPE_LABELS: Record<CountShape, string> = {
  circle: 'Circle',
  square: 'Square',
  triangle: 'Triangle',
  diamond: 'Diamond',
  wideFlange: 'Wide flange',
  star: 'Star',
  cross: 'Cross',
  check: 'Check',
};

export function isCountShape(v: unknown): v is CountShape {
  return typeof v === 'string' && (COUNT_SHAPES as readonly string[]).includes(v);
}

export interface ShapePart {
  /** Points as multiples of the radius, y down. */
  pts: [number, number][];
  closed: boolean;
}

/** The outline of a shape (empty for the circle, drawn as an arc). */
export function countShapeParts(shape: CountShape): ShapePart[] {
  switch (shape) {
    case 'square':
      return [{ closed: true, pts: [[-0.85, -0.85], [0.85, -0.85], [0.85, 0.85], [-0.85, 0.85]] }];
    case 'triangle':
      return [{ closed: true, pts: [[0, -1], [0.95, 0.75], [-0.95, 0.75]] }];
    case 'diamond':
      return [{ closed: true, pts: [[0, -1], [1, 0], [0, 1], [-1, 0]] }];
    case 'wideFlange': {
      // I-beam section: two flanges joined by a web.
      const t = 0.32;
      const w = 0.17;
      return [{
        closed: true,
        pts: [[-1, -1], [1, -1], [1, -1 + t], [w, -1 + t], [w, 1 - t], [1, 1 - t], [1, 1], [-1, 1], [-1, 1 - t], [-w, 1 - t], [-w, -1 + t], [-1, -1 + t]],
      }];
    }
    case 'star': {
      const pts: [number, number][] = [];
      for (let i = 0; i < 10; i++) {
        const r = i % 2 === 0 ? 1 : 0.45;
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        pts.push([Math.cos(a) * r, Math.sin(a) * r]);
      }
      return [{ closed: true, pts }];
    }
    case 'cross':
      return [{ closed: false, pts: [[-0.8, -0.8], [0.8, 0.8]] }, { closed: false, pts: [[0.8, -0.8], [-0.8, 0.8]] }];
    case 'check':
      return [{ closed: false, pts: [[-0.85, 0.05], [-0.25, 0.7], [0.9, -0.75]] }];
    default:
      return [];
  }
}

/** Shapes drawn as lines only (no fill). */
export function isLineShape(shape: CountShape): boolean {
  return shape === 'cross' || shape === 'check';
}

/** Trace the marker at (x, y) with radius r on a canvas path. */
export function traceCountShape(
  ctx: Pick<CanvasRenderingContext2D, 'arc' | 'moveTo' | 'lineTo' | 'closePath'>,
  shape: CountShape,
  x: number,
  y: number,
  r: number,
): void {
  const parts = countShapeParts(shape);
  if (parts.length === 0) {
    ctx.moveTo(x + r, y);
    ctx.arc(x, y, r, 0, Math.PI * 2);
    return;
  }
  for (const p of parts) {
    p.pts.forEach(([dx, dy], i) => (i === 0 ? ctx.moveTo(x + dx * r, y + dy * r) : ctx.lineTo(x + dx * r, y + dy * r)));
    if (p.closed) ctx.closePath();
  }
}

/** SVG path data of a shape in a 24 x 24 box (picker icons). */
export function countShapeSvgPath(shape: CountShape): string {
  const parts = countShapeParts(shape);
  const c = 12;
  const r = 8;
  if (parts.length === 0) return `M ${c + r} ${c} A ${r} ${r} 0 1 0 ${c - r} ${c} A ${r} ${r} 0 1 0 ${c + r} ${c} Z`;
  return parts
    .map((p) => p.pts.map(([dx, dy], i) => `${i === 0 ? 'M' : 'L'} ${(c + dx * r).toFixed(2)} ${(c + dy * r).toFixed(2)}`).join(' ') + (p.closed ? ' Z' : ''))
    .join(' ');
}
