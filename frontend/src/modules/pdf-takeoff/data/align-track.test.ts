import { describe, expect, it } from 'vitest';
import { acquireTrackPoint, alignTrack, trackOntoSegment, TRACK_MAX_ACQUIRED } from './align-track';

describe('snap tracking (AutoCAD-style)', () => {
  it('locks onto the line straight below a corner of another markup', () => {
    const r = alignTrack({ x: 103, y: 300 }, [{ x: 100, y: 50 }], 1);
    expect(r?.point).toEqual({ x: 100, y: 300 });
    expect(r?.guides).toEqual([{ from: { x: 100, y: 50 }, to: { x: 100, y: 300 } }]);
  });

  it('locks onto the crossing when lined up with two corners', () => {
    const r = alignTrack({ x: 198, y: 104 }, [{ x: 200, y: 20 }, { x: 40, y: 100 }], 1);
    expect(r?.point).toEqual({ x: 200, y: 100 });
    expect(r?.guides).toHaveLength(2);
  });

  it('does nothing when nothing lines up (or the zoom makes the gap too wide)', () => {
    expect(alignTrack({ x: 150, y: 300 }, [{ x: 100, y: 50 }], 1)).toBeNull();
    expect(alignTrack({ x: 103, y: 300 }, [{ x: 100, y: 50 }], 4)).toBeNull();
  });

  it('with ortho on, slides along the locked direction to meet the corner line', () => {
    // Drawing straight across from (0,0): the corner at x = 120 sets the end.
    const r = alignTrack({ x: 124, y: 2 }, [{ x: 120, y: -80 }], 1, { anchor: { x: 0, y: 0 }, ortho: true });
    expect(r?.point.x).toBeCloseTo(120);
    expect(r?.point.y).toBeCloseTo(0);
  });

  it('picks up a corner the mouse passes over, keeping the last few', () => {
    let acq = acquireTrackPoint([], { x: 10, y: 10 }, [{ x: 12, y: 11 }, { x: 300, y: 300 }], 1);
    expect(acq).toEqual([{ x: 12, y: 11 }]);
    acq = acquireTrackPoint(acq, { x: 12, y: 11 }, [{ x: 12, y: 11 }], 1);
    expect(acq).toHaveLength(1);
    for (let i = 0; i < 10; i++) acq = acquireTrackPoint(acq, { x: i * 50, y: 0 }, [{ x: i * 50, y: 0 }], 1);
    expect(acq).toHaveLength(TRACK_MAX_ACQUIRED);
  });
});

describe('snap tracking onto a drawing line', () => {
  it('puts the point where the corner line crosses the drawing line', () => {
    // A horizontal wall line at y = 396; a markup corner at x = 366.5 above it.
    const r = trackOntoSegment({ x: 370.5, y: 396.4 }, [{ x: 366.5, y: 529.5 }], 1, { a: { x: 60, y: 396 }, b: { x: 1164, y: 396 } });
    expect(r?.point).toEqual({ x: 366.5, y: 396 });
  });

  it('works on a sloped line too, and only within the line', () => {
    const seg = { a: { x: 0, y: 0 }, b: { x: 100, y: 100 } };
    expect(trackOntoSegment({ x: 52, y: 51 }, [{ x: 50, y: 300 }], 1, seg)?.point).toEqual({ x: 50, y: 50 });
    expect(trackOntoSegment({ x: 152, y: 151 }, [{ x: 150, y: 300 }], 1, seg)).toBeNull();
  });
});
