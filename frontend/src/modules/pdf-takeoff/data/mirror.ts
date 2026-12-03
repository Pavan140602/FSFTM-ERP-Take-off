/**
 * Mirror markups across a vertical (left-right) or horizontal (top-bottom)
 * line. Points flip about the line; a box that has a size of its own (a text
 * box, stamp or a callout's comment box) keeps reading the right way round -
 * only its place flips, and a callout's turn and knees follow.
 */
import type { Point } from './hit-test';

export type MirrorAxis = 'h' | 'v';

interface MirrorInput {
  type: string;
  points: Point[];
  width?: number;
  height?: number;
  calloutRot?: number;
  calloutKnees?: Partial<Record<'left' | 'right' | 'top' | 'bottom', number>>;
  holes?: Point[][];
}

/** Types whose box (anchor + width / height) sits beside their points. */
const BOX_AT_0 = new Set(['text', 'stamp']);

/** Markups that cannot be mirrored (layout-derived). */
export const NOT_MIRRORABLE = new Set(['legend', 'dynamicFill']);

/** The box of a markup that has one: [x0, y0, x1, y1], or null. */
function boxOf(m: MirrorInput): [number, number, number, number] | null {
  const w = m.width ?? 0;
  const h = m.height ?? 0;
  if (m.type === 'callout' && m.points[1] && w > 0) return [m.points[1].x, m.points[1].y, m.points[1].x + w, m.points[1].y + h];
  if (BOX_AT_0.has(m.type) && m.points[0] && w > 0) return [m.points[0].x, m.points[0].y, m.points[0].x + w, m.points[0].y + h];
  return null;
}

/** The bounds of several markups (points and boxes). */
export function mirrorBounds(ms: MirrorInput[]): { minX: number; minY: number; maxX: number; maxY: number } | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const m of ms) {
    for (const p of m.points) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
    const b = boxOf(m);
    if (b) {
      minX = Math.min(minX, b[0]);
      minY = Math.min(minY, b[1]);
      maxX = Math.max(maxX, b[2]);
      maxY = Math.max(maxY, b[3]);
    }
  }
  return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null;
}

const flip = (v: number, c: number) => 2 * c - v;

/** What changes when ``m`` is mirrored about the line at ``c`` (x = c for
 *  ``'h'``, y = c for ``'v'``). */
export function mirrorPatch(m: MirrorInput, axis: MirrorAxis, c: number): { points: Point[]; holes?: Point[][]; calloutRot?: number; calloutKnees?: MirrorInput['calloutKnees'] } {
  const mp = (p: Point): Point => (axis === 'h' ? { x: flip(p.x, c), y: p.y } : { x: p.x, y: flip(p.y, c) });
  const w = m.width ?? 0;
  const h = m.height ?? 0;
  const points = m.points.map(mp);
  // A box keeps its size and reading direction: its top-left lands where the
  // mirrored box's top-left is.
  const boxAnchor = (p: Point): Point => (axis === 'h' ? { x: flip(p.x + w, c), y: p.y } : { x: p.x, y: flip(p.y + h, c) });
  if (m.type === 'callout' && m.points[1] && w > 0) points[1] = boxAnchor(m.points[1]);
  else if (BOX_AT_0.has(m.type) && m.points[0] && w > 0) points[0] = boxAnchor(m.points[0]);
  const out: { points: Point[]; holes?: Point[][]; calloutRot?: number; calloutKnees?: MirrorInput['calloutKnees'] } = { points };
  if (m.holes) out.holes = m.holes.map((hole) => hole.map(mp));
  if (m.type === 'callout') {
    // A mirror reverses the turn; the knees on the mirrored side swap.
    if (m.calloutRot) out.calloutRot = -m.calloutRot;
    if (m.calloutKnees) {
      const k = m.calloutKnees;
      out.calloutKnees = axis === 'h' ? { ...k, left: k.right, right: k.left } : { ...k, top: k.bottom, bottom: k.top };
      for (const key of Object.keys(out.calloutKnees) as ('left' | 'right' | 'top' | 'bottom')[]) if (out.calloutKnees[key] === undefined) delete out.calloutKnees[key];
    }
  }
  return out;
}

/** Reflect ``p`` across the line through ``a`` and ``b``. */
export function reflectPoint(p: Point, a: Point, b: Point): Point {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  if (l2 < 1e-12) return p;
  const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2;
  const fx = a.x + dx * t;
  const fy = a.y + dy * t;
  return { x: 2 * fx - p.x, y: 2 * fy - p.y };
}

/** What changes when ``m`` is mirrored across the line through ``a`` and ``b``
 *  (any angle). A level or plumb line gives exactly the left-right / top-bottom
 *  result; boxes keep their size and reading direction (a callout's turn
 *  follows the reflection). */
export function mirrorAcross(m: MirrorInput, a: Point, b: Point): { points: Point[]; holes?: Point[][]; calloutRot?: number; calloutKnees?: MirrorInput['calloutKnees'] } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9) return { points: m.points };
  if (Math.abs(dx) < 1e-9) return mirrorPatch(m, 'h', a.x);
  if (Math.abs(dy) < 1e-9) return mirrorPatch(m, 'v', a.y);
  const R = (p: Point) => reflectPoint(p, a, b);
  const w = m.width ?? 0;
  const h = m.height ?? 0;
  const points = m.points.map(R);
  const reBox = (p: Point): Point => {
    const c = R({ x: p.x + w / 2, y: p.y + h / 2 });
    return { x: c.x - w / 2, y: c.y - h / 2 };
  };
  if (m.type === 'callout' && m.points[1] && w > 0) points[1] = reBox(m.points[1]);
  else if (BOX_AT_0.has(m.type) && m.points[0] && w > 0) points[0] = reBox(m.points[0]);
  const out: { points: Point[]; holes?: Point[][]; calloutRot?: number; calloutKnees?: MirrorInput['calloutKnees'] } = { points };
  if (m.holes) out.holes = m.holes.map((hole) => hole.map(R));
  if (m.type === 'callout') {
    const alpha = Math.atan2(dy, dx);
    // Directions reflect as 2 * alpha - angle; a box looks the same turned by half a turn.
    const rot = 2 * alpha - (m.calloutRot ?? 0);
    out.calloutRot = Math.abs(Math.sin(rot)) < 1e-9 && Math.cos(rot) > 0 ? undefined : rot;
    // Which side a knee sits on is not a simple swap at an angle: they re-fit.
  }
  return out;
}
