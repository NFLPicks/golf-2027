import { describe, expect, it } from 'vitest';
import { paidSummary, parseOwnerList, pinsText, randomPin } from '../src/lib/owners';

describe('parseOwnerList', () => {
  it('reads names, emails, tabs and drops blanks and repeats', () => {
    expect(parseOwnerList('Mike Smith\n\n  Ann Lee, ann@x.com \nBob Jones <bob@y.org>\nmike smith\nCal Ray\tcal@z.net')).toEqual([
      { name: 'Mike Smith', email: null },
      { name: 'Ann Lee', email: 'ann@x.com' },
      { name: 'Bob Jones', email: 'bob@y.org' },
      { name: 'Cal Ray', email: 'cal@z.net' },
    ]);
  });
  it('keeps numbered second entries apart', () => {
    expect(parseOwnerList('Mike S 1\nMike S 2').map((o) => o.name)).toEqual(['Mike S 1', 'Mike S 2']);
  });
});

describe('randomPin', () => {
  it('is always 4 digits', () => {
    expect(randomPin(() => 0)).toBe('1000');
    expect(randomPin(() => 0.99999)).toBe('9999');
    for (let i = 0; i < 200; i++) expect(randomPin()).toMatch(/^[1-9]\d{3}$/);
  });
});

describe('paidSummary', () => {
  it('counts paid owners and money', () => {
    expect(paidSummary([{ name: 'A', paid: true }, { name: 'B', paid: false }, { name: 'C', paid: true }], 30)).toEqual({
      paid: 2, total: 3, collected: 60, pot: 90, unpaid: ['B'],
    });
  });
});

it('pinsText lists PINs and the link', () => {
  expect(pinsText([{ name: 'A', pin: '1234' }], 'https://x/')).toBe('A: 1234\n\nSign in at https://x/');
});
