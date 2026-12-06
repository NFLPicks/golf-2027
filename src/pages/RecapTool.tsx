import { useMemo, useState } from 'react';
import type { League } from '../lib/api';
import { buildRecap, lastResultId, recapText } from '../lib/recap';

const APP_URL = 'https://nflpicks.github.io/golf-2027/';

/** Commissioner: the Monday recap as text, ready to paste into an email or group text. */
export default function RecapTool({ league }: { league: League }) {
  const withResults = league.tournaments.filter((t) => league.results[t.id]?.length);
  const [tid, setTid] = useState<number | null>(lastResultId(league));
  const [copied, setCopied] = useState(false);
  const text = useMemo(() => {
    const r = tid ? buildRecap(league, tid) : null;
    return r ? recapText(r, { weeklyPrize: league.season?.weekly_prize, appUrl: APP_URL }) : '';
  }, [league, tid]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="card">
      <h2>Monday recap</h2>
      {!withResults.length ? (
        <p className="muted small">The recap shows up here once an event has results.</p>
      ) : (
        <>
          <div className="row">
            <select className="wide" value={tid ?? ''} onChange={(e) => { setTid(Number(e.target.value)); setCopied(false); }}>
              {withResults.map((t) => <option key={t.id} value={t.id}>{t.id}. {t.name}</option>)}
            </select>
            <button className="btn" onClick={copy} disabled={!text}>{copied ? 'Copied ✓' : 'Copy recap'}</button>
          </div>
          <p className="muted small">Paste it into your email or group text. You can edit it there before sending.</p>
          <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: 13, margin: 0, background: 'rgba(0,0,0,.04)', padding: 10, borderRadius: 8 }}>{text}</pre>
        </>
      )}
    </div>
  );
}
