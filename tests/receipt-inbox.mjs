// The receipt inbox (src/lib/receipt-inbox.ts, review §4.11): reading a
// receipt into fields, matching it to an unpaid bill, and the one-time expense
// it becomes when nothing matches. The share-target and storage halves need a
// browser and are in the regression suite.
//
//   node tests/receipt-inbox.mjs
import { loadSrc } from './load-src.mjs';
import { readFileSync } from 'node:fs';

const R = loadSrc(['src/lib/receipt-inbox.ts'], {});
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '\n  ↳ ' + detail));
};
const J = (v) => JSON.stringify(v);
const today = new Date(2026, 2, 20);
const base = { id: 'r1', addedAt: '2026-03-20T10:00:00Z', dataUrl: 'data:image/jpeg;base64,AA', source: 'share' };

// ── Reading ──────────────────────────────────────────────────────────────────
let it = R.applyRead(base, { readable: true, merchant: '  Hydro One ', date: '2026-03-04', total: 123.45, category: 'Utilities' }, ['Utilities', 'Food'], today);
check('read: merchant trimmed, total in cents, date kept, category kept', it.desc === 'Hydro One' && it.amount === 12345 && it.date === '2026-03-04' && it.category === 'Utilities' && it.read === true, J(it));
it = R.applyRead(base, { merchant: '', date: '2026-04-01', total: 0, category: 'Nope' }, ['Food'], today);
check('read: a future date, a zero total and an unknown category are dropped', it.desc === undefined && it.amount === undefined && it.date === undefined && it.category === undefined, J(it));
it = R.applyRead(base, { merchant: 'X', date: '2026-02-30', total: '12.5' }, [], today);
check('read: an impossible date is dropped; a numeric string total is read', it.date === undefined && it.amount === 1250, J(it));
check('read: the photo itself is untouched', R.applyRead(base, {}, [], today).dataUrl === base.dataUrl);
check('read: money stays exact (19.99 → 1999)', R.applyRead(base, { total: 19.99 }, [], today).amount === 1999);

// ── Matching ─────────────────────────────────────────────────────────────────
const flow = (id, desc, amount, d, x = {}) => ({ id, desc, type: 'expense', amount, plannedAmount: amount, date: new Date(2026, 2, d), ...x });
const flows = [
  flow('hydro-2026-2-5', 'Hydro', 12000, 5),
  flow('phone-2026-2-6', 'Phone', 12500, 6),
  flow('gas-2026-2-28', 'Gas bill', 12300, 28),
  flow('rent-2026-2-1', 'Rent', 165000, 1),
  flow('pay-2026-2-5', 'Paycheque', 12345, 5, { type: 'income' }),
  flow('tr-2026-2-5', 'Savings', 12345, 5, { type: 'transfer' }),
  flow('leg-2026-2-5', 'Leg', 12345, 5, { _leg: true }),
];
const rec = { ...base, desc: 'Hydro One', amount: 12345, date: '2026-03-04' };
let m = R.matchCandidates(flows, rec, {});
check('match: the named, closest bill comes first', m[0] && m[0].flow.id === 'hydro-2026-2-5', J(m.map((x) => x.flow.id)));
check('match: income, transfers and transfer legs are never offered', !m.some((x) => /^(pay|tr|leg)/.test(x.flow.id)));
check('match: a bill more than ten days away is left out', !m.some((x) => x.flow.id.startsWith('gas')), J(m.map((x) => x.flow.id)));
check('match: an amount far off is left out', !m.some((x) => x.flow.id.startsWith('rent')));
check('match: the gap is reported in cents', m[0].gap === 345 && m[0].days === 1, J(m[0]));
m = R.matchCandidates(flows, rec, { 'hydro-2026-2-5': true });
check('match: a bill already paid is not offered', m[0] && m[0].flow.id === 'phone-2026-2-6', J(m.map((x) => x.flow.id)));
check('match: nothing without an amount', R.matchCandidates(flows, { ...rec, amount: undefined }, {}).length === 0);
m = R.matchCandidates(flows, { ...rec, desc: '', date: '' }, {});
check('match: with no date, any day in the list counts', m.some((x) => x.flow.id.startsWith('gas')), J(m.map((x) => x.flow.id)));
check('match: at most three', R.matchCandidates(flows, { ...rec, date: '' }, {}).length <= 3);
const small = R.matchCandidates([flow('c-2026-2-4', 'Coffee', 500, 4)], { ...rec, desc: '', amount: 900 }, {});
check('match: small bills get $5 of slack', small.length === 1, J(small));
check('match: a projected occurrence is not offered', R.matchCandidates([flow('p', 'Hydro', 12345, 4, { projected: true })], rec, {}).length === 0);

// ── New expense ──────────────────────────────────────────────────────────────
const d = R.draftEntry({ ...rec, category: '' }, 'Misc');
check('draft: a one-time expense on the receipt date', d && d.type === 'expense' && d.repeats === false && d.startDate === '2026-03-04' && d.amount === 12345 && d.desc === 'Hydro One', J(d));
check('draft: falls back to the given category', d.category === 'Misc');
check('draft: needs an amount and a date', R.draftEntry({ ...rec, amount: 0 }) === null && R.draftEntry({ ...rec, date: '' }) === null);
check('draft: an unnamed receipt is called Receipt', R.draftEntry({ ...rec, desc: '' }).desc === 'Receipt');
check('occId: matches buildYearFlows (zero-based month)', R.occIdFor('e9', '2026-03-04') === 'e9-2026-2-4');

// ── The share target is wired end to end ───────────────────────────────────
const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
const st = manifest.share_target || {};
check('manifest: a POST multipart share target for images', st.method === 'POST' && st.enctype === 'multipart/form-data'
  && (st.params?.files || []).some((f) => f.name === 'receipt' && (f.accept || []).includes('image/*')), J(st));
check('manifest: the action is the path the worker catches', st.action === './' + R.SHARE_PATH, st.action);
const sw = readFileSync(new URL('../src/sw.js', import.meta.url), 'utf8');
check('worker: catches the share path and parks files in the share cache', sw.includes(`'${R.SHARE_CACHE}'`) && sw.includes('/' + R.SHARE_PATH) && sw.includes("getAll('receipt')"));
check('worker: activate does not sweep the share cache', /k !== SHARE_CACHE/.test(sw));
check('worker: answers with a 303 to ?receipts=1', /\?receipts=1[^']*', 303\)/.test(sw));

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
