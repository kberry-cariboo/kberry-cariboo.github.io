// Settings → Backup: the server's own nightly copies of the household, with
// "Back up now" and a Restore on each. Restoring hands the copy to the same
// confirm-and-undo path as a backup file.
import { useContext, useEffect, useState } from "../lib/runtime.js";
import { HouseholdContext } from "../lib/app-data.js";
import { describeBackup, fetchServerBackup, listServerBackups, takeServerBackup, type ServerBackup } from "../lib/server-backups.js";

export function ServerBackups({ onRestore, locale }: { onRestore: (data: Record<string, unknown>, label: string) => void; locale?: string }) {
  const { canWrite } = useContext(HouseholdContext);
  const [backups, setBackups] = useState<ServerBackup[] | null>(null);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState<number | "now" | null>(null);
  const [msg, setMsg] = useState("");
  const load = () => listServerBackups().then((r) => { setBackups(r.backups); setMissing(r.missing); }).catch((e: Error) => { setBackups([]); setMsg(e.message); });
  useEffect(() => { load(); }, []);

  const restore = async (b: ServerBackup) => {
    setBusy(b.id);
    setMsg("");
    try {
      const data = await fetchServerBackup(b.id);
      onRestore(data, `the server backup from ${describeBackup(b, locale).split(" \u00b7 ")[0]}`);
    } catch (e: any) {
      setMsg(e.message);
    } finally {
      setBusy(null);
    }
  };
  const now = async () => {
    setBusy("now");
    setMsg("");
    try {
      await takeServerBackup();
      await load();
      setMsg("Backed up.");
    } catch (e: any) {
      setMsg(e.message);
    } finally {
      setBusy(null);
    }
  };

  return <section className="server-backups mt-16" aria-labelledby="server-backups-title">
    <h3 id="server-backups-title" className="server-backups-title">Server backups</h3>
    {missing
      ? <p className="hint">The server keeps a copy of the household every night once supabase/schema.sql has been run again on it.</p>
      : <p className="hint">A copy of the household is kept every night it changes; the last 30 are here. Receipt photos are kept separately and are not affected by a restore.</p>}
    {!missing && canWrite && <button type="button" className="cf-btn cf-btn--secondary cf-btn--md mt-8" disabled={busy !== null} onClick={now}>
      {busy === "now" ? "Backing up\u2026" : "Back up now"}
    </button>}
    {!missing && backups === null && <p className="hint mt-8">Loading\u2026</p>}
    {!missing && backups && !backups.length && <p className="hint mt-8">None yet. The first is taken tonight.</p>}
    {!missing && backups && backups.length > 0 && <ul className="server-backup-list mt-8">
      {backups.map((b) => <li key={b.id} className="server-backup-row">
        <span className="server-backup-what">
          {describeBackup(b, locale)}
          {b.kind === "manual" && <span className="server-backup-kind"> {"\u00b7 taken by hand"}</span>}
        </span>
        {canWrite && <button type="button" className="cf-btn cf-btn--secondary cf-btn--sm" disabled={busy !== null}
          aria-label={`Restore the backup from ${describeBackup(b, locale).split(" \u00b7 ")[0]}`} onClick={() => restore(b)}>
          {busy === b.id ? "Fetching\u2026" : "Restore"}
        </button>}
      </li>)}
    </ul>}
    <div role="status" aria-live="polite">{msg && <p className="hint mt-8">{msg}</p>}</div>
  </section>;
}
