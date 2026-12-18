// Two Flow helpers (review §2.3): the curve's drag-to-compare summary
// (src/lib/curve-compare.ts) and the narrow-desktop signed Amount column
// (mergeAmountCols in src/lib/app-data.ts).
//
//   node tests/flow-helpers.mjs
import { loadSrc } from './load-src.mjs';

const C = loadSrc(['src/lib/curve-compare.ts'], {});
const A = loadSrc(['src/lib/app-data.ts'], {});
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '\n  ↳ ' + detail));
};
const J = (v) => JSON.stringify(v);

// A ten-day curve built from its events, so the two must agree.
const d = (n) => new Date(2026, 8, 1 + n);
const events = [
  { date: d(2), desc: 'Pay', type: 'income', amount: 300000 },
  { date: d(3), desc: 'Rent', type: 'expense', amount: 165000 },
  { date: d(5), desc: 'Hydro', type: 'expense', amount: 18500 },
  { date: d(5), desc: 'Savings', type: 'transfer', transferDirection: 'out', amount: 50000 },
  { date: d(7), desc: 'Refund', type: 'transfer', transferDirection: 'in', amount: 2000 },
  { date: d(9), desc: 'Car', type: 'expense', amount: 200000 },
];
let bal = 100000;
const curve = [];
for (let i = 0; i <= 9; i++) {
  events.filter((e) => e.date.getTime() === d(i).getTime()).forEach((e) => { bal += (e.type === 'income' || e.transferDirection === 'in') ? e.amount : -e.amount; });
  curve.push({ date: d(i), balance: bal });
}
let r = C.compareRange(curve, events, 1, 6);
check('range: start and end are the closes of the two days', r.start === 100000 && r.end === 166500 && r.change === 66500, J(r));
check('range: money in and out after the first day, through the last', r.moneyIn === 300000 && r.moneyOut === 233500 && r.count === 4, J(r));
check('range: start + in − out = end', r.start + r.moneyIn - r.moneyOut === r.end);
check('range: the lowest close inside it, and when', r.low === 100000 && r.lowDate.getTime() === d(1).getTime(), J(r));
check('range: the biggest payment out', r.biggest && r.biggest.desc === 'Rent' && r.biggest.amount === 165000);
check('range: days counted between the ends', r.days === 5);
check('range: either drag direction', J(C.compareRange(curve, events, 6, 1)) === J(r));
r = C.compareRange(curve, events, 0, 9);
check('range: a transfer in counts as money in', r.moneyIn === 302000 && r.start + r.moneyIn - r.moneyOut === r.end, J(r));
check('range: a low below zero is reported', C.compareRange(curve, events, 8, 9).low < 0 || C.compareRange(curve, events, 8, 9).low === curve[8].balance);
check('range: one day is not a range', C.compareRange(curve, events, 4, 4) === null);
check('range: clamped to the curve', C.compareRange(curve, events, -5, 99).days === 9);
check('range: nothing to compare', C.compareRange([], events, 0, 1) === null);

// ── The signed Amount column ────────────────────────────────────────────────
check('columns: Income and Expense become one Amount, where Income was', J(A.mergeAmountCols(['desc', 'category', 'income', 'expense', 'balance'])) === J(['desc', 'category', 'amount', 'balance']));
check('columns: the member\'s own order is kept', J(A.mergeAmountCols(['balance', 'expense', 'desc', 'income', 'category'])) === J(['balance', 'amount', 'desc', 'category']));
check('columns: with only one of the two, it still becomes Amount', J(A.mergeAmountCols(['desc', 'expense'])) === J(['desc', 'amount']));
check('columns: nothing to merge', J(A.mergeAmountCols(['desc', 'balance'])) === J(['desc', 'balance']));
check('columns: Amount has a label', A.BUDGET_COL_LABELS.amount === 'Amount');

const failed = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
