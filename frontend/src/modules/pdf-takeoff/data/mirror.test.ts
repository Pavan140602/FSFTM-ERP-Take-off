import { describe, expect, it } from 'vitest';
import { mirrorBounds, mirrorPatch } from './mirror';

describe('mirror', () => {
  it('flips points about a vertical line (left-right)', () => {
    const r = mirrorPatch({ type: 'polyline', points: [{ x: 10, y: 5 }, { x: 30, y: 9 }] }, 'h', 40);
    expect(r.points).toEqual([{ x: 70, y: 5 }, { x: 50, y: 9 }]);
  });
  it('flips points about a horizontal line (top-bottom)', () => {
    const r = mirrorPatch({ type: 'area', points: [{ x: 1, y: 10 }, { x: 4, y: 20 }, { x: 2, y: 30 }] }, 'v', 30);
    expect(r.points).toEqual([{ x: 1, y: 50 }, { x: 4, y: 40 }, { x: 2, y: 30 }]);
  });
  it('mirroring twice gives back the original', () => {
    const m = { type: 'distance', points: [{ x: 3, y: 4 }, { x: 8, y: 9 }] };
    const once = mirrorPatch(m, 'h', 12);
    const twice = mirrorPatch({ ...m, points: once.points }, 'h', 12);
    expect(twice.points).toEqual(m.points);
  });
  it('a text box keeps its size: only its place flips', () => {
    // box 40 wide at x 10..50, mirrored about x = 60: it now spans 70..110
    const r = mirrorPatch({ type: 'text', points: [{ x: 10, y: 5 }], width: 40, height: 12 }, 'h', 60);
    expect(r.points[0]).toEqual({ x: 70, y: 5 });
  });
  it('a callout: tips and box flip, the turn reverses, knees swap sides', () => {
    const m = { type: 'callout', points: [{ x: 0, y: 10 }, { x: 20, y: 0 }, { x: 5, y: 30 }], width: 30, height: 10, calloutRot: 0.5, calloutKnees: { left: 12 } };
    const r = mirrorPatch(m, 'h', 50);
    expect(r.points[0]).toEqual({ x: 100, y: 10 });
    expect(r.points[2]).toEqual({ x: 95, y: 30 });
    // box 20..50 mirrored about 50 -> 50..80
    expect(r.points[1]).toEqual({ x: 50, y: 0 });
    expect(r.calloutRot).toBe(-0.5);
    expect(r.calloutKnees).toEqual({ right: 12 });
  });
  it('bounds include the boxes', () => {
    const b = mirrorBounds([
      { type: 'line', points: [{ x: 0, y: 0 }, { x: 10, y: 10 }] },
      { type: 'text', points: [{ x: 20, y: 5 }], width: 30, height: 8 },
    ])!;
    expect(b).toEqual({ minX: 0, minY: 0, maxX: 50, maxY: 13 });
    expect(mirrorBounds([])).toBeNull();
  });
});
