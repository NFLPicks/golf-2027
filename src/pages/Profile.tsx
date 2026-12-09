import { useState } from 'react';
import { changeMyPin, type League } from '../lib/api';
import { initials } from '../lib/home';
import { money } from '../lib/league';
import Commissioner from './Commissioner';
import type { Session } from './Login';

/** Profile: who's signed in, league info, and the commissioner tools. */
export default function Profile({ league, session, onChange, onSignOut, onPinChanged }: {
  league: League;
  session: Session;
  onChange: () => Promise<void> | void;
  onSignOut: () => void;
  /** Called with the new PIN after an owner changes it, so this device stays signed in. */
  onPinChanged?: (pin: string) => void;
}) {
  const [tools, setTools] = useState(session.kind === 'admin');
  const name = session.kind === 'owner' ? session.name : 'Commissioner';

  return (
    <>
      <div className="card">
        <div className="profile-head">
          <span className="avatar">{initials(name)}</span>
          <div style={{ flex: 1 }}>
            <h2 style={{ margin: 0 }}>{name}</h2>
            <span className="small muted">{league.season?.name ?? 'PGA Fantasy 2027'}</span>
          </div>
          <button className="btn ghost" onClick={onSignOut}>Log out</button>
        </div>
        {league.season && (
          <p className="small muted" style={{ marginBottom: 0 }}>
            Entry fee {money(Number(league.season.entry_fee))} · Weekly prize {money(Number(league.season.weekly_prize))}.
            Forgot your PIN? Ask the commissioner to reset it.
          </p>
        )}
      </div>

      {session.kind === 'owner' && <ChangePin name={session.name} pin={session.pin} onDone={(p) => onPinChanged?.(p)} />}

      <div className="card" style={{ borderColor: '#b7791f', borderWidth: 2 }}>
        <div className="spread">
          <h2 style={{ margin: 0 }}>Commissioner tools</h2>
          {!tools && <button className="btn ghost" onClick={() => setTools(true)}>Open</button>}
        </div>
        {!tools && <p className="small muted" style={{ marginBottom: 0 }}>Swaps for owners, the weekly field, results and season setup. Needs the commissioner password.</p>}
      </div>
      {tools && <Commissioner league={league} onChange={onChange} initialPin={session.kind === 'admin' ? session.pin : undefined} />}
    </>
  );
}

function ChangePin({ name, pin, onDone }: { name: string; pin: string; onDone: (pin: string) => void }) {
  const [open, setOpen] = useState(false);
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const valid = /^\d{4,8}$/.test(next);
  const save = async () => {
    setError(''); setMsg('');
    try {
      await changeMyPin(name, pin, next);
      onDone(next);
      setMsg('PIN changed.');
      setNext(''); setAgain(''); setOpen(false);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <div className="card">
      <div className="spread">
        <h2 style={{ margin: 0 }}>My PIN</h2>
        {!open && <button className="btn ghost" onClick={() => { setOpen(true); setMsg(''); }}>Change PIN</button>}
      </div>
      {open && (
        <form className="row" style={{ marginTop: 10 }} onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <input type="password" inputMode="numeric" autoComplete="new-password" placeholder="New PIN (4–8 digits)" value={next} onChange={(e) => setNext(e.target.value)} />
          <input type="password" inputMode="numeric" autoComplete="new-password" placeholder="New PIN again" value={again} onChange={(e) => setAgain(e.target.value)} />
          <button className="btn" disabled={!valid || next !== again}>Save</button>
          <button type="button" className="btn ghost" onClick={() => setOpen(false)}>Cancel</button>
        </form>
      )}
      {open && next && !valid && <div className="error">Use 4 to 8 digits.</div>}
      {open && valid && again && again !== next && <div className="error">The PINs don't match.</div>}
      {msg && <div className="ok">{msg}</div>}
      {error && <div className="error">{error}</div>}
    </div>
  );
}
