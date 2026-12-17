// Two small pure helpers that write money: moving a target between envelopes
// (src/lib/envelopes.ts) and calculator-style amounts in the entry form
// (src/lib/amount-expr.ts). Both turn what someone typed into cents that get
// saved, so every edge that could save the wrong figure is pinned here.
//
//   node tests/money-tools.mjs
import { loadSrc } from './load-src.mjs';

const { moveTarget } = loadSrc(['src/lib/envelopes.ts'], {});
const { evalAmount, isExpression } = loadSrc(['src/lib/amount-expr.ts'], {});

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '\n  ↳ ' + detail));
};
const J = (v) => JSON.stringify(v);

// ── moveTarget ───────────────────────────────────────────────────────────────
const base = { '2026:8': { Food: 56000, Fun: 10000 }, '2026:9': { Food: 56000 }, _rollover: { Food: true } };
const frozen = J(base);
let r = moveTarget(base, '2026:8', 'Food', 'Fun', 4000);
check('move: lowers the source and raises the destination', r.ok && r.next['2026:8'].Food === 52000 && r.next['2026:8'].Fun === 14000, J(r));
check('move: the month total is unchanged', r.ok && r.next['2026:8'].Food + r.next['2026:8'].Fun === 66000);
check('move: other months and _rollover are untouched', r.ok && J(r.next['2026:9']) === J(base['2026:9']) && J(r.next._rollover) === J(base._rollover));
check('move: never mutates its input', J(base) === frozen);
r = moveTarget(base, '2026:8', 'Food', 'Gifts', 1000);
check('move: into an envelope with no target creates one', r.ok && r.next['2026:8'].Gifts === 1000 && r.next['2026:8'].Food === 55000, J(r));
r = moveTarget(base, '2026:8', 'Food', 'Fun', 56000);
check('move: the whole envelope leaves it at zero, not removed', r.ok && r.next['2026:8'].Food === 0 && 'Food' in r.next['2026:8'], J(r));
check('move: more than the envelope holds is refused', !moveTarget(base, '2026:8', 'Fun', 'Food', 10001).ok);
check('move: zero is refused', !moveTarget(base, '2026:8', 'Food', 'Fun', 0).ok);
check('move: negative is refused', !moveTarget(base, '2026:8', 'Food', 'Fun', -100).ok);
check('move: fractional cents are refused', !moveTarget(base, '2026:8', 'Food', 'Fun', 10.5).ok);
check('move: to itself is refused', !moveTarget(base, '2026:8', 'Food', 'Food', 100).ok);
check('move: from a month with no targets is refused', !moveTarget(base, '2026:3', 'Food', 'Fun', 100).ok);
check('move: missing names are refused', !moveTarget(base, '2026:8', '', 'Fun', 100).ok && !moveTarget(base, '2026:8', 'Food', '', 100).ok);
check('move: an empty budgetTargets is handled', !moveTarget({}, '2026:8', 'Food', 'Fun', 100).ok && !moveTarget(null, '2026:8', 'Food', 'Fun', 100).ok);

// ── evalAmount ───────────────────────────────────────────────────────────────
const cases = [
  ['120', 12000], ['120.5', 12050], ['.5', 50], ['5.', 500], ['0', 0],
  ['120+45', 16500], ['120 + 45', 16500], ['100-25.50', 7450], ['3*12.50', 3750],
  ['100/3', 3333], ['200/3', 6667], ['(80+20)/2', 5000], ['2+3*4', 1400], ['(2+3)*4', 2000],
  ['-5+10', 500], ['$1,200.00', 120000], ['1,200+300', 150000], ['10\u22123', 700], ['4×2.5', 1000], ['9÷3', 300],
  ['0.1+0.2', 30], ['19.99*3', 5997],
];
for (const [t, want] of cases) {
  const got = evalAmount(t);
  check(`evalAmount("${t}") = ${want}`, got === want, String(got));
}
for (const t of ['', '   ', 'abc', '12+', '+', '(1+2', '1+2)', '1..2', '5/0', '1+*2', '12a', '2**3', null, undefined]) {
  check(`evalAmount(${J(t)}) is null`, evalAmount(t) === null, String(evalAmount(t)));
}
check('isExpression: a plain number is not', !isExpression('120') && !isExpression('120.50') && !isExpression(''));
check('isExpression: a sum is', isExpression('120+45') && isExpression('3 * 4') && isExpression('10\u22123') && isExpression('2*(3+1)'));
check('isExpression: a leading minus alone is not', !isExpression('-5'));

const failed = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
if (failed) process.exit(1);
