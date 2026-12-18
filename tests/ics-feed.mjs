// The ics-feed Edge Function (supabase/functions/ics-feed/handler.ts): the
// live calendar link a calendar app subscribes to. Driven with a fake lookup,
// so it needs no Deno, no Supabase and no network.
//
//   node --experimental-strip-types tests/ics-feed.mjs
import { handle } from '../supabase/functions/ics-feed/handler.ts';

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '\n  ↳ ' + detail));
};
const TOK = 'a'.repeat(32) + '0123456789abcdef'.repeat(2);
const ICS = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n';
let looked = [];
const deps = { lookup: async (t) => { looked.push(t); return t === TOK ? { ics: ICS, updatedAt: '2026-09-03T12:00:00Z' } : null; } };
const BASE = 'https://x.supabase.co/functions/v1/ics-feed';
const get = (url, init = {}) => handle(new Request(url, init), deps);

let r = await get(`${BASE}?t=${TOK}`);
check('a good token gets the calendar', r.status === 200 && (await r.text()) === ICS);
check('served as text/calendar', /^text\/calendar/.test(r.headers.get('content-type') || ''));
check('never cached by anything shared', /private/.test(r.headers.get('cache-control') || ''));
check('last-modified from the publish time', r.headers.get('last-modified') === 'Thu, 03 Sep 2026 12:00:00 GMT', r.headers.get('last-modified'));
r = await get(`${BASE}/${TOK}.ics`);
check('the token can be the file name', r.status === 200 && (await r.text()) === ICS);
looked = [];
r = await get(`${BASE}?t=${'b'.repeat(64)}`);
check('an unknown token is a 404', r.status === 404 && looked.length === 1);
looked = [];
for (const bad of ['', 'short', TOK.toUpperCase(), TOK + 'a', "' or 1=1 --", TOK.slice(0, 63) + 'g']) {
  r = await get(`${BASE}?t=${encodeURIComponent(bad)}`);
  if (r.status !== 404) check(`malformed token "${bad}" refused`, false, String(r.status));
}
check('a malformed token is a 404 without a lookup', looked.length === 0, JSON.stringify(looked));
r = await get(`${BASE}?t=${TOK}`, { method: 'HEAD' });
check('HEAD answers with no body', r.status === 200 && (await r.text()) === '');
r = await get(`${BASE}?t=${TOK}`, { method: 'POST', body: 'x' });
check('anything else is 405', r.status === 405);
r = await handle(new Request(`${BASE}?t=${TOK}`), { lookup: async () => { throw new Error('db down'); } });
check('a failed lookup is a 503 to retry, not a 404 that unsubscribes', r.status === 503 && r.headers.get('retry-after') === '300');
r = await handle(new Request(`${BASE}?t=${TOK}`), { lookup: async () => ({ ics: '' }) });
check('a link with nothing published yet is a 404', r.status === 404);

const failed = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
