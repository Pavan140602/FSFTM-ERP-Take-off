import { describe, expect, it } from 'vitest';
import { ALL_BUILTIN_KEYS, DEFAULT_VISIBLE, applyColumnOrder, cleanColumnValue, defaultHiddenColumns, moveColumn } from './ledger-columns';

describe('ledger columns', () => {
  it('the default view shows exactly the picked set and hides the rest', () => {
    const hidden = defaultHiddenColumns();
    for (const k of DEFAULT_VISIBLE) expect(hidden.has(k)).toBe(false);
    expect(hidden.has('length')).toBe(true);
    expect(hidden.size).toBe(ALL_BUILTIN_KEYS.length - DEFAULT_VISIBLE.size);
  });
  it('every default column exists', () => {
    for (const k of DEFAULT_VISIBLE) expect(ALL_BUILTIN_KEYS).toContain(k);
  });
  it('a saved order wins, new columns follow, gone ones drop', () => {
    expect(applyColumnOrder(['c', 'a', 'zz'], ['a', 'b', 'c'])).toEqual(['c', 'a', 'b']);
    expect(applyColumnOrder(undefined, ['a', 'b'])).toEqual(['a', 'b']);
    expect(applyColumnOrder(['a', 'a'], ['a', 'b'])).toEqual(['a', 'b']);
  });
  it('moves a column before another, or last', () => {
    expect(moveColumn(['a', 'b', 'c', 'd'], 'd', 'b')).toEqual(['a', 'd', 'b', 'c']);
    expect(moveColumn(['a', 'b', 'c'], 'a', null)).toEqual(['b', 'c', 'a']);
    expect(moveColumn(['a', 'b', 'c'], 'c', 'c')).toEqual(['a', 'b', 'c']);
  });
  it('cleans a value for its kind', () => {
    expect(cleanColumnValue('number', ' 1,250.5 ')).toBe('1250.5');
    expect(cleanColumnValue('number', 'abc')).toBe('');
    expect(cleanColumnValue('checkbox', 'Yes')).toBe('1');
    expect(cleanColumnValue('checkbox', 'no')).toBe('');
    expect(cleanColumnValue('date', '2026-12-03')).toBe('2026-12-03');
    expect(cleanColumnValue('date', '3/12/26')).toBe('');
    expect(cleanColumnValue('text', '  hi ')).toBe('hi');
  });
});
