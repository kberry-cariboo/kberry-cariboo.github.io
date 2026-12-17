// The subscriptions audit (src/lib/subscriptions.ts, review §4.3): which
// repeating charges count, what each costs over the coming year, and when a
// price has gone up.
//
//   node tests/subscriptions.mjs
import { loadSrc } from './load-src.mjs';

const { auditSubscriptions, isSubscriptionLike, cadenceLabel } = loadSrc(['src/lib/subscriptions.ts'], {});

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '\n  ↳ ' + detail));
};
const J = (v) => JSON.stringify(v);
const sub = (o) => ({ type: 'expense', repeats: true, recurUnit: 'month', recurEvery: 1, startDate: '2026-01-05', category: 'Subscriptions', ...o });

// ── What counts ──────────────────────────────────────────────────────────────
check('a monthly streaming charge counts', isSubscriptionLike(sub({ id: 'a', desc: 'Streaming bundle', amount: 1899 })));
check('a small monthly charge with a plain name counts', isSubscriptionLike(sub({ id: 'b', desc: 'Thing', category: 'Misc', amount: 999 })));
check('a large monthly charge with a plain name does not', !isSubscriptionLike(sub({ id: 'c', desc: 'Thing', category: 'Misc', amount: 45000 })));
check('a yearly membership counts at any size', isSubscriptionLike(sub({ id: 'd', desc: 'Costco membership', category: 'Shopping', amount: 12000, recurUnit: 'year' })));
check('rent does not count', !isSubscriptionLike(sub({ id: 'e', desc: 'Rent', category: 'Housing', amount: 9000 })));
check('weekly groceries do not count', !isSubscriptionLike(sub({ id: 'f', desc: 'Groceries', category: 'Food', amount: 5000, recurUnit: 'week' })));
check('a weekly plain charge does not count', !isSubscriptionLike(sub({ id: 'g', desc: 'Coffee', category: 'Misc', amount: 500, recurUnit: 'week' })));
check('income does not count', !isSubscriptionLike(sub({ id: 'h', desc: 'Spotify refund', type: 'income', amount: 1000 })));
check('a one-off does not count', !isSubscriptionLike(sub({ id: 'i', desc: 'Netflix', amount: 1000, repeats: false })));
check('a goal contribution does not count', !isSubscriptionLike(sub({ id: 'j', desc: 'Holiday fund', category: 'Savings', amount: 5000, goalId: 'g1' })));
check('"Subscription" in the category counts even weekly', isSubscriptionLike(sub({ id: 'k', desc: 'Paper', category: 'Subscriptions', amount: 400, recurUnit: 'week' })));

// ── Cadence wording ──────────────────────────────────────────────────────────
check('cadence: monthly', cadenceLabel({ recurUnit: 'month', recurEvery: 1 }) === 'Monthly');
check('cadence: every 3 months', cadenceLabel({ recurUnit: 'month', recurEvery: 3 }) === 'Every 3 months');
check('cadence: every 12 months reads yearly', cadenceLabel({ recurUnit: 'month', recurEvery: 12 }) === 'Yearly');
check('cadence: yearly', cadenceLabel({ recurUnit: 'year', recurEvery: 1 }) === 'Yearly');
check('cadence: every 2 weeks', cadenceLabel({ recurUnit: 'week', recurEvery: 2 }) === 'Every 2 weeks');

// ── Annual cost ──────────────────────────────────────────────────────────────
const asOf = '2026-09-03';
let r = auditSubscriptions([sub({ id: 'n', desc: 'Netflix', amount: 1899 })], {}, { asOf });
check('annual: a monthly charge is twelve charges', r.items.length === 1 && r.items[0].perYear === 12 && r.items[0].annual === 1899 * 12, J(r.items));
check('annual: the next charge date is after asOf', r.items[0].nextDate === '2026-09-05', r.items[0].nextDate);
check('annual: totals add up', r.totalAnnual === 1899 * 12 && r.monthlyAverage === 1899, J(r));
r = auditSubscriptions([sub({ id: 'y', desc: 'Domain renewal software', amount: 2400, recurUnit: 'year', startDate: '2025-03-01' })], {}, { asOf });
check('annual: a yearly charge is one charge', r.items.length === 1 && r.items[0].perYear === 1 && r.items[0].annual === 2400 && r.items[0].nextDate === '2027-03-01', J(r.items));
r = auditSubscriptions([sub({ id: 'x', desc: 'Netflix', amount: 1899, recurEnd: '2026-11-30' })], {}, { asOf });
check('annual: an entry ending soon counts only its remaining charges', r.items.length === 1 && r.items[0].perYear === 3, J(r.items));
r = auditSubscriptions([sub({ id: 'z', desc: 'Netflix', amount: 1899, recurEnd: '2026-06-30' })], {}, { asOf });
check('annual: an ended entry is left out', r.items.length === 0, J(r.items));
r = auditSubscriptions([sub({ id: 'f', desc: 'Future app', amount: 500, startDate: '2028-01-01' })], {}, { asOf });
check('annual: an entry that starts after the coming year is left out', r.items.length === 0, J(r.items));
r = auditSubscriptions([
  sub({ id: 'cheap', desc: 'Music', amount: 1099 }),
  sub({ id: 'dear', desc: 'Gym', amount: 5500 }),
  sub({ id: 'yr', desc: 'Cloud storage', amount: 9900, recurUnit: 'year' }),
], {}, { asOf });
check('order: costliest a year first', J(r.items.map((i) => i.entryId)) === J(['dear', 'cheap', 'yr']), J(r.items.map((i) => [i.entryId, i.annual])));

// ── Price rises ──────────────────────────────────────────────────────────────
// Editing the amount "from this month on" ends the old entry the day before
// the new one starts, under the same name.
const old = sub({ id: 'old', desc: 'Streaming bundle', amount: 1599, startDate: '2025-01-10', recurEnd: '2026-06-09' });
const neu = sub({ id: 'new', desc: 'Streaming bundle', amount: 1899, startDate: '2026-06-10' });
r = auditSubscriptions([old, neu], {}, { asOf });
check('rise: an edit to a higher price is reported', r.items.length === 1 && r.items[0].rise && r.items[0].rise.kind === 'edit'
  && r.items[0].rise.from === 1599 && r.items[0].rise.to === 1899 && r.items[0].rise.since === '2026-06-10', J(r.items));
check('rise: listed under rises', r.rises.length === 1 && r.rises[0].entryId === 'new');
r = auditSubscriptions([{ ...old, desc: 'Other' }, neu], {}, { asOf });
check('rise: a different name is not a predecessor', r.items[0].rise === null, J(r.items[0]));
r = auditSubscriptions([{ ...old, amount: 1999 }, neu], {}, { asOf });
check('rise: a price cut is not a rise', r.items[0].rise === null, J(r.items[0]));
r = auditSubscriptions([{ ...old, amount: 1895 }, neu], {}, { asOf });
check('rise: under a percent is rounding, not a rise', r.items[0].rise === null, J(r.items[0]));
// Payments recorded higher than the entry says.
const paid = sub({ id: 'ph', desc: 'Phone plan', amount: 7500, startDate: '2026-01-11' });
const ovs = { 2026: { 'ph-2026-5-11': { actualAmount: 8000 }, 'ph-2026-6-11': { actualAmount: 8000 }, 'ph-2026-7-11': { actualAmount: 8000 } } };
r = auditSubscriptions([paid], ovs, { asOf });
check('rise: payments above the entry are reported', r.items[0].rise && r.items[0].rise.kind === 'paid' && r.items[0].rise.to === 8000
  && r.items[0].rise.since === '2026-08-11', J(r.items[0]));
r = auditSubscriptions([paid], { 2026: { 'ph-2026-5-11': { actualAmount: 7500 }, 'ph-2026-6-11': { actualAmount: 7500 }, 'ph-2026-7-11': { actualAmount: 7500 } } }, { asOf });
check('rise: payments at the entry price are not', r.items[0].rise === null, J(r.items[0]));
check('audit: empty input is handled', auditSubscriptions(null, null, { asOf }).items.length === 0);

const failed = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
if (failed) process.exit(1);
