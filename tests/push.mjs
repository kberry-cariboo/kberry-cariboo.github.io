// What gets pushed to a phone: lib/push.ts's schedule builder and its
// wording, browser-free. The schedule is computed here, on the client, and the
// send-notifications Edge Function only looks rows up and sends them, so a
// mistake in this file is a wrong or missing notification on someone's lock
// screen — the one surface of the app they did not open to look at.
//
//   node tests/push.mjs
import { loadSrc } from './load-src.mjs';

const P = loadSrc(['src/lib/push.ts'], { atob, btoa });
const { buildNotificationSchedule, billDigestMessage, parsePaidIds, resolvePaidIds, MAX_PAID_IDS, vapidKeyLooksValid, urlBase64ToUint8Array, bufferToBase64Url, ymd, NOTIFY_HORIZON_DAYS } = P;

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '\n  ↳ ' + detail));
};
const J = (v) => JSON.stringify(v);

// 3 September 2026, mid-morning — the fixture day every browser suite pins.
const now = new Date(2026, 8, 3, 10, 30);
const ev = (id, month, day, type, amount, balance = 100000, desc = id) => ({ id, month, day, type, amount, balance, desc });

// ── Wording ──────────────────────────────────────────────────────────────────
check('digest: nothing due is no message', billDigestMessage([]) === null && billDigestMessage(null) === null);
{
  const m = billDigestMessage([{ id: 'a', desc: 'Rent', cents: 165000 }]);
  check('digest: one bill names it and its amount', m.title === 'Rent is due today' && m.body === '$1,650.00', J(m));
}
{
  const m = billDigestMessage([{ id: 'a', desc: 'Rent', cents: 165000 }, { id: 'b', desc: 'Phone', cents: 5500 }]);
  check('digest: several bills give a count and total, itemised one per line',
    m.title === '2 bills due today · $1,705.00' && m.body === 'Rent — $1,650.00\nPhone — $55.00', J(m));
}

// ── Which bills ──────────────────────────────────────────────────────────────
{
  const rows = buildNotificationSchedule({
    now,
    yearFlows: { 2026: [
      ev('past', 8, 2, 'expense', 100),          // yesterday
      ev('today-1', 8, 3, 'expense', 2000),      // today, still unpaid
      ev('today-2', 8, 3, 'expense', 3000),
      ev('paid', 8, 3, 'expense', 9999),         // ticked off already
      ev('pay', 8, 3, 'income', 500000),         // income is never a bill
      ev('later', 9, 15, 'expense', 4000),
    ] },
    completed: { paid: true },
  });
  const bills = rows.filter((r) => r.kind === 'bills_due');
  check('schedule: one row per day with bills, in date order', J(bills.map((r) => r.for_date)) === J(['2026-09-03', '2026-10-15']), J(bills.map((r) => r.for_date)));
  check('schedule: a day\'s unpaid bills are itemised together; paid, income and past ones are left out',
    J(bills[0].items.map((i) => i.id)) === J(['today-1', 'today-2']), J(bills[0].items));
  check('schedule: the title is the digest of exactly those items', bills[0].title === '2 bills due today · $50.00', bills[0].title);
  check('schedule: a digest is not tied to one occurrence', bills.every((r) => r.occurrence_id === ''));
}
{
  const rows = buildNotificationSchedule({
    now,
    yearFlows: {
      2026: [ev('edge', 11, 2, 'expense', 100)],   // 2 Dec = today + 90 days
      2027: [ev('beyond', 0, 5, 'expense', 100)],  // past the horizon
    },
  });
  check('schedule: the horizon is inclusive and nothing past it is published',
    J(rows.map((r) => r.for_date)) === J(['2026-12-02']) && NOTIFY_HORIZON_DAYS === 90, J(rows));
}
{
  const rows = buildNotificationSchedule({
    now: new Date(2026, 11, 20),
    yearFlows: { 2026: [ev('dec', 11, 28, 'expense', 100)], 2027: [ev('jan', 0, 4, 'expense', 100)] },
  });
  check('schedule: bills either side of New Year both make it', J(rows.map((r) => r.for_date)) === J(['2026-12-28', '2027-01-04']), J(rows));
}

// ── Low balance ──────────────────────────────────────────────────────────────
{
  const rows = buildNotificationSchedule({
    now, alertThreshold: 50000,
    yearFlows: { 2026: [ev('ok', 8, 10, 'income', 1, 90000), ev('dip', 8, 20, 'expense', 1, 20000), ev('dip2', 8, 25, 'expense', 1, 10000)] },
  });
  const low = rows.filter((r) => r.kind === 'low_balance');
  check('low balance: one warning, for the first dip only', low.length === 1, J(low));
  check('low balance: sent three days ahead of the dip', low[0] && low[0].for_date === '2026-09-17', low[0] && low[0].for_date);
  check('low balance: the message gives the balance and the threshold', low[0] && /\$200\.00/.test(low[0].body) && /\$500\.00/.test(low[0].body), low[0] && low[0].body);
}
{
  const rows = buildNotificationSchedule({ now, alertThreshold: 50000, yearFlows: { 2026: [ev('soon', 8, 4, 'income', 1, 100)] } });
  const low = rows.find((r) => r.kind === 'low_balance');
  check('low balance: a dip sooner than three days is warned about today, not in the past', low && low.for_date === '2026-09-03', J(low));
}
{
  const rows = buildNotificationSchedule({ now, yearFlows: { 2026: [ev('fine', 8, 4, 'income', 1, 100)] } });
  check('low balance: with the default threshold of zero, a positive balance raises nothing', !rows.some((r) => r.kind === 'low_balance'));
}

// ── Click targets ────────────────────────────────────────────────────────────
// save_notification_schedule stores only a relative in-app path (anything else
// becomes './'), and the service worker refuses anything outside its scope.
// Every URL built here must pass that, or the click lands on the home page.
{
  const rows = buildNotificationSchedule({
    now, alertThreshold: 50000,
    yearFlows: { 2026: [ev('a', 8, 5, 'expense', 100, 100)] },
  });
  const ok = /^\.\/[A-Za-z0-9_./?#=&%-]*$/;
  check('urls: every click target is a relative in-app path the server keeps', rows.length === 2 && rows.every((r) => ok.test(r.url)), J(rows.map((r) => r.url)));
}

// ── VAPID keys ───────────────────────────────────────────────────────────────
{
  const point = new Uint8Array(65); point[0] = 4; for (let i = 1; i < 65; i++) point[i] = i;
  const key = bufferToBase64Url(point);
  check('vapid: a 65-byte P-256 point round-trips through base64url', key.length === 87 && J([...urlBase64ToUint8Array(key)]) === J([...point]), key);
  check('vapid: a real-shaped key is accepted', vapidKeyLooksValid(key));
  check('vapid: a truncated, empty or non-base64url key is refused',
    !vapidKeyLooksValid(key.slice(0, 60)) && !vapidKeyLooksValid('') && !vapidKeyLooksValid(key.replace(/.$/, '!')));
}
// ── "Mark paid" from a notification ──────────────────────────────────────────
check('paid ids: a comma list or an array, trimmed and de-duplicated',
  J(parsePaidIds(' a1-2026-8-3 , b2-2026-8-3,a1-2026-8-3')) === J(['a1-2026-8-3', 'b2-2026-8-3'])
  && J(parsePaidIds(['x-1', 'x-1', 'y-2'])) === J(['x-1', 'y-2']));
check('paid ids: anything not shaped like an occurrence id is dropped',
  J(parsePaidIds(['ok-1', '../etc', '<script>', '', 42, null, 'a'.repeat(121)])) === J(['ok-1'])
  && J(parsePaidIds({ ids: ['x'] })) === '[]' && J(parsePaidIds(undefined)) === '[]');
check('paid ids: capped, so a payload cannot mark a year of bills',
  parsePaidIds(Array.from({ length: 100 }, (_, i) => 'id' + i)).length === MAX_PAID_IDS);
{
  const flows = { 2026: [{ id: 'rent-2026-8-3', desc: 'Rent' }, { id: 'phone-2026-8-3', desc: 'Phone' }, { id: 'gym-2026-8-3', desc: 'Gym' }] };
  const got = resolvePaidIds(['rent-2026-8-3', 'phone-2026-8-3', 'ghost-2026-8-3'], flows, { 'phone-2026-8-3': true });
  check('paid ids: only real occurrences that are still unpaid are marked', J(got) === J([{ id: 'rent-2026-8-3', desc: 'Rent' }]), J(got));
  check('paid ids: a flat list of events works the same', J(resolvePaidIds(['gym-2026-8-3'], flows[2026], null)) === J([{ id: 'gym-2026-8-3', desc: 'Gym' }]));
  check('paid ids: before the data loads nothing matches', J(resolvePaidIds(['rent-2026-8-3'], {}, {})) === '[]');
}
check('ymd: local calendar date, zero-padded', ymd(new Date(2026, 0, 5, 23, 59)) === '2026-01-05');

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
