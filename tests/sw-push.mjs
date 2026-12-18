// The service worker's push handling, run for real against a stand-in `self`:
// what a bill reminder shows, and what its "Mark paid" button does with the
// app open and with it closed. The worker can't write to the database, so the
// button's whole job is handing clean occurrence ids to the app.
//
//   node tests/sw-push.mjs        (reads the built sw.js; run node build.js first)
import { readFileSync } from 'fs';
import vm from 'vm';

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '\n  ↳ ' + detail));
};
const J = (v) => JSON.stringify(v);

const SCOPE = 'https://example.test/app/';
function worker({ windows = [], fetched = [] } = {}) {
  const handlers = {};
  const shown = [];
  const opened = [];
  const self = {
    addEventListener: (name, fn) => { (handlers[name] = handlers[name] || []).push(fn); },
    registration: { scope: SCOPE, showNotification: async (title, opts) => { shown.push({ title, opts }); } },
    clients: { matchAll: async () => windows, openWindow: async (u) => { opened.push(u); } },
    skipWaiting: () => {},
  };
  vm.runInNewContext(readFileSync(new URL('../sw.js', import.meta.url), 'utf8'), { self, URL, console, caches: {}, fetch: async (url, init) => { fetched.push({ url, init }); return {}; }, Request: class {}, Response: class {} });
  const fire = async (name, event) => {
    const waits = [];
    event.waitUntil = (p) => waits.push(p);
    for (const fn of handlers[name] || []) fn(event);
    await Promise.all(waits);
  };
  return { fire, shown, opened };
}
const push = (data) => ({ data: { json: () => data } });
const notification = (data) => ({ data, close: () => {} });

// ── What a reminder shows ────────────────────────────────────────────────────
{
  const w = worker();
  await w.fire('push', push({ title: 'Rent is due today', body: '$1,650.00', tag: 't', url: './', occurrences: ['rent-2026-8-1'] }));
  const o = w.shown[0].opts;
  check('push: a bill reminder gets one "Mark paid" button', J(o.actions) === J([{ action: 'paid', title: 'Mark paid' }]), J(o.actions));
  check('push: and keeps its occurrence id for the tap', J(o.data.occurrences) === J(['rent-2026-8-1']));
}
{
  const w = worker();
  await w.fire('push', push({ title: '2 bills', occurrences: ['a-1', 'b-2'] }));
  check('push: several bills say "Mark all paid"', w.shown[0].opts.actions[0].title === 'Mark all paid');
}
{
  const w = worker();
  await w.fire('push', push({ title: 'Low balance ahead' }));
  check('push: an alert with no bills has no button', !w.shown[0].opts.actions);
}
{
  const w = worker();
  await w.fire('push', push({ title: 'x', occurrences: ['<img src=x>', '../../x', 7, 'ok-1'] }));
  check('push: ids not shaped like an occurrence id are dropped', J(w.shown[0].opts.data.occurrences) === J(['ok-1']));
}
{
  const w = worker();
  await w.fire('push', { data: { json: () => { throw new Error('bad'); } } });
  check('push: a malformed payload still shows something', w.shown.length === 1 && w.shown[0].title === 'CashFlow');
}

// ── "Remind me later" ────────────────────────────────────────────────────────
const SNOOZE = { url: 'https://proj.supabase.co/functions/v1/notification-snooze', token: 'eyJlIjoi.c2ln' };
{
  const w = worker();
  await w.fire('push', push({ title: 'Rent', occurrences: ['rent-2026-8-1'], snooze: SNOOZE }));
  check('snooze: a reminder with a snooze token gets "Remind me later" after "Mark paid"',
    J(w.shown[0].opts.actions.map((a) => a.action)) === J(['paid', 'snooze']), J(w.shown[0].opts.actions));
}
for (const [why, bad] of [['http', { ...SNOOZE, url: 'http://proj.supabase.co/functions/v1/notification-snooze' }],
  ['another path', { ...SNOOZE, url: 'https://evil.test/steal' }], ['a malformed token', { ...SNOOZE, token: 'has spaces.and<stuff>' }]]) {
  const w = worker();
  await w.fire('push', push({ title: 'Rent', occurrences: ['rent-2026-8-1'], snooze: bad }));
  check(`snooze: no button when the target is ${why}`, J(w.shown[0].opts.actions.map((a) => a.action)) === J(['paid']));
}
{
  const fetched = [];
  const w = worker({ fetched });
  await w.fire('notificationclick', { action: 'snooze', notification: notification({ url: './', occurrences: ['rent-2026-8-1'], snooze: SNOOZE }) });
  const f = fetched[0] || {};
  check('snooze: tapping it posts the token to the snooze function and opens nothing',
    fetched.length === 1 && f.url === SNOOZE.url && f.init.method === 'POST' && JSON.parse(f.init.body).token === SNOOZE.token && w.opened.length === 0, J(fetched));
}

// ── Tapping "Mark paid" ──────────────────────────────────────────────────────
{
  const posted = [];
  let focused = false;
  const win = { url: SCOPE + 'index.html#/flow/list', postMessage: (m) => posted.push(m), focus: async () => { focused = true; } };
  const w = worker({ windows: [win] });
  await w.fire('notificationclick', { action: 'paid', notification: notification({ url: './', occurrences: ['rent-2026-8-1'] }) });
  check('tap: an open app is told which bills, and focused', J(posted) === J([{ type: 'cf-mark-paid', ids: ['rent-2026-8-1'] }]) && focused, J(posted));
  check('tap: no second window is opened', w.opened.length === 0);
}
{
  const w = worker();
  await w.fire('notificationclick', { action: 'paid', notification: notification({ url: './', occurrences: ['rent-2026-8-1', 'net-2026-8-8'] }) });
  check('tap: with the app closed it opens on Today carrying the ids', J(w.opened) === J([SCOPE + '?paid=rent-2026-8-1,net-2026-8-8#/today']), J(w.opened));
}
{
  const w = worker();
  await w.fire('notificationclick', { action: '', notification: notification({ url: './#/flow/list', occurrences: ['rent-2026-8-1'] }) });
  check('tap: the notification body just opens the app, marking nothing', J(w.opened) === J([SCOPE + '#/flow/list']), J(w.opened));
}
{
  const w = worker();
  await w.fire('notificationclick', { action: '', notification: notification({ url: 'https://evil.test/login' }) });
  check('tap: a link outside the app opens the app instead', J(w.opened) === J([SCOPE]), J(w.opened));
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
