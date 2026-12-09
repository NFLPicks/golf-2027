import { useMemo, useState } from 'react';
import { RecapSheet } from '../components/RecapView';
import { buildRecap } from '../lib/recap';
import type { League, LeagueTournament } from '../lib/api';
import { calendarSections, dateRange } from '../lib/home';
import { money } from '../lib/league';
import { scoreSeason } from '../lib/scoring';
import { EventLogo } from '../components/Images';

/** Calendar: this week, what's coming up, and past events with the league's weekly winner. */
export default function Calendar({ league, me }: { league: League; me?: string | null }) {
  const [open, setOpen] = useState<number | null>(null);
  const recap = useMemo(() => (open ? buildRecap(league, open) : null), [league, open]);
  const { past, thisWeek, upcoming } = calendarSections(league.tournaments);
  const winners = useMemo(() => {
    const s = scoreSeason({ rosters: league.rosters, swaps: league.swaps, results: league.results, aliases: league.aliases });
    return new Map(s.tournaments.map((t) => [t.tournamentId, t]));
  }, [league]);

  if (!league.tournaments.length) return <div className="card muted">The schedule hasn't been posted yet.</div>;

  const row = (t: LeagueTournament, detail: string, onOpen?: () => void) => (
    <div className={`cal-row${onOpen ? ' clickable' : ''}`} key={t.id} onClick={onOpen} role={onOpen ? 'button' : undefined}>
      <EventLogo t={t} />
      <div className="what">
        <b>{t.name}</b>
        <span className="small muted">{dateRange(t)}{t.course ? ` · ${t.course}` : ''}{t.location ? `, ${t.location}` : ''}</span>
        {detail && <div className="small">{detail}</div>}
        {onOpen && <span className="small" style={{ color: 'var(--brand)', fontWeight: 700 }}>Read recap ›</span>}
      </div>
    </div>
  );
  const upcomingDetail = (t: LeagueTournament) =>
    [t.purse ? `Purse ${money(Number(t.purse))}` : '', t.defending_champion ? `Defending: ${t.defending_champion}` : ''].filter(Boolean).join(' · ');
  const pastDetail = (t: LeagueTournament) => {
    const w = winners.get(t.id);
    return w?.winners.length ? `🏆 ${w.winners.join(' & ')} · ${money(w.topTotal)}` : t.status === 'final' ? '' : 'Results not in yet';
  };

  return (
    <>
      {thisWeek.length > 0 && (
        <div className="card">
          <h2>This week</h2>
          {thisWeek.map((t) => row(t, upcomingDetail(t)))}
        </div>
      )}
      {upcoming.length > 0 && (
        <div className="card">
          <h2>Upcoming</h2>
          {upcoming.map((t) => row(t, upcomingDetail(t)))}
        </div>
      )}
      {past.length > 0 && (
        <div className="card">
          <h2>Past</h2>
          {past.map((t) => row(t, pastDetail(t), league.results[t.id]?.length ? () => setOpen(t.id) : undefined))}
        </div>
      )}
      {recap && <RecapSheet r={recap} me={me} weeklyPrize={Number(league.season?.weekly_prize ?? 5)} onClose={() => setOpen(null)} />}
    </>
  );
}
