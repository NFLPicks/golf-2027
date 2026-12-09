import { useState } from 'react';
import { adminBackup } from '../lib/api';
import { backupFiles, TABLES, zip } from '../lib/backup';
import { store } from '../storage';

/** Commissioner: download everything as one .zip (CSV files for Excel + restore.sql for Supabase). */
export default function BackupTool({ pin }: { pin: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const last = store.get('lastBackup');

  const download = async () => {
    setBusy(true); setError(''); setDone('');
    try {
      const data = await adminBackup(pin);
      const now = new Date();
      const stamp = now.toISOString().slice(0, 16).replace('T', '_').replace(':', '');
      const blob = new Blob([zip(backupFiles(data, now.toISOString()))], { type: 'application/zip' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `golf-backup-${stamp}.zip`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      const counts = TABLES.filter((t) => data[t]?.length).map((t) => `${data[t].length} ${t.replace('_', ' ')}`).join(', ');
      store.set('lastBackup', now.toISOString());
      setDone(`Downloaded: ${counts || 'no data yet'}.`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card">
      <h2>Backup</h2>
      <p className="muted small">
        Downloads everything (owners, rosters, swaps, results, schedule, golfers) as one .zip. Open the .csv files in Excel.
        If data is ever lost, the README inside explains how to put it back with restore.sql. Good habit: download one every Monday after results.
      </p>
      <button className="btn" disabled={busy} onClick={() => void download()}>{busy ? 'Preparing…' : 'Download backup'}</button>
      {last && !done && <p className="small muted">Last backup from this device: {new Date(last).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}</p>}
      {done && <div className="ok">{done}</div>}
      {error && <div className="error">{error}</div>}
      <p className="small muted">Keep the file private: it has owners' emails and scrambled PINs.</p>
    </div>
  );
}
