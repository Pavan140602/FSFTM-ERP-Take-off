/**
 * Where a multi-length markup (an exterior wall drawn as a polyline) carries
 * its label: the middle of the line itself, half its length along it, turned
 * the way that stretch runs - not the middle of the box around its corners,
 * which for an L / U / loop shape lies out in empty space.
 */
import type { Point } from './hit-test';

/** Keep text upright: an angle in (-90, 90] degrees. */
export function uprightAngle(a: number): number {
  let r = a;
  if (r > Math.PI / 2 + 1e-9) r -= Math.PI;
  if (r <= -Math.PI / 2 - 1e-9) r += Math.PI;
  return r;
}

/** The point half way along the polyline's length and the (upright) direction
 *  of the stretch it lies on. Null for fewer than two distinct points. */
export function polylineMiddle(points: Point[]): { x: number; y: number; angle: number } | null {
  if (points.length < 2) return null;
  let total = 0;
  for (let i = 1; i < points.length; i++) total += Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y);
  if (total < 1e-9) return null;
  let left = total / 2;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 1e-9) continue;
    if (left <= len + 1e-9) {
      const t = Math.min(1, left / len);
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, angle: uprightAngle(Math.atan2(b.y - a.y, b.x - a.x)) };
    }
    left -= len;
  }
  const a = points[points.length - 2]!;
  const b = points[points.length - 1]!;
  return { x: b.x, y: b.y, angle: uprightAngle(Math.atan2(b.y - a.y, b.x - a.x)) };
}
