// End-to-end sync check: the real app, in a real browser, talking to the real
// save_household / load_household functions in a real Postgres. The only
// stand-in is Supabase auth (there is no auth server here, so the session and
// the household lookup are faked); everything below that is the shipped code
// path — the client builds its payload, the SQL in supabase/schema.sql takes it
// apart into rows, and the app reads it back.
//
// Why this exists: a payload field with no table behind it fails *silently*.
// cf_apply_household_payload ignores keys it has no column for, so a field can
// look completely wired on the client — in the payload, in the synced-field
// list, visible in the UI — and reach the database as nothing at all. That is
// exactly what happened to holidays. tests/regression.mjs can't catch it: its
// Supabase stub accepts any payload it is handed.
//
// Opt-in, because it needs a throwaway Postgres. It skips (exit 0) when one
// isn't configured, so it's safe to run anywhere:
//
//   createdb cf_scratch
//   psql -d cf_scratch -f supabase/schema.sql       # plus the auth shim, see
//                                                   # supabase/schema-test.sql
//   CF_TEST_PG=1 PGDATABASE=cf_scratch node tests/sync-sql.mjs
//
// PGHOST/PGPORT/PGUSER/PGDATABASE are read from the environment as usual.
import { createServer } from 'http';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { execFileSync, execSync } from 'child_process';
import { reportServerMajor } from './pg-version.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 8765;
const UID = '11111111-1111-1111-1111-111111111111';
const HID = '22222222-2222-2222-2222-222222222222';

if (!process.env.CF_TEST_PG) {
  console.log('sync-sql: skipped (set CF_TEST_PG=1 and point PG* at a scratch database to run it)');
  process.exit(0);
}

// The JWT claim goes through PGOPTIONS so each statement is a lone SELECT — a
// leading `set` makes psql print "SET" ahead of the JSON.
const psql = (sql, asUser) => execFileSync('psql', ['-t', '-A', '-c', sql], {
  encoding: 'utf8',
  env: Object.assign({}, process.env, asUser ? { PGOPTIONS: `-c request.jwt.claim.sub=${asUser}` } : {}),
}).trim();

try {
  psql('select 1;');
} catch (e) {
  console.log('sync-sql: skipped (no reachable database: ' + String(e.message || e).split('\n')[0] + ')');
  process.exit(0);
}

reportServerMajor(psql, 'sync-sql');

const fail = (msg) => { console.error('FAIL ' + msg); process.exitCode = 1; };
const pass = (msg) => console.log('PASS ' + msg);

// A household to write into, cleaned up at the end.
psql(`insert into auth.users (id, email) values ('${UID}','sync-sql@example.invalid') on conflict (id) do nothing;`);
psql(`insert into households (id, name) values ('${HID}','sync-sql') on conflict (id) do nothing;`);
psql(`insert into household_members (household_id, user_id, full_name, role) values ('${HID}','${UID}','Sync Test','owner') on conflict (household_id, user_id) do nothing;`);
psql(`delete from holidays where household_id = '${HID}'; delete from holiday_years where household_id = '${HID}'; delete from household_settings where household_id = '${HID}';`);

const rpcLog = [];
const server = createServer((req, res) => {
  if (req.method === 'POST' && req.url.startsWith('/rpc/')) {
    const name = req.url.slice(5);
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const reply = (payload) => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(payload));
      };
      try {
        const args = JSON.parse(body || '{}');
        rpcLog.push(name);
        // The client asks for the manifest form (p_receipt_bodies: false); pass
        // the argument through so this drives the SQL the app really calls.
        if (name === 'load_household') {
          const call = 'p_receipt_bodies' in args ? `select load_household(${args.p_receipt_bodies ? 'true' : 'false'})::text;` : 'select load_household()::text;';
          return reply({ data: JSON.parse(psql(call, UID)), error: null });
        }
        const lit = (v) => '$cfv$' + String(v == null ? '' : v) + '$cfv$';
        if (name === 'get_receipt') return reply({ data: JSON.parse(psql(`select coalesce(get_receipt(${lit(args.p_owner_key)})::text, 'null');`, UID)), error: null });
        if (name === 'put_receipt') { psql(`select put_receipt(${lit(args.p_owner_key)}, ${lit(args.p_mime)}, ${lit(args.p_b64)});`, UID); return reply({ data: null, error: null }); }
        if (name === 'delete_receipt') { psql(`select delete_receipt(${lit(args.p_owner_key)});`, UID); return reply({ data: null, error: null }); }
        if (name === 'save_household_fields') {
          const data = psql(`select save_household_fields($cfp$${JSON.stringify(args.p_data || {})}$cfp$::jsonb, $cfp$${JSON.stringify(args.p_base || {})}$cfp$::jsonb)::text;`, UID);
          return reply({ data: JSON.parse(data), error: null });
        }
        if (name === 'save_household') {
          const expected = args.p_expected_saved_at ? `'${args.p_expected_saved_at}'::timestamptz` : 'null';
          const data = psql(`select save_household($cfp$${JSON.stringify(args.p_data || {})}$cfp$::jsonb, ${expected})::text;`, UID);
          return reply({ data, error: null });
        }
        return reply({ data: null, error: null });
      } catch (e) {
        const msg = String(e.stderr || e.message || e);
        return reply({ data: null, error: { message: /CONFLICT/.test(msg) ? 'CONFLICT: household data changed since you last loaded it.' : msg.slice(0, 200) } });
      }
    });
    return;
  }
  try {
    const p = req.url.split('?')[0].split('#')[0];
    const f = p === '/' || p === '/index.html' ? 'index.html' : p.slice(1);
    res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : f.endsWith('.js') ? 'text/javascript' : 'application/octet-stream' });
    res.end(readFileSync(join(ROOT, f)));
  } catch { res.writeHead(404); res.end(); }
});
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
const BASE = 'http://127.0.0.1:' + PORT + '/index.html';

async function loadPlaywright() {
  const candidates = [process.env.PLAYWRIGHT_LIB, 'playwright'];
  try { candidates.push(join(execSync('npm root -g').toString().trim(), 'playwright', 'index.mjs')); } catch {}
  for (const c of candidates.filter(Boolean)) {
    try { return await import(c); } catch {}
  }
  throw new Error('playwright not found — npm i -D playwright, or set PLAYWRIGHT_LIB');
}
const { chromium } = await loadPlaywright();

const stub = `
(() => {
  const session = { user: { id: '${UID}', email: 'sync-sql@example.invalid' }, access_token: 'demo' };
  const members = [{ user_id: '${UID}', full_name: 'Sync Test', disabled: false, role: 'owner', joined_at: '2026-01-01T00:00:00Z' }];
  const resolved = (d) => Promise.resolve({ data: d, error: null });
  function chain(t) {
    const c = {};
    for (const m of ['select','eq','limit','order','update','insert','delete','neq','in']) {
      c[m] = () => { if (m === 'order') return resolved(t === 'household_members' ? members : []); return c; };
    }
    c.maybeSingle = () => resolved(t === 'household_members' ? { household_id: '${HID}' } : { id: '${HID}', name: 'sync-sql' });
    c.single = c.maybeSingle;
    c.then = (r, j) => resolved(null).then(r, j);
    return c;
  }
  const fc = {
    auth: { getSession: () => resolved({ session }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe(){} } } }), signOut: () => resolved(null) },
    from: (t) => chain(t),
    // The only interesting line: RPCs go over the wire to the real functions.
    rpc: (name, args) => fetch('/rpc/' + name, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(args || {}) }).then((r) => r.json()),
    // Realtime: the handlers are kept so a test can deliver the event a
    // Supabase project would send when another device saves.
    channel: () => { const ch = { on: (_e, _f, cb) => { (window.__rt = window.__rt || []).push(cb); return ch; }, subscribe: () => ch }; return ch; },
    removeChannel(){},
  };
  Object.defineProperty(window, 'supabase', { get: () => ({ createClient: () => fc }), set: () => {} });
})();`;

const exe = process.env.CHROMIUM_PATH || '/opt/pw-browsers/chromium';
let browser;
try { browser = await chromium.launch({ executablePath: exe }); } catch { browser = await chromium.launch(); }
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const page = await ctx.newPage();
page.setDefaultTimeout(20000);
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 200)));
await page.addInitScript(stub);

const year = new Date().getFullYear();

// ── A recurring entry added in the UI has to survive a refresh ──────────────
// The failure this pins: the app mints row ids with crypto.randomUUID(), the
// entries table wanted a bigint, and cf_apply_household_payload dropped any row
// whose id didn't parse as a number — without erroring. The entry sat in local
// state looking saved until the next load replaced it with the server's copy.
// The category field is a searchable combobox: type, then Enter takes the top
// match. With no name, Enter takes the first one listed.
const pickCategory = async (page, name) => {
  const box = page.locator('#ef-category');
  await box.click();
  if (name) await box.fill(name);
  await box.press('Enter');
  const got = await box.inputValue();
  if (name && got !== name) throw new Error(`category picker chose "${got}" for "${name}"`);
  if (!got) throw new Error('category picker chose nothing');
};

await page.goto(BASE + '#/budget/entries', { waitUntil: 'load' });
await page.waitForTimeout(2500);
await page.getByRole('button', { name: '+ Add Entry' }).first().click();
await page.getByPlaceholder('e.g. Mortgage payment').waitFor();
await page.getByPlaceholder('e.g. Mortgage payment').fill('SQL Recurring Entry');
await page.getByPlaceholder('0.00').first().fill('321.00');
await pickCategory(page);
await page.getByRole('radio', { name: 'Monthly', exact: true }).click();
const nudge = page.getByRole('button', { name: 'Remind me later' });
if (await nudge.count() > 0) await nudge.click().catch(() => {});
await page.getByRole('button', { name: 'Save Entry' }).scrollIntoViewIfNeeded();
await page.getByRole('button', { name: 'Save Entry' }).click();
await page.waitForTimeout(6000);

const stored = psql(`select id || ' | ' || description || ' | repeats=' || repeats from entries where household_id = '${HID}' and description = 'SQL Recurring Entry';`);
if (!stored) fail('the recurring entry never reached the entries table');
else if (!/repeats=(t|true)$/.test(stored)) fail('the entry was stored but not as recurring: ' + stored);
else pass('the recurring entry is a row: ' + stored);

// The refresh that used to lose it.
await page.reload({ waitUntil: 'load' });
await page.waitForTimeout(2500);
if (await page.getByText('SQL Recurring Entry').count() === 0) fail('the recurring entry disappeared after a refresh');
else pass('it is still there after a refresh');


// ── A transfer has to still be a transfer after a refresh ───────────────────
// The entries table only allowed 'income' and 'expense', so a transfer was
// stored as an expense and lost its direction. A transfer *in* then came back
// subtracting from the balance instead of adding to it — the same money, the
// wrong sign, silently, one reload later.
await page.getByRole('button', { name: '+ Add Entry' }).first().click();
await page.getByPlaceholder('e.g. Mortgage payment').waitFor();
await page.getByPlaceholder('e.g. Mortgage payment').fill('SQL Transfer In');
await page.getByRole('radio', { name: 'Transfer', exact: true }).click();
await page.getByLabel('Transfer direction').selectOption({ value: 'in' });
await page.getByPlaceholder('0.00').first().fill('50.00');
await pickCategory(page);
await page.getByRole('button', { name: 'Save Entry' }).scrollIntoViewIfNeeded();
await page.getByRole('button', { name: 'Save Entry' }).click();
await page.waitForTimeout(6000);

const transfer = psql(`select type || ' | ' || coalesce(transfer_direction, '(none)') from entries where household_id = '${HID}' and description = 'SQL Transfer In';`);
if (transfer !== 'transfer | in') fail('a transfer was not stored as one: ' + JSON.stringify(transfer));
else pass('the transfer kept its type and direction: ' + transfer);

await page.reload({ waitUntil: 'load' });
await page.waitForTimeout(2500);
const transferRow = await page.locator('tr', { hasText: 'SQL Transfer In' }).first().innerText().catch(() => '');
if (!/\+\$50\.00/.test(transferRow)) fail('after a refresh the transfer no longer adds to the balance: ' + JSON.stringify(transferRow.replace(/\s+/g, ' ')));
else pass('it still adds to the balance after a refresh');

// Settings is a directory of routed pages, so the holidays page is a route
// rather than a section to scroll to.
await page.goto(BASE + '#/you/holidays', { waitUntil: 'load' });
await page.waitForTimeout(2500);

const section = page.locator('#sec-holidays');
await section.waitFor({ state: 'visible', timeout: 20000 });
await section.getByRole('button', { name: '+ Add holiday' }).click();
await page.locator('#holiday-date').fill(`${year}-08-17`);
await page.locator('#holiday-name').fill('Sync SQL Shutdown');
await section.getByRole('button', { name: 'Add holiday' }).click();
await page.waitForTimeout(6000); // 2s debounce plus the round trip

// 1. The edit is rows in Postgres, not a blob and not just localStorage.
const rows = Number(psql(`select count(*) from holidays where household_id = '${HID}';`));
if (rows < 10) fail(`expected the year's holidays as rows, found ${rows}`);
else pass(`${rows} rows in the holidays table`);

const manual = psql(`select name || '|' || source from holidays where household_id = '${HID}' and holiday_date = date '${year}-08-17';`);
if (manual !== 'Sync SQL Shutdown|manual') fail('the hand-added holiday did not land as a manual row: ' + JSON.stringify(manual));
else pass('the hand-added holiday is a row, marked manual');

const years = psql(`select string_agg(year::text, ',' order by year) from holiday_years where household_id = '${HID}';`);
if (years !== String(year)) fail(`holiday_years should hold ${year}, holds ${JSON.stringify(years)}`);
else pass('the year is marked as the household\'s');

// 2. One row per holiday. A holiday that slid off a weekend is listed on the
//    day it is observed and nowhere else.
const dupes = psql(`select coalesce(string_agg(base, ', '), '') from (
  select regexp_replace(name, ' \\(observed\\)$', '') as base
  from holidays where household_id = '${HID}'
  group by 1 having count(*) > 1) d;`);
if (dupes) fail('a holiday is listed on more than one date: ' + dupes);
else pass('no holiday appears twice');

// 3. It comes back from the database, not from this device.
await page.evaluate(() => { try { localStorage.clear(); } catch (e) {} });
await page.goto(BASE + '#/you/holidays', { waitUntil: 'load' });
await page.waitForTimeout(2500);
await page.locator('#sec-holidays').waitFor({ state: 'visible', timeout: 20000 });
const shown = await page.locator('#sec-holidays').innerText();
if (!/Sync SQL Shutdown/.test(shown)) fail('the holiday did not come back from the database after local storage was cleared');
else pass('reloaded from the database with local storage cleared');
if ((shown.match(/Boxing Day/g) || []).length > 1) fail('Boxing Day is listed more than once in the UI');

// ── Receipts: a manifest on load, each image fetched once, none in localStorage
// Every load used to carry every receipt image inline, and the client kept
// them all in localStorage. Now load_household(false) lists key and SHA-256,
// the app fetches what it lacks with get_receipt, and keeps images in
// IndexedDB. This goes through the real SQL for all of it.
{
  const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const entryId = psql(`select id from entries where household_id = '${HID}' and description = 'SQL Recurring Entry';`);
  const occ = psql(`select to_char(start_date, 'FMMM') from entries where household_id = '${HID}' and id = '${entryId}';`);
  const day = psql(`select extract(day from start_date)::int from entries where household_id = '${HID}' and id = '${entryId}';`);
  const occId = `${entryId}-${year}-${Number(occ) - 1}-${day}`;
  psql(`insert into entry_overrides (household_id, year, occurrence_id, notes) values ('${HID}', ${year}, '${occId}', 'has a receipt')
        on conflict (household_id, year, occurrence_id) do update set notes = excluded.notes;`);
  psql(`select put_receipt('override:${year}:${occId}', 'image/png', '${PNG}');`, UID);
  rpcLog.length = 0;
  // A real reload — a goto that only changes the hash would not load again.
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(3500);
  const heldImage = () => page.evaluate((k) => new Promise((res) => {
    const r = indexedDB.open('cf-receipts');
    r.onsuccess = () => { const g = r.result.transaction('receipts').objectStore('receipts').get(k); g.onsuccess = () => res(!!(g.result && g.result.dataUrl)); g.onerror = () => res(false); };
    r.onerror = () => res(false);
  }), `override:${year}:${occId}`);
  const fetched = rpcLog.filter((n) => n === 'get_receipt').length;
  if (fetched !== 1) fail(`expected the receipt to be fetched once, it was fetched ${fetched} time(s)`);
  else pass('the receipt listed in the manifest was fetched once');
  if (!(await heldImage())) fail('the fetched receipt is not in the device store');
  else pass('it is kept on the device');
  const ls = await page.evaluate(() => localStorage.getItem('cf_overrides') || '');
  if (/data:image/.test(ls)) fail('a receipt image is in localStorage');
  else pass('localStorage holds no image');
  rpcLog.length = 0;
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(3500);
  if (rpcLog.includes('get_receipt')) fail('a receipt already on the device was fetched again');
  else pass('a reload fetches nothing it already holds');
  // And a save does not delete it from the server for not having been touched.
  const still = psql(`select count(*) from receipts where household_id = '${HID}';`);
  if (still !== '1') fail('the receipt is no longer on the server: ' + still);
  else pass('the server still has it');
}

// ── Two devices saving at once ─────────────────────────────────────────────
// Another device adds an entry while this one, not having heard, adds its own.
// The whole-household check refused the second save and reloaded, throwing
// this device's entry away ("please redo your last change"). Per-field versions
// refuse it too, but the client merges the two lists and saves again: both
// entries survive, on the server and on screen, with no reload.
const otherDevice = (desc) => {
  const cat = psql(`select category from entries where household_id = '${HID}' limit 1;`) || 'Housing';
  const row = { id: 'other-' + desc.replace(/\W+/g, '-').toLowerCase(), desc, type: 'expense', amount: 1234, category: cat, startDate: `${year}-03-03`, repeats: false };
  psql(`select save_household_fields(jsonb_build_object(
          'entries', (load_household(false)->'data'->'entries') || $cfj$[${JSON.stringify(row)}]$cfj$::jsonb,
          'schemaVersion', load_household(false)->'data'->'schemaVersion'),
        load_household(false)->'versions')::text;`, UID);
};
await page.goto(BASE + '#/budget/entries', { waitUntil: 'load' });
await page.waitForTimeout(2500);
otherDevice('Other Device Entry');
rpcLog.length = 0;
await page.getByRole('button', { name: '+ Add Entry' }).first().click();
await page.getByPlaceholder('e.g. Mortgage payment').waitFor();
await page.getByPlaceholder('e.g. Mortgage payment').fill('Local Concurrent Entry');
await page.getByPlaceholder('0.00').first().fill('12.00');
await pickCategory(page);
await page.getByRole('button', { name: 'Save Entry' }).scrollIntoViewIfNeeded();
await page.getByRole('button', { name: 'Save Entry' }).click();
await page.waitForTimeout(7000);
const both = psql(`select string_agg(description, ',' order by description) from entries where household_id = '${HID}' and description in ('Other Device Entry', 'Local Concurrent Entry');`);
if (both !== 'Local Concurrent Entry,Other Device Entry') fail('after two devices each added an entry the server has: ' + JSON.stringify(both));
else pass('both devices\' entries are on the server');
if (rpcLog.filter((n) => n === 'save_household_fields').length < 2) fail('the refused save was not merged and sent again: ' + rpcLog.join(','));
else pass('the refused save was merged and sent again');
if (await page.getByText('Other Device Entry').count() === 0) fail('the other device\'s entry is not on screen without a reload');
else pass('the other device\'s entry is on screen, no reload');
if (await page.getByText('You both changed the same thing').count() > 0) fail('two different entries were treated as a clash');

// ── Realtime ───────────────────────────────────────────────────────────────
// A save elsewhere stamps household_field_versions; Supabase sends the change
// to every subscriber. Delivered by hand here (a plain Postgres has no
// Realtime), it should bring the other device's entry in within seconds.
otherDevice('Realtime Entry');
await page.evaluate(() => (window.__rt || []).forEach((h) => h({ new: { field: 'entries', version: new Date().toISOString() } })));
await page.waitForTimeout(3500);
if (await page.getByText('Realtime Entry').count() === 0) fail('a change announced over Realtime did not appear without a reload');
else pass('a change announced over Realtime appears without a reload');

if (pageErrors.length) fail('page errors: ' + pageErrors[0]);

// Clean up after ourselves — the household cascade takes the rows with it.
psql(`delete from households where id = '${HID}'; delete from auth.users where id = '${UID}';`);
await browser.close();
server.close();
console.log(process.exitCode ? '\nsync-sql: FAILED' : '\nsync-sql: all checks passed');
