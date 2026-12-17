// The entry form's logic that isn't markup (src/components/entry-form-parts.tsx):
// category ranking and memory, schedule chips, and the "next" date.
//
//   node tests/entry-form.mjs
import { loadSrc } from './load-src.mjs';

const store = new Map();
const localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
const P = loadSrc(['src/components/entry-form-parts.tsx'], { localStorage });
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '\n  ↳ ' + detail));
};
const J = JSON.stringify;
const cats = ['Utilities', 'Housing', 'Groceries', 'Income', 'Gas & Car', 'Subscriptions'];
const names = (q, recent = []) => P.rankCategories(cats, q, recent).map((x) => x.name);

// ── ranking ──
check('no query: A–Z', J(names('')) === J([...cats].sort((a, b) => a.localeCompare(b))), J(names('')));
check('no query: up to three recent first, marked', (() => {
  const r = P.rankCategories(cats, '', ['Utilities', 'Income', 'Housing', 'Groceries']);
  return J(r.slice(0, 3).map((x) => x.name)) === J(['Utilities', 'Income', 'Housing']) && r.slice(0, 3).every((x) => x.recent) && !r[3].recent && r.length === cats.length;
})());
check('a recent category that no longer exists is skipped', names('', ['Gone', 'Income'])[0] === 'Income');
check('prefix match first', names('gr')[0] === 'Groceries', J(names('gr')));
check('a word inside the name matches ("car" → Gas & Car)', names('car')[0] === 'Gas & Car', J(names('car')));
check('prefix outranks a word match', (() => { const n = P.rankCategories(['Sub', 'A Sub'], 'sub', []).map((x) => x.name); return J(n) === J(['Sub', 'A Sub']); })());
check('substring matches last', names('ili')[0] === 'Utilities');
check('nothing matches → empty', names('zzz').length === 0);
check('case-insensitive', names('HOUS')[0] === 'Housing');

// ── memory ──
P.rememberCategory('Hydro  Bill', 'Utilities');
check('a description remembers its category, ignoring case and spacing', P.categoryForDescription('hydro bill', cats) === 'Utilities');
check('…but not one that is no longer a category', P.categoryForDescription('hydro bill', ['Housing']) === '');
check('unknown description → nothing', P.categoryForDescription('mystery', cats) === '');
P.rememberCategory('Rent', 'Housing');
P.rememberCategory('Hydro bill', 'Utilities');
check('recent list is most-recent-first without repeats', J(P.readRecentCategories().slice(0, 2)) === J(['Utilities', 'Housing']), J(P.readRecentCategories()));
store.set(P.RECENT_CATS_KEY, '{not json');
check('a corrupt store reads as empty, not a crash', J(P.readRecentCategories()) === '[]');

// ── schedule chips ──
const f = (o) => ({ repeats: true, recurEvery: 1, recurDays: [], ...o });
check('not repeating → Once', P.presetOf({ repeats: false }) === 'once');
check('weekly', P.presetOf(f({ recurUnit: 'week', recurDays: [2] })) === 'weekly');
check('weekly on two days → Custom', P.presetOf(f({ recurUnit: 'week', recurDays: [1, 4] })) === 'custom');
check('every 2 weeks', P.presetOf(f({ recurUnit: 'week', recurEvery: 2, recurDays: [5] })) === 'biweekly');
check('monthly', P.presetOf(f({ recurUnit: 'month' })) === 'monthly');
check('monthly with varying amounts is still Monthly', P.presetOf(f({ recurUnit: 'month', monthlyAmounts: Array(12).fill(1) })) === 'monthly');
check('every 3 months → Custom', P.presetOf(f({ recurUnit: 'month', recurEvery: 3 })) === 'custom');
check('yearly', P.presetOf(f({ recurUnit: 'year' })) === 'yearly');
check('semi-monthly, month-end, nth weekday, daily → Custom', ['semimonth', 'monthend', 'monthweekday', 'day'].every((u) => P.presetOf(f({ recurUnit: u })) === 'custom'));
check('recurEvery as text still reads', P.presetOf(f({ recurUnit: 'week', recurEvery: '2' })) === 'biweekly');
check('Every 2 weeks keeps the start weekday', J(P.presetPatch('biweekly', 2)) === J({ repeats: true, recurUnit: 'week', recurEvery: 2, recurDays: [2] }));
check('Once only turns repeating off', J(P.presetPatch('once', 3)) === J({ repeats: false }));
check('Custom changes nothing', P.presetPatch('custom', 3) === null);
check('every preset round-trips through presetOf', ['once', 'weekly', 'biweekly', 'monthly', 'yearly'].every((p) => P.presetOf({ recurDays: [], recurEvery: 1, ...P.presetPatch(p, 1) }) === p));

// ── next date ──
const base = { startDate: '2026-01-15', recurEvery: 1, recurDays: [], recurEnd: '' };
check('monthly: next is the next 15th', P.nextOccurrence({ ...base, repeats: true, recurUnit: 'month' }, '2026-09-03') === '2026-09-15');
check('today itself counts', P.nextOccurrence({ ...base, repeats: true, recurUnit: 'month' }, '2026-09-15') === '2026-09-15');
check('after the last one of the year it rolls into next year', P.nextOccurrence({ ...base, repeats: true, recurUnit: 'month' }, '2026-12-20') === '2027-01-15');
check('ended → none', P.nextOccurrence({ ...base, repeats: true, recurUnit: 'month', recurEnd: '2026-06-30' }, '2026-09-03') === '');
check('every 2 weeks from a Friday', P.nextOccurrence({ ...base, startDate: '2026-08-28', repeats: true, recurUnit: 'week', recurEvery: 2, recurDays: [5] }, '2026-09-03') === '2026-09-11');
check('once, in the future → its date', P.nextOccurrence({ ...base, startDate: '2026-10-01', repeats: false }, '2026-09-03') === '2026-10-01');
check('once, in the past → none', P.nextOccurrence({ ...base, repeats: false }, '2026-09-03') === '');
check('no start date → none', P.nextOccurrence({ ...base, startDate: '', repeats: true, recurUnit: 'month' }, '2026-09-03') === '');

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
