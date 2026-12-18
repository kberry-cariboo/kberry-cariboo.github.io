// Canadian tax helpers (src/lib/tax.ts, review §4.8): registered-account
// limits and room, what the budget schedules into an account, and the year's
// spending in tax-tagged categories.
//
//   node tests/tax.mjs
import { loadSrc } from './load-src.mjs';

const T = loadSrc(['src/lib/tax.ts'], {});

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '\n  ↳ ' + detail));
};
const J = (v) => JSON.stringify(v);

// ── Limits ───────────────────────────────────────────────────────────────────
check('tfsa: nothing before 2009', T.tfsaLimit(2008) === 0);
check('tfsa: 2015 was $10,000', T.tfsaLimit(2015) === 1000000);
check('tfsa: a year past the table carries the last known limit', T.tfsaLimit(2031) === T.tfsaLimit(2026));
check('tfsa: cumulative room through 2025 for someone 18 by 2009 is $102,000', T.tfsaCumulativeRoom(1980, 2025) === 10200000, T.tfsaCumulativeRoom(1980, 2025));
check('tfsa: room starts the year you turn 18', T.tfsaCumulativeRoom(2006, 2026) === 3 * 700000, T.tfsaCumulativeRoom(2006, 2026));
check('tfsa: someone not yet 18 has none', T.tfsaCumulativeRoom(2010, 2026) === 0);
check('tfsa: a missing birth year gives nothing rather than NaN', T.tfsaCumulativeRoom(NaN, 2026) === 0);
check('rrsp: 18% of earned income', T.rrspFromIncome(5000000, 2026) === 900000);
check('rrsp: capped at the year maximum', T.rrspFromIncome(50000000, 2026) === 3381000);
check('rrsp: negative or rubbish income is no room', T.rrspFromIncome(-5, 2026) === 0 && T.rrspFromIncome('x', 2026) === 0);
check('limitKnown: a year in the table is known, a later one is not', T.limitKnown('tfsa', 2026) && !T.limitKnown('tfsa', 2030) && !T.limitKnown('rrsp', 2030));
check('fhsa: a first year is $8,000', T.fhsaRoom(0, 0) === 800000);
check('fhsa: unused room carries, at most $8,000', T.fhsaRoom(800000, 500000) === 1300000 && T.fhsaRoom(800000, 2000000) === 1600000);
check('fhsa: never past the $40,000 lifetime limit', T.fhsaRoom(3500000, 800000) === 500000 && T.fhsaRoom(4000000, 0) === 0);

// ── What the budget puts in ──────────────────────────────────────────────────
const ev = (x) => ({ type: 'expense', transferDirection: 'out', amount: 50000, category: 'Savings / RRSP', month: 0, day: 15, date: new Date(2026, 0, 15), ...x });
const flows = {
  2026: [
    ev({}), ev({ month: 5, date: new Date(2026, 5, 15) }),
    ev({ type: 'income', amount: 20000 }),                       // money back, not a contribution
    ev({ category: 'Groceries', amount: 9000 }),
    ev({ type: 'transfer', transferDirection: 'out', amount: 30000, month: 2, date: new Date(2026, 2, 1) }),
    ev({ type: 'transfer', transferDirection: 'in', amount: 30000, month: 2, date: new Date(2026, 2, 1), _leg: true }),
  ],
  2027: [
    ev({ date: new Date(2027, 1, 20), month: 1 }),               // inside the first 60 days
    ev({ date: new Date(2027, 2, 15), month: 2 }),               // after them
  ],
};
let s = T.scheduledContributions(flows, 2026, 'Savings / RRSP');
check('scheduled: expenses and transfers out in the category count', s.total === 130000 && s.events.length === 3, J(s.total));
check('scheduled: no category, nothing', T.scheduledContributions(flows, 2026, '').total === 0);
check('scheduled: a year with no flow is nothing', T.scheduledContributions(flows, 2030, 'Savings / RRSP').total === 0);
check('scheduled: months narrow it', T.scheduledContributions(flows, 2026, 'Savings / RRSP', { months: [0] }).total === 50000);
const d60 = T.rrspFirst60Days(2026);
check('rrsp deadline: the first 60 days of 2027 end on Mar 1', d60.end.getMonth() === 2 && d60.end.getDate() === 1, d60.end.toDateString());
check('rrsp deadline: only contributions inside it', T.rrspDeadlineContributions(flows, 2026, 'Savings / RRSP') === 50000);

// ── Room status ──────────────────────────────────────────────────────────────
const room = (x) => ({ id: 'r', owner: 'Sam', kind: 'tfsa', year: 2026, room: 700000, contributed: 100000, category: '', ...x });
let st = T.roomStatus(room(), 300000);
check('status: used and remaining', st.used === 400000 && st.remaining === 300000 && st.status === 'ok' && st.pct === 57, J(st));
st = T.roomStatus(room(), 550000);
check('status: under 10% left is near', st.status === 'near', J(st));
st = T.roomStatus(room(), 600000);
check('status: exactly used is full', st.status === 'full' && st.remaining === 0);
st = T.roomStatus(room(), 650000);
check('status: a TFSA over by $500 owes 1% a month on it', st.status === 'over' && st.over === 50000 && st.penaltyMonthly === 500, J(st));
st = T.roomStatus(room({ kind: 'rrsp' }), 750000);
check('status: an RRSP inside its $2,000 buffer is not taxed', st.status === 'buffer' && st.taxable === 0, J(st));
st = T.roomStatus(room({ kind: 'rrsp' }), 1000000);
check('status: an RRSP past the buffer is taxed on the rest', st.status === 'over' && st.taxable === 200000 && st.penaltyMonthly === 2000, J(st));
st = T.roomStatus(room({ room: 0, contributed: 0 }), 0);
check('status: no room and nothing in is ok, not divide-by-zero', st.pct === 0 && st.status === 'ok');
st = T.roomStatus(null, 100);
check('status: a missing room does not throw', st.over === 100);

// ── Tax-year summary ─────────────────────────────────────────────────────────
const tflows = {
  2026: [
    ev({ category: 'Donations', amount: 10000, date: new Date(2026, 3, 1) }),
    ev({ category: 'Donations', amount: 25000, date: new Date(2026, 0, 2) }),
    ev({ category: 'Dental', amount: 40000 }),
    ev({ category: 'Pharmacy', amount: 5000 }),
    ev({ category: 'Pharmacy', type: 'income', amount: 2000 }),   // a refund
    ev({ category: 'Groceries', amount: 9999 }),
    ev({ category: 'Donations', type: 'transfer', transferDirection: 'in', amount: 777, _leg: true }),
  ],
};
const tags = { Donations: 'charity', Dental: 'medical', Pharmacy: 'medical', Groceries: '', Other: 'nonsense' };
const sum = T.taxYearSummary(tflows, 2026, tags);
check('summary: tags in the order of TAX_TAGS', J(sum.rows.map((r) => r.id)) === J(['charity', 'medical']), J(sum.rows.map((r) => r.id)));
check('summary: totals per tag', sum.rows[0].total === 35000 && sum.rows[1].total === 45000 && sum.total === 80000, J(sum.rows.map((r) => r.total)));
check('summary: refunds are reported apart, not netted', sum.rows[1].refunds === 2000);
check('summary: categories under a tag, largest first', J(sum.rows[1].categories.map((c) => c.name)) === J(['Dental', 'Pharmacy']));
check('summary: payments in date order', sum.rows[0].events[0].amount === 25000);
check('summary: the line it lands on', sum.rows[0].line === 'Line 34900' && sum.rows[0].credit === true);
check('summary: no tags, empty', T.taxYearSummary(tflows, 2026, {}).rows.length === 0 && T.taxYearSummary(null, 2026, null).total === 0);
check('medical threshold: 3% of income, up to the floor', T.medicalThreshold(5000000, 2025) === 150000 && T.medicalThreshold(50000000, 2025) === 283400);

// ── Upsert ───────────────────────────────────────────────────────────────────
let rooms = T.upsertRoom([], room());
check('upsert: adds', rooms.length === 1);
rooms = T.upsertRoom(rooms, room({ id: 'new', owner: ' sam ', room: 800000 }));
check('upsert: same person, account and year edits the existing row', rooms.length === 1 && rooms[0].id === 'r' && rooms[0].room === 800000, J(rooms));
rooms = T.upsertRoom(rooms, room({ id: 'x', owner: 'Alex' }));
check('upsert: another person is another row', rooms.length === 2);
rooms = T.upsertRoom(rooms, { ...rooms[1], room: 1 });
check('upsert: by id', rooms[1].room === 1 && rooms.length === 2);
check('labels', T.taxKindLabel('fhsa') === 'FHSA' && T.taxKindLabel('zzz') === 'ZZZ' && T.taxTagOf('medical').label === 'Medical expenses' && T.taxTagOf('nope') === null);

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
