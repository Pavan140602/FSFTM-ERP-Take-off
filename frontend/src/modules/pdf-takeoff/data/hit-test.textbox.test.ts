import { describe, expect, it } from 'vitest';
import { hitTest, textBoxHandleAt, textBoxHandles } from './hit-test';
import type { Measurement } from '../../../features/takeoff/lib/takeoff-types';

// A 200 x 80 text box at (100, 50).
const box = { id: 't1', type: 'text', page: 1, points: [{ x: 100, y: 50 }], width: 200, height: 80, text: '', value: 0, unit: '', label: '', annotation: 'Text 1', group: 'General', textStyle: {} } as unknown as Measurement;

describe('text box grab handles', () => {
  it('puts 8 handles on the corners and side middles', () => {
    expect(textBoxHandles(100, 50, 200, 80)).toEqual([
      { x: 100, y: 50 }, { x: 300, y: 50 }, { x: 300, y: 130 }, { x: 100, y: 130 },
      { x: 200, y: 50 }, { x: 300, y: 90 }, { x: 200, y: 130 }, { x: 100, y: 90 },
    ]);
  });
  it('finds every handle at zoom 1, and none inside the box', () => {
    textBoxHandles(100, 50, 200, 80).forEach((q, i) => expect(textBoxHandleAt(box, q, 1)).toBe(i));
    expect(textBoxHandleAt(box, { x: 180, y: 80 }, 1)).toBeNull();
    expect(textBoxHandleAt(box, { x: 400, y: 400 }, 1)).toBeNull();
  });
  it('keeps the grab size the same on screen at any zoom', () => {
    // 10 screen px: 10 units at zoom 1, 2.5 units at zoom 4.
    expect(textBoxHandleAt(box, { x: 308, y: 138 }, 1)).toBe(2);
    expect(textBoxHandleAt(box, { x: 308, y: 138 }, 4)).toBeNull();
    expect(textBoxHandleAt(box, { x: 302, y: 132 }, 4)).toBe(2);
  });
  it('prefers a corner on a tiny box where handles overlap', () => {
    const tiny = { ...box, width: 12, height: 10 } as Measurement;
    expect(textBoxHandleAt(tiny, { x: 112, y: 60 }, 1)).toBe(2);
  });
  it('an empty box (no text) is still found: body and handles', () => {
    expect(hitTest({ x: 150, y: 100 }, box, 1, false)?.kind).toBe('body');
    expect(hitTest({ x: 100, y: 90 }, box, 1, true)).toEqual({ kind: 'text-resize', index: 7 });
  });
  it('the top-left handle resizes (it is not taken as moving the anchor point)', () => {
    expect(hitTest({ x: 100, y: 50 }, box, 1, true)).toEqual({ kind: 'text-resize', index: 0 });
  });
  it('shows no handles on a box that is not selected', () => {
    expect(hitTest({ x: 300, y: 130 }, box, 1, false)?.kind).toBe('body');
  });
  it('a box without a width (old pin) has no handles', () => {
    const pin = { ...box, width: 0 } as Measurement;
    expect(textBoxHandleAt(pin, { x: 100, y: 50 }, 1)).toBeNull();
  });
});
