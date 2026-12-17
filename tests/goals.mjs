// Goals v2 (src/lib/goals.ts, review §4.7): the projected funding date,
// milestones, a month's surplus, and how a surplus is split across goals.
//
//   node tests/goals.mjs
import { loadSrc } from './load-src.mjs';

const { goalProjection, milestoneCrossed, nextMilestone, milestoneMessage, monthSurplus, lastMonth, planSurplusSweep } = loadSrc(['src/lib/goals.ts'], {});

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '\n  ↳ ' + detail));
};
const J = (v) => JSON.stringify(v);
const now = new Date(2026, 8, 3);
const goal = (x = {}) => ({ id: 'g', name: 'Roof', target: 120000, saved: 20000, monthly: 10000, ...x });

// ── Projection ───────────────────────────────────────────────────────────────
let p = goalProjection(goal(), now);
check('projection: ten months to go at $100/mo', p.status === 'onTrack' && p.monthsToGo === 10 && p.completeDate.getFullYear() === 2027 && p.completeDate.getMonth() === 6, J(p));
p = goalProjection(goal({ targetDate: '2027-07-15' }), now);
check('projection: funded in the target month is on track', p.status === 'onTrack', J(p));
p = goalProjection(goal({ targetDate: '2027-03-01' }), now);
check('projection: later than the target is behind, with what it would take', p.status === 'behind' && p.neededMonthly === Math.ceil(100000 / 6), J(p));
p = goalProjection(goal({ saved: 120000 }), now);
check('projection: funded', p.status === 'funded' && p.remaining === 0);
p = goalProjection(goal({ saved: 130000 }), now);
check('projection: over-funded is funded', p.status === 'funded');
p = goalProjection(goal({ monthly: 0, targetDate: '2027-09-01' }), now);
check('projection: no monthly amount', p.status === 'noFunding' && p.completeDate === null && p.neededMonthly === 8334, J(p));
p = goalProjection(goal({ targetDate: '2026-08-01' }), now);
check('projection: a target already past has no monthly that could make it', p.status === 'behind' && p.neededMonthly === null, J(p));
p = goalProjection(goal(), new Date(2026, 0, 31));
check('projection: a 31st does not overflow into the next month', p.completeDate.getMonth() === 10 && p.completeDate.getDate() === 28, J(p));

// ── Milestones ───────────────────────────────────────────────────────────────
check('milestone: crossing 50%', milestoneCrossed(50000, 61000, 120000) === 50);
check('milestone: crossing two reports the higher', milestoneCrossed(20000, 95000, 120000) === 75);
check('milestone: reaching exactly 25%', milestoneCrossed(29000, 30000, 120000) === 25);
check('milestone: within a band is none', milestoneCrossed(31000, 40000, 120000) === null);
check('milestone: going down is none', milestoneCrossed(70000, 50000, 120000) === null);
check('milestone: funded', milestoneCrossed(110000, 125000, 120000) === 100);
check('milestone: no target', milestoneCrossed(0, 100, 0) === null);
check('next: from 20k of 120k is 25% at 30k', J(nextMilestone(20000, 120000)) === J({ pct: 25, amount: 30000 }));
check('next: none once funded', nextMilestone(120000, 120000) === null);
check('message: halfway', milestoneMessage(50, 'Roof') === 'Halfway to Roof.');
check('message: funded', milestoneMessage(100, 'Roof') === 'Roof is fully funded.');

// ── Surplus ──────────────────────────────────────────────────────────────────
const flows = { 2026: [
  { month: 7, type: 'income', amount: 500000 },
  { month: 7, type: 'expense', amount: 320000 },
  { month: 7, type: 'transfer', transferDirection: 'out', amount: 50000 },
  { month: 8, type: 'expense', amount: 1000 },
] };
check('surplus: in minus out, transfers included', monthSurplus(flows, 2026, 7) === 130000, String(monthSurplus(flows, 2026, 7)));
check('surplus: a month with nothing is null', monthSurplus(flows, 2026, 3) === null);
check('surplus: a deficit is negative', monthSurplus(flows, 2026, 8) === -1000);
check('last month: September → August', J(lastMonth(now)) === J({ year: 2026, month: 7 }));
check('last month: January → December of last year', J(lastMonth(new Date(2027, 0, 10))) === J({ year: 2026, month: 11 }));

// ── Sweep ────────────────────────────────────────────────────────────────────
const goals = [
  goal({ id: 'late', name: 'Car', target: 500000, saved: 100000, monthly: 10000, targetDate: '2027-01-01' }), // behind
  goal({ id: 'soon', name: 'Trip', target: 200000, saved: 150000, monthly: 25000, targetDate: '2026-12-01' }), // on track
  goal({ id: 'nodate', name: 'Rainy day', target: 300000, saved: 0, monthly: 10000 }),
  goal({ id: 'done', name: 'Laptop', target: 100000, saved: 100000 }),
  goal({ id: 'arch', name: 'Old', target: 100000, saved: 0, archived: true }),
];
let s = planSurplusSweep(goals, 130000, now);
check('sweep: behind first, then nearest date, then no date', J(s.allocations.map((a) => a.goalId)) === J(['late', 'soon', 'nodate']), J(s));
check('sweep: the first goal takes what is there up to its need', s.allocations[0].amount === 130000 && s.allocations[1].amount === 0 && s.unallocated === 0, J(s));
s = planSurplusSweep(goals, 1000000, now);
check('sweep: each up to what it still needs', J(s.allocations.map((a) => a.amount)) === J([400000, 50000, 300000]) && s.unallocated === 250000, J(s));
check('sweep: funded and archived goals are left out', !s.allocations.some((a) => a.goalId === 'done' || a.goalId === 'arch'));
check('sweep: a negative surplus allocates nothing', planSurplusSweep(goals, -5000, now).allocations.every((a) => a.amount === 0));
check('sweep: no goals', planSurplusSweep([], 5000, now).unallocated === 5000);

const failed = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
if (failed) process.exit(1);
