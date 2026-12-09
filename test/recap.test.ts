import { describe, expect, it } from 'vitest';
import type { League, LeagueTournament } from '../src/lib/api';
import { buildRecap, heatOf, hotCold, recapText } from '../src/lib/recap';
import { FLIGHTS, type Roster } from '../src/lib/scoring';

const T = (id: number, start: string, extra: Partial<LeagueTournament> = {}): LeagueTournament => ({
  id, name: `Event ${id}`, start_date: start, lock_at: `${start}T12:00:00Z`, purse: null, field_url: null, status: 'final', ...extra,
});
const roster = (owner: string, tag: string): Roster => ({
  owner,
  slots: Object.fromEntries(FLIGHTS.map((f) => [f, { starter: `${tag} ${f}`, alternate: `Alt ${f}` }])) as Roster['slots'],
});

describe('hot and cold golfers', () => {
  const pool = ['A1', 'A2', 'A3', 'B1', 'B2', 'B3', 'Skip'];
  const week = (rows: [string, number][]) => rows.map(([golfer, earnings]) => ({ golfer, earnings }));
  const results = {
    1: week([['A1', 100], ['A2', 50], ['B1', 0], ['B2', 0], ['B3', 10], ['Skip', 5]]),
    2: week([['A1', 100], ['A3', 80], ['B1', 0], ['B2', 1], ['B3', 0]]),
  };

  it('hot = most money, cold = least money with at least 2 starts', () => {
    const h = hotCold(results, pool, {}, 5, 2);
    expect(heatOf(h, 'A1')).toBe('hot');
    expect(heatOf(h, 'A2')).toBeUndefined(); // 50 < 80
    expect(heatOf(h, 'A3')).toBe('hot');
    expect(heatOf(h, 'B1')).toBe('cold');
    expect(heatOf(h, 'B2')).toBe('cold');
    expect(heatOf(h, 'Skip')).toBeUndefined(); // only one start
  });

  it('only looks at the last N events', () => {
    const h = hotCold({ ...results, 3: week([['B3', 1000]]) }, pool, {}, 1, 1);
    expect(heatOf(h, 'B3')).toBe('hot');
    expect(heatOf(h, 'A1')).toBeUndefined();
  });

  it('is empty before any results', () => {
    expect(hotCold({}, pool).size).toBe(0);
  });
});

describe('Monday recap', () => {
  const league: League = {
    season: { id: 2027, name: 'PGA Fantasy 2027', entry_fee: 30, weekly_prize: 5 },
    owners: [{ id: 1, name: 'Pat' }, { id: 2, name: 'Lee' }],
    golfers: [],
    aliases: {},
    rosters: [roster('Pat', 'P'), roster('Lee', 'L')],
    tournaments: [
      T(1, '2027-01-21', { name: 'The American Express' }),
      T(2, '2027-01-28', { name: 'Farmers Insurance Open' }),
      T(3, '2027-02-04', { name: 'WM Phoenix Open', status: 'upcoming', purse: 9_600_000, course: 'TPC Scottsdale', defending_champion: 'Thomas Detry' }),
    ],
    swaps: [{ owner: 'Lee', tournamentId: 2, flight: 'A', kind: 'week' }],
    results: {
      1: [{ golfer: 'P SUPER', earnings: 1_000_000 }, { golfer: 'L SUPER', earnings: 200_000 }],
      2: [{ golfer: 'L SUPER', earnings: 3_000_000 }, { golfer: 'P SUPER', earnings: 100_000 }, { golfer: 'Alt A', earnings: 50_000 }],
    },
  };

  it('builds winner, top 3, best golfer, swaps, standings movement and next event', () => {
    const r = buildRecap(league, 2)!;
    expect(r.week.map((w) => w.total)).toEqual([...r.week.map((w) => w.total)].sort((a, b) => b - a));
    expect(r.week[0].total).toBe(r.topTotal);
    expect(r.winners).toEqual(['Lee']);
    expect(r.top3.map((t) => t.owner)).toEqual(['Lee', 'Pat']);
    expect(r.bestGolfer).toEqual({ golfer: 'L SUPER', earnings: 3_000_000, owners: ['Lee'] });
    expect(r.swaps).toEqual([{ owner: 'Lee', flight: 'A', kind: 'week' }]);
    expect(r.standings.map((s) => [s.owner, s.rank, s.move])).toEqual([['Lee', 1, 1], ['Pat', 2, -1]]);
    expect(r.next?.name).toBe('WM Phoenix Open');
  });

  it('reads like the Monday email', () => {
    const text = recapText(buildRecap(league, 2)!, { appUrl: 'https://example.com/app' });
    expect(text).toContain('🏆 Winner: Lee with $3,050,000 ($5)');
    expect(text).toContain('- Lee: Flight A, this week only');
    expect(text).toContain('1. Lee $3,250,000 ▲1');
    expect(text).toContain('🔥 Hot: L SUPER $3,200,000');
    expect(text).toContain('⏭️ Next: WM Phoenix Open');
    expect(text).toContain('TPC Scottsdale · Purse $9,600,000 · Defending: Thomas Detry');
    expect(text).toContain('Make your swaps: https://example.com/app');
  });

  it('a past week ignores later results', () => {
    const r = buildRecap(league, 1)!;
    expect(r.winners).toEqual(['Pat']);
    expect(r.standings[0]).toMatchObject({ owner: 'Pat', move: 0 });
    expect(r.next?.id).toBe(3);
  });

  it('is null for an event without results', () => {
    expect(buildRecap(league, 3)).toBeNull();
  });
});
