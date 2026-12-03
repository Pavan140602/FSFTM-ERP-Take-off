// OE-DELIVERY: 2026-10-30-fsftm-markup-tools
import { describe, expect, it } from 'vitest';
import {
  arcFrom3Points,
  arcLengthPx,
  buildStampText,
  calloutLeaderEnd,
  calloutTips,
  calloutLegs,
  calloutGeom,
  calloutHandleAt,
  calloutHandles,
  calloutPlaceDir,
  calloutAnchorFor,
  calloutAttachOf,
  resizeCalloutBox,
  rotateCalloutTo,
  calloutKneeLenAt,
  rotatePoint,
  snapAngle,
  hitFSFTMBody,
  isFSFTMMarkupType,
  simplifyStroke,
} from './fsftm-markups';
import { hitTest, minVertices, recomputeMeasurement } from './hit-test';

describe('arc geometry', () => {
  it('measures a half circle through its top point', () => {
    // Radius 10 centred at (10, 0): start (0,0), through (10,-10), end (20,0).
    const len = arcLengthPx([{ x: 0, y: 0 }, { x: 10, y: -10 }, { x: 20, y: 0 }]);
    expect(len).toBeCloseTo(Math.PI * 10, 6);
  });

  it('takes the long way round when the middle point says so', () => {
    // Same circle; the arc passes through (10, 10) below, still a half circle,
    // but a quarter arc start->(10,-10) must not be confused with 3/4.
    const quarter = arcLengthPx([{ x: 0, y: 0 }, { x: 2.93, y: -7.07 }, { x: 10, y: -10 }]);
    expect(quarter).toBeCloseTo((Math.PI * 10) / 2, 1);
    const threeQuarter = arcLengthPx([{ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 10, y: -10 }]);
    expect(threeQuarter).toBeCloseTo((3 * Math.PI * 10) / 2, 6);
  });

  it('falls back to the chord for collinear points', () => {
    expect(arcFrom3Points({ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 10, y: 0 })).toBeNull();
    expect(arcLengthPx([{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 10, y: 0 }])).toBeCloseTo(10);
  });

  it('recomputes the arc measurement in real units', () => {
    const scale = { pixelsPerUnit: 10, unitLabel: 'm' } as Parameters<typeof recomputeMeasurement>[2];
    const patch = recomputeMeasurement(
      { type: 'arc', points: [] },
      [{ x: 0, y: 0 }, { x: 10, y: -10 }, { x: 20, y: 0 }],
      scale,
    );
    expect(patch.value).toBeCloseTo(Math.PI, 4);
    expect(patch.unit).toBe('m');
  });
});

describe('pen simplification', () => {
  it('drops collinear samples and keeps the corners', () => {
    const pts = [
      ...Array.from({ length: 50 }, (_, i) => ({ x: i, y: 0 })),
      ...Array.from({ length: 50 }, (_, i) => ({ x: 49, y: i + 1 })),
    ];
    const out = simplifyStroke(pts, 0.5);
    expect(out).toEqual([{ x: 0, y: 0 }, { x: 49, y: 0 }, { x: 49, y: 50 }]);
  });

  it('caps the point count', () => {
    const zigzag = Array.from({ length: 10000 }, (_, i) => ({ x: i, y: i % 2 ? 5 : 0 }));
    expect(simplifyStroke(zigzag, 0.1, 500).length).toBeLessThanOrEqual(500);
  });
});

describe('hit-testing', () => {
  it('hits inside an ellipse but not its box corner', () => {
    const m = { type: 'ellipse', points: [{ x: 0, y: 0 }, { x: 100, y: 50 }] };
    expect(hitFSFTMBody({ x: 50, y: 25 }, m, 1)).toBe(true);
    expect(hitFSFTMBody({ x: 3, y: 3 }, m, 1)).toBe(false);
  });

  it('hits a stamp box and a callout leader', () => {
    expect(hitFSFTMBody({ x: 20, y: 10 }, { type: 'stamp', points: [{ x: 0, y: 0 }], width: 100, height: 40 }, 1)).toBe(true);
    const callout = { type: 'callout', points: [{ x: 0, y: 0 }, { x: 100, y: 100 }], width: 50, height: 20 };
    // The arrow runs from the knee (82, 110) beside the box to the tip.
    expect(hitFSFTMBody({ x: 41, y: 55 }, callout, 2)).toBe(true);
    expect(hitFSFTMBody({ x: 0, y: 80 }, callout, 2)).toBe(false);
  });

  it('routes line / pen / polygon through the generic edge test', () => {
    expect(hitTest({ x: 5, y: 0.2 }, { type: 'line', points: [{ x: 0, y: 0 }, { x: 10, y: 0 }] }, 1, false)).not.toBeNull();
    const poly = { type: 'polygon' as const, points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }] };
    expect(hitTest({ x: 50, y: 50 }, poly, 1, false)).toEqual({ kind: 'body', index: 0 });
    expect(minVertices('polygon')).toBe(3);
    expect(minVertices('stamp')).toBe(1);
  });
});

describe('misc', () => {
  it('builds stamp text with date and author', () => {
    const text = buildStampText('APPROVED', 'Pavan K', new Date('2026-10-30T12:00:00Z'));
    expect(text).toBe('APPROVED\n2026-10-30 · Pavan K');
  });

  it('leaves the callout box from the edge nearest the tip', () => {
    expect(calloutLeaderEnd({ x: 0, y: 5 }, { x: 10, y: 0, w: 20, h: 10 })).toEqual({ x: 10, y: 5 });
  });

  it('classifies markup types', () => {
    expect(isFSFTMMarkupType('stamp')).toBe(true);
    expect(isFSFTMMarkupType('arc')).toBe(false);
    expect(isFSFTMMarkupType('area')).toBe(false);
  });
});

describe('callout arrows', () => {
  const box = { x: 100, y: 40, w: 60, h: 20 };
  it('lists the first tip then added arrows', () => {
    const a = { x: 0, y: 0 }; const b = { x: 5, y: 90 };
    expect(calloutTips([a, { x: 50, y: 50 }, b])).toEqual([a, b]);
    expect(calloutTips([a])).toEqual([a]);
  });
  it('arrows on one side share a level knee', () => {
    const legs = calloutLegs([{ x: 0, y: 0 }, { x: 100, y: 40 }, { x: 10, y: 100 }], box, 18);
    expect(legs).toHaveLength(1);
    expect(legs[0]).toMatchObject({ side: 'left', edge: { x: 100, y: 50 }, knee: { x: 82, y: 50 }, idx: [0, 2] });
  });
  it('swings round the box: right, top and bottom', () => {
    const legs = calloutLegs([{ x: 300, y: 0 }, { x: 100, y: 40 }, { x: 130, y: 0 }, { x: 120, y: 200 }], box, 18);
    const by = Object.fromEntries(legs.map((l) => [l.side, l]));
    expect(by.right?.knee).toEqual({ x: 178, y: 50 });
    expect(by.top?.edge).toEqual({ x: 130, y: 40 });
    expect(by.top?.knee).toEqual({ x: 130, y: 22 });
    expect(by.bottom?.knee).toEqual({ x: 130, y: 78 });
  });
  it('keeps the knee short of a close tip and skips tips inside the box', () => {
    expect(calloutLegs([{ x: 90, y: 50 }, { x: 100, y: 40 }], box, 18)[0]?.knee).toEqual({ x: 95, y: 50 });
    expect(calloutLegs([{ x: 120, y: 50 }, { x: 100, y: 40 }], box, 18)).toEqual([]);
  });
});

describe('callout rotate / resize / knee / placement', () => {
  const box = { x: 100, y: 40, w: 60, h: 20 };
  const near = (a: { x: number; y: number }, b: { x: number; y: number }) => {
    expect(a.x).toBeCloseTo(b.x, 6);
    expect(a.y).toBeCloseTo(b.y, 6);
  };
  it('places the box away from the tip, centred on the attach point', () => {
    const tip = { x: 100, y: 100 };
    expect(calloutPlaceDir(tip, { x: 160, y: 110 })).toBe('right');
    expect(calloutPlaceDir(tip, { x: 40, y: 110 })).toBe('left');
    expect(calloutPlaceDir(tip, { x: 105, y: 30 })).toBe('up');
    expect(calloutPlaceDir(tip, { x: 95, y: 180 })).toBe('down');
    expect(calloutAnchorFor({ x: 160, y: 110 }, 'right', 60, 20)).toEqual({ x: 160, y: 100 });
    expect(calloutAnchorFor({ x: 40, y: 110 }, 'left', 60, 20)).toEqual({ x: -20, y: 100 });
    expect(calloutAnchorFor({ x: 105, y: 30 }, 'up', 60, 20)).toEqual({ x: 75, y: 10 });
    expect(calloutAnchorFor({ x: 95, y: 180 }, 'down', 60, 20)).toEqual({ x: 65, y: 180 });
    // and an existing box attaches back at the same point
    expect(calloutAttachOf({ x: 75, y: 10, w: 60, h: 20 }, 'up')).toEqual({ x: 105, y: 30 });
  });
  it('turns the arrows with the box about its centre', () => {
    const pts = [{ x: 0, y: 50 }, { x: 100, y: 40 }];
    const turned = rotateCalloutTo(pts, box, 0, Math.PI / 2);
    // centre (130, 50): the tip 130 to the left ends 130 above it
    near(turned[0]!, { x: 130, y: -80 });
    expect(turned[1]).toEqual(pts[1]);
    const g = calloutGeom({ points: turned, width: 60, height: 20, calloutRot: Math.PI / 2 })!;
    // in the box's own frame the tip is still to the left
    expect(g.legs[0]?.side).toBe('left');
    near(g.toWorld(g.toLocal({ x: 5, y: 7 })), { x: 5, y: 7 });
  });
  it('resizes from a handle with the opposite side fixed on the sheet, turned or not', () => {
    const r0 = resizeCalloutBox(box, 0, 5, { x: 200, y: 50 }, 20, 10);
    expect(r0).toEqual({ x: 100, y: 40, w: 100, h: 20 });
    const rot = Math.PI / 2;
    const r1 = resizeCalloutBox(box, rot, 5, rotatePoint({ x: 200, y: 50 }, { x: 130, y: 50 }, rot), 20, 10);
    const before = rotatePoint({ x: 100, y: 50 }, { x: 130, y: 50 }, rot);
    const c1 = { x: r1.x + r1.w / 2, y: r1.y + r1.h / 2 };
    const after = rotatePoint({ x: r1.x, y: r1.y + r1.h / 2 }, c1, rot);
    near(after, before);
    expect(r1.w).toBeCloseTo(100, 6);
    // never smaller than the minimum
    expect(resizeCalloutBox(box, 0, 5, { x: 0, y: 50 }, 20, 10).w).toBe(20);
  });
  it('finds handles: rotate knob above, corners, sides, knee', () => {
    const m = { points: [{ x: 0, y: 50 }, { x: 100, y: 40 }], width: 60, height: 20 };
    const h = calloutHandles(m, 1)!;
    near(h.knob, { x: 130, y: 14 });
    expect(calloutHandleAt(m, { x: 130, y: 14 }, 1)).toBe(8);
    expect(calloutHandleAt(m, { x: 100, y: 40 }, 1)).toBe(0);
    expect(calloutHandleAt(m, { x: 160, y: 50 }, 1)).toBe(5);
    expect(calloutHandleAt(m, { x: 130, y: 60 }, 1)).toBe(6);
    expect(calloutHandleAt(m, h.knees[0]!.p, 1)).toBe(10);
    expect(calloutHandleAt(m, { x: 130, y: 50 }, 1)).toBeNull();
  });
  it('a dragged knee length is used, kept short of the tip', () => {
    const m = { points: [{ x: 0, y: 50 }, { x: 100, y: 40 }], width: 60, height: 20 };
    expect(calloutKneeLenAt(m, 'left', { x: 70, y: 50 })).toBe(30);
    expect(calloutKneeLenAt(m, 'left', { x: 99, y: 50 })).toBe(4);
    const g = calloutGeom({ ...m, calloutKnees: { left: 30 } })!;
    expect(g.legs[0]?.knee).toEqual({ x: 70, y: 50 });
    const far = calloutGeom({ ...m, calloutKnees: { left: 500 } })!;
    expect(far.legs[0]?.knee.x).toBeCloseTo(4, 6);
  });
  it('snaps the turn to 15 degrees when close', () => {
    expect(snapAngle((14 * Math.PI) / 180)).toBeCloseTo(Math.PI / 12, 9);
    expect(snapAngle((20 * Math.PI) / 180)).toBeCloseTo((20 * Math.PI) / 180, 9);
  });
});
