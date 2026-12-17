// The data rules (src/lib/invariants.ts): what is repaired, what is set
// aside, and — just as important — that sound data passes untouched, since a
// false alarm here takes a real entry out of someone's budget.
//
//   node tests/invariants.mjs
import { loadSrc } from './load-src.mjs';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const { isRealDate, auditEntry, auditEntries, orphanOverrideKeys, describeQuarantine } = loadSrc(['src/lib/invariants.ts'], {});

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '\n  ↳ ' + detail));
};
const J = (v) => JSON.stringify(v);
const entry = (extra = {}) => ({ id: 'e1', desc: 'Rent', type: 'expense', category: 'Housing', amount: 150000, startDate: '2026-01-01', ...extra });

// ── Dates ────────────────────────────────────────────────────────────────────
check('date: a real date passes', isRealDate('2026-02-28'));
check('date: a leap day passes in a leap year', isRealDate('2028-02-29'));
check('date: a leap day fails in a common year', !isRealDate('2026-02-29'));
check('date: month 25 (the CSV bug) fails', !isRealDate('2026-25-03'));
check('date: day 40 fails', !isRealDate('2026-13-40'));
check('date: unpadded parts fail', !isRealDate('2026-3-5'));
check('date: a slash date fails', !isRealDate('03/05/2026'));
check('date: a far-off year fails', !isRealDate('0026-03-05') && !isRealDate('9999-01-01'));
check('date: non-strings fail', !isRealDate(null) && !isRealDate(20260305) && !isRealDate(undefined));

// ── One entry ────────────────────────────────────────────────────────────────
{
  const a = auditEntry(entry());
  check('entry: a sound entry has no problems and no repairs', !a.problems.length && !a.repairs.length, J(a));
}
{
  const e = entry({ repeats: true, recurUnit: 'month', recurEvery: 1, recurEnd: '2027-06-30', monthlyAmounts: Array(12).fill(1000) });
  const a = auditEntry(e);
  check('entry: a sound repeating entry with month amounts passes', !a.problems.length && !a.repairs.length && a.fixed === e, J(a));
}
check('entry: a numeric id (early builds) is accepted', !auditEntry(entry({ id: 17 })).problems.length);
check('entry: a missing id is a problem', auditEntry(entry({ id: '' })).problems.length === 1);
check('entry: an impossible start date is a problem', /not a real date/.test(auditEntry(entry({ startDate: '2026-25-03' })).problems[0] || ''));
check('entry: a missing start date is a problem', auditEntry(entry({ startDate: undefined })).problems.length === 1);
check('entry: a string amount is a problem', auditEntry(entry({ amount: '1500' })).problems.length === 1);
check('entry: NaN is a problem', auditEntry(entry({ amount: NaN })).problems.length === 1);
{
  const a = auditEntry(entry({ amount: 1234.5 }));
  check('entry: fractional cents are repaired, not set aside', !a.problems.length && a.fixed.amount === 1235 && a.repairs.length === 1, J(a));
}
check('entry: an empty end date means none', !auditEntry(entry({ repeats: true, recurEnd: '' })).problems.length);
check('entry: a null end date means none', !auditEntry(entry({ repeats: true, recurEnd: null })).problems.length);
check('entry: ending the day it starts is fine', !auditEntry(entry({ repeats: true, recurEnd: '2026-01-01' })).problems.length);
check('entry: ending before it starts is a problem', /ends/.test(auditEntry(entry({ repeats: true, recurEnd: '2025-12-31' })).problems[0] || ''));
check('entry: an impossible end date is a problem', auditEntry(entry({ repeats: true, recurEnd: '2026-02-30' })).problems.length === 1);
check('entry: a month amount that is not money is a problem', auditEntry(entry({ monthlyAmounts: [1, 'x', ...Array(10).fill(1)] })).problems.length === 1);
check('entry: month amounts kept as an object keyed by month are fine', auditEntry(entry({ monthlyAmounts: { 1: 371200, 2: 463800 } })).problems.length === 0);
check('entry: a shorter month list is fine (missing months use the amount)', auditEntry(entry({ monthlyAmounts: Array(11).fill(1) })).problems.length === 0);
check('entry: month amounts that are a string are a problem', auditEntry(entry({ monthlyAmounts: 'lots' })).problems.length === 1);
{
  const a = auditEntry(entry({ monthlyAmounts: Array(12).fill(10.4) }));
  check('entry: fractional month amounts are repaired', !a.problems.length && a.fixed.monthlyAmounts.every((v) => v === 10), J(a));
}
check('entry: repeating every 0 is a problem', auditEntry(entry({ repeats: true, recurEvery: 0 })).problems.length === 1);
check('entry: repeating every 1.5 is a problem', auditEntry(entry({ repeats: true, recurEvery: 1.5 })).problems.length === 1);
check('entry: recurEvery is ignored on a one-time entry', !auditEntry(entry({ repeats: false, recurEvery: 0 })).problems.length);
check('entry: a non-object is a problem', auditEntry(null).problems.length === 1);

// ── The list ─────────────────────────────────────────────────────────────────
{
  const list = [entry(), entry({ id: 'e2', desc: 'Hydro' })];
  const a = auditEntries(list);
  check('list: a sound list is unchanged', !a.changed && a.kept.length === 2 && a.kept[0] === list[0], J(a));
}
{
  const a = auditEntries([entry(), entry({ desc: 'Copy' }), entry({ id: 'bad', startDate: '2026-13-01' }), entry({ id: 'r', amount: 99.6 })]);
  check('list: a duplicate id is set aside, the first kept', a.kept[0].desc === 'Rent' && a.quarantined.some((q) => q.entry.desc === 'Copy' && /used by another/.test(q.problems[0])), J(a.quarantined));
  check('list: a bad date is set aside whole', a.quarantined.some((q) => q.entry.id === 'bad' && q.entry.startDate === '2026-13-01'));
  check('list: a repairable record stays, repaired, in its place', a.kept.length === 2 && a.kept[1].id === 'r' && a.kept[1].amount === 100, J(a.kept));
  check('list: the change is reported', a.changed && a.repaired.length === 1 && a.quarantined.length === 2);
}
{
  const a = auditEntries([entry({ id: 'x', startDate: 'bad' }), entry({ id: 'x' })]);
  check('list: a broken record does not claim its id, so a sound one with the same id is kept', a.kept.length === 1 && a.kept[0].startDate === '2026-01-01', J(a));
}
check('list: not an array is an empty list', auditEntries(null).kept.length === 0 && !auditEntries(undefined).changed);

// ── Overrides ────────────────────────────────────────────────────────────────
{
  const byYr = { 2026: { 'e1-2026-0-1': {}, 'my-id-2026-3-15': {}, 'gone-2026-0-1': {}, 'junk': {} } };
  const o = orphanOverrideKeys(byYr, [entry(), entry({ id: 'my-id' })]);
  check('overrides: keys of existing entries are not orphans, even with a dash in the id', !o.includes('e1-2026-0-1') && !o.includes('my-id-2026-3-15'), J(o));
  check('overrides: a key for a missing entry, or a malformed key, is an orphan', o.includes('gone-2026-0-1') && o.includes('junk') && o.length === 2, J(o));
  check('overrides: numeric ids match', orphanOverrideKeys({ 2026: { '17-2026-0-1': {} } }, [entry({ id: 17 })]).length === 0);
}

// ── Wording ──────────────────────────────────────────────────────────────────
check('wording: the log line names the entry and the reason', /"Rent".*not a real date.*Settings → Backup/.test(describeQuarantine({ entry: entry(), problems: ['its date "x" is not a real date'] })));

// ── Wiring ───────────────────────────────────────────────────────────────────
{
  const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
  const app = readFileSync(join(ROOT, 'src/App.tsx'), 'utf8');
  check('wiring: App runs the data guard on the entries list', /useDataGuard\(\{ entries, setEntries, logActivity \}\)/.test(app));
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
