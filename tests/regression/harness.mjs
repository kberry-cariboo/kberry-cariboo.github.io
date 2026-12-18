// The regression suite's harness: the server, the browser, the fixture
// household, and test() with its sharding and name filter. Every file in
// tests/regression/ imports what it needs from here; tests/regression.mjs
// runs those files in order and prints the report.
import { createServer } from 'http';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { execSync } from 'child_process';
import { createHash } from 'crypto';

async function loadPlaywright() {
  const candidates = [process.env.PLAYWRIGHT_LIB, 'playwright'];
  try { candidates.push(join(execSync('npm root -g').toString().trim(), 'playwright', 'index.mjs')); } catch {}
  for (const c of candidates.filter(Boolean)) {
    try { return await import(c); } catch {}
  }
  throw new Error('playwright not found — npm i -D playwright, or set PLAYWRIGHT_LIB');
}
const { chromium } = await loadPlaywright();

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
// CF_SHARD=k/n runs every n-th test starting at the k-th, so n copies of this
// file can run side by side (scripts/test.mjs and CI do). Each shard gets its
// own pair of ports: the app server, and one below it for a fake API.
const SHARD = (() => {
  const m = /^(\d+)\/(\d+)$/.exec(process.env.CF_SHARD || '');
  if (!m) return null;
  const k = +m[1], n = +m[2];
  if (!(n >= 1 && k >= 1 && k <= n)) throw new Error('CF_SHARD must look like 2/4, got ' + process.env.CF_SHARD);
  return { k, n };
})();
const PORT = SHARD ? 8760 + 2 * SHARD.k : 8749;
// The service-worker test needs to watch what actually leaves the server and to
// stand in a second build, so the server keeps a log and an override table.
const requestLog = [];
const serverOverride = new Map();
const server = createServer((req, res) => {
  try {
    const path = req.url.split('?')[0].split('#')[0];
    requestLog.push(path);
    const file = path === '/' || path === '/index.html' ? 'index.html' : path.slice(1);
    const body = serverOverride.has(path) ? Buffer.from(serverOverride.get(path)) : readFileSync(join(ROOT, file));
    const type = file.endsWith('.html') ? 'text/html' : file.endsWith('.js') ? 'text/javascript' : file.endsWith('.json') ? 'application/json' : file.endsWith('.woff2') ? 'font/woff2' : 'application/octet-stream';
    res.writeHead(200, { 'content-type': type }); res.end(body);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));

const BASE = 'http://127.0.0.1:' + PORT + '/index.html';

// The fictional household lives in its own module now — tests/layout-sweep.mjs
// drives the same one, and two copies of it would have drifted. mkStub returns
// the script injected before every page load; several tests below rewrite
// substrings of that script to add data the shared household doesn't carry.
// `entries` is the household's own list, read by the alerts test to check that
// an episode names the entries that take the balance under rather than all of
// the ones that fall inside the dip.
import { FIXTURE_YEAR, entries, mkStub, spansYearEnd } from '../household-fixture.mjs';
import { COVERAGE_DIR, startPageCoverage, stopPageCoverage, writeCoverage } from '../browser-coverage.mjs';

const exe = process.env.CHROMIUM_PATH || (readFileSync ? '/opt/pw-browsers/chromium' : null);
let browser;
try { browser = await chromium.launch({ executablePath: exe }); } catch { browser = await chromium.launch(); }
// Every page starts on FAKE_TODAY (below), whoever opens it: ctxPage and the
// tests that build their own context alike. A test that needs another day
// calls page.clock.setFixedTime itself, which simply overrides this. The fake
// clock also fakes `performance`, so a test that reads navigation timing opens
// its context with newContextRealClock.
const newContextRealClock = browser.newContext.bind(browser);
{
  const newContext = newContextRealClock;
  browser.newContext = async (...args) => {
    const ctx = await newContext(...args);
    await ctx.clock.setFixedTime(FAKE_TODAY);
    return ctx;
  };
}
const results = [];
let pageErrors = [];

// The fixture is a 2026 household, so "today" walks across it and eventually
// off the end of it. Twice now a test has gone red overnight on behaviour that
// was still correct — a payday marker that is not drawn on past occurrences, an
// alert card naming the crossing date it actually computed. Both were found by
// CI rather than here.
//
// CF_FAKE_TODAY pins every page's Date to a date you choose, so the suite can
// be walked forward and asked what breaks before the calendar does it for us:
//
//   CF_FAKE_TODAY=2026-12-20 node tests/regression.mjs
//
// A test that pins its own clock (see the alerts episode test) overrides this,
// which is the point: it is asserting fixed strings about a fixed day, so it is
// not date-dependent and has nothing to contribute to the sweep.
//
// Without CF_FAKE_TODAY the suite no longer reads the machine's clock at all:
// it pins a fixed day inside the fixture year, the same one the layout,
// focus-ring and settings sweeps use. Reading the real date is what made the
// suite fail every January (the fixture year had passed) and made individual
// tests pass in some months and fail in others.
const FAKE_TODAY = process.env.CF_FAKE_TODAY
  ? new Date(process.env.CF_FAKE_TODAY.includes('T')
      ? process.env.CF_FAKE_TODAY
      : process.env.CF_FAKE_TODAY + 'T12:00:00')
  : new Date(`${FIXTURE_YEAR}-09-03T12:00:00`);
if (FAKE_TODAY && isNaN(FAKE_TODAY)) throw new Error('CF_FAKE_TODAY is not a date: ' + process.env.CF_FAKE_TODAY);
if (process.env.CF_FAKE_TODAY) console.log('CF_FAKE_TODAY: every page thinks today is ' + FAKE_TODAY.toDateString() + '\n');

// A household has one budget year, and every screen this suite drives reads
// from it. Once "today" leaves that year there is nothing left to project,
// list or draw, and the suite reports nine failures that all reduce to "there
// is no data" — an empty forecast, no ledger rows, no second curve. Read from
// the failures alone that looks like nine regressions on a morning nobody
// pushed anything, which is a bad hour to spend. Say it once, up front, and
// name the line to change.
{
  const today = FAKE_TODAY;
  if (today.getFullYear() !== FIXTURE_YEAR) {
    console.error(`\nThe fixture household is a ${FIXTURE_YEAR} one, and CF_FAKE_TODAY is `
      + `${today.toDateString()}. Nothing this suite drives has data in it.\n\n`
      + `Pick a CF_FAKE_TODAY inside ${FIXTURE_YEAR}, or leave it unset for the pinned default.\n`
      + `Tests that carry their own fixture and pin their own clock (the payday\n`
      + `and statutory-holiday ones, which depend on which weekday a date falls\n`
      + `on) are deliberately not tied to it and do not move.\n`);
    process.exit(1);
  }
}
// A test that derives a date of its own has to derive it from the same day the
// page believes in, or the sweep reports a mismatch it created itself. The
// ones here all pin their own clock and compute from that; anything new that
// wants to follow the sweep instead should read FAKE_TODAY, not new Date().

// `stub` rewrites the fixture script before it is injected — for the handful of
// tests that need data the shared fixture doesn't carry (a mid-horizon expense
// big enough to dip the forecast, a few savings goals). Everything else takes
// the fixture as it is.
// `viewport` overrides the phone/desktop default, for the handful of tests that
// have to be run at a width neither of them is — a touch device wider than a
// phone, where a one-line control no longer wraps its way over the 44px floor.
async function ctxPage({ touch = false, dark = false, loggedIn = true, stub = (x) => x, viewport = null } = {}) {
  const ctx = await browser.newContext({
    viewport: viewport || (touch ? { width: 393, height: 852 } : { width: 1440, height: 900 }),
    hasTouch: touch, isMobile: touch, colorScheme: dark ? 'dark' : 'light',
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  lastPage = page;
  if (COVERAGE_DIR) {
    await startPageCoverage(page);
    const close = ctx.close.bind(ctx);
    ctx.close = async (...a) => { await stopPageCoverage(page); return close(...a); };
  }
  // setFixedTime rather than install(): it pins Date and leaves the page's own
  // timers running, so nothing that waits on a debounce or a transition hangs.
  await page.clock.setFixedTime(FAKE_TODAY);
  await page.addInitScript(stub(mkStub(dark, loggedIn)));
  await page.addInitScript(`try{localStorage.setItem('cf_darkMode', ${JSON.stringify(JSON.stringify(dark))})}catch(e){}`);
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 200) + '  [' + (page.url().split('#')[1] || page.url()) + ']'));
  return { ctx, page };
}

let lastPage = null;
// Tests are named, not numbered: a failing line has to say what broke without
// anyone having to open this file to decode it, and the same goes for the
// screenshot a failure leaves behind — hence the slug rather than the old
// first-word (i.e. the test code) filename.
const slug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 70);
// One argument narrows the run to the tests whose name contains it, so a
// one-line fix does not cost a full 160-test pass. No argument runs everything,
// which is what CI does.
const ONLY = process.argv[2] || '';
// A shard is handed whole units: a lone test, or a block of tests that drive
// one page in turn (sharedUnit … endShared), which only make sense in order.
let unitIndex = 0;
let inShared = false;
const mine = () => { const i = unitIndex++; return !SHARD || i % SHARD.n === SHARD.k - 1; };
function sharedUnit() { inShared = mine(); return inShared; }
function endShared() { inShared = false; }
async function test(name, fn) {
  if (!inShared && !mine()) return;
  if (ONLY && !ONLY.toLowerCase().split('|').some((o) => name.toLowerCase().includes(o.trim()))) return;
  const errBefore = pageErrors.length;
  try {
    await fn();
    const newErrs = pageErrors.slice(errBefore);
    if (newErrs.length) results.push({ name, ok: false, detail: 'JS error: ' + newErrs[0] });
    else results.push({ name, ok: true });
  } catch (e) {
    results.push({ name, ok: false, detail: String(e.message || e).split('\n')[0].slice(0, 160) });
    try { if (lastPage) await lastPage.screenshot({ path: join(ROOT, 'tests', 'fail-' + slug(name) + '.png') }); } catch {}
  }
}

const V = { timeout: 6000 };

// Sections reassign the page a failure screenshot is taken from.
export function setLastPage(p) { lastPage = p; }
export { loadPlaywright, chromium, ROOT, SHARD, PORT, requestLog, serverOverride, server, BASE, FIXTURE_YEAR, entries, mkStub, spansYearEnd, COVERAGE_DIR, startPageCoverage, stopPageCoverage, writeCoverage, exe, browser, newContextRealClock, results, pageErrors, FAKE_TODAY, ctxPage, slug, ONLY, unitIndex, inShared, mine, sharedUnit, endShared, test, V };
