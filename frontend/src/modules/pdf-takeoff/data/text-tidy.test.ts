import { describe, expect, it } from 'vitest';
import { blockExtraSpace, tidyName, tidyText } from './text-box';

describe('tidyText', () => {
  it('keeps one space between words', () => {
    expect(tidyText('Steel   beam  W12x26')).toBe('Steel beam W12x26');
  });
  it('drops spaces at line ends and before punctuation', () => {
    expect(tidyText('  Check this , please !  \n  next line .  ')).toBe('Check this, please!\nnext line.');
  });
  it('keeps decimals and typed line breaks', () => {
    expect(tidyText('Depth .5 m\nWidth 2.5 m')).toBe('Depth .5 m\nWidth 2.5 m');
  });
  it('keeps at most one empty line and none at the edges', () => {
    expect(tidyText('\n\nA\n\n\n\nB\n\n')).toBe('A\n\nB');
  });
  it('tabs and non-breaking spaces count as spaces', () => {
    expect(tidyText('a\t\tb\u00A0 c')).toBe('a b c');
  });
  it('empty stays empty', () => {
    expect(tidyText('   \n  ')).toBe('');
  });
  it('tidyName puts a name on one line', () => {
    expect(tidyName('  Wall \n  Type A  ')).toBe('Wall Type A');
  });
});

describe('blockExtraSpace', () => {
  const key = (value: string, at: number, end = at) => {
    let blocked = false;
    blockExtraSpace({ key: ' ', ctrlKey: false, metaKey: false, altKey: false, currentTarget: { value, selectionStart: at, selectionEnd: end }, preventDefault: () => { blocked = true; } });
    return blocked;
  };
  it('lets the first space after a word in', () => expect(key('word', 4)).toBe(false));
  it('blocks a second space', () => expect(key('word ', 5)).toBe(true));
  it('blocks a space next to an existing one', () => expect(key('a b', 1)).toBe(true));
  it('blocks a space at the start and at a line start', () => {
    expect(key('', 0)).toBe(true);
    expect(key('a\n', 2)).toBe(true);
  });
  it('typing over a selection is allowed', () => expect(key('a  b', 1, 3)).toBe(false));
});
