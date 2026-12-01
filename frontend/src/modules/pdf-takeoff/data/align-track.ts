/**
 * Snap tracking, as in AutoCAD's object snap tracking (user request
 * 2026-12-01): while a markup is being drawn, a point that lines up with a
 * corner of another markup - straight across or straight up / down - locks
 * onto that line and a dotted tracking line shows the match. Lined up with
 * two corners at once (one across, one up / down), the point locks onto the
 * crossing.
 *
 * Corners are "picked up" the way AutoCAD acquires them: by passing the
 * mouse over them (see {@link acquireTrackPoint}); the points already placed
 * in the shape count as picked up too. All values are page units; the
 * tolerances are screen pixels divided by the zoom.
 */

export interface TrackPoint {
  x: number;
  y: number;
}

export interface TrackResult {
  /** The cursor, moved onto the alignment. */
  point: TrackPoint;
  /** Dotted guides: from the picked-up corner to the tracked point. */
  guides: { from: TrackPoint; to: TrackPoint }[];
}

/** How close (screen px) the cursor must be to a line through a corner. */
export const TRACK_TOLERANCE_PX = 7;
/** How close (screen px) the mouse must pass a corner to pick it up. */
export const TRACK_ACQUIRE_PX = 9;
/** Picked-up corners kept at most (oldest dropped first). */
export const TRACK_MAX_ACQUIRED = 6;

const same = (a: TrackPoint, b: TrackPoint) => Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6;

/**
 * Pick up the corner the mouse is over (if any) and return the new list:
 * newest last, no duplicates, at most {@link TRACK_MAX_ACQUIRED}.
 */
export function acquireTrackPoint(acquired: readonly TrackPoint[], cursor: TrackPoint, corners: readonly TrackPoint[], zoom: number): TrackPoint[] {
  const tol = TRACK_ACQUIRE_PX / Math.max(zoom, 1e-6);
  let best: TrackPoint | null = null;
  let bestD = tol;
  for (const c of corners) {
    const d = Math.hypot(c.x - cursor.x, c.y - cursor.y);
    if (d <= bestD) {
      best = c;
      bestD = d;
    }
  }
  if (!best || acquired.some((a) => same(a, best!))) return acquired as TrackPoint[];
  const next = [...acquired, { x: best.x, y: best.y }];
  return next.length > TRACK_MAX_ACQUIRED ? next.slice(next.length - TRACK_MAX_ACQUIRED) : next;
}

/**
 * Line the cursor up with the picked-up corners.
 *
 * `anchor` (the last placed point) with `ortho` on keeps the 0 / 45 / 90
 * degree direction the ortho lock chose: the tracked point then slides along
 * that direction to where it meets the corner's line.
 */
export function alignTrack(
  cursor: TrackPoint,
  corners: readonly TrackPoint[],
  zoom: number,
  opts: { anchor?: TrackPoint; ortho?: boolean } = {},
): TrackResult | null {
  const tol = TRACK_TOLERANCE_PX / Math.max(zoom, 1e-6);
  const near = TRACK_ACQUIRE_PX / Math.max(zoom, 1e-6);
  const { anchor, ortho } = opts;
  // A corner right under the cursor is a corner snap, not tracking; the
  // anchor itself would only give a zero-length segment.
  const pool = corners.filter((c) => Math.hypot(c.x - cursor.x, c.y - cursor.y) > near && !(anchor && same(c, anchor)));
  if (pool.length === 0) return null;

  const bestOn = (axis: 'x' | 'y'): TrackPoint | null => {
    let best: TrackPoint | null = null;
    let bestD = tol;
    for (const c of pool) {
      const d = Math.abs(c[axis] - cursor[axis]);
      if (d < bestD || (best && d === bestD && Math.hypot(c.x - cursor.x, c.y - cursor.y) < Math.hypot(best.x - cursor.x, best.y - cursor.y))) {
        best = c;
        bestD = d;
      }
    }
    return best;
  };

  if (anchor && ortho) {
    // Direction the ortho lock gives (unit vector, 0 / 45 / 90 degrees).
    const ang = Math.round(Math.atan2(cursor.y - anchor.y, cursor.x - anchor.x) / (Math.PI / 4)) * (Math.PI / 4);
    const ux = Math.round(Math.cos(ang) * 1e9) / 1e9;
    const uy = Math.round(Math.sin(ang) * 1e9) / 1e9;
    const along = (cursor.x - anchor.x) * ux + (cursor.y - anchor.y) * uy;
    const onRay = { x: anchor.x + ux * along, y: anchor.y + uy * along };
    const hits: { p: TrackPoint; from: TrackPoint; d: number }[] = [];
    for (const c of pool) {
      // Meet the corner's vertical line (x = c.x) ...
      if (Math.abs(ux) > 1e-9) {
        const t = (c.x - anchor.x) / ux;
        const p = { x: c.x, y: anchor.y + uy * t };
        if (t > 0) hits.push({ p, from: c, d: Math.hypot(p.x - onRay.x, p.y - onRay.y) });
      }
      // ... or its horizontal line (y = c.y).
      if (Math.abs(uy) > 1e-9) {
        const t = (c.y - anchor.y) / uy;
        const p = { x: anchor.x + ux * t, y: c.y };
        if (t > 0) hits.push({ p, from: c, d: Math.hypot(p.x - onRay.x, p.y - onRay.y) });
      }
    }
    const best = hits.filter((h) => h.d <= tol).sort((a, b) => a.d - b.d)[0];
    return best ? { point: best.p, guides: [{ from: best.from, to: best.p }] } : null;
  }

  const vx = bestOn('x'); // a corner straight above / below
  const hy = bestOn('y'); // a corner straight across
  if (vx && hy) {
    const p = { x: vx.x, y: hy.y };
    return { point: p, guides: [{ from: vx, to: p }, { from: hy, to: p }] };
  }
  if (vx) {
    const p = { x: vx.x, y: cursor.y };
    return { point: p, guides: [{ from: vx, to: p }] };
  }
  if (hy) {
    const p = { x: cursor.x, y: hy.y };
    return { point: p, guides: [{ from: hy, to: p }] };
  }
  return null;
}

/**
 * Snap onto a drawing line AND in line with a picked-up corner: the point
 * where the corner's vertical / horizontal tracking line crosses the drawing
 * line the snap picked (a beam end on a wall line, exactly in line with
 * another markup's corner). Null when no corner lines up there.
 */
export function trackOntoSegment(
  cursor: TrackPoint,
  corners: readonly TrackPoint[],
  zoom: number,
  seg: { a: TrackPoint; b: TrackPoint },
  anchor?: TrackPoint,
): TrackResult | null {
  const tol = TRACK_TOLERANCE_PX / Math.max(zoom, 1e-6);
  const near = TRACK_ACQUIRE_PX / Math.max(zoom, 1e-6);
  const { a, b } = seg;
  const minX = Math.min(a.x, b.x) - 1e-6;
  const maxX = Math.max(a.x, b.x) + 1e-6;
  const minY = Math.min(a.y, b.y) - 1e-6;
  const maxY = Math.max(a.y, b.y) + 1e-6;
  let best: { p: TrackPoint; from: TrackPoint; d: number } | null = null;
  for (const c of corners) {
    if (Math.hypot(c.x - cursor.x, c.y - cursor.y) <= near || (anchor && same(c, anchor))) continue;
    // The corner's vertical line x = c.x meets the drawing line ...
    if (Math.abs(c.x - cursor.x) <= tol && Math.abs(b.x - a.x) > 1e-9) {
      const t = (c.x - a.x) / (b.x - a.x);
      const p = { x: c.x, y: a.y + t * (b.y - a.y) };
      const d = Math.hypot(p.x - cursor.x, p.y - cursor.y);
      if (p.y >= minY && p.y <= maxY && d <= tol * 2 && (!best || d < best.d)) best = { p, from: c, d };
    }
    // ... or its horizontal line y = c.y does.
    if (Math.abs(c.y - cursor.y) <= tol && Math.abs(b.y - a.y) > 1e-9) {
      const t = (c.y - a.y) / (b.y - a.y);
      const p = { x: a.x + t * (b.x - a.x), y: c.y };
      const d = Math.hypot(p.x - cursor.x, p.y - cursor.y);
      if (p.x >= minX && p.x <= maxX && d <= tol * 2 && (!best || d < best.d)) best = { p, from: c, d };
    }
  }
  return best ? { point: best.p, guides: [{ from: best.from, to: best.p }] } : null;
}
