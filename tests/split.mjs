// Split and shared expenses (src/lib/split.ts, review §4.10): shares, who owes
// whom, and the payments that settle it.
//
//   node tests/split.mjs
import { loadSrc } from './load-src.mjs';

const S = loadSrc(['src/lib/split.ts'], {});
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '\n  ↳ ' + detail));
};
const J = (v) => JSON.stringify(v);
const sum = (xs) => xs.reduce((s, x) => s + x.amount, 0);

// ── Shares ───────────────────────────────────────────────────────────────────
let sh = S.equalShares(10000, ['Dev', 'Sam', 'Alex']);
check('equal: $100 three ways, odd cent to the first', J(sh.map((x) => x.amount)) === J([3334, 3333, 3333]) && sum(sh) === 10000, J(sh));
check('equal: duplicate and blank names are dropped', S.equalShares(100, ['Dev', ' Dev ', '', 'Sam']).length === 2);
check('equal: nothing to split', S.equalShares(0, ['Dev']).length === 0 && S.equalShares(100, []).length === 0);
sh = S.percentShares(10001, { Dev: 60, Sam: 40 });
check('percent: 60/40 adds back up', sum(sh) === 10001 && sh[0].amount === 6001 && sh[1].amount === 4000, J(sh));
sh = S.percentShares(10000, { A: 1, B: 1, C: 1 });
check('percent: thirds by weight', sum(sh) === 10000 && sh[0].amount === 3334, J(sh));
check('percent: zero weights are nothing', S.percentShares(100, { A: 0 }).length === 0);

// ── Validation ───────────────────────────────────────────────────────────────
const item = (x = {}) => ({ id: 'i', kind: 'expense', date: '2026-09-01', desc: 'Groceries', amount: 9000, paidBy: 'Dev', shares: S.equalShares(9000, ['Dev', 'Sam']), ...x });
check('valid: a good item', S.validateItem(item()) === '');
check('valid: no amount', /amount/.test(S.validateItem(item({ amount: 0 }))));
check('valid: no payer', /who paid/.test(S.validateItem(item({ paidBy: ' ' }))));
check('valid: shares must add up', /add up to 80\.00, not 90\.00/.test(S.validateItem(item({ shares: [{ person: 'Dev', amount: 4000 }, { person: 'Sam', amount: 4000 }] }))));
check('valid: no shares', /at least one/.test(S.validateItem(item({ shares: [] }))));
check('valid: a bad date', /date/.test(S.validateItem(item({ date: 'soon' }))));
check('valid: a negative share', /negative/.test(S.validateItem(item({ shares: [{ person: 'Dev', amount: 10000 }, { person: 'Sam', amount: -1000 }] }))));
const st = S.settlement('s', 'Sam', 'Dev', 4500, '2026-09-10');
check('valid: a settlement', S.validateItem(st) === '' && st.desc === 'Sam paid Dev');
check('valid: settling with yourself', /themselves/.test(S.validateItem(S.settlement('s', 'Dev', ' dev', 100, '2026-09-10'))));

// ── Balances ─────────────────────────────────────────────────────────────────
const items = [
  item(),                                                                          // Dev paid 90, split 45/45
  item({ id: 'j', paidBy: 'Sam', amount: 3000, shares: S.equalShares(3000, ['Dev', 'Sam', 'Alex']) }),  // Sam paid 30, 10 each
  item({ id: 'k', paidBy: 'alex ', amount: 6000, shares: [{ person: 'Dev', amount: 6000 }] }),           // Alex paid 60 for Dev
];
let b = S.balances(items);
const by = Object.fromEntries(b.map((x) => [x.person, x.net]));
check('balances: positions sum to zero', b.reduce((s, x) => s + x.net, 0) === 0, J(b));
check('balances: each person', by.Dev === 9000 - 4500 - 1000 - 6000 && by.Sam === 3000 - 4500 - 1000 && by.Alex === 6000 - 1000, J(by));
check('balances: names matched without case or spaces', b.length === 3, J(b.map((x) => x.person)));
check('balances: paid and share are tracked', b.find((x) => x.person === 'Dev').paid === 9000 && b.find((x) => x.person === 'Dev').share === 11500);
check('balances: invalid items are ignored', S.balances([item({ amount: 0 })]).length === 0 && S.balances(null).length === 0);

// ── Simplify ─────────────────────────────────────────────────────────────────
let pay = S.simplifyDebts(b);
check('simplify: who pays whom', J(pay) === J([{ from: 'Dev', to: 'Alex', amount: 2500 }, { from: 'Sam', to: 'Alex', amount: 2500 }]), J(pay));
const after = S.balances([...items, ...pay.map((p, i) => S.settlement('p' + i, p.from, p.to, p.amount, '2026-09-30'))]);
check('simplify: paying them settles everyone', after.every((x) => x.net === 0), J(after));
pay = S.simplifyDebts([{ person: 'A', net: 500 }, { person: 'B', net: 300 }, { person: 'C', net: -800 }]);
check('simplify: one debtor, two creditors', pay.length === 2 && sum(pay) === 800);
check('simplify: at most n − 1 payments', S.simplifyDebts([{ person: 'A', net: 1 }, { person: 'B', net: 1 }, { person: 'C', net: 1 }, { person: 'D', net: -3 }]).length === 3);
check('simplify: everyone square', S.simplifyDebts([{ person: 'A', net: 0 }]).length === 0);

// ── People ───────────────────────────────────────────────────────────────────
check('people: seed first, then first seen, no repeats', J(S.peopleOf(items, ['Sam', 'Jo'])) === J(['Sam', 'Jo', 'Dev', 'Alex']), J(S.peopleOf(items, ['Sam', 'Jo'])));

const failed = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
