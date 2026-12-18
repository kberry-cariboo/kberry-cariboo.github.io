// Bills as a calendar file (src/lib/ics.ts, review §4.4): which occurrences
// go in, and that the text is valid iCalendar (escaping, folding, all-day
// dates, stable UIDs).
//
//   node tests/ics.mjs
import { loadSrc } from './load-src.mjs';

const { buildIcs, billEventsFromFlows, icsEscape, icsFold } = loadSrc(['src/lib/ics.ts'], {});

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '\n  ↳ ' + detail));
};
const J = (v) => JSON.stringify(v);

const flows = {
  2026: [
    { id: 'rent-2026-7-1', desc: 'Rent', type: 'expense', amount: 180000, category: 'Housing', month: 7, day: 1 },
    { id: 'phone-2026-8-11', desc: 'Phone, plan; "unlimited"', type: 'expense', amount: 7500, category: 'Utilities', month: 8, day: 11 },
    { id: 'pay-2026-8-12', desc: 'Salary', type: 'income', amount: 325000, category: 'Income', month: 8, day: 12 },
    { id: 'sav-2026-8-15', desc: 'To savings', type: 'transfer', amount: 50000, category: 'Savings', month: 8, day: 15 },
    { id: 'gym-2026-8-20', desc: 'Gym', type: 'expense', amount: 5500, category: 'Health', month: 8, day: 20 },
  ],
  2027: [
    { id: 'phone-2027-0-11', desc: 'Phone', type: 'expense', amount: 7500, category: 'Utilities', month: 0, day: 11, projected: true },
    { id: 'phone-2027-8-11', desc: 'Phone', type: 'expense', amount: 7500, category: 'Utilities', month: 8, day: 11, projected: true },
  ],
};
const from = new Date(2026, 8, 3);
let evs = billEventsFromFlows(flows, { from, completed: { 'gym-2026-8-20': true } });
check('events: past bills are left out', !evs.some((e) => e.uid.startsWith('rent-')), J(evs.map((e) => e.uid)));
check('events: paid bills are left out', !evs.some((e) => e.uid.startsWith('gym-')));
check('events: income and transfers are left out by default', !evs.some((e) => /pay-|sav-/.test(e.uid)));
check('events: bills in a projected year are included and say so', evs.some((e) => e.uid.startsWith('phone-2027-0-11') && /Projected/.test(e.description)));
check('events: the window is a year (Sep 11 next year is out)', !evs.some((e) => e.uid.startsWith('phone-2027-8-11')), J(evs.map((e) => e.uid)));
check('events: in date order', J(evs.map((e) => e.uid.split('@')[0])) === J(['phone-2026-8-11', 'phone-2027-0-11']), J(evs.map((e) => e.uid)));
check('events: summary carries the amount', evs[0].summary === 'Phone, plan; "unlimited" \u2014 75.00', evs[0].summary);
evs = billEventsFromFlows(flows, { from, includeIncome: true, format: (c) => '$' + (c / 100).toFixed(2) });
check('events: income when asked, marked', evs.some((e) => e.uid.startsWith('pay-') && e.summary === '\u2B07 Salary \u2014 $3250.00'), J(evs.map((e) => e.summary)));
check('events: empty flows are handled', billEventsFromFlows(null, { from }).length === 0);

// ── The file ─────────────────────────────────────────────────────────────────
check('escape: commas, semicolons, backslashes, newlines', icsEscape('a,b;c\\d\ne') === 'a\\,b\\;c\\\\d\\ne', icsEscape('a,b;c\\d\ne'));
const long = 'SUMMARY:' + 'x'.repeat(200);
const folded = icsFold(long);
check('fold: lines are at most 75 octets', folded.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75), folded.split('\r\n').map((l) => l.length).join(','));
check('fold: unfolding gives the line back', folded.replace(/\r\n /g, '') === long);
const multi = 'SUMMARY:' + '\u00e9\u2014'.repeat(40);
const mf = icsFold(multi);
check('fold: never splits a character', mf.replace(/\r\n /g, '') === multi && mf.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75));
check('fold: a short line is untouched', icsFold('UID:a') === 'UID:a');

const now = new Date(Date.UTC(2026, 8, 3, 12, 0, 0));
const ics = buildIcs(billEventsFromFlows(flows, { from, completed: { 'gym-2026-8-20': true } }), { now, calName: 'Our bills' });
const lines = ics.split('\r\n');
check('file: CRLF line endings throughout', !/[^\r]\n/.test(ics) && ics.endsWith('\r\n'));
check('file: calendar wrapper and version', lines[0] === 'BEGIN:VCALENDAR' && lines.includes('VERSION:2.0') && lines.includes('END:VCALENDAR'));
check('file: has a PRODID', lines.some((l) => l.startsWith('PRODID:')));
check('file: calendar name', lines.includes('X-WR-CALNAME:Our bills'));
check('file: one VEVENT per bill', lines.filter((l) => l === 'BEGIN:VEVENT').length === 2 && lines.filter((l) => l === 'END:VEVENT').length === 2);
check('file: all-day start and next-day end', lines.includes('DTSTART;VALUE=DATE:20260911') && lines.includes('DTEND;VALUE=DATE:20260912'), lines.join('|'));
check('file: an all-day event at year end ends on Jan 1', (() => {
  const t = buildIcs([{ uid: 'x', date: new Date(2026, 11, 31), summary: 'NYE' }], { now });
  return t.includes('DTSTART;VALUE=DATE:20261231') && t.includes('DTEND;VALUE=DATE:20270101');
})());
check('file: DTSTAMP in UTC', lines.includes('DTSTAMP:20260903T120000Z'));
check('file: stable UID from the occurrence id', lines.includes('UID:phone-2026-8-11@cashflow.app'));
check('file: summary text is escaped', lines.some((l) => l.startsWith('SUMMARY:Phone\\, plan\\; "unlimited"')), lines.filter((l) => l.startsWith('SUMMARY')).join('|'));
check('file: events are free time', lines.filter((l) => l === 'TRANSP:TRANSPARENT').length === 2);
check('file: an empty list is still a valid calendar', (() => {
  const t = buildIcs([], { now }).split('\r\n');
  return t[0] === 'BEGIN:VCALENDAR' && t.includes('END:VCALENDAR') && !t.includes('BEGIN:VEVENT');
})());

{
  // The live link's subscribe buttons (src/lib/calendar-feed.ts).
  const F = loadSrc(['src/lib/calendar-feed.ts'], {});
  const tok = 'ab'.repeat(32);
  const base = 'https://x.supabase.co';
  const https = F.feedUrl(tok, base);
  check('feed: the link is the function with the token', https === `https://x.supabase.co/functions/v1/ics-feed?t=${tok}`, https);
  check('feed: webcal is the same link on the webcal scheme', F.webcalUrl(tok, base) === https.replace('https:', 'webcal:'));
  const g = F.googleCalendarUrl(tok, base);
  check('feed: Google Calendar gets the webcal link, encoded, as cid',
    g.startsWith('https://calendar.google.com/calendar/render?cid=') && decodeURIComponent(g.split('cid=')[1]) === F.webcalUrl(tok, base), g);
  const o = new URL(F.outlookCalendarUrl(tok, base));
  check('feed: Outlook.com gets the https link and a name', o.host === 'outlook.live.com' && o.searchParams.get('url') === https && o.searchParams.get('name') === 'CashFlow bills', o.href);
  const android = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36';
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1';
  check('feed: no webcal button on Android, where nothing opens it', !F.webcalWorksHere(android) && F.webcalWorksHere(iphone) && F.webcalWorksHere('Mozilla/5.0 (Windows NT 10.0; Win64; x64)'));
}

const failed = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
if (failed) process.exit(1);
