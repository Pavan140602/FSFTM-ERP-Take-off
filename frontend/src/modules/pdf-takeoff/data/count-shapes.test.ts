import { describe, expect, it } from 'vitest';
import { COUNT_MARK_R, COUNT_SHAPES, countRadius, countShapeParts, countShapeSvgPath, isCountShape, isLineShape } from './count-shapes';

describe('count shapes', () => {
  it('knows its shapes', () => {
    expect(isCountShape('wideFlange')).toBe(true);
    expect(isCountShape('hexagon')).toBe(false);
    expect(isCountShape(undefined)).toBe(false);
  });
  it('every shape stays inside its marker radius', () => {
    for (const s of COUNT_SHAPES) for (const p of countShapeParts(s)) for (const [x, y] of p.pts) {
      expect(Math.abs(x)).toBeLessThanOrEqual(1);
      expect(Math.abs(y)).toBeLessThanOrEqual(1);
    }
  });
  it('wide flange is an I section (12 corners)', () => {
    expect(countShapeParts('wideFlange')[0]!.pts).toHaveLength(12);
  });
  it('cross and check are lines, the rest filled', () => {
    expect(isLineShape('cross')).toBe(true);
    expect(isLineShape('check')).toBe(true);
    expect(isLineShape('square')).toBe(false);
  });
  it('every shape has an icon path', () => {
    for (const s of COUNT_SHAPES) expect(countShapeSvgPath(s)).toMatch(/^M /);
  });
});

describe('count size', () => {
  it('uses its own size, else the default, kept in range', () => {
    expect(countRadius({})).toBe(COUNT_MARK_R);
    expect(countRadius({ countSize: 12 })).toBe(12);
    expect(countRadius({ countSize: 0 })).toBe(1);
    expect(countRadius({ countSize: 999 })).toBe(100);
  });
});
