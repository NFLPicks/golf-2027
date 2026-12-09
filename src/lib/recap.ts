import type { League, LeagueTournament } from './api';
import { dateRange } from './home';
import { money } from './league';
import { buildField, FLIGHT_LABELS, FLIGHTS, normalizeName, scoreSeason, type Flight, type ResultRow, type SeasonResult } from './scoring';

export type Heat = 'hot' | 'cold';

/**
 * 🔥 / 🥶: over the last `events` tournaments with results, the `count` golfers who earned the most are hot,
 * and the `count` who earned the least (with at least 2 starts, so a golfer who skipped weeks isn't punished) are cold.
 * Only golfers in `pool` are ranked. Keys of the result are normalized names.
 */
export function hotCold(
  results: Record<number, ResultRow[]>,
  pool: string[],
  aliases: Record<string, string> = {},
  events = 5,
  count = 5,
): Map<string, Heat> {
  const ids = Object.keys(results).map(Number).filter((id) => results[id]?.length).sort((a, b) => a - b).slice(-events);
  const out = new Map<string, Heat>();
  if (!ids.length) return out;
  const fields = ids.map((id) => buildField(results[id], aliases));
  const stats = [...new Set(pool)].map((g) => {
    let total = 0;
    let starts = 0;
    for (const f of fields) {
      const r = f.get(g);
      if (r.inField) { starts++; total += r.earnings; }
    }
    return { g, total, starts };
  });
  const hot = stats.filter((s) => s.total > 0).sort((a, b) => b.total - a.total || a.g.localeCompare(b.g)).slice(0, count);
  for (const s of hot) out.set(normalizeName(s.g), 'hot');
  const cold = stats
    .filter((s) => s.starts >= Math.min(2, ids.length) && !out.has(normalizeName(s.g)))
    .sort((a, b) => a.total - b.total || a.g.localeCompare(b.g))
    .slice(0, count);
  for (const s of cold) out.set(normalizeName(s.g), 'cold');
  return out;
}

/** Every golfer the league ranks for 🔥/🥶: the season pool, or rostered golfers if no pool is loaded. */
export const leaguePool = (league: League): string[] =>
  league.golfers.length ? league.golfers.map((g) => g.name) : league.rosters.flatMap((r) => FLIGHTS.flatMap((f) => [r.slots[f].starter, r.slots[f].alternate]));

/** 🔥/🥶 for the whole league over the last 5 events with results. */
export const leagueHeat = (league: League) => hotCold(league.results, leaguePool(league), league.aliases);

/** The latest tournament with results, or null. */
export const lastResultId = (league: League): number | null => {
  const ids = Object.keys(league.results).map(Number).filter((id) => league.results[id]?.length);
  return ids.length ? Math.max(...ids) : null;
};

export const heatOf = (heat: Map<string, Heat>, golfer: string): Heat | undefined => heat.get(normalizeName(golfer));
export const heatIcon = (h?: Heat) => (h === 'hot' ? '🔥' : h === 'cold' ? '🥶' : '');

export interface Recap {
  event: LeagueTournament;
  winners: string[];
  topTotal: number;
  top3: { owner: string; total: number }[];
  /** Every owner's total this week, best first. */
  week: { owner: string; total: number }[];
  /** The best-earning golfer that counted for anyone this week, and who had him. */
  bestGolfer: { golfer: string; earnings: number; owners: string[] } | null;
  swaps: { owner: string; flight: Flight; kind: 'week' | 'permanent' }[];
  standings: { rank: number; owner: string; total: number; move: number }[];
  flightLeaders: { flight: Flight; owners: string[]; total: number }[];
  next: LeagueTournament | null;
  hot: { golfer: string; total: number }[];
  cold: { golfer: string; total: number }[];
}

/** Everything the Monday recap says about tournament `tid`. Null if it has no results yet. */
export function buildRecap(league: League, tid: number, season?: SeasonResult): Recap | null {
  const event = league.tournaments.find((t) => t.id === tid);
  if (!event || !league.results[tid]?.length) return null;
  const input = { rosters: league.rosters, swaps: league.swaps, aliases: league.aliases };
  // Standings as of this event (later events ignored), and just before it, for ▲▼.
  const upTo = (pred: (id: number) => boolean) =>
    Object.fromEntries(Object.entries(league.results).filter(([id]) => pred(Number(id))));
  const now = season && Math.max(...Object.keys(league.results).map(Number)) === tid ? season : scoreSeason({ ...input, results: upTo((id) => id <= tid) });
  const before = scoreSeason({ ...input, results: upTo((id) => id < tid) });
  const week = now.tournaments.find((t) => t.tournamentId === tid)!;

  const ranked = [...week.scores].sort((a, b) => b.total - a.total || a.owner.localeCompare(b.owner));
  let bestGolfer: Recap['bestGolfer'] = null;
  for (const s of week.scores) {
    for (const p of s.picks) {
      if (!p.counted || p.earnings <= 0) continue;
      if (!bestGolfer || p.earnings > bestGolfer.earnings) bestGolfer = { golfer: p.counted, earnings: p.earnings, owners: [s.owner] };
      else if (normalizeName(p.counted) === normalizeName(bestGolfer.golfer) && !bestGolfer.owners.includes(s.owner)) bestGolfer.owners.push(s.owner);
    }
  }

  const prevRank = new Map(before.standings.map((r) => [r.owner, r.rank]));
  const pool = leaguePool(league);
  const window = upTo((id) => id <= tid);
  const heat = hotCold(window, pool, league.aliases);
  const ids5 = Object.keys(window).map(Number).sort((a, b) => a - b).slice(-5);
  const totalOf = (g: string) => ids5.reduce((s, id) => {
    const r = buildField(window[id], league.aliases).get(g);
    return s + (r.inField ? r.earnings : 0);
  }, 0);
  const named = (h: Heat) => [...new Set(pool)].filter((g) => heatOf(heat, g) === h).map((g) => ({ golfer: g, total: totalOf(g) }));

  const later = [...league.tournaments].filter((t) => t.id > tid && t.status !== 'final').sort((a, b) => a.id - b.id);
  return {
    event,
    winners: week.winners,
    topTotal: week.topTotal,
    top3: ranked.slice(0, 3).map((s) => ({ owner: s.owner, total: s.total })),
    week: ranked.map((s) => ({ owner: s.owner, total: s.total })),
    bestGolfer,
    swaps: league.swaps.filter((s) => s.tournamentId === tid).map((s) => ({ owner: s.owner, flight: s.flight, kind: s.kind })),
    standings: now.standings.map((r) => ({ rank: r.rank, owner: r.owner, total: r.total, move: prevRank.has(r.owner) && before.tournaments.length ? prevRank.get(r.owner)! - r.rank : 0 })),
    flightLeaders: FLIGHTS.map((f) => ({ flight: f, ...now.flightLeaders[f] })),
    next: later[0] ?? null,
    hot: named('hot').sort((a, b) => b.total - a.total),
    cold: named('cold').sort((a, b) => a.total - b.total),
  };
}

const flightName = (f: Flight) => (f === 'SUPER' ? 'Super' : `Flight ${FLIGHT_LABELS[f]}`);
const lockText = (iso: string) =>
  new Date(iso).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }) + ' ET';

/** The recap as plain text, ready to paste into an email or group text. */
export function recapText(r: Recap, opts: { weeklyPrize?: number; appUrl?: string; standingsLimit?: number } = {}): string {
  const L: string[] = [];
  const prize = opts.weeklyPrize ?? 5;
  L.push(`⛳ ${r.event.name}: weekly recap`, '');
  if (r.winners.length) {
    const split = r.winners.length > 1 ? ` (split $${prize})` : ` ($${prize})`;
    L.push(`🏆 Winner: ${r.winners.join(' & ')} with ${money(r.topTotal)}${split}`);
  } else L.push('🏆 No winner this week (nobody earned money).');
  if (r.top3.length) L.push(`Top 3: ${r.top3.map((t, i) => `${i + 1}. ${t.owner} ${money(t.total)}`).join(' · ')}`);
  if (r.bestGolfer) L.push(`Best golfer: ${r.bestGolfer.golfer}, ${money(r.bestGolfer.earnings)} (${r.bestGolfer.owners.join(', ')})`);
  L.push('', '🔁 Swaps');
  if (r.swaps.length) for (const s of r.swaps) L.push(`- ${s.owner}: ${flightName(s.flight)}, ${s.kind === 'week' ? 'this week only' : 'permanent'}`);
  else L.push('- None');

  const limit = opts.standingsLimit ?? 5;
  L.push('', `📊 Standings${r.standings.length > limit ? ` (top ${limit})` : ''}`);
  for (const s of r.standings.slice(0, limit)) {
    const mv = s.move > 0 ? ` ▲${s.move}` : s.move < 0 ? ` ▼${-s.move}` : '';
    L.push(`${s.rank}. ${s.owner} ${money(s.total)}${mv}`);
  }
  const leaders = r.flightLeaders.filter((f) => f.total > 0);
  if (leaders.length) L.push('', `Flight leaders: ${leaders.map((f) => `${flightName(f.flight)} ${f.owners.join(' & ')}`).join(' · ')}`);

  if (r.hot.length || r.cold.length) {
    L.push('', '🌡️ Last 5 events');
    if (r.hot.length) L.push(`🔥 Hot: ${r.hot.map((h) => `${h.golfer} ${money(h.total)}`).join(', ')}`);
    if (r.cold.length) L.push(`🥶 Cold: ${r.cold.map((h) => `${h.golfer} ${money(h.total)}`).join(', ')}`);
  }

  if (r.next) {
    const n = r.next;
    L.push('', `⏭️ Next: ${n.name} (${dateRange(n)})`);
    const facts = [n.course, n.purse ? `Purse ${money(Number(n.purse))}` : '', n.defending_champion ? `Defending: ${n.defending_champion}` : ''].filter(Boolean);
    if (facts.length) L.push(facts.join(' · '));
    L.push(`Lineups lock ${lockText(n.lock_at)}`);
  }
  if (opts.appUrl) L.push('', `Make your swaps: ${opts.appUrl}`);
  return L.join('\n');
}
