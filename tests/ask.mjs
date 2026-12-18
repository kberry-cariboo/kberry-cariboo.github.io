// "Ask your budget" (src/lib/ask.ts, review §4.9): the budget summary the model
// reads, and the what-if check the app runs itself on the change the model
// describes. No model is called here.
//
//   node tests/ask.mjs
import { loadSrc } from './load-src.mjs';

const store = new Map();
const localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const A = loadSrc(['src/lib/ask.ts'], { localStorage, window: { localStorage } });

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '\n  ↳ ' + detail));
};
const J = (v) => JSON.stringify(v);

// A household with $1,000 on Jan 1, $3,000 in on the 1st, $2,500 rent on the 5th.
const entries = [
  { id: 1, desc: 'Pay', type: 'income', amount: 300000, category: 'Income', startDate: '2026-01-01', repeats: true, recurUnit: 'month', recurEvery: 1, notes: '' },
  { id: 2, desc: 'Rent', type: 'expense', amount: 250000, category: 'Housing', startDate: '2026-01-05', repeats: true, recurUnit: 'month', recurEvery: 1, notes: '' },
  { id: 3, desc: 'Gym', type: 'expense', amount: 6000, category: 'Personal', startDate: '2026-01-10', repeats: true, recurUnit: 'month', recurEvery: 1, notes: '' },
];
const yearConfigs = [{ year: 2026, openingBalance: 100000 }];
const today = new Date(2026, 2, 2, 12);   // Mar 2

// ── Context ──────────────────────────────────────────────────────────────────
const { buildYearFlows } = loadSrc(['src/lib/dates.ts'], { localStorage, window: { localStorage } });
const fb = buildYearFlows(entries, [...yearConfigs, { year: 2027, openingBalance: 0 }], {});
const ctx = A.askContext({ flowsByYear: fb, entries, threshold: 50000, goals: [{ name: 'Trip', saved: 10000, target: 200000, monthly: 5000, targetDate: '' }], today, currency: 'CAD' });
check('context: today and balance in dollars', /Today: 2026-03-02/.test(ctx) && /Balance today: 4880\./.test(ctx), ctx.split('\n').slice(0, 3).join(' | '));
check('context: the threshold', /threshold the household set: 500\./.test(ctx));
check('context: month lines', /2026-03: in 3000, out 2560, net 440, ends 2320/.test(ctx), ctx.split('\n').filter((l) => /^2026-03/.test(l)).join());
check('context: categories largest first', ctx.indexOf('Housing: 30000') < ctx.indexOf('Personal: 720'), ctx.slice(ctx.indexOf('Spending by'), ctx.indexOf('Spending by') + 120));
check('context: entries listed with schedules', /Gym \| expense \| 60 \| Personal \| every 1 month from 2026-01-10/.test(ctx));
check('context: goals', /Trip \| 100 \| 2000 \| 50 \| none/.test(ctx));
check('context: an empty budget does not throw', typeof A.askContext({ flowsByYear: {}, today }) === 'string');

// ── whatIfEntries ────────────────────────────────────────────────────────────
let w = A.whatIfEntries(entries, [{ desc: 'Couch', type: 'expense', amount: 2000, date: '2026-03-20', repeat: 'none', every: 1, until: '' }]);
check('what-if: a one-off expense becomes an entry', w.entries.length === 4 && w.entries[3].amount === 200000 && !w.entries[3].repeats && w.used.length === 1);
w = A.whatIfEntries(entries, [{ desc: 'Raise', type: 'income', amount: 250, date: '2026-04-01', repeat: 'month', every: 1, until: '2026-12-31' }]);
check('what-if: a repeating change keeps its schedule', w.entries[3].repeats && w.entries[3].recurUnit === 'month' && w.entries[3].recurEnd === '2026-12-31', J(w.entries[3]));
w = A.whatIfEntries(entries, [{ desc: 'gym', type: 'remove', amount: 0, date: '2026-04-01', repeat: 'none', every: 1, until: '' }]);
check('what-if: remove ends the entry the day before', w.entries.find((e) => e.id === 3).recurEnd === '2026-03-31' && w.used[0].desc === 'Gym', J(w.entries.find((e) => e.id === 3)));
check('what-if: the original list is untouched', !entries[2].recurEnd);
w = A.whatIfEntries(entries, [{ desc: 'Netflix', type: 'remove', amount: 0, date: '2026-04-01', repeat: 'none', every: 1, until: '' },
                              { desc: 'x', type: 'expense', amount: 0, date: '2026-04-01', repeat: 'none', every: 1, until: '' },
                              { desc: 'y', type: 'expense', amount: 5, date: 'soon', repeat: 'none', every: 1, until: '' }]);
check('what-if: unknown names, zero amounts and bad dates are skipped, with a reason', w.used.length === 0 && J(w.skipped.map((s) => s.why)) === J(['no entry by that name', 'no amount', 'no date']), J(w.skipped));
check('what-if: rubbish changes do not throw', A.whatIfEntries(entries, null).used.length === 0 && A.whatIfEntries(entries, [null]).skipped.length === 1);

// ── evaluateWhatIf ───────────────────────────────────────────────────────────
const ev = (changes, threshold = 50000) => A.evaluateWhatIf({ entries, yearConfigs, changes, threshold, today, buildFlows: buildYearFlows });
let r = ev([{ desc: 'Couch', type: 'expense', amount: 1500, date: '2026-03-20', repeat: 'none', every: 1, until: '' }]);
check('evaluate: a $1,500 couch on Mar 20 stays above $500', r.verdict === 'fine' && r.lowAfter.balance < r.lowBefore.balance, J([r.verdict, r.lowBefore, r.lowAfter]));
check('evaluate: the year-end balance moves by exactly the change', r.endBefore - r.endAfter === 150000, J([r.endBefore, r.endAfter]));
r = ev([{ desc: 'Roof', type: 'expense', amount: 2000, date: '2026-03-06', repeat: 'none', every: 1, until: '' }]);
check('evaluate: a $2,000 roof right after rent dips under the threshold', r.verdict === 'tight' && r.firstUnder && r.firstUnder.getDate() === 6 && !r.alreadyUnder, J([r.verdict, r.lowAfter]));
r = ev([{ desc: 'Car', type: 'expense', amount: 9000, date: '2026-03-06', repeat: 'none', every: 1, until: '' }]);
check('evaluate: a $9,000 car takes it below zero', r.verdict === 'short' && r.firstNegative !== null);
r = ev([{ desc: 'Gym', type: 'remove', amount: 0, date: '2026-04-01', repeat: 'none', every: 1, until: '' }]);
check('evaluate: cancelling the gym adds $60 a month to the end balance', r.endAfter - r.endBefore === 6000 * 11, J([r.endBefore, r.endAfter, r.end]));
r = ev([{ desc: 'Nothing', type: 'remove', amount: 0, date: '2026-04-01', repeat: 'none', every: 1, until: '' }]);
check('evaluate: nothing usable, no verdict', r.verdict === null && r.skipped.length === 1);
r = ev([{ desc: 'Course', type: 'expense', amount: 100, date: '2027-06-01', repeat: 'none', every: 1, until: '' }]);
check('evaluate: a change past the last year is projected into it', r.verdict === 'fine' && r.end.getFullYear() === 2027 && r.endBefore - r.endAfter === 10000, J([r.end, r.endBefore, r.endAfter]));
r = ev([{ desc: 'Couch', type: 'expense', amount: 10, date: '2026-03-20', repeat: 'none', every: 1, until: '' }], 600000);
check('evaluate: a budget already under the threshold says so', r.verdict === 'tight' && r.alreadyUnder);

// ── balanceOn / lowPoint ─────────────────────────────────────────────────────
check('balanceOn: before any event is the opening', A.balanceOn(fb, new Date(2025, 11, 31), 100000) === 100000);
const lp = A.lowPoint(fb, new Date(2026, 0, 1), new Date(2026, 1, 28), 100000);
check('lowPoint: the lowest balance and its day', lp.balance === 144000 && lp.date.getDate() === 10, J(lp));

const failed = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
