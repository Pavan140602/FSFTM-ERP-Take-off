import { describe, expect, it } from 'vitest';
import { cleanLegendSetup } from './legend-setup';

describe('a legend made from the whole sheet', () => {
  it('keeps its allOnPage flag when saved and loaded', () => {
    expect(cleanLegendSetup({ live: true, allOnPage: true, ids: ['a'] })?.allOnPage).toBe(true);
  });
  it('drops anything that is not true', () => {
    expect(cleanLegendSetup({ live: true, allOnPage: 'yes' })?.allOnPage).toBeUndefined();
  });
});
