import { describe, expect, it } from 'vitest';
import { COUNT_SHAPES, countShapeParts, countShapeSvgPath, isCountShape, isLineShape } from './count-shapes';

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
