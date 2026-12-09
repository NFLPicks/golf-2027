import { useEffect } from 'react';
import { dateRange } from '../lib/home';
import { formatLock, money } from '../lib/league';
import type { Recap } from '../lib/recap';
import { FLIGHT_LABELS, type Flight } from '../lib/scoring';
import { EventLogo } from './Images';

const flightName = (f: Flight) => (f === 'SUPER' ? 'Super' : `Flight ${FLIGHT_LABELS[f]}`);

const Move = ({ m }: { m: number }) => (m > 0 ? <span className="up">▲{m}</span> : m < 0 ? <span className="down">▼{-m}</span> : null);

/** The Monday recap, laid out for the app. `me` highlights the signed-in owner. */
export function RecapView({ r, me, weeklyPrize = 5 }: { r: Recap; me?: string | null; weeklyPrize?: number }) {
  const myWeek = me ? r.week.findIndex((w) => w.owner === me) : -1;
  const mySeason = me ? r.standings.find((s) => s.owner === me) : undefined;
  const top = r.standings.slice(0, 10);
  const leaders = r.flightLeaders.filter((f) => f.total > 0);

  return (
    <div className="recap">
      <div className="recap-head">
        <EventLogo t={r.event} />
        <div style={{ minWidth: 0 }}>
          <span className="kicker">WEEKLY RECAP · {dateRange(r.event)}</span>
          <h1 className="display">{r.event.name.toUpperCase()}</h1>
        </div>
      </div>

      <section className="recap-win">
        {r.winners.length ? (
          <>
            <div className="small">🏆 WINNER{r.winners.length > 1 ? 'S' : ''} · {r.winners.length > 1 ? `split $${weeklyPrize}` : `$${weeklyPrize}`}</div>
            <div className="big">{r.winners.join(' & ')}</div>
            <div className="display amount">{money(r.topTotal)}</div>
          </>
        ) : <div className="small">No winner this week.</div>}
      </section>

      {me && myWeek >= 0 && (
        <div className="recap-me small">
          You: <b>{money(r.week[myWeek].total)}</b> this week (#{myWeek + 1} of {r.week.length})
          {mySeason && <> · <b>#{mySeason.rank}</b> for the season <Move m={mySeason.move} /></>}
        </div>
      )}

      <h3>Top 3</h3>
      <ol className="recap-list">
        {r.top3.map((t) => <li key={t.owner} className={t.owner === me ? 'me' : ''}><span>{t.owner}</span><b>{money(t.total)}</b></li>)}
      </ol>
      {r.bestGolfer && (
        <p className="small" style={{ margin: '6px 0 0' }}>
          Best golfer: <b>{r.bestGolfer.golfer}</b> {money(r.bestGolfer.earnings)} <span className="muted">({r.bestGolfer.owners.join(', ')})</span>
        </p>
      )}

      <h3>🔁 Swaps</h3>
      {r.swaps.length ? (
        <ul className="recap-plain small">
          {r.swaps.map((s, i) => <li key={i}>{s.owner}: {flightName(s.flight)}, {s.kind === 'week' ? 'this week only' : 'permanent'}</li>)}
        </ul>
      ) : <p className="small muted" style={{ margin: 0 }}>None</p>}

      <h3>📊 Standings{r.standings.length > top.length ? ` (top ${top.length})` : ''}</h3>
      <ol className="recap-list">
        {top.map((s) => (
          <li key={s.owner} className={s.owner === me ? 'me' : ''}>
            <span><span className="muted">{s.rank}.</span> {s.owner} <Move m={s.move} /></span><b>{money(s.total)}</b>
          </li>
        ))}
      </ol>

      {leaders.length > 0 && (
        <>
          <h3>Flight leaders</h3>
          <ul className="recap-plain small">
            {leaders.map((f) => <li key={f.flight}><b>{flightName(f.flight)}</b>: {f.owners.join(' & ')} · {money(f.total)}</li>)}
          </ul>
        </>
      )}

      {(r.hot.length > 0 || r.cold.length > 0) && (
        <>
          <h3>🌡️ Last 5 events</h3>
          {r.hot.length > 0 && <p className="small" style={{ margin: '0 0 4px' }}>🔥 {r.hot.map((h) => `${h.golfer} ${money(h.total)}`).join(' · ')}</p>}
          {r.cold.length > 0 && <p className="small" style={{ margin: 0 }}>🥶 {r.cold.map((h) => `${h.golfer} ${money(h.total)}`).join(' · ')}</p>}
        </>
      )}

      {r.next && (
        <>
          <h3>⏭️ Next up</h3>
          <p className="small" style={{ margin: 0 }}>
            <b>{r.next.name}</b> · {dateRange(r.next)}
            {r.next.purse ? <> · Purse {money(Number(r.next.purse))}</> : null}
            {r.next.defending_champion ? <> · Defending: {r.next.defending_champion}</> : null}
            <br />Lineups lock {formatLock(r.next.lock_at)}
          </p>
        </>
      )}
    </div>
  );
}

/** Full-screen sheet holding a recap, closed by the buttons, the backdrop or Escape. */
export function RecapSheet({ r, me, weeklyPrize, onClose }: { r: Recap; me?: string | null; weeklyPrize?: number; onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', k); document.body.style.overflow = ''; };
  }, [onClose]);
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={`${r.event.name} recap`} onClick={(e) => e.stopPropagation()}>
        <button className="sheet-close" aria-label="Close" onClick={onClose}>✕</button>
        <RecapView r={r} me={me} weeklyPrize={weeklyPrize} />
        <button className="bigbtn" style={{ marginTop: 16, width: '100%' }} onClick={onClose}>Got it</button>
      </div>
    </div>
  );
}
