import { describe, expect, it } from 'vitest';
import { polylineMiddle, uprightAngle } from './label-anchor';

describe('polylineMiddle', () => {
  it('a straight line: its midpoint, running that way', () => {
    const m = polylineMiddle([{ x: 0, y: 0 }, { x: 100, y: 0 }])!;
    expect(m.x).toBeCloseTo(50);
    expect(m.y).toBeCloseTo(0);
    expect(m.angle).toBeCloseTo(0);
  });
  it('an L-shaped wall: half the length along it, on the wall - not the middle of its box', () => {
    // 100 across then 100 down: half the length (100) is the corner.
    const m = polylineMiddle([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }])!;
    expect(m.x).toBeCloseTo(100);
    expect(m.y).toBeCloseTo(0);
    // the box centre (50, 50) is off the wall
    expect(Math.hypot(m.x - 50, m.y - 50)).toBeGreaterThan(40);
  });
  it('lands inside the longest stretch and takes its direction', () => {
    // 10 + 200 + 10: the middle is 110 along, in the long vertical stretch
    const m = polylineMiddle([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 200 }, { x: 20, y: 200 }])!;
    expect(m.x).toBeCloseTo(10);
    expect(m.y).toBeCloseTo(100);
    // vertical stays vertical (upright reads upward)
    expect(Math.abs(m.angle)).toBeCloseTo(Math.PI / 2);
  });
  it('is null for a single point or no length', () => {
    expect(polylineMiddle([{ x: 1, y: 1 }])).toBeNull();
    expect(polylineMiddle([{ x: 1, y: 1 }, { x: 1, y: 1 }])).toBeNull();
  });
  it('keeps text upright', () => {
    expect(uprightAngle(Math.PI)).toBeCloseTo(0);
    expect(uprightAngle((3 * Math.PI) / 4)).toBeCloseTo(-Math.PI / 4);
    expect(uprightAngle(-Math.PI / 4)).toBeCloseTo(-Math.PI / 4);
  });
});
