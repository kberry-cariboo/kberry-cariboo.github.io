// Two small stores behind Settings → Backup, browser-free: the server-backup
// helpers (lib/server-backups.ts) and the device-local quarantine of records
// the data invariants set aside (lib/quarantine.ts).
//
//   node tests/backups-quarantine.mjs
import { loadSrc } from './load-src.mjs';

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '\n  ↳ ' + detail));
};
const J = (v) => JSON.stringify(v);

// ── Server backups ───────────────────────────────────────────────────────────
const B = loadSrc(['src/lib/server-backups.ts'], {});
check('backups: PostgREST "function not found" means the schema predates them',
  B.isMissingBackups({ code: 'PGRST202' }) && B.isMissingBackups({ message: 'Could not find the function public.list_server_backups' }));
check('backups: any other error is a real error', !B.isMissingBackups({ message: 'permission denied' }) && !B.isMissingBackups(null));
{
  const b = { id: 1, takenAt: '2026-09-03T04:17:00Z', savedAt: null, kind: 'nightly', bytes: 12 * 1024, entryCount: 48 };
  const s = B.describeBackup(b, 'en-CA');
  check('backups: described as when · size · entries', /2026/.test(s) && / · 12 KB · 48 entries$/.test(s), s);
  check('backups: one entry is singular, a tiny file is at least 1 KB, a big one is MB',
    / · 1 KB · 1 entry$/.test(B.describeBackup({ ...b, bytes: 10, entryCount: 1 })) &&
    / · 2\.5 MB · /.test(B.describeBackup({ ...b, bytes: 2.5 * 1048576 })), B.describeBackup({ ...b, bytes: 10, entryCount: 1 }));
  check('backups: an unreadable timestamp is shown as stored rather than "Invalid Date"',
    B.describeBackup({ ...b, takenAt: 'garbage' }).startsWith('garbage'));
}

// ── Quarantine ───────────────────────────────────────────────────────────────
const store = new Map();
const events = [];
const localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
const window = { addEventListener() {}, removeEventListener() {}, dispatchEvent: (e) => events.push(e.type) };
class Event { constructor(type) { this.type = type; } }
const Q = loadSrc(['src/lib/quarantine.ts'], { localStorage, window, Event });

check('quarantine: empty when nothing was ever set aside', J(Q.readQuarantine()) === '[]');
const rec = { entry: { id: 'e1' }, problems: ['no amount'], at: '2026-09-03T00:00:00Z' };
Q.writeQuarantine([rec]);
check('quarantine: a record written is read back whole', J(Q.readQuarantine()) === J([rec]), J(Q.readQuarantine()));
check('quarantine: writing tells the Settings panel to refresh', events.at(-1) === 'cf-quarantine', J(events));
Q.writeQuarantine([]);
check('quarantine: clearing removes the key rather than storing []', !store.has(Q.QUARANTINE_KEY));
store.set(Q.QUARANTINE_KEY, '{not json');
check('quarantine: a corrupt value reads as empty, never throws', J(Q.readQuarantine()) === '[]');
store.set(Q.QUARANTINE_KEY, '{"a":1}');
check('quarantine: a non-array value reads as empty', J(Q.readQuarantine()) === '[]');

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
