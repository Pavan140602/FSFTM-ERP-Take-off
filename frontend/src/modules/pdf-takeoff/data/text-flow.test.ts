import { describe, expect, it } from 'vitest';
import { markerBand, wordsBetween, wordsFromItems, type RawItem } from './text-words';

// Two columns of text: lines at baselines 20, 40, 60; right column far away.
const items: RawItem[] = [
  { str: 'BREAKROOM AND DETAILS', x: 10, y: 20, h: 10, w: 105 },
  { str: 'NOTE ONE', x: 300, y: 20, h: 10, w: 40 },
  { str: 'WALL TYPE A SEE PLAN', x: 10, y: 40, h: 10, w: 100 },
  { str: 'NOTE TWO', x: 300, y: 40, h: 10, w: 40 },
  { str: 'END OF TEXT', x: 10, y: 60, h: 10, w: 55 },
];
const words = wordsFromItems(items);
const at = (str: string) => {
  const w = words.find((x) => x.str === str)!;
  return { x: w.x + w.w / 2, y: w.y + w.h / 2 };
};
const strs = (ws: { str: string }[] | null) => (ws ?? []).map((w) => w.str).join(' ');

describe('wordsBetween (select like Word)', () => {
  it('one line: from the pressed word to the released word', () => {
    expect(strs(wordsBetween(words, at('AND'), at('DETAILS')))).toBe('AND DETAILS');
  });
  it('dragging backwards gives the same words', () => {
    expect(strs(wordsBetween(words, at('DETAILS'), at('BREAKROOM')))).toBe('BREAKROOM AND DETAILS');
  });
  it('several lines in reading order, staying in the text column', () => {
    expect(strs(wordsBetween(words, at('DETAILS'), at('OF')))).toBe('DETAILS WALL TYPE A SEE PLAN END OF');
  });
  it('not on text: null (marker band instead)', () => {
    expect(wordsBetween(words, { x: 200, y: 200 }, { x: 250, y: 200 })).toBeNull();
  });
  it('let go between words: the nearest word', () => {
    expect(strs(wordsBetween(words, at('BREAKROOM'), { x: 160, y: 15 }))).toBe('BREAKROOM AND DETAILS');
  });
});

describe('markerBand', () => {
  it('a sideways drag is a marker-wide band', () => {
    expect(markerBand({ x: 0, y: 50 }, { x: 80, y: 51 })).toEqual({ x: 0, y: 44.5, w: 80, h: 12 });
  });
  it('a tall drag keeps its box', () => {
    expect(markerBand({ x: 0, y: 0 }, { x: 10, y: 40 })).toEqual({ x: 0, y: 0, w: 10, h: 40 });
  });
});
