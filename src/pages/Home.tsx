import { useCallback, useEffect, useMemo, useState } from 'react';
import { getField, getMySwaps, type League, type MySwap } from '../lib/api';
import { weekStatus, type WeekFlight } from '../lib/fieldStatus';
import { currentTournament, dateRange, golferMoney, timeLeft } from '../lib/home';
import { isLocked, money } from '../lib/league';
import { FLIGHT_LABELS, FLIGHTS, scoreSeason } from '../lib/scoring';
import { ClockIcon, ExternalIcon, LockIcon, PencilIcon } from '../components/Icons';
import { EventLogo } from '../components/Images';
import GolferRow from '../components/GolferRow';
import { buildRecap, heatIcon, heatOf, lastResultId, leagueHeat } from '../lib/recap';
import { RecapSheet } from '../components/RecapView';
import { store } from '../storage';
import type { Session } from './Login';

const TAGS: Record<WeekFlight['summary'], string> = {
  both: 'BOTH IN FIELD',
  'starter-in': 'STARTER IN',
  'alternate-in': 'ALTERNATE IN',
  none: 'NONE IN FIELD',
  pending: 'FIELD NOT POSTED',
};

/** Home: this week's event and my lineup, read-only. Changes happen on Roster & Picks. */
export default function Home({ league, session, onEdit }: { league: League; session: Session; onEdit: () => void }) {
  const t = currentTournament(league.tournaments);
  const [field, setField] = useState<string[] | null>(null);
  const [mySwaps, setMySwaps] = useState<MySwap[]>([]);
  const [showField, setShowField] = useState(false);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    setField(null);
    if (t) getField(t.id).then(setField).catch(() => setField([]));
  }, [t?.id]);
  useEffect(() => {
    if (session.kind === 'owner') getMySwaps(session.name, session.pin).then(setMySwaps).catch(() => setMySwaps([]));
  }, [session]);
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(id);
  }, []);

  const owner = session.kind === 'owner' ? session.name : null;
  const roster = league.rosters.find((r) => r.owner === owner);
  // Before the lock, other owners' swaps are hidden, so use my own list for my lineup.
  const swaps = useMemo(
    () => (owner ? [...league.swaps.filter((s) => s.owner !== owner), ...mySwaps.map((s) => ({ ...s, owner }))] : league.swaps),
    [league.swaps, mySwaps, owner],
  );
  const season = useMemo(
    () => scoreSeason({ rosters: league.rosters, swaps, results: league.results, aliases: league.aliases }),
    [league, swaps],
  );

  const heat = useMemo(() => leagueHeat(league), [league]);
  const lastId = lastResultId(league);
  const recap = useMemo(() => (lastId ? buildRecap(league, lastId) : null), [league, lastId]);
  // Pop the recap up once per owner (per device) after new results come in.
  const seenKey = `recapSeen:${session.kind === 'owner' ? session.name : 'admin'}`;
  const [showRecap, setShowRecap] = useState(false);
  useEffect(() => {
    if (recap && recap.winners.length && Number(store.get(seenKey) ?? 0) < recap.event.id) setShowRecap(true);
  }, [recap?.event.id, seenKey]); // eslint-disable-line
  const closeRecap = useCallback(() => {
    setShowRecap(false);
    if (recap) store.set(seenKey, String(recap.event.id));
  }, [recap, seenKey]);

  if (!t) return <div className="card muted">The schedule hasn't been posted yet.</div>;
  const locked = isLocked(t, now);
  const flights = roster ? weekStatus(roster, swaps, t.id, field, league.aliases) : [];
  const cash = roster && owner
    ? golferMoney(FLIGHTS.flatMap((f) => [roster.slots[f].starter, roster.slots[f].alternate]), owner, league.results, season, league.aliases)
    : new Map<string, { pga: number; mine: number }>();
  const lockText = new Date(t.lock_at).toLocaleString('en-US', {
    weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York',
  });

  return (
    <>
      <section className="event" aria-label="This week">
        <div className="event-top">
          <EventLogo t={t} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <span className="kicker">EVENT {t.id} · {dateRange(t)}</span>
            <h1 className="display">{t.name.toUpperCase()}</h1>
            {(t.course || t.location) && <span className="where">{[t.course, t.location].filter(Boolean).join(' · ')}</span>}
          </div>
        </div>
        {(t.purse || t.defending_champion) && (
          <div className="facts">
            {t.purse ? <span>Purse <b className="display">{money(Number(t.purse))}</b></span> : null}
            {t.defending_champion && <span>Defending <b>{t.defending_champion}</b></span>}
          </div>
        )}
        <div className="event-foot">
          {locked ? (
            <span className="lockline locked"><LockIcon size={14} />{t.status === 'final' ? 'Final' : 'Locked · Round 1 underway'}</span>
          ) : (
            <span className="lockline"><ClockIcon size={14} />Locks {lockText} ET · {timeLeft(t.lock_at, now)}</span>
          )}
          <div className="event-links">
            {field && field.length > 0 ? (
              <button className="chipbtn" aria-expanded={showField} onClick={() => setShowField((v) => !v)}>{showField ? 'Hide field' : 'Field'}</button>
            ) : t.field_url ? (
              <a className="chipbtn" href={t.field_url} target="_blank" rel="noreferrer">Field</a>
            ) : null}
            <a className="chipbtn solid" href="https://www.pgatour.com/leaderboard" target="_blank" rel="noreferrer">PGA TOUR <ExternalIcon size={13} /></a>
          </div>
        </div>
        {showField && field && <p className="small muted" style={{ margin: 0 }}>{field.length} golfers: {field.join(', ')}</p>}
      </section>

      <div className="section-head">
        <h2>MY LINEUP</h2>
        {roster && (locked ? (
          <span className="lockedtag"><LockIcon /> Locked</span>
        ) : (
          <button className="chipbtn solid" onClick={onEdit}><PencilIcon size={14} /> Edit lineup</button>
        ))}
      </div>

      {!owner && <div className="card muted">You're signed in as the commissioner. Sign in as an owner to see a lineup.</div>}
      {owner && !roster && (
        <div className="card" style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ flex: 1 }} className="small">
            {league.golfers.length ? <>Pick 2 golfers in each flight to build your team{league.season?.picks_deadline ? <> by <b>{new Date(league.season.picks_deadline).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</b></> : null}. Already submitted? Rosters show up here once picks close.</> : "Team picks open once the commissioner loads this season's golfers."}
          </span>
          {league.golfers.length > 0 && <button className="chipbtn solid" onClick={onEdit}>Build your team</button>}
        </div>
      )}
      {flights.map((f) => (
        <section className="fcard" key={f.flight} aria-label={`${FLIGHT_LABELS[f.flight]} flight`}>
          <div className="fhead">
            <span className="fname">{f.flight === 'SUPER' ? 'SUPER' : `FLIGHT ${f.flight}`}</span>
            <span className={`tag ${f.summary === 'none' ? 'bad' : ''}`}>
              {f.weekSwap && f.summary !== 'none' ? 'SWAPPED THIS WEEK' : TAGS[f.summary]}
            </span>
          </div>
          {([['STARTER', f.starter, f.starterIn], ['ALTERNATE', f.alternate, f.alternateIn]] as const).map(([role, name, inField]) => {
            const m = cash.get(name) ?? { pga: 0, mine: 0 };
            return <GolferRow key={role} name={name} role={role} inField={inField} counts={f.counts === name} pga={m.pga} mine={m.mine} heat={heatOf(heat, name)} />;
          })}
        </section>
      ))}
      {recap && recap.winners.length > 0 && (
        <section className="card" aria-label="Last week" style={{ margin: '12px 0 0', padding: '10px 12px' }}>
          <div className="section-head" style={{ margin: '0 0 4px' }}><h2>LAST WEEK · {recap.event.name.toUpperCase()}</h2></div>
          <div className="small">🏆 <b>{recap.winners.join(' & ')}</b> {money(recap.topTotal)}</div>
          {recap.top3.length > 1 && <div className="small muted">{recap.top3.map((x, i) => `${i + 1}. ${x.owner} ${money(x.total)}`).join(' · ')}</div>}
          {recap.bestGolfer && <div className="small muted">Best golfer: {heatIcon(heatOf(heat, recap.bestGolfer.golfer))} {recap.bestGolfer.golfer} {money(recap.bestGolfer.earnings)}</div>}
          <button className="chipbtn solid" style={{ marginTop: 8 }} onClick={() => setShowRecap(true)}>Full recap</button>
        </section>
      )}
      {roster && field !== null && field.length === 0 && (
        <p className="small muted" style={{ margin: '0 4px' }}>
          The field isn't posted yet. “Your pick” shows who counts if both golfers play; your alternate counts automatically if your starter doesn't.
        </p>
      )}
      {showRecap && recap && <RecapSheet r={recap} me={owner} weeklyPrize={Number(league.season?.weekly_prize ?? 5)} onClose={closeRecap} />}
    </>
  );
}
