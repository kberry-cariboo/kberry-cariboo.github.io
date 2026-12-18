// The two notification Edge Functions, driven for real with a fake database
// and a fake push service: send-notifications (who is due this hour, what the
// reminder says in the household's own money format, ledger and failure
// handling, re-sending snoozes) and notification-snooze (the signed token is
// the only way in). No Deno, no Supabase, no network.
//
//   node --experimental-strip-types tests/send-notifications.mjs
import { run, compose, moneyFormatter, billDigest, localParts, handle, SNOOZE_TOKEN_HOURS } from '../supabase/functions/send-notifications/handler.ts';
import { handleSnooze, SNOOZE_HOURS } from '../supabase/functions/notification-snooze/handler.ts';
import { signClaim, verifyClaim } from '../supabase/functions/_shared/notify-token.ts';
import { loadSrc } from './load-src.mjs';

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '\n  ↳ ' + detail));
};
const J = (v) => JSON.stringify(v);
const SECRET = 'test-action-secret';
const SNOOZE_URL = 'https://proj.supabase.co/functions/v1/notification-snooze';

// 3 Sep 2026, 15:00 UTC: 8am in Vancouver, 5pm in Berlin.
const NOW = new Date('2026-09-03T15:00:00Z');
const sub = (over = {}) => ({ endpoint: 'https://push.example/dev1', household_id: 'hh1', p256dh: 'p', auth: 'a', timezone: 'America/Vancouver', notify_hour: 8, failure_count: 0, ...over });
const digest = (date, items) => ({
  for_date: date, kind: 'bills_due', occurrence_id: '', title: 'stored title', body: 'stored body', url: './',
  notification_schedule_items: items.map(([id, desc, cents], seq) => ({ seq, entry_id: id, description: desc, cents })),
});

function fakeStore({ subs = [sub()], rows = [], paid = [], money = {}, sent = [], snoozes = [] } = {}) {
  const log = { sends: [...sent], undone: [], deleted: [], failures: {}, reset: [], pruned: null, snoozesClaimed: [] };
  const key = (k) => [k.endpoint, k.for_date, k.kind, k.occurrence_id].join('|');
  const store = {
    subscriptions: async () => subs,
    subscription: async (e) => subs.find((s) => s.endpoint === e) || null,
    schedule: async (hh, dates) => rows.filter((r) => dates.includes(r.for_date)),
    completed: async () => new Set(paid),
    money: async () => money,
    recordSend: async (k) => { if (log.sends.includes(key(k))) return false; log.sends.push(key(k)); return true; },
    undoSend: async (k) => { log.undone.push(key(k)); log.sends = log.sends.filter((x) => x !== key(k)); },
    dueSnoozes: async (now) => snoozes.filter((s) => new Date(s.remind_at) <= now),
    claimSnooze: async (k) => { if (log.snoozesClaimed.includes(key(k))) return false; log.snoozesClaimed.push(key(k)); return true; },
    resetFailures: async (e) => { log.reset.push(e); },
    bumpFailures: async (e, n) => { log.failures[e] = n; },
    deleteSubscription: async (e) => { log.deleted.push(e); },
    prune: async (a, b) => { log.pruned = [a, b]; },
  };
  return { store, log };
}
function fakePush(fail = null) {
  const out = [];
  const push = async (s, payload) => {
    if (fail) { const e = new Error('push failed'); e.statusCode = fail; throw e; }
    out.push({ endpoint: s.endpoint, data: JSON.parse(payload) });
  };
  return { push, out };
}

// ── Money in the household's own format ──────────────────────────────────────
check('money: en-CA / CAD by default', moneyFormatter({})(165000) === '$1,650.00', moneyFormatter({})(165000));
check('money: the household\'s number format and currency (de-DE, EUR)', moneyFormatter({ locale: 'de-DE', currency: 'EUR' })(165000) === '€1.650,00', moneyFormatter({ locale: 'de-DE', currency: 'EUR' })(165000));
check('money: fr-FR spaces its thousands', /^€1\s650,00$/.test(moneyFormatter({ locale: 'fr-FR', currency: 'EUR' })(165000)));
check('money: an unknown locale falls back rather than throwing', moneyFormatter({ locale: 'xx-bogus-!!', currency: 'CAD' })(500) === '$5.00');
{
  // The server re-words reminders; it must write money exactly as the app does.
  const F = loadSrc(['src/lib/format.ts']);
  const off = [];
  for (const [loc, cur] of [['en-CA', 'CAD'], ['de-DE', 'EUR'], ['fr-FR', 'EUR'], ['en-IN', 'INR'], ['de-CH', 'CHF'], ['en-CA', 'GBP'], ['en-CA', 'JPY']]) {
    F.setMoneyFormat(loc, cur);
    const m = moneyFormatter({ locale: loc, currency: cur });
    for (const c of [0, 5, 99, 165000, -2500, 123456789]) if (F.fmt(c) !== m(c)) off.push(`${loc}/${cur} ${c}: app ${F.fmt(c)} server ${m(c)}`);
  }
  check('money: the server writes amounts exactly as the app does, in every offered format', off.length === 0, off.join('; '));
}
check('money: negative amounts lead with a minus', moneyFormatter({})(-500) === '\u2212$5.00');
{
  const m = billDigest([{ id: 'a', desc: 'Rent', cents: 165000 }, { id: 'b', desc: 'Phone', cents: 5500 }], moneyFormatter({ locale: 'de-DE', currency: 'EUR' }));
  check('digest: rebuilt in the household format', m.title === '2 bills due today · €1.705,00' && m.body === 'Rent — €1.650,00\nPhone — €55,00', J(m));
}
check('local time: Vancouver at 15:00 UTC is 8am on the 3rd', J(localParts('America/Vancouver', NOW)) === J({ date: '2026-09-03', hour: 8 }));
check('local time: an unknown zone is treated as UTC', J(localParts('Not/AZone', NOW)) === J({ date: '2026-09-03', hour: 15 }));

// ── Who gets what, this hour ─────────────────────────────────────────────────
{
  const { store, log } = fakeStore({
    subs: [sub(), sub({ endpoint: 'https://push.example/berlin', timezone: 'Europe/Berlin', notify_hour: 8 })],
    rows: [digest('2026-09-03', [['rent-2026-8-3', 'Rent', 165000], ['net-2026-8-3', 'Internet', 9500]])],
    paid: ['net-2026-8-3'],
  });
  const { push, out } = fakePush();
  const stats = await run(store, push, NOW, { actionSecret: SECRET, snoozeUrl: SNOOZE_URL });
  check('run: only the device whose local hour has come is sent to', out.length === 1 && out[0].endpoint === 'https://push.example/dev1', J(out.map((o) => o.endpoint)));
  const d = out[0]?.data || {};
  check('run: a bill paid since publishing drops out and the message is re-worded', d.title === 'Rent is due today' && d.body === '$1,650.00', J(d));
  check('run: the reminder names its unpaid bills for "Mark paid"', J(d.occurrences) === J(['rent-2026-8-3']));
  check('run: and carries a signed snooze token for this device and reminder', d.snooze?.url === SNOOZE_URL && typeof d.snooze?.token === 'string');
  const claim = await verifyClaim(SECRET, d.snooze?.token, NOW.getTime());
  check('run: the token names this endpoint, date and kind, expiring in 36 hours',
    claim && claim.e === 'https://push.example/dev1' && claim.d === '2026-09-03' && claim.k === 'bills_due' && claim.x === NOW.getTime() / 1000 + SNOOZE_TOKEN_HOURS * 3600, J(claim));
  check('run: the send is recorded in the ledger', log.sends.length === 1 && stats.sent === 1, J(stats));
  check('run: old ledger rows and snoozes are pruned', J(log.pruned) === J(['2026-08-04', '2026-09-01']), J(log.pruned));
}
{
  const { store } = fakeStore({ rows: [digest('2026-09-03', [['rent-2026-8-3', 'Rent', 165000]])] });
  const { push, out } = fakePush();
  await run(store, push, NOW, {});
  check('run: without the action secret there is no Snooze, but Mark paid stays', !out[0].data.snooze && J(out[0].data.occurrences) === J(['rent-2026-8-3']));
}
{
  const { store } = fakeStore({ rows: [digest('2026-09-03', [['rent-2026-8-3', 'Rent', 165000]])], paid: ['rent-2026-8-3'] });
  const { push, out } = fakePush();
  const stats = await run(store, push, NOW, {});
  check('run: a day whose bills are all paid sends nothing', out.length === 0 && stats.skipped === 1, J(stats));
}
{
  const { store } = fakeStore({ rows: [digest('2026-09-03', [['rent-2026-8-3', 'Rent', 165000]])], sent: ['https://push.example/dev1|2026-09-03|bills_due|'] });
  const { push, out } = fakePush();
  await run(store, push, NOW, {});
  check('run: a reminder already in the ledger is not sent twice', out.length === 0);
}
{
  const { store } = fakeStore({ rows: [digest('2026-09-03', [['rent-2026-8-3', 'Rent', 165000]])], money: { locale: 'de-DE', currency: 'EUR' } });
  const { push, out } = fakePush();
  await run(store, push, NOW, {});
  check('run: the reminder uses the household\'s currency and format', out[0].data.body === '€1.650,00', out[0].data.body);
}
{
  const { store, log } = fakeStore({ rows: [digest('2026-09-03', [['rent-2026-8-3', 'Rent', 165000]])] });
  const { push } = fakePush(410);
  const stats = await run(store, push, NOW, {});
  check('run: a 410 deletes the device and rolls the ledger back', J(log.deleted) === J(['https://push.example/dev1']) && log.undone.length === 1 && stats.pruned === 1, J(log));
}
{
  const { store, log } = fakeStore({ subs: [sub({ failure_count: 2 })], rows: [digest('2026-09-03', [['rent-2026-8-3', 'Rent', 165000]])] });
  const { push } = fakePush(500);
  const stats = await run(store, push, NOW, {});
  check('run: a transient failure counts up and leaves the ledger free for a retry', log.failures['https://push.example/dev1'] === 3 && log.sends.length === 0 && stats.failed === 1, J(log));
}
{
  const plain = { for_date: '2026-09-03', kind: 'low_balance', occurrence_id: '', title: 'Low balance ahead', body: 'Dips to $40 on Sep 9', url: './#/flow/curve', notification_schedule_items: [] };
  const p = JSON.parse(await compose(plain, sub(), new Set(), moneyFormatter({}), NOW, { actionSecret: SECRET, snoozeUrl: SNOOZE_URL }));
  check('compose: an alert that isn\'t about bills keeps its words and has no buttons', p.title === 'Low balance ahead' && !p.occurrences && !p.snooze, J(p));
}

// ── Snoozes coming due ───────────────────────────────────────────────────────
{
  const snoozes = [{ endpoint: 'https://push.example/dev1', for_date: '2026-09-03', kind: 'bills_due', occurrence_id: '', remind_at: '2026-09-03T14:30:00Z' }];
  const { store, log } = fakeStore({ subs: [sub({ notify_hour: 6 })], rows: [digest('2026-09-03', [['rent-2026-8-3', 'Rent', 165000]])], snoozes });
  const { push, out } = fakePush();
  const stats = await run(store, push, NOW, { actionSecret: SECRET, snoozeUrl: SNOOZE_URL });
  check('snooze: a due snooze is sent again outside the device\'s hour', out.length === 1 && out[0].data.title === 'Rent is due today' && stats.snoozed === 1, J(stats));
  check('snooze: it is claimed, so a second run can\'t repeat it', log.snoozesClaimed.length === 1);
  const again = await run(store, push, NOW, {});
  check('snooze: the second run sends nothing more', out.length === 1 && again.snoozed === 0, J(again));
}
{
  const snoozes = [{ endpoint: 'https://push.example/dev1', for_date: '2026-09-03', kind: 'bills_due', occurrence_id: '', remind_at: '2026-09-03T14:30:00Z' }];
  const { store } = fakeStore({ subs: [sub({ notify_hour: 6 })], rows: [digest('2026-09-03', [['rent-2026-8-3', 'Rent', 165000]])], snoozes, paid: ['rent-2026-8-3'] });
  const { push, out } = fakePush();
  await run(store, push, NOW, {});
  check('snooze: paid in the meantime, so no second reminder', out.length === 0);
}
{
  const snoozes = [{ endpoint: 'https://push.example/dev1', for_date: '2026-09-02', kind: 'bills_due', occurrence_id: '', remind_at: '2026-09-03T14:30:00Z' }];
  const { store } = fakeStore({ subs: [sub({ notify_hour: 6 })], rows: [digest('2026-09-02', [['rent-2026-8-2', 'Rent', 165000]])], snoozes });
  const { push, out } = fakePush();
  await run(store, push, NOW, {});
  check('snooze: yesterday\'s reminder is not re-sent as "due today"', out.length === 0);
}
{
  const snoozes = [{ endpoint: 'https://push.example/dev1', for_date: '2026-09-03', kind: 'bills_due', occurrence_id: '', remind_at: '2026-09-03T18:00:00Z' }];
  const { store } = fakeStore({ subs: [sub({ notify_hour: 6 })], rows: [digest('2026-09-03', [['rent-2026-8-3', 'Rent', 165000]])], snoozes });
  const { push, out } = fakePush();
  await run(store, push, NOW, {});
  check('snooze: not before its time', out.length === 0);
}

// ── The cron gate ────────────────────────────────────────────────────────────
{
  const go = (headers, cronSecret = 'cron', vapidReady = true) => handle(new Request('https://x/', { method: 'POST', headers }), { cronSecret, vapidReady, run: async () => ({ sent: 1 }) });
  check('gate: no CRON_SECRET refuses everything', (await go({ 'x-cron-secret': '' }, undefined)).status === 403);
  check('gate: a wrong secret is refused', (await go({ 'x-cron-secret': 'nope' })).status === 403);
  check('gate: the right secret runs', (await go({ 'x-cron-secret': 'cron' })).status === 200);
  check('gate: missing VAPID keys are a 500, not a silent run', (await go({ 'x-cron-secret': 'cron' }, 'cron', false)).status === 500);
}

// ── notification-snooze ──────────────────────────────────────────────────────
{
  const rows = [];
  const deps = (over = {}) => ({ secret: SECRET, now: () => NOW, deviceExists: async (e) => e === 'https://push.example/dev1', snooze: async (r) => { rows.push(r); }, ...over });
  const post = (body, d = deps(), method = 'POST') => handleSnooze(new Request(SNOOZE_URL, { method, body: method === 'POST' ? body : undefined, headers: { 'Content-Type': 'text/plain' } }), d);
  const claim = { e: 'https://push.example/dev1', d: '2026-09-03', k: 'bills_due', o: '', x: NOW.getTime() / 1000 + 3600 };
  const token = await signClaim(SECRET, claim);
  const ok = await post(J({ token }));
  check('snooze fn: a genuine token records one snooze, three hours on', ok.status === 200 && rows.length === 1
    && rows[0].remind_at === new Date(NOW.getTime() + SNOOZE_HOURS * 3600e3).toISOString() && rows[0].endpoint === claim.e, J(rows));
  check('snooze fn: answers CORS preflight', (await post(null, deps(), 'OPTIONS')).status === 204);
  check('snooze fn: GET is refused', (await post(null, deps(), 'GET')).status === 405);
  const tampered = token.replace(/^./, (c) => (c === 'e' ? 'f' : 'e'));
  check('snooze fn: an altered token is refused', (await post(J({ token: tampered }))).status === 403);
  check('snooze fn: a token signed with another secret is refused', (await post(J({ token: await signClaim('other', claim) }))).status === 403);
  check('snooze fn: an expired token is refused', (await post(J({ token: await signClaim(SECRET, { ...claim, x: NOW.getTime() / 1000 - 1 }) }))).status === 403);
  check('snooze fn: a device that no longer exists is gone', (await post(J({ token: await signClaim(SECRET, { ...claim, e: 'https://push.example/other' }) }))).status === 410);
  check('snooze fn: without the secret configured, nothing is accepted', (await post(J({ token }), deps({ secret: '' }))).status === 403);
  check('snooze fn: junk bodies are refused', (await post('not json')).status === 400 && (await post(J({}))).status === 403 && (await post('x'.repeat(5000))).status === 413);
  check('snooze fn: only the one good request wrote anything', rows.length === 1, J(rows));
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
