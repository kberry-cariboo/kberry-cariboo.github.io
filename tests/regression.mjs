// CashFlow Budget — full UI regression suite.
//
// Usage:  node tests/regression.mjs
// Needs:  Playwright (with a chromium) resolvable from PLAYWRIGHT_LIB, a local
//         install, or the global npm root. Serves the repo's index.html itself.
//         Run `node build.js` first so index.html matches src/.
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

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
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
import { FIXTURE_YEAR, entries, mkStub, spansYearEnd } from './household-fixture.mjs';
import { COVERAGE_DIR, startPageCoverage, stopPageCoverage, writeCoverage } from './browser-coverage.mjs';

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

// ── The app's own in-page self-tests ─────────────────────────────────────────────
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

// The month is a header now (‹ September 2026 ›) and the twelve months are a
// grid under its label. Opens the grid if it is closed, then picks `mon`
// ("Jan".."Dec"), and waits for the header to say it.
const MONTH_LONG = { Jan: 'January', Feb: 'February', Mar: 'March', Apr: 'April', May: 'May', Jun: 'June', Jul: 'July', Aug: 'August', Sep: 'September', Oct: 'October', Nov: 'November', Dec: 'December' };
const pickMonth = async (page, mon) => {
  if (await page.locator('.month-grid').count() === 0) await page.locator('.month-current').first().click();
  await page.locator('.month-grid .month-pill', { hasText: new RegExp('^' + mon + '$') }).first().click();
  await page.locator('.month-current-name', { hasText: MONTH_LONG[mon] }).first().waitFor({ timeout: 4000 });
};

await test('self-test: the app\'s own in-page check suite passes', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '?selftest', { waitUntil: 'load' });
  const status = await page.getByText(/checks passed/, V).textContent();
  const m = status.match(/(\d+)\/(\d+)/);
  if (!m || m[1] !== m[2]) throw new Error('self-test: ' + status);
  await ctx.close();
});

// ── Desktop, light theme ────────────────────────────────────────────────────────
if (sharedUnit()) { // these tests share one page: a shard runs them all or none
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  await page.waitForTimeout(1500);

  await test('dashboard: KPI tiles and charts render', async () => {
    await page.getByText('Balance today', { exact: false }).first().waitFor(V);
    // The charts are on Reports; the tests that follow in this block read them
    // there, on the same page.
    await page.goto(BASE + '#/reports', { waitUntil: 'load' });
    await page.waitForTimeout(1200);
    for (const t of ['Annual Income', 'Running Balance', 'Income vs Expenses', 'Top Expense Categories', 'Budget vs Actual']) {
      await page.getByText(t, { exact: false }).first().waitFor(V);
    }
  });

  await test('dashboard: the running-balance chart switches between area, line and bar', async () => {
    const card = page.locator('.cf-card', { hasText: 'Running Balance' }).first();
    for (const mode of ['Line', 'Bar', 'Area']) {
      await card.getByRole('button', { name: mode, exact: true }).click();
      await page.waitForTimeout(300);
      if (await card.locator('svg path, svg rect').count() === 0) throw new Error(mode + ' view has no marks');
    }
  });

  await test('dashboard: hovering the running-balance line shows a tooltip', async () => {
    const card = page.locator('.cf-card', { hasText: 'Running Balance' }).first();
    await card.getByRole('button', { name: 'Line', exact: true }).click();
    const svg = card.locator('svg').first();
    const box = await svg.boundingBox();
    await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.5);
    await page.waitForTimeout(400);
    await card.getByText('Balance', { exact: false }).first().waitFor(V); // tooltip row
  });

  await test('dashboard: the income-vs-expenses line view labels each series at its end', async () => {
    const card = page.locator('.cf-card', { hasText: 'Income vs Expenses' }).first();
    await card.getByRole('button', { name: 'Line', exact: true }).click();
    await page.waitForTimeout(300);
    await card.locator('svg text', { hasText: 'Expenses' }).first().waitFor(V);
  });

  await test('dashboard: the top-expense-categories pie renders its slices', async () => {
    const card = page.locator('.cf-card', { hasText: 'Top Expense Categories' }).first();
    await card.getByRole('button', { name: 'Pie', exact: true }).click();
    await page.waitForTimeout(400);
    if (await card.locator('svg path').count() < 3) throw new Error('pie has <3 slices');
  });

  await test('dashboard: income sources are grouped by entry description', async () => {
    const card = page.locator('.cf-card', { hasText: 'Income Sources' }).first();
    await card.getByText('Salary — Acme Corp').waitFor(V);
    await card.getByText('Freelance design').waitFor(V);
  });

  await test('dashboard: the monthly summary switches between heatmap and table', async () => {
    await page.getByRole('button', { name: 'Heatmap', exact: true }).click();
    await page.waitForTimeout(300);
    const cells = await page.locator('.cf-card table td').count();
    if (cells < 12) throw new Error('heat view has ' + cells + ' cells');
    await page.getByRole('button', { name: 'Table', exact: true }).click();
    await page.getByText('Annual Total', { exact: false }).first().waitFor(V);
  });

  await test('budget monthly: changing the month reloads the ledger', async () => {
    await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
    await page.waitForTimeout(800);
    await pickMonth(page, 'Mar');
    await page.waitForTimeout(400);
    await page.getByText('Mar 1–14', { exact: false }).waitFor(V).catch(() => page.getByText('MAR 1', { exact: false }).first().waitFor(V));
  });

  await test('budget monthly: the occurrence edit modal opens and closes', async () => {
    await pickMonth(page, 'Jul');
    await page.waitForTimeout(400);
    await page.getByText('Rent', { exact: true }).first().click();
    await page.locator('.modal-card').waitFor(V);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    if (await page.locator('.modal-card').count() > 0) {
      await page.locator('.modal-card').getByRole('button', { name: /Cancel/ }).click();
    }
  });

  await test('budget monthly: the mark-paid checkbox toggles', async () => {
    const cb = page.locator('table [role="checkbox"], table button[aria-checked]').first();
    const before = await cb.getAttribute('aria-checked');
    await cb.click();
    await page.waitForTimeout(300);
    const after = await cb.getAttribute('aria-checked');
    if (before === after) throw new Error('aria-checked did not toggle');
  });

  await test('budget vs actual: rows show spent against budget and flag overspend', async () => {
    await page.goto(BASE + '#/envelopes', { waitUntil: 'load' });
    await page.waitForTimeout(800);
    await page.getByText('Envelopes', { exact: false }).first().waitFor(V);
    await page.getByText('over', { exact: false }).first().waitFor(V);
  });

  // An envelope's question is how much is left in it. The row used to answer
  // that only when the answer was bad news — "$40 over" if you had gone past
  // the target, and nothing at all if you had not, leaving you to subtract
  // $1,240 from $1,500 in your head for every category on the page. This
  // asserts the arithmetic rather than the presence of the words: a note that
  // says "left" while showing the overage would read perfectly well and be
  // wrong by twice the number.
  // Since the row split what has gone from what is still booked, the bold
  // figure is *spent* and "+ $X scheduled" is the rest of the month's plan.
  // What can go over is the whole plan, so every note is checked against
  // spent + scheduled; "left" and "Fully spent" are only for a month with
  // nothing still scheduled, "free" and "All planned" for one with some.
  await test('envelopes: every row says what is left in it, and the figures add up', async () => {
    await page.goto(BASE + '#/envelopes', { waitUntil: 'load' });
    await page.waitForTimeout(800);
    await page.getByText('Envelopes', { exact: false }).first().waitFor(V);
    const report = await page.evaluate(() => {
      const cents = (t) => {
        const m = String(t).replace(/[^0-9.]/g, '');
        return m ? Math.round(parseFloat(m) * 100) : null;
      };
      const bad = [];
      let left = 0, over = 0, withTarget = 0;
      const checkNote = (who, spent, scheduled, target, o, l) => {
        const plan = spent + scheduled;
        if (!o === !l) { bad.push(`${who}: ${o ? 'both' : 'neither'} an over note and a left note`); return null; }
        if (l) {
          const t = l.textContent.trim();
          if (/Fully spent|All planned/.test(t)) {
            if (plan !== target) bad.push(`${who}: says "${t}" at ${plan} of ${target}`);
            if (/Fully spent/.test(t) && scheduled) bad.push(`${who}: "Fully spent" with ${scheduled} still scheduled`);
            return 'left';
          }
          if (plan === target) bad.push(`${who}: "${t}" on an exactly-planned envelope`);
          if (scheduled && !/free/.test(t)) bad.push(`${who}: "${t}" — room in a month with bills still to come is free (unplanned), not left`);
          if (!scheduled && !/left/.test(t)) bad.push(`${who}: "${t}" — a month with nothing scheduled has money left`);
          const said = cents(t);
          if (Math.abs(said - (target - plan)) > 1) bad.push(`${who}: says ${said}, target ${target} - planned ${plan} = ${target - plan}`);
          if (/[-\u2212]/.test(t)) bad.push(`${who}: "${t}" — a negative amount left`);
          return 'left';
        }
        const said = cents(o.textContent);
        if (Math.abs(said - (plan - target)) > 1) bad.push(`${who}: says ${said} over, planned ${plan} - target ${target} = ${plan - target}`);
        return 'over';
      };
      for (const row of document.querySelectorAll('.bva-row')) {
        const chip = (row.querySelector('.cat-chip') || {}).textContent || '?';
        const spent = cents((row.querySelector('.bva-actual-amt') || {}).textContent);
        const sch = row.querySelector('.bva-scheduled-note');
        const scheduled = sch ? cents(sch.textContent) : 0;
        const targetEl = row.querySelector('.bva-target');
        if (!targetEl) continue;                    // no target set: "Set a target"
        withTarget++;
        const r = checkNote(chip, spent, scheduled, cents(targetEl.textContent), row.querySelector('.over-note'), row.querySelector('.left-note'));
        if (r === 'left') left++;
        if (r === 'over') over++;
      }
      const totals = document.querySelector('.bva-totals-row');
      let totalNote = null;
      if (totals) {
        const amts = [...totals.querySelectorAll('.cf-text-mono-13')].map((e) => cents(e.textContent));
        const sch = totals.querySelector('.bva-scheduled-note');
        const note = totals.querySelector('.total-over-note');
        if (!note) bad.push('the totals row says neither what is over nor what is left');
        else if (amts.length >= 2) {
          totalNote = note.textContent.trim();
          const isOver = /over/.test(totalNote);
          checkNote('total', amts[0], sch ? cents(sch.textContent) : 0, amts[1], isOver ? note : null, isOver ? null : note);
        }
      }
      return { bad, left, over, withTarget, totalNote };
    });
    if (report.bad.length) throw new Error(report.bad.join('; '));
    // Without an under-budget row on the page this test would pass by never
    // looking at the thing it was written for.
    if (report.left === 0) {
      throw new Error(`no envelope is under its target, so "left" was never checked `
        + `(${report.withTarget} rows with a target, ${report.over} over)`);
    }
    if (report.over === 0) throw new Error('no envelope is over its target, so "over" was never checked');
    if (!report.totalNote) throw new Error('the totals row carried no over/left note to check');
  });

  // Today's category widget grew this first and Envelopes had the same gap one
  // scope down. The scope is the whole risk: the sheet and the row read the
  // same `flow`, and a sheet that answered for the year would look entirely
  // correct beside a row that means one month — $19,800 of Housing under a row
  // saying $1,650, with every line in it true.
  // Review §2.4. Moving money is two writes that must stay one: a target
  // lowered without the other raised loses money from the month's plan.
  await test('envelopes: moving money keeps the month total and undoes cleanly', async () => {
    await page.goto(BASE + '#/envelopes', { waitUntil: 'load' });
    await page.locator('.bva-row').first().waitFor(V);
    const nudge = page.getByRole('button', { name: 'Remind me later' });
    if (await nudge.count() > 0) await nudge.click().catch(() => {});
    const cents = (t) => Math.round(parseFloat(String(t).replace(/[^0-9.]/g, '')) * 100);
    const targetOf = async (cat) => cents(await page.locator('.bva-row', { hasText: cat }).first().locator('.bva-target').innerText());
    const total = async () => cents(await page.locator('.bva-totals-row .cf-text-mono-13').nth(1).innerText());
    const [food0, pers0, tot0] = [await targetOf('Food'), await targetOf('Personal'), await total()];
    await page.locator('.bva-body>.context-menu-cursor', { hasText: 'Food' }).first().locator('.row-menu-btn').click();
    await page.getByRole('menuitem', { name: /Move money/ }).click();
    const dlg = page.getByRole('dialog', { name: 'Move money between envelopes' });
    await dlg.waitFor(V);
    // More than the envelope holds is refused, with a reason, and writes nothing.
    await dlg.locator('#mm-to').selectOption('Personal');
    await dlg.locator('#mm-amt').fill(String(food0 / 100 + 1));
    await dlg.getByRole('button', { name: 'Move', exact: true }).click();
    await dlg.getByRole('alert').waitFor(V);
    await dlg.locator('#mm-amt').fill('40');
    await dlg.getByRole('button', { name: 'Move', exact: true }).click();
    await dlg.waitFor({ state: 'detached', timeout: 3000 });
    const [food1, pers1, tot1] = [await targetOf('Food'), await targetOf('Personal'), await total()];
    if (food1 !== food0 - 4000 || pers1 !== pers0 + 4000) throw new Error(`Food ${food0}→${food1}, Personal ${pers0}→${pers1}`);
    if (tot1 !== tot0) throw new Error(`the month total moved: ${tot0} → ${tot1}`);
    await page.getByRole('button', { name: /Undo/i }).first().click();
    await page.waitForTimeout(300);
    if (await targetOf('Food') !== food0 || await targetOf('Personal') !== pers0) throw new Error('undo did not put both targets back');
  });

  await test('envelopes: a row opens onto the payments behind it, for that month only', async () => {
    await page.goto(BASE + '#/envelopes', { waitUntil: 'load' });
    await page.waitForTimeout(900);
    const nudge = page.getByRole('button', { name: 'Remind me later' });
    if (await nudge.count() > 0) await nudge.click().catch(() => {});
    await page.waitForTimeout(250);

    const cents = (t) => {
      const m = String(t).replace(/[^0-9.]/g, '');
      return m ? Math.round(parseFloat(m) * 100) : 0;
    };
    const row = page.locator('.bva-body>.context-menu-cursor').first();
    const rowCat = (await row.locator('.cat-chip').innerText()).trim();
    const rowActual = cents(await row.locator('.bva-actual-amt').innerText());
    // Where a press actually lands, across the row. The bar matters most: it
    // is the part that looks most like the thing you would press, and it is a
    // sibling of the row that paints above the trigger — the chip and the
    // amounts are inside a row that has to let the press through. Hit-tested
    // rather than clicked, because the parts that pass the press through are
    // by definition not clickable themselves.
    const landings = await page.evaluate(() => {
      const w = document.querySelector('.bva-body>.context-menu-cursor');
      const r = w.getBoundingClientRect();
      const land = (x, y) => {
        const el = document.elementFromPoint(x, y);
        if (!el) return 'nothing';
        return el.closest('.bva-row-open') ? 'opens'
          : el.closest('.row-menu-btn') ? 'kebab' : 'dead';
      };
      // Each part is probed at the centre of its own box, not at a fraction
      // of the row's. A guessed fraction found the gap above the bar rather
      // than the bar, and passed while the bar was swallowing every press.
      const mid = (sel) => {
        const e = w.querySelector(sel);
        if (!e) return null;
        const b = e.getBoundingClientRect();
        return [b.left + b.width / 2, b.top + b.height / 2];
      };
      const probe = (sel) => { const m = mid(sel); return m ? land(m[0], m[1]) : 'missing'; };
      return { chip: probe('.cat-chip'), bar: probe('.bva-progress-track'),
               amounts: probe('.bva-actual-amt'), kebab: probe('.row-menu-btn') };
    });
    for (const part of ['chip', 'bar', 'amounts']) {
      if (landings[part] !== 'opens') {
        throw new Error(`a press on the ${part} lands on "${landings[part]}", not the row trigger`);
      }
    }
    if (landings.kebab !== 'kebab') {
      throw new Error(`a press on the kebab lands on "${landings.kebab}"`);
    }

    await row.locator('.bva-row-open').click();
    await page.locator('.catd-card').waitFor(V);

    const sheet = await page.evaluate(() => {
      const c = (t) => { const m = String(t).replace(/[^0-9.]/g, ''); return m ? Math.round(parseFloat(m) * 100) : 0; };
      const card = document.querySelector('.catd-card');
      const rows = [...card.querySelectorAll('.catd-row-head')]
        .map((r) => ({ desc: r.querySelector('.catd-desc').textContent.trim(),
                       amt: c(r.querySelector('.catd-amt').textContent) }));
      return {
        title: card.querySelector('.modal-title-lg').textContent.trim(),
        sub: card.querySelector('.catd-summary-sub').textContent.trim(),
        total: c(card.querySelector('.catd-summary-amt').textContent),
        rows,
      };
    });

    if (sheet.title !== rowCat) {
      throw new Error(`pressed ${rowCat} and got a sheet for ${sheet.title}`);
    }
    if (sheet.total !== rowActual) {
      throw new Error(`the sheet says ${sheet.total} and the row it opened from says ${rowActual}`
        + ` — the breakdown is not scoped to the month the row means`);
    }
    const sum = sheet.rows.reduce((s2, r) => s2 + r.amt, 0);
    if (sum !== sheet.total) {
      throw new Error(`the lines add to ${sum} and the total says ${sheet.total}: `
        + sheet.rows.map((r) => `${r.desc} ${r.amt}`).join(', '));
    }
    if (!sheet.rows.length) throw new Error('the sheet opened with no lines in it');
    // "in Sep 2026", not "in 2026". A sheet that names the year is the failure
    // above wearing the right number by luck.
    if (!/ in [A-Z][a-z]{2} \d{4}$/.test(sheet.sub)) {
      throw new Error(`the sheet does not say which month it is answering for: "${sheet.sub}"`);
    }

    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    if (await page.locator('.catd-card').count() !== 0) throw new Error('Escape did not close the breakdown');

    // The kebab keeps its own job: it sits above the trigger, not under it.
    await row.locator('.row-menu-btn').click();
    await page.waitForTimeout(300);
    if (await page.locator('.catd-card').count() !== 0) {
      throw new Error('the kebab opened the breakdown instead of the row menu');
    }
    await page.getByText('Show the expenses', { exact: false }).first().waitFor(V);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);

    // The same row on a phone, which is a different layout and not a smaller
    // one: >=1000px makes the wrapper a grid and the kebab one of its items,
    // where it paints above the overlay on its own. On a phone the row is an
    // ordinary flex box and the kebab needs to be told. Probing only the wide
    // layout passed with that rule deleted.
    const { ctx: pctx, page: phone } = await ctxPage({ touch: true });
    try {
      await phone.goto(BASE + '#/envelopes', { waitUntil: 'load' });
      await phone.waitForTimeout(900);
      const pn = phone.getByRole('button', { name: 'Remind me later' });
      if (await pn.count() > 0) await pn.click().catch(() => {});
      await phone.waitForTimeout(250);
      const small = await phone.evaluate(() => {
        const w = document.querySelector('.bva-body>.context-menu-cursor');
        if (!w) return { err: 'no envelope rows on the phone layout' };
        const land = (sel) => {
          const e = w.querySelector(sel);
          if (!e) return 'missing';
          const b = e.getBoundingClientRect();
          const el = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
          if (!el) return 'nothing';
          return el.closest('.bva-row-open') ? 'opens'
            : el.closest('.row-menu-btn') ? 'kebab' : 'dead';
        };
        // A row is a tap target now; 44px is the floor and these rows were 34.
        const short = [...document.querySelectorAll('.bva-row-open')]
          .filter((b) => b.getBoundingClientRect().height < 44)
          .map((b) => Math.round(b.getBoundingClientRect().height) + 'px');
        return { chip: land('.cat-chip'), kebab: land('.row-menu-btn'), short };
      });
      if (small.err) throw new Error(small.err);
      if (small.chip !== 'opens') throw new Error(`on a phone, a press on the chip lands on "${small.chip}"`);
      if (small.kebab !== 'kebab') throw new Error(`on a phone, the overlay covers the kebab (press lands on "${small.kebab}")`);
      if (small.short.length) {
        throw new Error(`${small.short.length} envelope rows are under the 44px tap floor: ${small.short.join(', ')}`);
      }
    } finally { await pctx.close(); }
  });

  await test('budget forecast: the horizon toggle switches between 30 and 90 days', async () => {
    await page.goto(BASE + '#/flow/curve', { waitUntil: 'load' });
    await page.waitForTimeout(800);
    await page.getByRole('button', { name: '30 days' }).click();
    await page.waitForTimeout(300);
    await page.getByText('30-Day Forecast', { exact: false }).waitFor(V);
    await page.getByRole('button', { name: '90 days' }).click();
    await page.getByText('90-Day Forecast', { exact: false }).waitFor(V);
  });

  await test('entries: adding an entry from the desktop form saves it and lists it', async () => {
    await page.goto(BASE + '#/flow/entries', { waitUntil: 'load' });
    await page.waitForTimeout(800);
    await page.getByRole('button', { name: '+ Add Entry' }).first().click();
    await page.getByPlaceholder('e.g. Rent').waitFor(V);
    await page.getByPlaceholder('e.g. Rent').fill('QA Regression Entry');
    await page.getByPlaceholder('0.00').first().fill('123.45');
    await pickCategory(page, 'Housing');
    const nudge = page.getByRole('button', { name: 'Remind me later' });
    if (await nudge.count() > 0) await nudge.click().catch(() => {});
    await page.getByRole('button', { name: 'Save Entry' }).scrollIntoViewIfNeeded();
    await page.getByRole('button', { name: 'Save Entry' }).click();
    await page.waitForTimeout(600);
    if (await page.getByRole('button', { name: 'Save Entry' }).count() > 0) throw new Error('form did not close (validation?)');
    await page.getByText('QA Regression Entry').first().waitFor(V);
    await page.getByText('\u2212$123.45', { exact: false }).first().waitFor(V);
  });

  await test('entries: the search box filters the rows', async () => {
    await page.locator('#global-search').fill('Rent');
    await page.waitForTimeout(400);
    await page.getByText('Rent', { exact: true }).first().waitFor(V);
    if (await page.getByText('Groceries', { exact: true }).count() > 0) throw new Error('search did not filter');
    await page.locator('#global-search').fill('');
  });

  await test('plan goals: the add-goal modal opens and closes', async () => {
    await page.goto(BASE + '#/plan/goals', { waitUntil: 'load' });
    await page.waitForTimeout(800);
    await page.getByRole('button', { name: '+ Add Goal' }).click();
    await page.locator('.modal-card').first().waitFor(V);
    await page.getByRole('button', { name: 'Cancel' }).first().click();
    await page.waitForTimeout(400);
    if (await page.locator('.modal-overlay').count() > 0) throw new Error('goal modal did not close');
  });

  await test('settings: adding a category lists it', async () => {
    await page.goto(BASE + '#/you/categories', { waitUntil: 'load' });
    await page.waitForTimeout(800);
    await page.getByPlaceholder('New category name').fill('QA Category');
    await page.getByRole('button', { name: '+ Add', exact: true }).first().click();
    await page.waitForTimeout(400);
    await page.getByText('QA Category', { exact: false }).first().waitFor(V);
  });

  await test('settings: the dark-mode toggle flips the theme live', async () => {
    await page.goto(BASE + '#/you/appearance', { waitUntil: 'load' });
    await page.waitForTimeout(800);
    const before = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg').trim());
    await page.getByRole('switch', { name: 'Dark Mode' }).click();
    await page.waitForTimeout(500);
    const after = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg').trim());
    if (before === after) throw new Error('--bg unchanged: ' + before);
    await page.getByRole('switch', { name: 'Dark Mode' }).click(); // restore
  });

  await test('ai insights: the tab renders without an API key configured', async () => {
    await page.goto(BASE + '#/plan/insights', { waitUntil: 'load' });
    await page.waitForTimeout(800);
    await page.getByText('AI Financial Assessment', { exact: false }).waitFor(V);
  });

  await test('budget monthly: skipping an occurrence hides it and restoring brings it back', async () => {
    await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
    await page.waitForTimeout(400);
    await pickMonth(page, 'Jul');
    await page.waitForTimeout(400);
    await page.getByText('Rent', { exact: true }).first().click();
    await page.locator('.modal-card').waitFor(V);
    await page.getByRole('button', { name: /Skip this date/ }).click();
    await page.waitForTimeout(300);
    if (await page.getByText('Rent', { exact: true }).count() > 0) {
      throw new Error('skipped occurrence still visible in the grid');
    }
    await page.getByText('skipped in Jul', { exact: false }).waitFor(V);
    await page.getByRole('button', { name: /Restore/ }).click();
    await page.waitForTimeout(300);
    await page.getByText('Rent', { exact: true }).first().waitFor(V);
  });

  await test('entries: CSV import uploads, auto-maps columns, previews and adds the rows', async () => {
    await page.goto(BASE + '#/flow/entries', { waitUntil: 'load' });
    await page.waitForTimeout(400);
    await page.getByRole('button', { name: 'Import CSV' }).click();
    await page.locator('.modal-card').waitFor(V);
    const csv = 'Date,Description,Amount\n2026-07-09,CSV Coffee Shop,-4.53\n2026-07-10,CSV Paycheck,1000.01\n';
    await page.locator('input[type=file]').setInputFiles({
      name: 'transactions.csv', mimeType: 'text/csv', buffer: Buffer.from(csv)
    });
    await page.getByText('2 rows. Confirm which columns', { exact: false }).waitFor(V);
    const previewBtn = page.getByRole('button', { name: /Preview/ });
    if (await previewBtn.isDisabled()) throw new Error('columns were not auto-mapped from the CSV header row');
    await previewBtn.click();
    await page.getByText('2 of 2 rows will be imported', { exact: false }).waitFor(V);
    await page.getByText('CSV Coffee Shop', { exact: false }).waitFor(V);
    await page.getByText('CSV Paycheck', { exact: false }).waitFor(V);
    await page.getByRole('button', { name: /Import 2 entries/ }).click();
    await page.waitForTimeout(400);
    await page.locator('.modal-overlay').count().then((n) => {
      if (n > 0) throw new Error('import modal did not close after importing');
    });
    await page.locator('#global-search').fill('CSV Coffee Shop');
    await page.waitForTimeout(300);
    await page.getByText('CSV Coffee Shop', { exact: false }).first().waitFor(V);
  });

  await test('entries: a transfer nets into the balance and stays out of income totals', async () => {
    await page.goto(BASE + '#/reports', { waitUntil: 'load' });
    await page.waitForTimeout(800);
    const incomeBefore = await page.locator('.kpi-tile', { hasText: 'Annual Income' }).locator('.kpi-spark-value').innerText();

    await page.goto(BASE + '#/flow/entries', { waitUntil: 'load' });
    await page.waitForTimeout(800);
    await page.locator('#global-search').fill('');
    await page.getByRole('button', { name: '+ Add Entry' }).first().click();
    await page.getByPlaceholder('e.g. Rent').waitFor(V);
    await page.getByPlaceholder('e.g. Rent').fill('QA Transfer In');
    await page.getByRole('radio', { name: 'Transfer', exact: true }).click();
    await page.getByLabel('Transfer direction').selectOption({ value: 'in' });
    await page.getByPlaceholder('0.00').first().fill('50.00');
    await pickCategory(page, 'Housing');
    const nudge = page.getByRole('button', { name: 'Remind me later' });
    if (await nudge.count() > 0) await nudge.click().catch(() => {});
    await page.getByRole('button', { name: 'Save Entry' }).scrollIntoViewIfNeeded();
    await page.getByRole('button', { name: 'Save Entry' }).click();
    await page.waitForTimeout(600);
    if (await page.getByRole('button', { name: 'Save Entry' }).count() > 0) throw new Error('form did not close (validation?)');

    // Show every row before looking for it: by this point in the run the
    // earlier tests have pushed the entry count past the 20-row page size, and
    // a row dated today sorts onto page 2 where waitFor never sees it. (The
    // global search box isn't the way to find it — typing in it deliberately
    // jumps to Budget → Monthly, which is a different table with different
    // columns.)
    await page.getByLabel('Rows per page').first().selectOption('all');
    await page.waitForTimeout(400);
    await page.getByText('QA Transfer In').first().waitFor(V);
    const row = page.locator('tr', { hasText: 'QA Transfer In' }).first();
    const rowText = await row.innerText();
    if (!rowText.includes('+$50.00')) throw new Error('transfer-in row did not show +$50.00: ' + rowText);

    await page.goto(BASE + '#/reports', { waitUntil: 'load' });
    await page.waitForTimeout(800);
    const incomeAfter = await page.locator('.kpi-tile', { hasText: 'Annual Income' }).locator('.kpi-spark-value').innerText();
    if (incomeBefore !== incomeAfter) throw new Error(`transfer leaked into Annual Income: ${incomeBefore} -> ${incomeAfter}`);
  });

  // The guard the transfer bug got past. The case above pins down what a
  // transfer must *not* do (count as income); this one pins down what every
  // total must do regardless of the mix of types in the month — agree with
  // the balance printed beside it.
  //
  // Before this existed, "Surplus / Shortfall" was income minus expenses,
  // which silently excluded transfers while the running balance included
  // them. Each month with a transfer reported a surplus that contradicted its
  // own Closing Balance, and the Annual Total was out by the year's transfers
  // — $6,000 on a $500/month savings transfer — with nothing on screen
  // indicating which figure to believe. Reading the numbers off the rendered
  // table (rather than calling getMonthSummaries directly) is deliberate: the
  // defect was in what the user saw, and a unit test on the helper would not
  // have caught the grid footer or the annual row.
  // The app used to call the same destination two names depending on the
  // width you were at ("Home"/"Dashboard" was fixed earlier; "Budget vs
  // Actual"/"vs Actual" and "AI Insights"/"AI" are these), and put Settings in
  // the bottom nav on a phone but the avatar menu on a desktop — two
  // information architectures rather than two layouts.
  await test('navigation: the same destinations, named the same way, at every width', async () => {
    const names = async (p) => p.evaluate(() => {
      const vis = (el) => { const s = getComputedStyle(el); return s.display !== 'none' && el.getClientRects().length > 0; };
      const nav = [...document.querySelectorAll('nav')].filter(vis)[0];
      // The centre compose button is an action, not a destination — the phone
      // nav carries it and the desktop tab strip does not, and that is the
      // design rather than a drift between widths.
      // The sidebar's lower group (Settings, Help, the palette, the fold-up) is the
      // avatar menu's contents given a row each on a wide screen — checked
      // against the menu below, not against the phone's bar.
      return [...nav.querySelectorAll('button,a')].filter(vis)
        .filter((b) => !b.classList.contains('bottomnav-compose') && !b.classList.contains('tab-bar-btn--side'))
        .map((b) => b.innerText.trim().replace(/^✦\s*/, ''));
    });
    const subs = async (p) => p.evaluate(() => [...document.querySelectorAll('.budget-subtab-pill')]
      .filter((el) => getComputedStyle(el).display !== 'none')
      .map((el) => el.innerText.trim()));

    const wide = await ctxPage();
    await wide.page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
    await wide.page.waitForTimeout(900);
    const wideNav = await names(wide.page), wideSubs = await subs(wide.page);

    const narrow = await ctxPage({ touch: true });
    await narrow.page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
    await narrow.page.waitForTimeout(900);
    const narrowNav = await names(narrow.page), narrowSubs = await subs(narrow.page);

    // Reports is the one place a phone's four-slot bar has no room for; it is
    // in the avatar menu instead (checked below). Everything else is the same
    // list, in the same order, under the same names.
    if (JSON.stringify(wideNav.filter((n) => n !== 'Reports')) !== JSON.stringify(narrowNav)) {
      throw new Error(`primary nav differs by width:\n  wide:   ${wideNav.join(' / ')}\n  narrow: ${narrowNav.join(' / ')}`);
    }
    const expected = ['Today', 'Flow', 'Envelopes', 'Plan', 'Reports'];
    if (JSON.stringify(wideNav) !== JSON.stringify(expected)) {
      throw new Error('primary destinations are ' + wideNav.join(' / ') + ', expected ' + expected.join(' / '));
    }
    for (const { page } of [wide, narrow]) {
      await page.locator('.user-avatar-btn').click();
      await page.waitForTimeout(300);
      const inMenu = await page.evaluate(() => [...document.querySelectorAll('.user-menu-panel button')].map((b) => b.innerText.trim()));
      if (!inMenu.includes('Settings')) throw new Error('Settings is not reachable from the avatar: ' + inMenu.join(' / '));
      if (!inMenu.includes('Reports')) throw new Error('Reports is not reachable from the avatar: ' + inMenu.join(' / '));
      await page.keyboard.press('Escape');
    }
    // Exact equality, not a subset. Daily used to be hidden on a phone, so the
    // narrow set was legitimately shorter; Calendar, which replaced it, renders
    // at both widths, so there is no longer any reason for the two to differ —
    // in membership or in wording. The wording half is the one that keeps
    // biting: an abbreviated "vs Actual" on a phone beside "Budget vs Actual"
    // on a desktop is two names for one destination.
    if (JSON.stringify(wideSubs) !== JSON.stringify(narrowSubs)) {
      throw new Error(`Budget sub-tabs differ by width:\n  wide:   ${wideSubs.join(' / ')}\n  narrow: ${narrowSubs.join(' / ')}`);
    }
    await wide.ctx.close();
    await narrow.ctx.close();
  });

  // The sidebar ends with "Jump to…" (the palette) as its last row, and the
  // fold-up toggle is an icon alone pinned to the foot of the rail. Settings
  // takes the same width as the other screens rather than a narrow column.
  await test('sidebar: palette last, icon-only fold-up at the foot; Settings full width', async () => {
    const { ctx, page } = await ctxPage();
    await page.goto(BASE + '#/today', { waitUntil: 'load' });
    await page.waitForTimeout(1200);
    const nav = await page.evaluate(() => {
      const bar = document.querySelector('nav.tab-bar');
      const vis = (el) => getComputedStyle(el).display !== 'none' && el.getClientRects().length > 0;
      const btns = [...bar.querySelectorAll('button')].filter(vis);
      const last = btns[btns.length - 1], prev = btns[btns.length - 2];
      return {
        lastLabel: last.getAttribute('aria-label'), lastText: last.innerText.trim(),
        prevLabel: prev.getAttribute('aria-label'), prevText: prev.innerText.replace(/\s+/g, ' ').trim(),
        gapToFoot: bar.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom,
        gapAbove: last.getBoundingClientRect().top - prev.getBoundingClientRect().bottom,
      };
    });
    if (nav.lastLabel !== 'Collapse menu') throw new Error('last sidebar button is ' + nav.lastLabel);
    if (nav.lastText) throw new Error('fold-up toggle should be an icon only, shows "' + nav.lastText + '"');
    if (nav.prevLabel !== 'Search and commands' || !/^Jump to/.test(nav.prevText)) {
      throw new Error('palette is not the last row: ' + nav.prevLabel + ' / ' + nav.prevText);
    }
    if (nav.gapToFoot > 40) throw new Error('fold-up toggle is ' + nav.gapToFoot + 'px above the foot of the rail');
    if (nav.gapAbove < 100) throw new Error('fold-up toggle is not pushed to the foot (' + nav.gapAbove + 'px under the palette)');
    await page.getByRole('button', { name: 'Collapse menu' }).click();
    await page.getByRole('button', { name: 'Expand menu' }).waitFor();
    await page.getByRole('button', { name: 'Expand menu' }).click();
    await page.getByRole('button', { name: 'Collapse menu' }).waitFor();

    const widthOf = async (route, sel) => {
      await page.goto(BASE + route, { waitUntil: 'load' });
      await page.waitForTimeout(1200);
      return page.evaluate((q) => document.querySelector(q).getBoundingClientRect().width, sel);
    };
    const flowW = await widthOf('#/flow/list', 'main .cf-page');
    const setW = await widthOf('#/you', '.set-dir');
    if (Math.abs(flowW - setW) > 48) throw new Error(`Settings is ${Math.round(setW)}px wide, other screens ${Math.round(flowW)}px`);
    await ctx.close();
  });

  // Entries had no bulk selection at all, while the Monthly grid — where it
  // matters less — has had row checkboxes since it was written.
  await test('entries: several rows can be recategorised at once, with one undo', async () => {
    await page.goto(BASE + '#/flow/entries', { waitUntil: 'load' });
    await page.waitForTimeout(900);
    const nudge = page.getByRole('button', { name: 'Remind me later' });
    if (await nudge.count() > 0) await nudge.click().catch(() => {});
    const rows = page.locator('.entries-table tbody tr');
    const catOf = (i) => rows.nth(i).locator('.entries-col-cat, .entries-col-category').first().innerText();
    const before0 = await catOf(0), before1 = await catOf(1);

    await rows.nth(0).locator('input[type=checkbox]').check();
    await rows.nth(1).locator('input[type=checkbox]').check();
    await page.waitForTimeout(250);
    if (!/2 selected/.test(await page.locator('.budget-bulkbar').innerText())) throw new Error('bulk bar does not show the count');

    await page.locator('.entries-bulk-cat').selectOption('Medical');
    await page.waitForTimeout(500);
    if (!/Medical/.test(await catOf(0)) || !/Medical/.test(await catOf(1))) throw new Error('bulk recategorise did not apply to both rows');

    // One undo for the whole selection, not one per row.
    const toast = await page.locator('.undo-toast').innerText();
    if (!/2 entries/.test(toast)) throw new Error('undo toast does not cover the selection: ' + toast);
    await page.locator('.undo-btn').click();
    await page.waitForTimeout(500);
    if (await catOf(0) !== before0 || await catOf(1) !== before1) throw new Error('undo did not restore both categories');
  });

  // Currency and number format were hardcoded to en-CA and a bare "$" in
  // fmt(), which is the single function every amount in the app goes through.
  await test('settings: changing currency and number format rewrites every amount', async () => {
    await page.goto(BASE + '#/you/money', { waitUntil: 'load' });
    await page.waitForTimeout(800);
    const nudge = page.getByRole('button', { name: 'Remind me later' });
    if (await nudge.count() > 0) await nudge.click().catch(() => {});
    await page.locator('#set-currency').selectOption('EUR');
    await page.locator('#set-locale').selectOption('de-DE');
    await page.waitForTimeout(500);

    // Currency is session-wide state on a page every later test shares, so the
    // restore has to happen even when the assertions don't. It didn't, once,
    // and a single failure here reported itself as four unrelated ones further
    // down, all of them looking for "1,700.00" in a household now writing
    // "1.700,00".
    try {
      await page.goto(BASE + '#/reports', { waitUntil: 'load' });
      await page.waitForTimeout(900);
        const kpi = await page.locator('.kpi-tile', { hasText: 'Annual Income' }).locator('.kpi-spark-value').innerText();
      // German grouping puts points where en-CA puts commas, and the symbol
      // changes with the currency.
      if (!kpi.includes('€')) throw new Error('currency symbol did not change: ' + kpi);
      if (!/\d\.\d{3},\d{2}/.test(kpi)) throw new Error('number format did not change: ' + kpi);
      // Chart axes format money too, through the same module state.
      const ticks = await page.evaluate(() => [...document.querySelectorAll('svg text')].map((t) => t.textContent).join(' '));
      if (!ticks.includes('€')) throw new Error('chart axis still using the old symbol: ' + ticks.slice(0, 120));
    } finally {
      await page.goto(BASE + '#/you/money', { waitUntil: 'load' });
      await page.waitForTimeout(700);
      await page.locator('#set-currency').selectOption('CAD');
      await page.locator('#set-locale').selectOption('en-CA');
      await page.waitForTimeout(500);
    }
  });

  // The statutory holidays that decide when a payday lands were British
  // Columbia's, with no way to pick another province.
  await test('settings: the holiday region changes which dates are computed', async () => {
    await page.goto(BASE + '#/you/holidays', { waitUntil: 'load' });
    await page.waitForTimeout(800);
    const list = () => page.locator('#sec-holidays').innerText();
    const bc = await list();
    if (!/British Columbia Day/.test(bc)) throw new Error('BC list missing BC Day');

    await page.locator('#holiday-region').selectOption('QC');
    await page.waitForTimeout(700);
    const qc = await list();
    if (!/St-Jean-Baptiste Day/.test(qc)) throw new Error('Quebec list missing St-Jean-Baptiste: ' + qc.slice(0, 200));
    if (/Family Day/.test(qc)) throw new Error('Quebec should have no Family Day');
    if (!/Canada Day/.test(qc)) throw new Error('Quebec lost a national holiday');

    await page.locator('#holiday-region').selectOption('BC');
    await page.waitForTimeout(700);
    if (!/British Columbia Day/.test(await list())) throw new Error('switching back did not restore BC');
  });

  // Every balance in the app is projected from the year's opening figure; the
  // Help page is explicit that marking an occurrence paid is a tick-off, not a
  // reconciliation. Nothing measured the projection against reality, and the
  // only correction available rewrote the whole year.
  await test('dashboard: reconciling to the bank adjusts today without touching income or expenses', async () => {
    await page.goto(BASE + '#/reports', { waitUntil: 'load' });
    await page.waitForTimeout(900);
    const nudge = page.getByRole('button', { name: 'Remind me later' });
    if (await nudge.count() > 0) await nudge.click().catch(() => {});

    const money = (t) => Math.round(parseFloat(String(t).replace(/\u2212/g, '-').replace(/[^0-9.-]/g, '')) * 100);
    const tile = (name) => page.locator('.kpi-tile', { hasText: name }).locator('.kpi-spark-value').innerText();
    const balanceText = () => page.locator('.glance-tile', { hasText: 'Balance today' }).locator('.glance-value').innerText();

    // The totals are on Reports; the balance and Reconcile are on Today.
    const incomeBefore = await tile('Annual Income');
    const expenseBefore = await tile('Annual Expenses');
    await page.goto(BASE + '#/today', { waitUntil: 'load' });
    await page.waitForTimeout(900);
    const projected = money(await balanceText());
    const target = projected - 27985;

    await page.getByRole('button', { name: /Reconcile/ }).click();
    await page.locator('#rec-actual').waitFor(V);
    await page.locator('#rec-actual').fill((target / 100).toFixed(2));
    await page.getByRole('button', { name: 'Record adjustment' }).click();
    await page.waitForTimeout(800);

    const after = money(await balanceText());
    if (after !== target) throw new Error(`balance did not match the bank figure: wanted ${target}, got ${after}`);
    await page.goto(BASE + '#/reports', { waitUntil: 'load' });
    await page.waitForTimeout(900);

    // The adjustment is a transfer precisely so it stays out of these two —
    // it is not earnings and not spending, and putting it in either would
    // distort a category and Budget vs Actual along with it.
    if (await tile('Annual Income') !== incomeBefore) throw new Error('reconciliation leaked into Annual Income');
    if (await tile('Annual Expenses') !== expenseBefore) throw new Error('reconciliation leaked into Annual Expenses');

    // Leave the fixture as it was found — the suite shares one session.
    await page.goto(BASE + '#/flow/entries', { waitUntil: 'load' });
    await page.waitForTimeout(700);
    await page.getByLabel('Rows per page').first().selectOption('all');
    await page.waitForTimeout(400);
    const row = page.locator('tr', { hasText: 'Balance adjustment' }).first();
    await row.locator('button').last().click();
    await page.waitForTimeout(400);
    await page.getByText('Delete', { exact: false }).last().click();
    await page.waitForTimeout(300);
    const confirmDel = page.locator('.modal-overlay').getByRole('button', { name: /^Delete$/ });
    if (await confirmDel.count() > 0) await confirmDel.first().click();
    await page.waitForTimeout(500);
  });

  // A shared budget generates "who changed this?", and nothing answered it:
  // entries have carried a userId since they were first synced and overrides
  // carried a timestamp, but neither was ever displayed.
  await test('household: an occurrence edit records who made it', async () => {
    await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
    await page.waitForTimeout(900);
    const row = page.locator('.forecast-table tbody tr').filter({ hasText: 'Rent' }).first();
    await row.locator('td').nth(2).click();
    await page.waitForTimeout(500);
    const amount = page.locator('.modal-card input[inputmode="decimal"]').first();
    await amount.fill('1751');
    await page.getByRole('button', { name: /^Save/ }).first().click();
    await page.waitForTimeout(600);

    await page.goto(BASE + '#/you/activity', { waitUntil: 'load' });
    await page.waitForTimeout(700);
    const entry = await page.locator('.audit-entry').first().innerText();
    if (!/Saved/.test(entry)) throw new Error('audit row has no save stamp: ' + entry);
    // The fixture household has a single member, and naming yourself on every
    // row you touched is noise — so the *absence* of a "by" here is correct,
    // and what this pins down is that the stamp is recorded and rendered
    // without throwing.
    if (/\bby\s*$/.test(entry)) throw new Error('dangling "by" with no name: ' + entry);

    // Put back the override: the suite shares one page session, and leaving it
    // in place moves the Rent figures a downstream test asserts on. Settings
    // needs no such reset any more — which page you are on is the route, not
    // sticky state, so every case that opens Settings names where it is going.
    await page.locator('.audit-entry').first().getByRole('button', { name: /Revert/i }).click();
    await page.waitForTimeout(500);
  });

  // Undo used to exist for exactly one action (deleting an entry) while the
  // more destructive ones — a category, a budget year, a year of targets,
  // restoring a backup over your data — committed with no way back. This
  // covers the one that is easiest to press by accident and hardest to
  // reconstruct by hand.
  await test('settings: removing a category can be undone, colour and position included', async () => {
    await page.goto(BASE + '#/you/categories', { waitUntil: 'load' });
    await page.waitForTimeout(900);
    const nudge = page.getByRole('button', { name: 'Remind me later' });
    if (await nudge.count() > 0) await nudge.click().catch(() => {});
    const names = () => page.evaluate(() => [...document.querySelectorAll('#sec-categories .cat-row')]
      .map((r) => r.innerText.replace(/\s+/g, ' ').replace(/[⠿↑↓]/g, '').trim()));
    const swatches = () => page.evaluate(() => [...document.querySelectorAll('#sec-categories .cat-row')]
      .map((r) => { const d = r.querySelector('[style*="background"]'); return d ? getComputedStyle(d).backgroundColor : ''; }));

    const before = await names(), colorsBefore = await swatches();
    if (before.length < 2) throw new Error('expected a category list, got ' + JSON.stringify(before));

    // Remove is inside the row's editor now — five buttons on a resting row
    // is what made each category 195px tall on a phone.
    await page.locator('#sec-categories .cat-row').first().locator('.cat-open').click();
    await page.waitForTimeout(300);
    await page.locator('#sec-categories .cat-row').first().locator('button', { hasText: /^Remove$/ }).click();
    await page.waitForTimeout(400);
    const afterDelete = await names();
    if (afterDelete.length !== before.length - 1) throw new Error(`remove did not drop a row: ${before.length} -> ${afterDelete.length}`);

    const toast = await page.locator('.undo-toast').innerText();
    if (!toast.includes(before[0])) throw new Error(`toast does not name the removed category: ${toast}`);

    await page.locator('.undo-btn').click();
    await page.waitForTimeout(400);
    const afterUndo = await names(), colorsAfter = await swatches();
    if (JSON.stringify(afterUndo) !== JSON.stringify(before)) {
      throw new Error(`undo did not restore the list in order: ${JSON.stringify(before)} vs ${JSON.stringify(afterUndo)}`);
    }
    // The colour lives in a separate map from the name, so restoring only the
    // name would bring the category back grey.
    if (JSON.stringify(colorsAfter) !== JSON.stringify(colorsBefore)) {
      throw new Error('undo restored the names but not the colours');
    }
  });

  await test('dashboard: every monthly summary row reconciles with the balance beside it', async () => {
    await page.goto(BASE + '#/reports', { waitUntil: 'load' });
    await page.waitForTimeout(900);
    const grid = await page.evaluate(() => {
      const money = (t) => {
        const m = (t || '').replace(/[^0-9.+-]/g, '');
        return m === '' ? null : Math.round(parseFloat(m) * 100);
      };
      const table = [...document.querySelectorAll('table')].find((t) => /Closing Balance/i.test(t.textContent));
      if (!table) return null;
      const head = [...table.querySelectorAll('thead th')].map((h) => h.textContent.trim());
      const rows = [...table.querySelectorAll('tbody tr')].map((r) => [...r.children].map((c) => c.textContent.trim()));
      return { head, rows: rows.map((cells) => cells.map((c, i) => (i === 0 ? c : money(c)))) };
    });
    if (!grid) throw new Error('monthly summary table not found');
    const iInc = grid.head.findIndex((h) => /^Income/i.test(h));
    const iExp = grid.head.findIndex((h) => /^Expenses/i.test(h));
    const iTra = grid.head.findIndex((h) => /^Transfers/i.test(h));
    const iSur = grid.head.findIndex((h) => /Surplus/i.test(h));
    const iBal = grid.head.findIndex((h) => /Closing/i.test(h));
    if (iInc < 0 || iExp < 0 || iSur < 0 || iBal < 0) throw new Error('unexpected summary columns: ' + grid.head.join(' | '));

    const months = grid.rows.filter((r) => r[iBal] !== null);
    if (months.length !== 12) throw new Error('expected 12 month rows, got ' + months.length);

    // 1. Each row's stated surplus is the movement its own balance made.
    let prevClose = null;
    for (const r of months) {
      if (prevClose !== null) {
        const moved = r[iBal] - prevClose;
        if (moved !== r[iSur]) {
          throw new Error(`${r[0]}: balance moved ${moved} but the row says surplus ${r[iSur]}`);
        }
      }
      prevClose = r[iBal];
      // 2. And it is explained by the activity columns actually on screen.
      const explained = r[iInc] - r[iExp] + (iTra >= 0 ? (r[iTra] || 0) : 0);
      if (explained !== r[iSur]) {
        throw new Error(`${r[0]}: columns give ${explained} but the row says surplus ${r[iSur]}`);
      }
    }

    // 3. The Annual Total row is the sum of the months, not a re-derivation
    //    that can drift from them.
    const total = grid.rows.find((r) => /Annual/i.test(r[0]));
    if (!total) throw new Error('Annual Total row not found');
    const sum = (i) => months.reduce((a, r) => a + (r[i] || 0), 0);
    for (const [label, i] of [['income', iInc], ['expenses', iExp], ['surplus', iSur]]) {
      if (total[i] !== sum(i)) throw new Error(`Annual ${label}: row says ${total[i]}, months sum to ${sum(i)}`);
    }
  });

  await test('budget monthly: an actual amount paid updates the ledger, balance and BvA without touching the plan', async () => {
    // Read the Housing actual as a starting baseline rather than assuming
    // it's exactly Rent's $1,650 — earlier tests in this shared session
    // (B13, B21) add their own one-off "QA ..." entries dated today under
    // the Housing category, so the true total varies with suite order.
    const parseMoney = (s) => Math.round(parseFloat(s.replace(/\u2212/g, '-').replace(/[^0-9.-]/g, '')) * 100);
    const dismissBackupNudge = async () => {
      const nudge = page.getByRole('button', { name: 'Remind me later' });
      if (await nudge.count() > 0) await nudge.click().catch(() => {});
    };
    await page.goto(BASE + '#/envelopes', { waitUntil: 'load' });
    await page.waitForTimeout(800);
    const housingRowBefore = page.locator('.bva-row', { hasText: 'Housing' }).first();
    const actualBeforeCents = parseMoney(await housingRowBefore.locator('.bva-actual-amt').innerText());

    await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
    await page.waitForTimeout(400);
    await pickMonth(page, 'Jul');
    await page.waitForTimeout(400);
    await dismissBackupNudge();
    await page.getByText('Rent', { exact: true }).first().click();
    await page.locator('.modal-card').waitFor(V);
    // exact: the field's help icon is named "Help: Amount paid", which a
    // substring match picks up alongside the input itself.
    await page.getByRole('button', { name: 'Paid a different amount?' }).click();
    await page.getByLabel('Amount paid', { exact: true }).fill('1700.00');
    await page.getByRole('button', { name: 'Save' }).click();
    await page.waitForTimeout(400);

    // Scheduled Amount ($1,650, i.e. the plan) is untouched, but the ledger
    // now shows the reconciled actual ($1,700) with a variance marker — which
    // means the row's text is now "Rent✎", not "Rent", so later re-lookups
    // use a substring match on the <tr> instead of the earlier exact one.
    const rentRow = page.locator('tr', { hasText: 'Rent' }).filter({ hasText: '✎' }).first();
    const rowText = await rentRow.innerText();
    if (!rowText.includes('1,700.00')) throw new Error('reconciled actual not shown in ledger row: ' + rowText);

    await dismissBackupNudge();
    await rentRow.click();
    await page.locator('.modal-card').waitFor(V);
    const scheduledAmount = await page.locator('#oem-amount').inputValue();
    if (scheduledAmount !== '1650') throw new Error('scheduled Amount field was overwritten by the actual: ' + scheduledAmount);
    await page.getByRole('button', { name: 'Cancel' }).click();

    await page.goto(BASE + '#/envelopes', { waitUntil: 'load' });
    await page.waitForTimeout(800);
    const housingRowAfter = page.locator('.bva-row', { hasText: 'Housing' }).first();
    const actualAfterCents = parseMoney(await housingRowAfter.locator('.bva-actual-amt').innerText());
    if (actualAfterCents - actualBeforeCents !== 5000) {
      throw new Error(`BvA actual did not pick up the $50 reconciliation: before=${actualBeforeCents} after=${actualAfterCents}`);
    }

    // Reset back to the scheduled amount so later tests see the original fixture.
    await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
    await page.waitForTimeout(400);
    await pickMonth(page, 'Jul');
    await page.waitForTimeout(400);
    await dismissBackupNudge();
    await page.locator('tr', { hasText: 'Rent' }).filter({ hasText: '✎' }).first().click();
    await page.locator('.modal-card').waitFor(V);
    await page.getByRole('button', { name: /Reset entry/ }).click();
    await page.waitForTimeout(300);
  });

  await test('settings: the notifications toggle requests browser permission and reveals delivery options', async () => {
    // grantPermissions(['notifications']) needs the Notification API to
    // actually exist in this browser build — some headless Chromium builds
    // (e.g. the one CI downloads fresh, vs. a pinned local build) don't
    // expose it, and the app already handles that by showing a "not
    // supported" message instead of a broken toggle (see notifSupported in
    // settings.js). So branch on which case we're in rather than assuming.
    const step = async (label, fn) => {
      try {
        return await fn();
      } catch (e) {
        throw new Error(`[${label}] ` + String(e.message || e).split('\n')[0].slice(0, 90));
      }
    };
    await step('grant', () => ctx.grantPermissions(['notifications']).catch(() => {}));
    await step('goto', () => page.goto(BASE + '#/you/notifications', { waitUntil: 'load' }));
    // This test is only about the Settings toggle's permission-request flow.
    // App.js has its own separate effect that fires a *real* Notification
    // for low-balance/due-bill conditions once notifyEnabled flips on, and
    // this suite's shared fixture (accumulated by earlier B* tests) can
    // easily have one of those conditions true by now. Pre-marking both as
    // "already notified today" keeps that unrelated effect from ever
    // constructing a real Notification here, so this test can't be
    // confounded by however slow/flaky real notification delivery is in a
    // given headless browser. (addInitScript wouldn't apply here since this
    // goto is a same-document hash navigation, not a fresh document load.)
    await page.evaluate(() => {
      try {
        const d = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
        sessionStorage.setItem('cf_notified_lowbal', d);
        sessionStorage.setItem('cf_notified_duebills', d);
        sessionStorage.setItem('cf_notified_duetoday', d);
      } catch (e) {
      }
    });
    await page.waitForTimeout(800);
    await step('heading', () => page.locator('#sec-notifications').first().waitFor(V));
    const notifSupported = await page.evaluate(() => typeof Notification !== 'undefined');
    if (!notifSupported) {
      await step('unsupported-msg', () => page.getByText("doesn't support notifications", { exact: false }).first().waitFor(V));
      return;
    }
    const toggle = page.getByRole('switch', { name: 'Enable notifications' });
    await step('toggle-visible', () => toggle.waitFor(V));
    if (await toggle.getAttribute('aria-checked') !== 'false') throw new Error('expected notifications to start off');
    await step('click-on', () => toggle.click());
    await page.waitForTimeout(400);
    if (await toggle.getAttribute('aria-checked') !== 'true') throw new Error('toggle did not turn on once permission was granted');
    await step('on-text', async () => {
      try {
        await page.getByText('On', { exact: true }).first().waitFor(V);
      } catch (e) {
        const secText = await page.locator('#sec-notifications').innerText().catch(() => 'ERR');
        throw new Error('label mismatch, sec=' + JSON.stringify(secText.slice(0, 60)));
      }
    });
    // Turning it on reveals the background-delivery controls: the per-device
    // alert time, and a line saying whether alerts can reach a closed app.
    await step('delivery-time', () => page.locator('#notify-hour-select').waitFor(V));
    await step('push-status', async () => {
      const txt = await page.locator('#sec-notifications').innerText();
      if (!/while the app is open|background delivery/i.test(txt)) {
        throw new Error('no background-delivery status, sec=' + JSON.stringify(txt.slice(0, 120)));
      }
    });
    await step('click-off', () => toggle.click());
    await page.waitForTimeout(200);
    if (await toggle.getAttribute('aria-checked') !== 'false') throw new Error('toggle did not turn back off');
    if (await page.locator('#notify-hour-select').count() !== 0) throw new Error('delivery time still shown after turning notifications off');
  });

  await test('modals: a backdrop click keeps the dialog open, only X and Cancel close it', async () => {
    await page.goto(BASE + '#/flow/entries', { waitUntil: 'load' });
    await page.waitForTimeout(800);
    await page.getByRole('button', { name: '+ Add Entry' }).first().click();
    await page.getByPlaceholder('e.g. Rent').waitFor(V);
    await page.getByPlaceholder('e.g. Rent').fill('QA Backdrop Click Test');

    // Click the backdrop itself, well clear of the centered modal-card.
    await page.locator('.modal-overlay').first().click({ position: { x: 5, y: 5 } });
    await page.waitForTimeout(300);
    if (await page.getByPlaceholder('e.g. Rent').count() === 0) {
      throw new Error('modal closed on backdrop click — should only close via X/Cancel');
    }
    const stillThere = await page.getByPlaceholder('e.g. Rent').inputValue();
    if (stillThere !== 'QA Backdrop Click Test') throw new Error('form contents were lost: ' + stillThere);

    await page.getByRole('button', { name: 'Cancel' }).click();
    await page.waitForTimeout(300);
    if (await page.getByPlaceholder('e.g. Rent').count() > 0) {
      throw new Error('modal did not close via Cancel button');
    }
  });

  await test('help: the account menu opens the docs and "?" jumps to the shortcuts', async () => {
    await page.goto(BASE + '#/today', { waitUntil: 'load' });
    await page.waitForTimeout(600);
    await page.locator('.user-avatar-btn').click();
    // The sidebar has a Help row of its own on a wide screen; this is the menu's.
    await page.locator('.user-menu-panel').getByRole('button', { name: 'Help' }).click();
    await page.locator('#help-shortcuts').waitFor(V);
    const sections = await page.locator('.help-page .cf-card').count();
    if (sections < 8) throw new Error('help page rendered only ' + sections + ' sections');
    // The shortcuts moved out of their modal into this page — the modal is
    // gone, so "?" has to land here instead.
    await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
    await page.waitForTimeout(600);
    await page.keyboard.press('?');
    await page.locator('#help-shortcuts').waitFor(V);
    const keys = await page.locator('#help-shortcuts .shortcut-kbd').allInnerTexts();
    if (!keys.includes('N') || !keys.includes('?')) throw new Error('shortcut list incomplete: ' + keys.join(','));
    if (await page.locator('.shortcuts-card').count() > 0) throw new Error('the old shortcuts modal is still being rendered');
  });

  await test('routing: a non-route hash does not swallow the next real navigation', async () => {
    // The router listens for hashchange so plain links into #/help work. Hashes
    // that aren't routes — the skip link's #main-content, in-page anchors —
    // reach the same handler, and claiming the sync guard for one of those
    // used to leave the URL stuck on it through the next tab change.
    await page.goto(BASE + '#/today', { waitUntil: 'load' });
    await page.waitForTimeout(600);
    await page.evaluate(() => document.querySelector('.skip-link').click());
    await page.waitForTimeout(300);
    await page.evaluate(() => document.querySelectorAll('.tab-bar-btn')[1].click());
    await page.waitForTimeout(500);
    const hash = await page.evaluate(() => location.hash);
    // Flow reopens on whichever of its views was last used, so any #/flow
    // route is the right answer; #main-content is the bug.
    if (!hash.startsWith('#/flow/')) throw new Error('hash stuck at "' + hash + '" after switching to Flow');
  });

  await test('dashboard: Customize closes on Escape, like every other dialog', async () => {
    await page.goto(BASE + '#/reports', { waitUntil: 'load' });
    await page.waitForTimeout(800);
    await page.getByRole('button', { name: /Customize/i }).first().click();
    await page.locator('.customize-modal-card').waitFor(V);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    if (await page.locator('.customize-modal-card').count() > 0) {
      await page.getByRole('button', { name: 'Done' }).click();
      throw new Error('Customize stayed open after Escape');
    }
  });

  await ctx.close();
  endShared();
}

// ── Desktop, dark theme spot-checks ─────────────────────────────────────────────
// The two surfaces the stylesheet cannot reach on its own: the body colour
// behind the scroll container, which is what an overscroll pull reveals, and
// the theme-color meta the browser paints its own chrome from. Both were
// pinned to the splash's deep pine — correct-looking in light, where the
// header happens to be that colour, and wrong in dark, where the chrome is
// near-black. Neither is visible without pulling the page or leaving it.
for (const dark of [false, true]) {
  await test(`chrome colours follow the ${dark ? 'dark' : 'light'} theme`, async () => {
    const { ctx, page } = await ctxPage({ dark });
    await page.goto(BASE + '#/today', { waitUntil: 'load' });
    await page.waitForTimeout(900);
    const r = await page.evaluate(() => {
      // Resolve the tokens the same way the browser resolves the real thing,
      // so hex and rgb() notation cannot make an equal pair look unequal.
      // Normalise every value the same way: put the literal colour on a fresh
      // element and read it back, so #14413A and rgb(20, 65, 58) compare equal.
      // Reading the token text first, rather than assigning var() to the
      // probe, avoids re-using one element for two var() assignments — which
      // silently resolved to transparent on the second.
      // Read every token string up front. getComputedStyle returns a live
      // object, and normalise() appends and removes an element between reads —
      // enough to make a later getPropertyValue come back empty, which reads
      // as "the token is missing" when it is merely no longer being looked at.
      const rootStyle = getComputedStyle(document.documentElement);
      const rawBg = rootStyle.getPropertyValue('--bg').trim();
      const rawHeader = rootStyle.getPropertyValue('--headerBg').trim();

      const normalise = (literal) => {
        const el = document.createElement('div');
        el.style.position = 'absolute';
        el.style.visibility = 'hidden';
        el.style.backgroundColor = literal;
        document.body.appendChild(el);
        const out = getComputedStyle(el).backgroundColor;
        el.remove();
        return out;
      };
      const wantBg = normalise(rawBg);
      const wantHeader = normalise(rawHeader);
      const meta = document.querySelector('meta[name="theme-color"]');
      const metaResolved = normalise((meta && meta.getAttribute('content')) || '');
      return { body: getComputedStyle(document.body).backgroundColor,
               wantBg, wantHeader, metaResolved, rawBg, rawHeader,
               theme: document.documentElement.dataset.theme };
    });
    // Before comparing anything: the tokens have to exist. An unparseable
    // stylesheet leaves every custom property empty, every colour resolves to
    // transparent, and transparent equals transparent — which is how a broken
    // light palette passed this test's body check while painting nothing.
    if (!r.rawBg || !r.rawHeader) {
      throw new Error(`the theme tokens are not resolving (--bg ${JSON.stringify(r.rawBg)}, `
        + `--headerBg ${JSON.stringify(r.rawHeader)}) — the stylesheet is not being applied`);
    }
    if (r.theme !== (dark ? 'dark' : 'light')) {
      throw new Error(`data-theme is "${r.theme}" for a ${dark ? 'dark' : 'light'} session`);
    }
    if (r.body !== r.wantBg) {
      throw new Error(`body paints ${r.body}, but --bg is ${r.wantBg} — an overscroll pull shows the wrong colour`);
    }
    if (r.metaResolved !== r.wantHeader) {
      throw new Error(`theme-color resolves to ${r.metaResolved}, but --headerBg (${r.rawHeader}) is ${r.wantHeader}`);
    }
    await ctx.close();
  });
}

// Today's widgets are laid out by slot, not by viewport: a "third" tile is
// 368px wide on a 1440px screen and a "narrow" chart is 442px. Every mobile
// affordance in the stylesheet is keyed to a 768px *viewport*, so none of them
// can ever apply to a widget — a card narrower than a phone is styled as
// desktop, and the page around it is wide enough that no page-level overflow
// check would notice.
//
// Nothing is cramped today: measured across both widths, no widget overflows
// its own card and no label is actually truncated. This keeps it that way,
// which is the cheap half of the problem. The expensive half — giving each
// slot a container context so components can respond to their own width —
// buys nothing until a widget arrives that needs it, and costs the layout
// containment that container-type implies.
await test('dashboard: no widget is cramped by the slot it sits in', async () => {
  const problems = [];
  for (const vw of [1440, 1280]) {
    const { ctx, page } = await ctxPage({ viewport: { width: vw, height: 900 } });
    await page.goto(BASE + '#/today', { waitUntil: 'load' });
    await page.waitForTimeout(1200);
    const cards = await page.evaluate(() => {
      const out = [];
      for (const c of document.querySelectorAll('main .chart-grid > *, main .glance-grid > *')) {
        const b = c.getBoundingClientRect();
        if (!b.width) continue;
        // Not "is anything outside the card" — a grid item has min-width:auto,
        // so an oversized child widens the card instead of escaping it, and
        // that check could never fire. The hazard is the card outgrowing the
        // grid that holds it, which is what a too-wide widget actually does.
        const gb = c.parentElement.getBoundingClientRect();
        const over = (b.right > gb.right + 1 || b.left < gb.left - 1)
          ? [Math.round(b.width) + 'px card in a ' + Math.round(gb.width) + 'px grid']
          : [];
        const clipped = [...c.querySelectorAll('*')]
          .filter((e) => getComputedStyle(e).textOverflow === 'ellipsis'
            && e.scrollWidth > e.clientWidth + 1 && (e.textContent || '').trim())
          .map((e) => (e.textContent || '').trim().slice(0, 20));
        out.push({ w: Math.round(b.width), over: over.slice(0, 3), clipped: clipped.slice(0, 3) });
      }
      return out;
    });
    if (!cards.length) problems.push(`${vw}px: found no widgets to measure`);
    for (const c of cards) {
      if (c.over.length) problems.push(`${vw}px: a ${c.w}px widget has content outside it — ${c.over.join(', ')}`);
      if (c.clipped.length) problems.push(`${vw}px: a ${c.w}px widget truncates — ${c.clipped.join(', ')}`);
    }
    await ctx.close();
  }
  if (problems.length) throw new Error(problems.join('\n  '));
});

await test('dark mode: the active month pill stays visibly styled', async () => {
  const { ctx, page } = await ctxPage({ dark: true });
  await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
  await page.waitForTimeout(1200);
  const active = page.locator('.month-picker button[data-active="true"]').first();
  const bg = await active.evaluate((el) => getComputedStyle(el).backgroundColor);
  const bodyBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  if (bg === bodyBg) throw new Error('active pill blends into background: ' + bg);
  await ctx.close();
});

await test('dark mode: charts render with theme colours', async () => {
  const { ctx, page } = await ctxPage({ dark: true });
  await page.goto(BASE + '#/reports', { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  const n = await page.locator('.cf-card svg').count();
  if (n < 3) throw new Error('expected ≥3 chart svgs, got ' + n);
  await ctx.close();
});

// ── Mobile ───────────────────────────────────────────────────────────────
if (sharedUnit()) { // these tests share one page: a shard runs them all or none
  const { ctx, page } = await ctxPage({ touch: true });
  await page.goto(BASE + '#/reports', { waitUntil: 'load' });
  await page.waitForTimeout(1500);

  await test('mobile: the bottom nav switches tabs', async () => {
    await page.locator('.cf-bottomnav').getByRole('button', { name: 'Flow' }).tap();
    await page.waitForTimeout(600);
    await page.getByText('Opening Balance', { exact: false }).first().waitFor(V);
    const cur = await page.locator('.cf-bottomnav button[aria-current="page"]').getAttribute('aria-label');
    if (cur !== 'Flow') throw new Error('aria-current on ' + cur);
  });

  await test('mobile: ledger cards show signed amounts', async () => {
    await page.getByText('\u2212$1,650.00', { exact: false }).first().waitFor(V);
  });

  await test('mobile: the swipe tip dismisses with "Got it"', async () => {
    const btn = page.getByRole('button', { name: 'Got it' });
    if (await btn.count() === 0) return; // already dismissed — fine
    await btn.tap();
    await page.waitForTimeout(300);
    if (await btn.count() > 0) throw new Error('tip still visible');
  });

  await test('mobile: the top-right Add button opens the entry form', async () => {
    await page.locator('.cf-bottomnav').getByRole('button', { name: 'Flow' }).tap({ force: true });
    await page.waitForTimeout(400);
    await page.locator('button[title="Add Entry"]').first().tap({ force: true });
    await page.getByPlaceholder('e.g. Rent').waitFor(V);
    await page.getByRole('button', { name: 'Cancel' }).first().tap({ force: true });
    await page.waitForTimeout(300);
    if (await page.locator('.modal-overlay').count() > 0) throw new Error('add-entry modal did not close');
  });

  // The quick-add FAB was removed once every grid grew its own "+ Add" button
  // in the export toolbar — two ways to do the same thing, one of them parked
  // permanently over the balance column. This guards the removal: an add
  // affordance that floats over the content is a regression, not a feature.
  await test('mobile: nothing floats over the content offering to add an entry', async () => {
    for (const tab of ['dashboard', 'budget']) {
      await page.locator('.cf-bottomnav').getByRole('button', { name: tab === 'today' ? 'Today' : 'Flow' }).tap({ force: true });
      await page.waitForTimeout(500);
      if (await page.locator('.cf-fab').count() > 0) throw new Error('floating add button back on ' + tab);
    }
  });

  // Every phone width used to be draggable ~60px sideways onto blank page,
  // because two *closed* help bubbles in Settings still counted toward the
  // scroll container's overflow. Checked on every tab, since the same class of
  // bug (a grid track floored at min-content, a row that can't wrap) has now
  // produced it three times in three different places.
  await test('mobile: no tab scrolls sideways onto blank page', async () => {
    for (const [tab, label] of [['today', 'Today'], ['flow', 'Flow'], ['envelopes', 'Envelopes'], ['plan', 'Plan']]) {
      await page.locator('.cf-bottomnav').getByRole('button', { name: label }).tap({ force: true });
      await page.waitForTimeout(600);
      const slop = await page.evaluate(() => {
        const sc = document.querySelector('.app-scroll');
        const doc = document.documentElement;
        return Math.max(sc ? sc.scrollWidth - sc.clientWidth : 0, doc.scrollWidth - doc.clientWidth);
      });
      if (slop > 1) throw new Error(tab + ' overflows by ' + slop + 'px');
    }
  });

  // Marking paid and skipping are the two things people actually do to a row,
  // and both used to live behind a kebab. They are gestures now: right pays,
  // left skips. The grid's own change-month swipe excludes .ledger-row-wrap,
  // so a drag that starts on a row belongs to the row — that exclusion is what
  // this checks as much as the gesture itself.
  await test('mobile: swiping a ledger row right marks it paid', async () => {
    await page.locator('.cf-bottomnav').getByRole('button', { name: 'Flow' }).tap({ force: true });
    await page.waitForTimeout(800);
    await page.locator('.ledger-row-wrap .budget-card-row').first().waitFor(V);
    // Dispatched rather than driven through page.mouse: the handler ignores
    // pointerType 'mouse' on purpose, because a swipe is a touch gesture and
    // a mouse has the kebab. Playwright's mouse API cannot express the other.
    const r = await page.evaluate(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const wrap = [...document.querySelectorAll('.ledger-row-wrap')]
        .find((x) => x.querySelector('.budget-card-row [role=checkbox]').getAttribute('aria-checked') === 'false');
      if (!wrap) return { err: 'no unpaid row on screen' };
      const row = wrap.querySelector('.budget-card-row');
      const b = row.getBoundingClientRect();
      const y = b.y + b.height / 2, x0 = b.x + b.width / 2;
      const fire = (t, x) => row.dispatchEvent(new PointerEvent(t, { pointerId: 9, pointerType: 'touch',
        isPrimary: true, bubbles: true, cancelable: true, clientX: x, clientY: y }));
      // The panes live behind the row and are revealed by it moving. Without a
      // stacking context of its own the static row loses to its absolutely
      // positioned sibling, and every row wears a green "Paid" tab at rest.
      const buried = [...document.querySelectorAll('.ledger-row-wrap')].map((w) => {
        const q = w.getBoundingClientRect();
        const hit = document.elementFromPoint(q.x + 30, q.y + q.height / 2);
        return hit && hit.closest('.ledger-row-actions') ? (w.innerText || '').split('\n')[0] : null;
      }).filter(Boolean).join(', ');
      fire('pointerdown', x0);
      const moved = [];
      for (const dx of [14, 40, 80, 110]) { fire('pointermove', x0 + dx); await sleep(40);
        moved.push(getComputedStyle(row).transform); }
      fire('pointerup', x0 + 110);
      await sleep(600);
      return { moved, buried, checked: row.querySelector('[role=checkbox]').getAttribute('aria-checked'),
               sheet: !!document.querySelector('.modal-card') };
    });
    if (r.err) throw new Error(r.err);
    if (r.buried) throw new Error('the action panes are showing at rest: ' + r.buried);
    if (!r.moved.some((t) => t !== 'none')) throw new Error('the row never followed the finger');
    if (r.checked !== 'true') throw new Error('row not marked paid (aria-checked=' + r.checked + ')');
    // A finished swipe still fires a click. If that click reaches the row the
    // gesture also opens the edit sheet, on top of its own toast.
    if (r.sheet) throw new Error('the swipe also opened the edit sheet');
  });

  // Adding an entry is the app's most common act and it should not cost you
  // your place. It used to jump to Flow -> Entries, so composing from Today
  // meant navigating back to whatever you had been reading.
  await test('mobile: composing an entry does not leave the screen you are on', async () => {
    for (const [hash, label] of [['#/today', 'Today'], ['#/plan/goals', 'Plan']]) {
      await page.evaluate((h) => { location.hash = h; }, hash);
      await page.waitForTimeout(700);
      await page.evaluate(() => window.dispatchEvent(new CustomEvent('cf:quickadd')));
      await page.waitForTimeout(500);
      await page.getByPlaceholder('e.g. Rent').waitFor(V);
      const at = await page.evaluate(() => location.hash);
      if (at !== hash) throw new Error(label + ': compose navigated to ' + at);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(400);
      if (await page.locator('.modal-overlay').count() > 0) throw new Error(label + ': Escape did not close the form');
    }
  });

  // A help bubble is up to 272px wide and hangs off a 15px control, so on a
  // 393px screen neither edge alignment fits — it has to slide until both ends
  // are on screen. It used to run off the right edge, taking the last line of
  // the explanation with it.
  await test('mobile: an opened help tip stays inside the viewport', async () => {
    // Settings is behind the avatar now, not in the bottom nav, so this is
    // also the check that the only route into it works on a phone.
    await page.locator('.user-avatar-btn').tap({ force: true });
    await page.waitForTimeout(300);
    await page.locator('.user-menu-panel button', { hasText: 'Settings' }).first().tap({ force: true });
    await page.waitForTimeout(700);
    // Settings opens on a directory, and the help tips live on the pages it
    // lists — so this also checks a directory row gets you to one.
    if (await page.locator('.set-row').count() === 0) throw new Error('the avatar route did not reach the settings directory');
    await page.locator('.set-row', { hasText: 'Categories' }).first().tap({ force: true });
    await page.waitForTimeout(700);
    const tips = page.locator('.helptip-btn');
    const n = await tips.count();
    if (n === 0) throw new Error('no help tips on the Categories page');
    for (let i = 0; i < n; i++) {
      const btn = tips.nth(i);
      await btn.scrollIntoViewIfNeeded();
      await btn.evaluate((el) => el.click());
      await page.waitForTimeout(250);
      const box = await page.evaluate(() => {
        const b = document.querySelector('.helptip-bubble.is-open');
        if (!b) return null;
        const r = b.getBoundingClientRect();
        return { left: r.left, right: r.right, vw: document.documentElement.clientWidth };
      });
      if (!box) throw new Error('tip ' + i + ' did not open');
      if (box.left < -1 || box.right > box.vw + 1) throw new Error(`tip ${i} spans ${Math.round(box.left)}–${Math.round(box.right)} in a ${box.vw}px viewport`);
      await btn.evaluate((el) => el.click());
      await page.waitForTimeout(150);
    }
  });

  await test('mobile: settings hides biometric unlock on a device with no authenticator', async () => {
    await page.goto(BASE + '#/you/security', { waitUntil: 'load' });
    await page.waitForTimeout(900);
    await page.getByText('Auto-lock when in background', { exact: false }).waitFor(V);
    // headless chromium: no platform authenticator → toggle must be absent
    if (await page.getByText('Unlock with fingerprint / face').count() > 0) throw new Error('biometric toggle shown without authenticator');
  });

  await ctx.close();
  endShared();
}

// What a screen reader is handed, which is not the same question as whether
// the app is comprehensible through one — that still needs a person and a real
// device. This checks the tree: landmark structure, one h1 per view, no
// interactive node without an accessible name, nothing focusable that is
// hidden from assistive tech.
//
// Landmark navigation is one of the main ways a screen-reader user moves
// around a page, and the header and footer were plain divs, so it offered only
// nav and main.
await test('accessibility tree: landmarks, one h1, and every control named', async () => {
  const { ctx, page } = await ctxPage({ touch: true });
  const problems = [];
  // Read the tree over CDP rather than through page.accessibility, which was
  // removed upstream: CI installs the current Playwright while a local global
  // may be older, so the convenience API passing here proves nothing about
  // there. The session outlives each navigation.
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Accessibility.enable');
  for (const hash of ['#/today', '#/flow/list', '#/envelopes', '#/plan/debt', '#/you']) {
    await page.goto(BASE + hash, { waitUntil: 'load' });
    await page.waitForTimeout(1100);
    const dom = await page.evaluate(() => ({
      landmarks: [...document.querySelectorAll('header,nav,main,footer')]
        .filter((e) => e.getClientRects().length).map((e) => e.tagName.toLowerCase()),
      h1: [...document.querySelectorAll('h1')].map((e) => e.textContent.trim()),
      // A keyboard user can land on these; a screen reader cannot describe them.
      focusableHidden: [...document.querySelectorAll('button,a[href],input,select,textarea,[tabindex]')]
        .filter((e) => e.getClientRects().length && e.closest('[aria-hidden="true"]'))
        .map((e) => (e.getAttribute('aria-label') || e.textContent || e.tagName).trim().slice(0, 24)),
      // Live regions carry the notices; losing them makes the app silent about
      // things it is telling a sighted reader.
      live: document.querySelectorAll('[role=status],[role=alert],[aria-live]').length }));
    for (const want of ['header', 'nav', 'main', 'footer']) {
      if (!dom.landmarks.includes(want)) problems.push(hash + ': no <' + want + '> landmark');
    }
    if (dom.h1.length !== 1) problems.push(hash + ': ' + dom.h1.length + ' h1 elements');
    if (dom.focusableHidden.length) {
      problems.push(hash + ': focusable but hidden from AT — ' + dom.focusableHidden.slice(0, 2).join(', '));
    }
    if (!dom.live) problems.push(hash + ': no live region');

    // The AT tree itself: no button, link or field reaches it unnamed.
    const { nodes } = await cdp.send('Accessibility.getFullAXTree');
    const unnamed = nodes.filter((n) => {
      if (n.ignored) return false;
      const role = n.role && n.role.value;
      const name = ((n.name && n.name.value) || '').trim();
      return ['button', 'link', 'checkbox', 'textbox', 'combobox', 'tab', 'menuitem'].includes(role) && !name;
    }).map((n) => ({ role: n.role.value }));
    if (unnamed.length) {
      problems.push(hash + ': ' + unnamed.length + ' unnamed ' + unnamed[0].role + '(s) in the a11y tree');
    }
  }
  if (problems.length) throw new Error(problems.join(' | '));
  await ctx.close();
});

// WCAG 1.4.4 asks that text scale to 200% without losing content or function,
// and on a phone that is not a zoom control — it is the reader who has set a
// larger system font and gets this on every page. Nothing here covered it.
await test('text scaling: the layout holds at 200%', async () => {
  const { ctx, page } = await ctxPage({ touch: true });
  const problems = [];
  for (const hash of ['#/today', '#/flow/list', '#/envelopes', '#/plan/debt', '#/you']) {
    await page.goto(BASE + hash, { waitUntil: 'load' });
    await page.waitForTimeout(900);
    // A spread of real text at the ordinary root, to compare against. The
    // baseline is set explicitly because routing here is by hash: goto() does
    // not reload the document, so the 32px left by the previous route is
    // still in force and a growth check would be comparing 32px with 32px.
    const typeSample = () => page.evaluate(() => [...document.querySelectorAll('main *')]
      .filter((e) => !e.children.length && (e.textContent || '').trim().length > 2)
      .slice(0, 40).map((e) => parseFloat(getComputedStyle(e).fontSize)));
    await page.evaluate(() => { document.documentElement.style.fontSize = '16px'; });
    await page.waitForTimeout(250);
    const baseSizes = await typeSample();
    await page.evaluate(() => { document.documentElement.style.fontSize = '32px'; });
    await page.waitForTimeout(600);
    // The half of 1.4.4 that is easy to pass by accident. Every font-size in
    // this stylesheet used to be px, so the root below changed nothing and the
    // checks that follow reported "no damage" on a page that had ignored the
    // instruction entirely. Absence of overflow only means something once the
    // text has actually moved.
    const bigSizes = await typeSample();
    if (baseSizes.length && bigSizes.length) {
      const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
      const ratio = avg(bigSizes) / avg(baseSizes);
      if (ratio < 1.8) {
        problems.push(`${hash} ignores the root size (x${ratio.toFixed(2)} at 200%)`);
      }
    }
    const r = await page.evaluate(() => {
      const sc = document.querySelector('.app-scroll');
      const vw = sc.clientWidth;
      // Text outside the viewport only counts as lost if nothing between it
      // and the page can scroll to it — the month strip is a horizontal
      // scroller by design, and its off-window months are reachable.
      const lost = [...document.querySelectorAll('main *')].filter((e) => {
        if (e.children.length) return false;
        const t = (e.textContent || '').trim();
        if (!t) return false;
        const b = e.getBoundingClientRect();
        if (!b.width) return false;
        if (b.right <= vw + 1 && b.left >= -1) return false;
        let n = e;
        while (n && n !== document.body) {
          const c = getComputedStyle(n);
          if (/auto|scroll/.test(c.overflowX) && n.scrollWidth > n.clientWidth + 1) return false;
          n = n.parentElement;
        }
        return true;
      }).map((e) => e.textContent.trim().slice(0, 18)
        + ' [' + e.tagName.toLowerCase() + '.' + ((e.className || '').toString().split(' ')[0] || '?')
        + ' in .' + ((e.parentElement && (e.parentElement.className || '').toString().split(' ')[0]) || '?') + ']');
      const nav = document.querySelector('.cf-bottomnav');
      const nb = nav && getComputedStyle(nav).display !== 'none' ? nav.getBoundingClientRect() : null;
      return { slop: Math.max(sc.scrollWidth - sc.clientWidth,
                 document.documentElement.scrollWidth - document.documentElement.clientWidth),
        lost: [...new Set(lost)].slice(0, 3),
        // Nothing may be permanently parked under the fixed nav either.
        buried: nb ? (() => { sc.scrollTop = sc.scrollHeight;
          return [...document.querySelectorAll('main .cf-card, main button')]
            .filter((e) => { const b = e.getBoundingClientRect();
              return b.height > 0 && b.top > nb.top + 2; }).length; })() : 0 };
    });
    if (r.slop > 1) problems.push(hash + ' scrolls sideways ' + r.slop + 'px');
    if (r.lost.length) problems.push(hash + ' loses "' + r.lost.join('", "') + '"');
    if (r.buried) problems.push(hash + ' parks ' + r.buried + ' element(s) under the nav');
  }
  if (problems.length) throw new Error('at 200%: ' + problems.join(' | '));
  await ctx.close();
});

// The app animates a fair amount — sheets, swipes, the settling row, chart
// transitions — and someone who has asked their phone to stop that should get
// nothing moving at all.
await test('reduced motion: nothing animates when the reader has asked it not to', async () => {
  const ctx = await browser.newContext({ viewport: { width: 393, height: 852 },
    hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  await page.addInitScript(mkStub(false, true));
  await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
  await page.waitForTimeout(1400);
  const r = await page.evaluate(() => {
    const dur = (v) => Math.max(...String(v).split(',').map((x) => parseFloat(x) || 0));
    const moving = [...document.querySelectorAll('main *, .cf-bottomnav *')]
      .filter((e) => { const c = getComputedStyle(e);
        return dur(c.transitionDuration) > 0.05 || dur(c.animationDuration) > 0.05; })
      .map((e) => ((e.className || '') + '').split(' ')[0] || e.tagName);
    return { matches: matchMedia('(prefers-reduced-motion: reduce)').matches,
      moving: [...new Set(moving)].slice(0, 5), count: moving.length };
  });
  if (!r.matches) throw new Error('the preference did not reach the page');
  if (r.count) throw new Error(r.count + ' element(s) still animate: ' + r.moving.join(', '));
  await ctx.close();
});

// Help runs 22 phone screens across 39 headings, with a link index at the top
// and nothing after it: fifteen screens down, the way back was a long scroll.
//
// Settings had the same bar for the same reason and no longer needs it. It is
// a directory of pages now, not one 7.5-screen scroll, so the second half of
// this checks the opposite thing there — that neither the bar nor the index
// strip came back. An index is what a page grows when it is too long to read,
// and the answer to that was to stop it being one page.
await test('help keeps its section index, and settings no longer needs one', async () => {
  const { ctx, page } = await ctxPage({ touch: true });
  await page.goto(BASE + '#/help', { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  const top = await page.evaluate(() => {
    const n = document.querySelector('.section-nav');
    return { present: !!n, h: n ? Math.round(n.getBoundingClientRect().height) : 0,
      label: n ? n.innerText.replace(/\s+/g, ' ') : null,
      // Derived, not a literal: the bar's job is to count the sections that
      // are there, and hard-coding the number turns every new section into a
      // failing test about something else.
      sections: document.querySelectorAll('.cf-card[id^="help-"]').length,
      // The strip and the bar are the same index twice; on a phone only one
      // of them should be paying for space.
      strips: [...document.querySelectorAll('.settings-quicklinks')]
        .filter((e) => getComputedStyle(e).display !== 'none').length };
  });
  if (!top.present) throw new Error('#/help: no sticky section bar');
  if (top.h > 80) throw new Error('#/help: the bar is ' + top.h + 'px');
  if (top.strips) throw new Error('#/help: the index strip is still shown alongside the bar');
  if (!new RegExp(top.sections + ' sections').test(top.label)) {
    throw new Error('#/help: bar says "' + top.label + '", but the page has ' + top.sections + ' sections');
  }
  // It stays put, and it renames itself as you go.
  await page.evaluate(() => { const sc = document.querySelector('.app-scroll');
    sc.scrollTop = sc.scrollHeight * 0.6; });
  await page.waitForTimeout(700);
  const deep = await page.evaluate(() => {
    const n = document.querySelector('.section-nav');
    return { top: Math.round(n.getBoundingClientRect().top),
             label: n.innerText.replace(/\s+/g, ' ') };
  });
  if (deep.top > 2) throw new Error('#/help: the bar scrolled away (top ' + deep.top + ')');
  if (deep.label === top.label) throw new Error('#/help: the bar still says "' + deep.label + '" 60% down');

  // And it gets you anywhere in two taps.
  await page.locator('.section-nav-btn').tap({ force: true });
  await page.waitForTimeout(600);
  const sheet = await page.evaluate(() => ({
    items: document.querySelectorAll('.section-nav-item').length,
    sections: document.querySelectorAll('.cf-card[id^="help-"]').length,
    marked: document.querySelectorAll('.section-nav-item[aria-current]').length,
    minH: Math.min(...[...document.querySelectorAll('.section-nav-item')]
      .map((e) => Math.round(e.getBoundingClientRect().height))) }));
  if (sheet.items !== sheet.sections) throw new Error('the jump sheet lists ' + sheet.items + ' of the page\'s ' + sheet.sections + ' sections');
  if (sheet.marked !== 1) throw new Error(sheet.marked + ' sections marked as current');
  if (sheet.minH < 44) throw new Error('jump rows are ' + sheet.minH + 'px');
  const before = await page.evaluate(() => document.querySelector('.app-scroll').scrollTop);
  await page.evaluate(() => { const i = document.querySelectorAll('.section-nav-item');
    i[i.length - 1].click(); });
  await page.waitForTimeout(1100);
  const after = await page.evaluate(() => ({
    scrolled: document.querySelector('.app-scroll').scrollTop,
    closed: !document.querySelector('.modal-card') }));
  if (!after.closed) throw new Error('the jump sheet stayed open after choosing');
  if (after.scrolled === before) throw new Error('choosing a section did not move the page');

  // Settings: no bar, no strip, and short enough not to want either.
  await page.goto(BASE + '#/you', { waitUntil: 'load' });
  await page.waitForTimeout(1400);
  const you = await page.evaluate(() => {
    const sc = document.querySelector('.app-scroll');
    return { bar: document.querySelectorAll('.section-nav').length,
      strip: [...document.querySelectorAll('.settings-quicklinks')]
        .filter((e) => getComputedStyle(e).display !== 'none').length,
      screens: sc.scrollHeight / sc.clientHeight };
  });
  if (you.bar) throw new Error('Settings grew a section bar back');
  if (you.strip) throw new Error('Settings grew an index strip back');
  // It was 7.5 screens. The ceiling is what keeps it a directory: a page
  // added to the root rather than to a group would fail here.
  if (you.screens > 2.2) throw new Error('the settings directory is ' + you.screens.toFixed(1) + ' screens');
  await ctx.close();
});

// Export is something you do having read the month, not before it — and its
// "+ Add" is the bottom nav's compose button a second time.
await test('flow: the export bar sits under the ledger on a phone, over it on a desktop', async () => {
  const order = async (page) => page.evaluate(() => {
    const bar = document.querySelector('.budget-toolbar-row');
    const row = document.querySelector('main .budget-card-row, main .forecast-table tbody tr, main tbody tr');
    if (!bar || !row) return null;
    return { barAbove: bar.getBoundingClientRect().top < row.getBoundingClientRect().top,
      lens: getComputedStyle(document.querySelector('.budget-list-lens')).display };
  });
  const phone = await ctxPage({ touch: true });
  await phone.page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
  await phone.page.waitForTimeout(1300);
  const p = await order(phone.page);
  if (!p) throw new Error('no toolbar or no ledger row on the phone');
  if (p.barAbove) throw new Error('the export bar is still above the ledger on a phone');
  await phone.ctx.close();

  const desk = await ctxPage();
  await desk.page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
  await desk.page.waitForTimeout(1300);
  const d = await order(desk.page);
  if (!d) throw new Error('no toolbar or no ledger row on the desktop');
  // display:contents on desktop — the wrapper exists only for the phone rule.
  if (d.lens !== 'contents') throw new Error('the lens wrapper is ' + d.lens + ' on a desktop');
  if (!d.barAbove) throw new Error('the export bar moved on the desktop too');
  await desk.ctx.close();
});

// Contrast is a thing this app has already had to fix once at scale (295
// failing nodes), and it regressed twice since: the monthly-totals band kept
// the on-white green against its navy ground (2.08:1), and the dark theme's
// primary put white on #3E8C7C (4.00:1) under every primary button and active
// pill. Both were invisible to every other check here.
//
// Backgrounds are composited, not read flat — an 8%-opacity wash is the wash
// over what is behind it, and treating alpha as 1 invents failures that are
// not there. That mistake cost me four false findings before I caught it.
await test('contrast: every text node meets WCAG AA in both themes', async () => {
  const ROUTES = ['#/today', '#/flow/list', '#/plan/debt', '#/envelopes'];
  const problems = [];
  for (const dark of [false, true]) {
    const { ctx, page } = await ctxPage({ dark });
    for (const hash of ROUTES) {
      await page.goto(BASE + hash, { waitUntil: 'load' });
      await page.waitForTimeout(900);
      const found = await page.evaluate(() => {
        const parse = (c) => { const m = (c || '').match(/[\d.]+/g) || [];
          return { r: +m[0] || 0, g: +m[1] || 0, b: +m[2] || 0, a: m[3] === undefined ? 1 : +m[3] }; };
        const over = (f, b) => ({ r: f.r * f.a + b.r * (1 - f.a), g: f.g * f.a + b.g * (1 - f.a),
          b: f.b * f.a + b.b * (1 - f.a), a: 1 });
        const lum = (c) => { const [r, g, b] = [c.r, c.g, c.b].map((v) => { v /= 255;
          return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
          return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
        const out = [];
        document.querySelectorAll('main *').forEach((e) => {
          if (e.children.length) return;
          const t = (e.textContent || '').trim();
          if (!t || !e.getClientRects().length) return;
          const cs = getComputedStyle(e);
          if (cs.visibility === 'hidden' || +cs.opacity === 0) return;
          // WCAG 1.4.3 exempts an inactive user-interface component, and the
          // app dims disabled controls on purpose. Without this the month
          // navigator fails every December and every January, when one of its
          // two arrows has nowhere left to go.
          if (e.disabled || e.closest('[disabled],[aria-disabled="true"]')) return;
          const stack = []; let n = e;
          while (n) { const c = parse(getComputedStyle(n).backgroundColor); if (c.a > 0) stack.push(c);
            n = n.parentElement; }
          let bg = { r: 255, g: 255, b: 255, a: 1 };
          for (let i = stack.length - 1; i >= 0; i--) bg = over(stack[i], bg);
          const fg = over(parse(cs.color), bg);
          const l1 = lum(fg), l2 = lum(bg);
          const cr = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
          const size = parseFloat(cs.fontSize);
          const large = size >= 24 || (size >= 18.66 && +cs.fontWeight >= 700);
          const need = large ? 3 : 4.5;
          if (cr < need - 0.05) out.push(t.slice(0, 22) + ' ' + cr.toFixed(2) + ':1 (needs ' + need + ') '
            + cs.color + ' on rgb(' + [bg.r, bg.g, bg.b].map(Math.round).join(',') + ')');
        });
        return [...new Set(out)];
      });
      for (const f of found) problems.push((dark ? 'dark  ' : 'light ') + hash + '  ' + f);
    }
    await ctx.close();
  }
  if (problems.length) {
    // One line: the runner prints only the first line of a failure message.
    throw new Error(problems.length + ' text node(s) below AA \u2014 ' + problems.slice(0, 4).join(' | '));
  }
});

// The breakpoints were width-only, so rotating a phone crossed into the desktop
// layout: bottom nav gone, a 107px header taking 27% of a 390px-tall viewport,
// and Flow's first ledger row off screen at y=431.
// Splitting Settings into pages left the controls on those pages as they were,
// and they had drifted: ten distinct shapes across the seventeen, of which six
// were plain buttons that should have been two. Five classes restated a step
// of the button scale under their own name (.holiday-remove-btn,
// .year-active-btn, .copy-year-btn on dense, .reset-targets-btn on base) or
// hand-painted a state the pill vocabulary already had (.holiday-year-pill),
// and several buttons wore only a non-size modifier — --iconrow, --dangerwide
// — which names no step, so they fell to the no-modifier one and the same page
// action came out 13px on Accounts and 12px on Budget Years.
//
// The scale is the rule; this is the check that Settings still obeys it. It
// counts geometry, not class names, because the whole failure was classes that
// looked distinct and rendered identically — and the reverse.
await test('settings: its buttons resolve to the two steps of the scale', async () => {
  const { ctx, page } = await ctxPage({ touch: true });
  const PAGES = ['accounts', 'years', 'categories', 'money', 'holidays', 'reset', 'appearance',
    'threshold', 'notifications', 'household', 'backup', 'sync', 'templates', 'activity',
    'ai', 'security', 'danger'];
  const shapes = new Map();
  for (const id of PAGES) {
    await page.goto(BASE + '#/you/' + id, { waitUntil: 'load' });
    await page.waitForTimeout(700);
    const rows = await page.evaluate(() => [...document.querySelectorAll(
      // Buttons proper. The other affordances on these pages — the reorder
      // arrows, the row-as-button, the help tip, the switch, the year pill —
      // are deliberately not this shape and are not counted as it.
      '.set-detail .cf-btn, .set-detail .holiday-remove-btn, .set-detail .year-active-btn,'
      + ' .set-detail .copy-year-btn, .set-detail .reset-targets-btn')]
      .filter((e) => e.getClientRects().length)
      .map((e) => { const c = getComputedStyle(e);
        return { key: c.borderRadius + '|' + c.fontSize + '|' + c.fontWeight + '|' + c.padding,
          cls: e.className.toString().slice(0, 40),
          txt: (e.textContent || '').trim().slice(0, 14) }; }));
    for (const r of rows) {
      if (!shapes.has(r.key)) shapes.set(r.key, []);
      const ex = shapes.get(r.key);
      if (ex.length < 2) ex.push(id + ' "' + r.txt + '" (' + r.cls + ')');
    }
  }
  if (shapes.size === 0) throw new Error('no settings buttons found — the selector has drifted');
  if (shapes.size > 2) {
    throw new Error(shapes.size + ' button shapes across Settings: '
      + [...shapes].map(([k, v]) => k + ' — ' + v.join(', ')).join(' / '));
  }
  await ctx.close();
});

// Today's panels became full-bleed bands and every other screen kept its inset
// radius-10 cards, so a panel was one thing on one screen and another on the
// next — three padding shapes across the app (24 / 16 / 0). The band treatment
// is every view's now, and this is what holds it there.
await test('panels: every view draws them as full-bleed bands, one padding scale', async () => {
  const { ctx, page } = await ctxPage({ touch: true });
  const problems = [];
  const pads = new Set();
  for (const hash of ['#/today', '#/flow/list', '#/flow/calendar', '#/flow/curve', '#/flow/entries',
                      '#/envelopes', '#/plan/goals', '#/plan/debt', '#/plan/strategy', '#/help']) {
    await page.goto(BASE + hash, { waitUntil: 'load' });
    await page.waitForTimeout(900);
    const r = await page.evaluate(() => {
      const sc = document.querySelector('.app-scroll');
      const vw = sc.clientWidth;
      return { slop: sc.scrollWidth - vw, vw,
        cards: [...document.querySelectorAll('main .cf-page > .cf-card')]
          .filter((e) => e.getClientRects().length)
          .map((e) => { const b = e.getBoundingClientRect(); const c = getComputedStyle(e);
            return { cls: e.className.slice(0, 26), l: Math.round(b.left), r: Math.round(b.right),
              radius: c.borderRadius, pad: c.paddingLeft + '/' + c.paddingRight }; }) };
    });
    if (r.slop > 1) problems.push(hash + ': scrolls sideways by ' + r.slop + 'px');
    for (const c of r.cards) {
      if (c.l > 0.5 || c.r < r.vw - 0.5) problems.push(hash + ': ' + c.cls + ' is inset (' + c.l + '→' + c.r + ' of ' + r.vw + ')');
      if (parseFloat(c.radius) > 0.5) problems.push(hash + ': ' + c.cls + ' still has a ' + c.radius + ' radius');
      pads.add(c.pad);
    }
  }
  // 16px for a band, 0 for one wrapping a table or list that draws its own
  // edges. A third value means a panel has opted out again.
  const stray = [...pads].filter((p) => p !== '16px/16px' && p !== '0px/0px');
  if (stray.length) problems.push('panel paddings beyond the two: ' + stray.join(', '));
  if (problems.length) throw new Error(problems.slice(0, 5).join(' | '));
  await ctx.close();
});

// Nothing checked the manifest or the icons, which is how they sat on the
// pre-redesign palette (#1C2B3A navy, #F7F4EF ground) through the whole
// redesign, and how the same rounded-plate file came to be declared both "any"
// and "maskable" — two genuinely different images. Android crops a maskable
// icon to its own shape, so it must be opaque to the edges with everything
// important inside the 80%-diameter safe circle; the shipped one had
// transparent corners and an arrow tip at 83% of the half-width.
await test('app icons: the manifest matches the app, and the maskable icon is maskable', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  await page.waitForTimeout(1000);
  const problems = [];
  const manifest = await page.evaluate(() => fetch('/manifest.json').then((r) => r.json()));

  // The colour the app actually paints its header, read from the live token.
  const navy = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--navy').trim().toUpperCase());
  if ((manifest.theme_color || '').toUpperCase() !== navy) {
    problems.push('manifest theme_color is ' + manifest.theme_color + ', the app header is ' + navy);
  }
  const bg = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--bg').trim().toUpperCase());
  if ((manifest.background_color || '').toUpperCase() !== bg) {
    problems.push('manifest background_color is ' + manifest.background_color + ', the app ground is ' + bg);
  }
  // The boot splash and the status bar are the first thing an installed app
  // shows; they drifted off the header colour too.
  const meta = await page.evaluate(() =>
    (document.querySelector('meta[name=theme-color]') || {}).content || '');
  if (meta.toUpperCase() !== navy) problems.push('<meta theme-color> is ' + meta + ', the app header is ' + navy);

  // Review §2.7: long-press shortcuts on the installed icon.
  const sc = (manifest.shortcuts || []).map((x) => x.name + ' ' + x.url).join(' | ');
  if (!/Add entry .*\?add=1/.test(sc) || !/Today .*#\/today/.test(sc) || !/Envelopes .*#\/envelopes/.test(sc)) {
    problems.push('manifest shortcuts are ' + (sc || 'missing'));
  }
  const metas = await page.evaluate(() => [...document.querySelectorAll('meta[name=theme-color]')].map((m) => m.getAttribute('media') || ''));
  if (!metas.some((m) => /dark/.test(m)) || !metas.some((m) => /light/.test(m))) problems.push('theme-color is not given for both schemes: ' + JSON.stringify(metas));

  const maskables = (manifest.icons || []).filter((i) => /maskable/.test(i.purpose || ''));
  const anys = (manifest.icons || []).filter((i) => /(^|\s)any(\s|$)/.test(i.purpose || 'any'));
  if (!maskables.length) problems.push('no maskable icon declared');
  if (!anys.length) problems.push('no "any" icon declared');
  for (const m of maskables) {
    if (anys.some((a) => a.src === m.src)) {
      problems.push(m.src + ' is declared both any and maskable — those are different images');
    }
  }

  // Read each declared icon's pixels.
  const probe = async (src) => page.evaluate((s) => new Promise((res) => {
    const img = new Image();
    img.onerror = () => res({ missing: true });
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = img.naturalWidth; c.height = img.naturalHeight;
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(img, 0, 0);
      const W = c.width, H = c.height;
      const d = g.getImageData(0, 0, W, H).data;
      const at = (x, y) => { const i = (y * W + x) * 4; return [d[i], d[i+1], d[i+2], d[i+3]]; };
      const corners = [at(0,0), at(W-1,0), at(0,H-1), at(W-1,H-1)].map((p) => p[3]);
      // The plate is whatever the icon paints just inside its left edge, at
      // mid-height; the mark is anything far from it.
      const plate = at(Math.round(W * 0.06), Math.round(H / 2));
      const far = (p) => Math.abs(p[0]-plate[0]) + Math.abs(p[1]-plate[1]) + Math.abs(p[2]-plate[2]) > 90 && p[3] > 40;
      const cx = W/2, cy = H/2, R = W * 0.4;
      let outside = 0, furthest = 0;
      for (let x = 0; x < W; x += 2) for (let y = 0; y < H; y += 2) {
        if (!far(at(x,y))) continue;
        const r = Math.hypot(x-cx, y-cy);
        if (r > furthest) furthest = r;
        if (r > R) outside++;
      }
      res({ W, H, corners, plate: plate.slice(0,3), outside, furthest: furthest / (W/2) });
    };
    img.src = s;
  }), src);

  for (const ic of manifest.icons || []) {
    const r = await probe('/' + ic.src);
    if (r.missing) { problems.push(ic.src + ' does not load'); continue; }
    const [wantW, wantH] = (ic.sizes || '').split('x').map(Number);
    if (r.W !== wantW || r.H !== wantH) {
      problems.push(ic.src + ' is ' + r.W + 'x' + r.H + ' but declares ' + ic.sizes);
    }
    // Every plate is the app's navy, whatever the icon's purpose.
    const hex = '#' + r.plate.map((v) => v.toString(16).padStart(2,'0')).join('').toUpperCase();
    if (hex !== navy) problems.push(ic.src + ' plate is ' + hex + ', the app header is ' + navy);
    if (/maskable/.test(ic.purpose || '')) {
      if (r.corners.some((a) => a !== 255)) {
        problems.push(ic.src + ' is maskable but has transparent corners (' + r.corners.join(',') + ')');
      }
      if (r.outside) {
        problems.push(ic.src + ': ' + r.outside + ' mark pixels outside the 80% safe circle, furthest at '
          + Math.round(r.furthest * 100) + '%');
      }
    }
  }

  // iOS masks this itself and composites transparency onto black.
  const apple = await page.evaluate(() =>
    (document.querySelector('link[rel="apple-touch-icon"]') || {}).getAttribute?.('href') || '');
  if (!apple) problems.push('no apple-touch-icon');
  else {
    const r = await probe('/' + apple);
    if (r.missing) problems.push('apple-touch-icon ' + apple + ' does not load');
    else if (r.corners.some((a) => a !== 255)) {
      problems.push('apple-touch-icon ' + apple + ' has transparent corners — iOS composites those onto black');
    }
  }
  if (problems.length) throw new Error(problems.join(' | '));
  await ctx.close();
});

// The ledger's opening-balance row painted its checkbox and day cells
// --amberLt inline while the row itself is --stripe, so a 68px block of a
// different colour sat at its head in both themes. It was left over from a
// design where the whole row was amber; the totals row does the same thing
// with --navy on a navy row, which is why only this one showed a seam.
await test('ledger: the opening-balance row is one colour across its width', async () => {
  const { ctx, page } = await ctxPage();
  const problems = [];
  for (const dark of [false, true]) {
    const ctx2 = dark ? await browser.newContext({ colorScheme: 'dark' }) : null;
    const pg = dark ? await ctx2.newPage() : page;
    if (dark) await pg.addInitScript(mkStub(true, true));
    await pg.goto(BASE + '#/flow/list', { waitUntil: 'load' });
    await pg.waitForTimeout(1200);
    const r = await pg.evaluate(() => {
      const rows = { openbal: document.querySelector('.openbal-row'),
                     totals: document.querySelector('.budget-totals-row') };
      const out = {};
      for (const [k, tr] of Object.entries(rows)) {
        if (!tr) { out[k] = null; continue; }
        const rowBg = getComputedStyle(tr).backgroundColor;
        // A cell painting nothing shows the row through; one painting its own
        // colour has to paint the same colour.
        const odd = [...tr.children].map((td) => {
          const bg = getComputedStyle(td).backgroundColor;
          return /rgba\(0, 0, 0, 0\)|transparent/.test(bg) || bg === rowBg
            ? null : (td.className.split(' ')[0] || 'td') + ' ' + bg;
        }).filter(Boolean);
        out[k] = { rowBg, odd, cells: tr.children.length };
      }
      out.headCells = (document.querySelector('table thead tr') || { children: [] }).children.length;
      return out;
    });
    const tag = dark ? 'dark' : 'light';
    if (!r.openbal) { problems.push(tag + ': no opening-balance row'); }
    else {
      if (r.openbal.odd.length) problems.push(tag + ': opening-balance cells off the row colour — ' + r.openbal.odd.join(', '));
      // Cell counts have to match the header or the columns would not line up.
      if (r.headCells && r.openbal.cells !== r.headCells) {
        problems.push(tag + ': the row has ' + r.openbal.cells + ' cells for ' + r.headCells + ' headings');
      }
    }
    if (r.totals && r.totals.odd.length) problems.push(tag + ': totals cells off the row colour — ' + r.totals.odd.join(', '));
    if (ctx2) await ctx2.close();
  }
  if (problems.length) throw new Error(problems.join(' | '));
  await ctx.close();
});

// The gap between one panel and the next was 0, 4, 8, 10, 12, 14, 16 or 20px
// depending on which margin class the widget happened to carry — eight values
// across ten views, none of them a decision. Worst was the runway card, which
// carried none at all and sat flush against the panel below it. The stack owns
// the rhythm now; this is what stops a ninth value appearing.
await test('panels: one vertical rhythm, every view and every width', async () => {
  const { ctx, page } = await ctxPage({ touch: true });
  const problems = [];
  for (const [w, h] of [[390, 844], [820, 900], [1400, 900]]) {
    await page.setViewportSize({ width: w, height: h });
    for (const hash of ['#/today', '#/flow/list', '#/flow/curve', '#/flow/entries',
                        '#/envelopes', '#/plan/goals', '#/plan/debt', '#/help', '#/alerts', '#/you']) {
      await page.goto(BASE + hash, { waitUntil: 'load' });
      await page.waitForTimeout(800);
      const gaps = await page.evaluate(() => {
        const root = document.querySelector('main > .cf-page');
        if (!root) return [];
        // Sorted by position, not source order: Forecast's export bar is
        // moved below the ledger with `order`, and a rhythm is what the eye
        // sees down the page rather than what the markup happens to say.
        const kids = [...root.children].filter((e) => e.getClientRects().length)
          .map((e) => e.getBoundingClientRect())
          .sort((a, b) => a.top - b.top);
        const out = [];
        for (let i = 1; i < kids.length; i++) out.push(Math.round(kids[i].top - kids[i - 1].bottom));
        return out;
      });
      for (const g of new Set(gaps)) {
        if (g !== 16) problems.push(`${w}px ${hash}: a ${g}px gap between panels`);
      }
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  if (problems.length) throw new Error([...new Set(problems)].slice(0, 6).join(' | '));
  await ctx.close();
});

// Two screens each carried a bar restating something the alerts centre already
// says: Today's spending insight, and Forecast's "N events below your
// threshold" — which counted events, the thing the alerts page stopped doing.
// The centre is where they live; the screens that compute them do not also
// announce them.
await test('notices: the screens that compute a finding do not also announce it', async () => {
  const { ctx, page } = await ctxPage({ touch: true,
    stub: (t) => t.replace(/openingBalance: 1250000/g, 'openingBalance: -4200000') });
  const problems = [];
  for (const hash of ['#/today', '#/flow/curve', '#/plan/debt', '#/envelopes']) {
    await page.goto(BASE + hash, { waitUntil: 'load' });
    await page.waitForTimeout(1100);
    const found = await page.evaluate(() => {
      const stack = document.querySelector('.notice-stack');
      // The app-level stack is the one bar a view is allowed to carry, and it
      // is not the view's own.
      return [...document.querySelectorAll('main .notice')]
        .filter((e) => !stack || !stack.contains(e))
        .map((e) => (e.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 44));
    });
    for (const f of found) problems.push(hash + ': "' + f + '"');
  }
  if (problems.length) throw new Error('page-level notices outside the stack: ' + problems.join(' | '));
  // And the insight is still reachable — in the centre.
  await page.goto(BASE + '#/alerts', { waitUntil: 'load' });
  await page.waitForTimeout(1100);
  const inCentre = await page.evaluate(() => [...document.querySelectorAll('.alerts-finding')]
    .map((e) => (e.innerText || '').replace(/\s+/g, ' ')));
  if (!inCentre.some((f) => /spending/i.test(f))) {
    throw new Error('the spending insight left Today without arriving in the centre: ' + inCentre.join(' | '));
  }
  await ctx.close();
});

// The heading and the export toolbar sat on the page ground above a white
// table, so one widget read as a label floating over a card.
await test('monthly summary: its heading and toolbar are inside its card', async () => {
  const { ctx, page } = await ctxPage({ touch: true });
  await page.goto(BASE + '#/reports', { waitUntil: 'load' });
  await page.waitForTimeout(1400);
  const r = await page.evaluate(() => {
    const card = document.querySelector('.summary-card');
    if (!card) return { missing: true };
    const head = card.querySelector(':scope > .summary-head');
    const title = head && head.querySelector('.cf-section-title-text, .section-title');
    const bar = head && head.querySelector('.summary-toolbar-row');
    const cb = card.getBoundingClientRect();
    const tb = title && title.getBoundingClientRect();
    // The table itself is wider than the phone and scrolls inside .hscroll;
    // what has to reach the card's edges is that scroller, not the table.
    const scroller = card.querySelector('.hscroll') || card.querySelector('table');
    return { missing: false, head: !!head, title: !!title, bar: !!bar,
      inside: tb ? tb.top >= cb.top - 0.5 && tb.bottom <= cb.bottom + 0.5 : false,
      // A flat card wraps its table flush, so the rows still reach the edges.
      pad: getComputedStyle(card).paddingLeft,
      tableFull: scroller ? Math.round(scroller.getBoundingClientRect().width) === Math.round(cb.width) : null,
      // Nothing of the widget left outside it.
      strays: document.querySelectorAll('main .cf-page > .summary-toolbar-row').length };
  });
  if (r.missing) throw new Error('no .summary-card on Today');
  if (!r.head || !r.title || !r.bar) throw new Error('the card does not hold both the heading and the toolbar: ' + JSON.stringify(r));
  if (!r.inside) throw new Error('the heading renders outside its card');
  if (r.strays) throw new Error(r.strays + ' summary toolbar(s) still on the page ground');
  if (r.pad !== '0px') throw new Error('the flat card gained ' + r.pad + ' of padding, insetting its table');
  if (r.tableFull === false) throw new Error('the table\'s scroller no longer reaches the card edges');
  await ctx.close();
});

// The nav-clearance rule that keeps the footer out from under the bottom nav
// was written for the landscape fix and landed inside the (max-height:500px)
// block, so it only ever ran on a rotated phone. In portrait the scroller had
// no bottom padding at all and Privacy, Terms and the build stamp sat under
// the fixed nav on every route — a thing you could not see without scrolling
// to the very bottom and looking, which is why nothing caught it. This checks
// the orientation the app is actually held in as well as the other one.
await test('footer: Privacy, Terms and the build stamp clear the bottom nav', async () => {
  const { ctx, page } = await ctxPage({ touch: true });
  const problems = [];
  for (const [w, h] of [[390, 844], [320, 568], [844, 390]]) {
    await page.setViewportSize({ width: w, height: h });
    for (const hash of ['#/today', '#/flow/list', '#/you', '#/help']) {
      await page.goto(BASE + hash, { waitUntil: 'load' });
      await page.waitForTimeout(900);
      await page.evaluate(() => { const sc = document.querySelector('.app-scroll');
        sc.scrollTop = sc.scrollHeight; });
      await page.waitForTimeout(400);
      const r = await page.evaluate(() => {
        const nav = document.querySelector('.cf-bottomnav');
        if (!nav || !nav.getClientRects().length) return null;
        const navTop = nav.getBoundingClientRect().top;
        return [...document.querySelectorAll('.app-footer a, .app-footer .build-version-tag')]
          .filter((e) => e.getClientRects().length)
          .map((e) => ({ t: (e.textContent || '').trim().slice(0, 14),
                         over: Math.round(e.getBoundingClientRect().bottom - navTop) }))
          .filter((x) => x.over > 0);
      });
      if (r === null) continue;
      for (const x of r) problems.push(`${w}x${h} ${hash}: "${x.t}" is ${x.over}px under the nav`);
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  if (problems.length) throw new Error(problems.slice(0, 4).join(' | '));
  await ctx.close();
});

await test('landscape: a rotated phone is still treated as a phone', async () => {
  const ctx = await browser.newContext({ viewport: { width: 844, height: 390 },
    hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  await page.addInitScript(mkStub(false, true));
  await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
  await page.waitForTimeout(1400);
  const r = await page.evaluate(() => {
    const nav = document.querySelector('.cf-bottomnav');
    const hdr = document.querySelector('.tab-bar-outer');
    const row = document.querySelector('main .budget-card-row');
    return { navShown: !!nav && getComputedStyle(nav).display !== 'none',
      navH: nav ? Math.round(nav.getBoundingClientRect().height) : 0,
      hdrH: hdr ? Math.round(hdr.getBoundingClientRect().height) : 0,
      desktopTabs: !!document.querySelector('.tab-bar') &&
        getComputedStyle(document.querySelector('.tab-bar')).display !== 'none',
      firstRowTop: row ? Math.round(row.getBoundingClientRect().top) : null,
      vh: window.innerHeight };
  });
  if (!r.navShown) throw new Error('the bottom nav is hidden in landscape');
  if (r.desktopTabs) throw new Error('the desktop tab bar is showing on a rotated phone');
  // The header is the band that has to give when height is the scarce axis.
  if (r.hdrH > 56) throw new Error('the header is ' + r.hdrH + 'px of a ' + r.vh + 'px viewport');
  if ((r.navH + r.hdrH) / r.vh > 0.30) {
    throw new Error('nav + header take ' + Math.round((r.navH + r.hdrH) / r.vh * 100) + '% of the viewport');
  }
  await ctx.close();
});

// Sheets trapped focus but never took it, so one opened with the reader still
// standing outside it and a screen reader was never told it appeared.
await test('sheets: opening one moves focus into it', async () => {
  const { ctx, page } = await ctxPage({ touch: true });
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  await page.waitForTimeout(1200);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('cf:quickadd')));
  await page.waitForTimeout(600);
  const r = await page.evaluate(() => {
    const card = document.querySelector('.modal-card');
    return { open: !!card, inside: !!(card && card.contains(document.activeElement)),
      // The card takes it, not a text field — focusing an input opens the
      // phone keyboard over the sheet you have just been shown.
      onInput: document.activeElement && document.activeElement.tagName === 'INPUT' };
  });
  if (!r.open) throw new Error('the sheet did not open');
  if (!r.inside) throw new Error('focus stayed outside the open sheet');
  if (r.onInput) throw new Error('focus landed on a text field, which opens the keyboard');
  await ctx.close();
});

// MOBILE-UI-AUDIT called this out and it had got worse, not better: Flow spent
// 553px of an 844px phone screen before the first ledger row, and Forecast 751.
// The single biggest item was four KPI tiles in a 2x2 grid above the rows they
// summarise, and on Forecast two cards that each wrapped one control.
await test('flow: you can see the ledger without scrolling past a screen of chrome', async () => {
  // spansYearEnd: one of the three lenses below is the ninety-day forecast, so
  // in late December this needs a household that has somewhere to project into.
  const { ctx, page } = await ctxPage({ touch: true, stub: spansYearEnd });
  const topOfFirstRow = async () => page.evaluate(() => {
    const r = document.querySelector('main .budget-card-row, main .cal-cell, main .forecast-table tbody tr');
    return r ? Math.round(r.getBoundingClientRect().top) : null;
  });
  // Budgets: the numbers here are ceilings with room in them, not targets. They
  // exist so a band added above the rows later fails here rather than quietly
  // pushing them off the screen again.
  for (const [hash, budget] of [['#/flow/list', 470], ['#/flow/calendar', 360], ['#/flow/curve', 660]]) {
    await page.goto(BASE + hash, { waitUntil: 'load' });
    await page.waitForTimeout(1200);
    const top = await topOfFirstRow();
    if (top == null) throw new Error('no content row found on ' + hash);
    if (top > budget) throw new Error(hash + ': ' + top + 'px of chrome before the first row (budget ' + budget + ')');
  }

  // The month's four totals are one line until asked for, and the line states
  // the answer rather than just labelling the control.
  await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
  await page.waitForTimeout(1200);
  const shut = await page.evaluate(() => {
    const l = document.querySelector('.month-summary-line');
    return { text: l ? l.innerText.replace(/\s+/g, ' ') : null,
             expanded: l ? l.getAttribute('aria-expanded') : null,
             tiles: document.querySelectorAll('.month-summary .kpi-card').length,
             h: l ? Math.round(l.getBoundingClientRect().height) : null };
  });
  if (!shut.text) throw new Error('no month summary line');
  if (shut.tiles) throw new Error('the four tiles are open before anyone asked');
  if (!/surplus|shortfall/.test(shut.text)) throw new Error('the line does not say the answer: ' + shut.text);
  if (!/closes/.test(shut.text)) throw new Error('the line does not carry the closing balance: ' + shut.text);
  if (shut.h < 44) throw new Error('the summary line is ' + shut.h + 'px, under the touch floor');
  await page.locator('.month-summary-line').tap({ force: true });
  await page.waitForTimeout(500);
  const open = await page.evaluate(() => ({
    tiles: document.querySelectorAll('.month-summary .kpi-card').length,
    expanded: document.querySelector('.month-summary-line').getAttribute('aria-expanded'),
    // All four figures, not a subset: the collapse must not have quietly
    // dropped one. (The year-over-year sub-lines only exist when a previous
    // year is configured, which this fixture has not, so they are not the
    // thing to assert on here.)
    labels: [...document.querySelectorAll('.month-summary .kpi-card .kpi-label')]
      .map((e) => e.textContent.trim()) }));
  if (open.tiles !== 4 || open.expanded !== 'true') throw new Error('expanding gave ' + open.tiles + ' tiles');
  for (const want of ['Total Income', 'Total Expenses', 'Surplus/Shortfall', 'Closing Balance']) {
    if (!open.labels.includes(want)) throw new Error('the collapse dropped "' + want + '"');
  }

  // Forecast's two controls are plain rows on a phone, not two card shells.
  await page.goto(BASE + '#/flow/curve', { waitUntil: 'load' });
  await page.waitForTimeout(1200);
  const boxed = await page.evaluate(() => [...document.querySelectorAll('.forecast-setup')]
    .filter((e) => { const c = getComputedStyle(e);
      return c.borderTopWidth !== '0px' || parseFloat(c.paddingTop) > 0; }).length);
  if (boxed) throw new Error(boxed + ' forecast control block(s) still carry card chrome on a phone');
  await ctx.close();
});

// Envelopes gave its rows 320px of a 390px screen, because the list sat inside
// the card's side padding — and a category name plus two amounts on one line is
// exactly the row that cannot afford it.
await test('envelopes: the rows use the width the screen has', async () => {
  const { ctx, page } = await ctxPage({ touch: true });
  await page.goto(BASE + '#/envelopes', { waitUntil: 'load' });
  await page.waitForTimeout(1300);
  const r = await page.evaluate(() => {
    const sc = document.querySelector('.app-scroll');
    const rows = [...document.querySelectorAll('.bva-row')].filter((e) => e.getClientRects().length);
    return { n: rows.length, vw: sc.clientWidth,
      slop: sc.scrollWidth - sc.clientWidth,
      widest: rows.length ? Math.round(Math.max(...rows.map((e) => e.getBoundingClientRect().width))) : 0,
      // Not scrollWidth on the row: the kebab's 44px touch halo is an
      // absolutely-positioned pseudo-element that overshoots its own 24px box
      // by design, and every row would report 11px of "overflow" that is not
      // there. What matters is whether anything is actually pushed off screen.
      clipped: rows.flatMap((e) => [...e.querySelectorAll('*')])
        .filter((e) => { const b = e.getBoundingClientRect();
          return b.width > 0 && (b.right > sc.clientWidth + 1 || b.left < -1); }).length };
  });
  if (!r.n) throw new Error('no envelope rows rendered');
  if (r.slop > 1) throw new Error('envelopes scroll sideways by ' + r.slop + 'px');
  if (r.clipped) throw new Error(r.clipped + ' element(s) in the envelope rows are pushed off screen');
  if (r.widest < r.vw - 60) throw new Error('rows are ' + r.widest + 'px in a ' + r.vw + 'px viewport');
  await ctx.close();
});

// The AI report only exists once one has been generated, so nothing in this
// suite had ever rendered one — and it was scrolling sideways by 66px on a
// 390px phone, because .ai-report-grid used a bare 1fr. `1fr` is
// `minmax(auto,1fr)`, so the track floors at min-content, and a report section
// is full of long unbreakable tokens. That is the fourth time this exact bug
// has landed in this codebase; this test is here so it is the last.
const AI_REPORT_FIXTURE = (t) => t + `
try{localStorage.setItem('cf_ai_report_v2_2026', JSON.stringify({ ts: Date.now(), report: {
  score: 4,
  score_rationale: "Spending exceeds income and the balance goes negative in the autumn.",
  executive_summary: ["Expenses of **$233,304** outrun income of **$209,464**, a shortfall of **$23,841**.",
    "The balance falls below zero on **56 of the next 90 days**, low of **-$4,835**."],
  priority_actions: ["Move **$1,138/month** into the emergency fund.",
    "Redirect the **CC-Triangle MC** minimum once it clears."],
  cash_flow_risk: ["The Sep 17 Trailer Payment is the first negative date."],
  budget_performance: ["August spending is 10% below the six-month average."],
  spending_analysis: ["Housing and debt service are 71% of outgoings."],
  debt_management: ["Avalanche saves **$21,799** against Snowball."],
  income_analysis: ["Income is stable but concentrated in one employer."],
  savings_goals: ["Emergency fund is 39% funded."]
}}));}catch(e){}
`;

await test('plan: a generated AI report fits the phone it is read on', async () => {
  const { ctx, page } = await ctxPage({ touch: true, stub: AI_REPORT_FIXTURE });
  await page.goto(BASE + '#/plan/insights', { waitUntil: 'load' });
  await page.waitForTimeout(1800);
  const r = await page.evaluate(() => {
    const sc = document.querySelector('.app-scroll');
    const secs = [...document.querySelectorAll('.ai-section-card')];
    const ql = document.querySelector('.ai-quicklinks');
    return { slop: Math.max(sc.scrollWidth - sc.clientWidth,
                            document.documentElement.scrollWidth - document.documentElement.clientWidth),
      sections: secs.length,
      overWide: secs.filter((e) => e.getBoundingClientRect().width > sc.clientWidth + 1).length,
      qlH: ql ? Math.round(ql.getBoundingClientRect().height) : null,
      // The intro describes a report you do not have; once you do it is three
      // lines above the thing it describes.
      intro: !!document.querySelector('.ai-subtitle') };
  });
  if (r.sections < 8) throw new Error('only ' + r.sections + ' report sections rendered — the fixture did not land');
  if (r.slop > 1) throw new Error('the report scrolls sideways by ' + r.slop + 'px');
  if (r.overWide) throw new Error(r.overWide + ' section(s) wider than the viewport');
  if (r.intro) throw new Error('the empty-state intro is still shown over a finished report');
  // Eight jump links as a two-column grid cost 208px before the content.
  if (r.qlH > 80) throw new Error('the report quicklinks are ' + r.qlH + 'px tall');
  await ctx.close();
});

// Goals carried the same nesting the debts did, and the target date rode
// inside the name on a margin, so a long name shoved it along and it read as
// part of the title.
await test('plan: goals are flat rows and the name does not fight the date', async () => {
  const GOALS = (t) => t.replace('goals: [],', 'goals: ' + JSON.stringify([
    { id: 'g1', name: 'Emergency fund — 6 months expenses', target: 3000000, saved: 1180000,
      monthly: 50000, targetDate: '2027-12-01', createdAt: '2026-01-02T00:00:00.000Z' },
    { id: 'g2', name: 'New roof', target: 2500000, saved: 2500000, monthly: 25000,
      targetDate: '2026-11-01', createdAt: '2026-01-02T00:00:00.000Z' }
  ]) + ',');
  const { ctx, page } = await ctxPage({ touch: true, stub: GOALS });
  await page.goto(BASE + '#/plan/goals', { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  const r = await page.evaluate(() => {
    const sc = document.querySelector('.app-scroll');
    const rows = [...document.querySelectorAll('.goal-list > .goal-row-cursor')];
    return { n: rows.length, slop: sc.scrollWidth - sc.clientWidth,
      clipped: rows.filter((e) => { const n = e.querySelector('.goal-name');
        return n && n.scrollWidth > n.clientWidth + 1; }).length,
      // The date belongs on the meta line, not inside the title.
      dateInTitle: rows.filter((e) => {
        const n = e.querySelector('.goal-name');
        return n && n.querySelector('.goal-target-date'); }).length,
      dateInMeta: rows.filter((e) => e.querySelector('.goal-footer-row .goal-target-date')).length,
      // Rows are separated by a rule, not each boxed inside the card.
      boxed: rows.filter((e) => e.querySelector('.cf-card')).length };
  });
  if (r.n !== 2) throw new Error(r.n + ' goal rows rendered, expected 2');
  if (r.slop > 1) throw new Error('goals scroll sideways by ' + r.slop + 'px');
  if (r.clipped) throw new Error(r.clipped + ' goal name(s) do not fit their line');
  if (r.dateInTitle) throw new Error('the target date is still inside the goal title');
  if (r.dateInMeta !== 2) throw new Error('the target date is missing from the meta line');
  if (r.boxed) throw new Error('a goal row still nests a card inside itself');
  await ctx.close();
});

// Plan used to nest a card per debt inside a card inside the page gutter:
// 96px of a 390px screen spent on chrome before a figure, which is why a name
// like "CC-Scotia Line of Credit" wrapped to three lines and the balance was
// printed twice. And the strategy screen stacked Avalanche and Snowball as two
// cards, so the comparison it exists for never fit on screen at once.
const DEBT_FIXTURE = (() => {
  const names = [['Mortgage', 56189484, 5.34, 418332], ['Tractor Payment', 5216725, 0.03, 73475],
    ['CC-Scotia Infinite Visa', 3093431, 20.99, 60000], ['CC-Scotia Line of Credit', 2900097, 11.05, 30000],
    ['Truck Payment', 2744635, 4.08, 138004], ['CC-Amex', 4796691, 19.99, 90000],
    ['CC-Triangle MC', 812344, 19.99, 25000], ['Car Payment', 1899000, 6.49, 38500],
    ['Trailer Payment (Term 2)', 2210000, 7.99, 41000]];
  const d = {};
  names.forEach(([label, balance, rate, payment], i) => { d['manual_' + (i + 1)] = { label, balance, rate, payment }; });
  return (t) => t.replace('goals: [],', 'goals: [], debtData: ' + JSON.stringify(d) + ',');
})();

// The stat tiles are one component, KpiCard, in one kind of grid — and they
// were bands on Today and a raft of inset rounded boxes on Flow's month
// summary and Plan's debt tracker. The difference was only where the grid
// sits: Today's are direct children of the page, the other two are inside a
// panel, and the band rule reached the page but not the panel. A band reaches
// the edges of whatever holds it.
await test('stat tiles: one band, wherever the grid happens to sit', async () => {
  const { ctx, page } = await ctxPage({ touch: true, stub: DEBT_FIXTURE });
  const problems = [];
  const read = async (where) => page.evaluate(() => {
    const sc = document.querySelector('.app-scroll');
    const vw = sc.clientWidth;
    return [...document.querySelectorAll('main .glance-grid, main .kpi-grid, main .kpi-grid-4')]
      .filter((e) => e.getClientRects().length)
      .map((e) => {
        const b = e.getBoundingClientRect();
        const cell = [...e.children].filter((c) => c.getClientRects().length)[0];
        const cs = cell ? getComputedStyle(cell) : {};
        return { cls: e.className.trim().split(/\s+/)[0], vw,
          left: Math.round(b.left), right: Math.round(b.right),
          gap: getComputedStyle(e).gap,
          radius: parseFloat(cs.borderRadius || '0'),
          border: parseFloat(cs.borderTopWidth || '0') };
      });
  });
  const check = (where, grids) => {
    if (!grids.length) { problems.push(where + ': no tile grid found — the fixture or selector has drifted'); return; }
    for (const g of grids) {
      if (g.left > 0.5 || g.right < g.vw - 0.5) {
        problems.push(where + ' .' + g.cls + ' is inset (' + g.left + '→' + g.right + ' of ' + g.vw + ')');
      }
      // 1px gaps painted --border are what divides the cells; a larger gap
      // means they are floating as separate boxes again.
      if (!/^1px/.test(g.gap)) problems.push(where + ' .' + g.cls + ' has a ' + g.gap + ' gap between cells');
      if (g.radius > 0.5) problems.push(where + ' .' + g.cls + ' cells still have a ' + g.radius + 'px radius');
      if (g.border > 0.5) problems.push(where + ' .' + g.cls + ' cells still have their own border');
    }
  };

  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  await page.waitForTimeout(1200);
  check('#/today', await read());

  await page.goto(BASE + '#/plan/debt', { waitUntil: 'load' });
  await page.waitForTimeout(1200);
  check('#/plan/debt', await read());

  // The month summary keeps its tiles a tap below the one-line answer.
  await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
  await page.waitForTimeout(1200);
  await page.locator('.month-summary-line').first().click({ force: true });
  await page.waitForTimeout(700);
  check('#/flow/list', await read());

  if (problems.length) throw new Error(problems.slice(0, 6).join(' | '));
  await ctx.close();
});

await test('plan: debts are flat rows, and the strategies are one comparison', async () => {
  const { ctx, page } = await ctxPage({ touch: true, stub: DEBT_FIXTURE });
  await page.goto(BASE + '#/plan/debt', { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  const debt = await page.evaluate(() => {
    const items = [...document.querySelectorAll('.debt-item')];
    const sc = document.querySelector('.app-scroll');
    return { n: items.length, slop: sc.scrollWidth - sc.clientWidth,
      // The name must fit its line: the old layout wrapped long ones to three.
      clipped: items.filter((e) => { const n = e.querySelector('.debt-item-name');
        return n && n.scrollWidth > n.clientWidth + 1; }).length,
      tallest: Math.max(...items.map((e) => Math.round(e.getBoundingClientRect().height))),
      // Nothing may re-nest a bordered box inside the row.
      nested: items.filter((e) => e.querySelector('.cf-card')).length,
      // The balance is stated once per debt, not once beside the sparkline and
      // again in a stats grid below it.
      dupBal: items.filter((e) => (e.innerText.match(/\$561,894\.84/g) || []).length > 1).length };
  });
  if (debt.n < 9) throw new Error('only ' + debt.n + ' debt rows rendered — the fixture did not land');
  if (debt.slop > 1) throw new Error('the debt list scrolls sideways by ' + debt.slop + 'px');
  if (debt.clipped) throw new Error(debt.clipped + ' debt name(s) do not fit their line');
  if (debt.nested) throw new Error('a debt row still nests a card inside itself');
  if (debt.dupBal) throw new Error('a debt still prints its balance twice');
  if (debt.tallest > 130) throw new Error('tallest debt row is ' + debt.tallest + 'px');

  await page.goto(BASE + '#/plan/strategy', { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  const strat = await page.evaluate(() => {
    const t = document.querySelector('.strat-table');
    const inc = document.querySelector('.strat-include-row');
    return { table: !!t,
      cols: t ? [...t.querySelectorAll('thead th')].map((e) => e.textContent.trim()) : [],
      // Both answers to each question on one row is the whole point.
      rows: t ? [...t.querySelectorAll('tbody tr')].map((r) =>
        [...r.querySelectorAll('td')].length) : [],
      order: document.querySelectorAll('.strat-order-list li').length,
      incH: inc ? Math.round(inc.getBoundingClientRect().height) : null,
      incText: inc ? inc.innerText.replace(/\s+/g, ' ') : null,
      chips: document.querySelectorAll('.strat-debt-toggle').length,
      // "-1 months saved" is not a sentence; a negative saving reads as a cost.
      negSaved: (document.body.innerText.match(/-\d+ months? (less|saved)/g) || []).length };
  });
  if (!strat.table) throw new Error('no comparison table');
  if (!/Avalanche/.test(strat.cols.join(' ')) || !/Snowball/.test(strat.cols.join(' '))) {
    throw new Error('the table does not name both strategies: ' + strat.cols.join(' | '));
  }
  if (!strat.rows.every((n) => n === 2)) throw new Error('a table row does not carry both answers');
  if (strat.order < 9) throw new Error('payoff order lists ' + strat.order + ' of 9 debts');
  if (strat.negSaved) throw new Error('a negative saving is still phrased as a saving');
  // Nine checkbox chips cost ~500px to say "all of them".
  if (strat.chips) throw new Error(strat.chips + ' debt chips are back');
  if (strat.incH > 80) throw new Error('the include row is ' + strat.incH + 'px tall');
  if (!/All 9 debts included/.test(strat.incText || '')) throw new Error('include row says: ' + strat.incText);

  await page.locator('.strat-include-row button').tap({ force: true });
  await page.waitForTimeout(600);
  const picker = await page.evaluate(() => ({
    items: document.querySelectorAll('.strat-picker-item').length,
    // The sheet is where the full name finally fits.
    clipped: [...document.querySelectorAll('.strat-picker-name')]
      .filter((e) => e.scrollWidth > e.clientWidth + 1).length,
    minRow: Math.min(...[...document.querySelectorAll('.strat-picker-item')]
      .map((e) => Math.round(e.getBoundingClientRect().height))) }));
  if (picker.items !== 9) throw new Error('picker lists ' + picker.items + ' debts');
  if (picker.clipped) throw new Error(picker.clipped + ' name(s) truncated in the picker');
  if (picker.minRow < 44) throw new Error('picker rows are ' + picker.minRow + 'px');
  await ctx.close();
});

// Two screens answer "how much interest is ahead of you" about the same debts,
// and they answered it differently: the tracker's tile multiplied the payment
// by the term (`pmt * m - bal`), which charges a full final payment against a
// balance that is almost never a full payment by then. One debt of $4,000 at
// 19.9% paying $300 read $800 on the tracker and $558.33 on the payoff screen.
// The figure is the whole point of the screen, so the two have to agree.
await test('plan: the interest the tracker reports is the interest the payoff screen simulates', async () => {
  const debt = (t) => t.replace('goals: [],', 'goals: [], debtData: '
    + JSON.stringify({ manual_1: { label: 'Card A', balance: 400000, rate: 19.9, payment: 30000 } }) + ',');
  const { ctx, page } = await ctxPage({ stub: debt });
  await page.goto(BASE + '#/plan/debt', { waitUntil: 'load' });
  await page.waitForTimeout(1400);
  const nudge = page.getByRole('button', { name: 'Remind me later' });
  if (await nudge.count() > 0) await nudge.click().catch(() => {});
  const money = (s, label) => {
    const m = s.match(new RegExp(label + '[^$]*\\$([\\d,]+\\.\\d\\d)'));
    if (!m) throw new Error('no figure found for "' + label + '"');
    return Number(m[1].replace(/,/g, ''));
  };
  const tracker = money(await page.locator('main').innerText(), 'TOTAL INTEREST REMAINING');
  // Amortised by hand: $4,000 at 19.9% paying $300 clears in 16 months, the
  // last of them a $58.32 payment rather than a $300 one.
  if (Math.abs(tracker - 558.33) > 0.02) throw new Error('the tracker reports $' + tracker + ' of interest, not $558.33');

  await page.goto(BASE + '#/plan/strategy', { waitUntil: 'load' });
  await page.waitForTimeout(1600);
  const strat = await page.locator('main').innerText();
  // The strategy screen prints interest under an extra payment, and separately
  // how much less that is than paying the minimums. The two together are the
  // same minimums-only figure the tracker is reporting.
  const withExtra = money(strat, 'Total interest');
  const saved = money(strat, 'Interest vs minimums');
  if (Math.abs((withExtra + saved) - tracker) > 0.02) {
    throw new Error('the two screens disagree: tracker $' + tracker
      + ' vs payoff $' + (withExtra + saved) + ' at the same minimums');
  }
  await ctx.close();
});

// Every dismissible overlay in the app closes on Escape — except the four on
// Plan, which had no handler at all. The goal form, the funding form, the debt
// form and the debt picker all open over what you were reading, and the only
// way out was to find Cancel with a pointer. That is a keyboard user with no
// exit, and an external keyboard on a tablet with none either.
await test('plan: every dialog on the screen closes on Escape', async () => {
  const debt = (t) => t.replace('goals: [],', 'goals: '
    + JSON.stringify([{ id: 'g1', name: 'Emergency fund', target: 1000000, saved: 420000, monthly: 50000, targetDate: '2027-06-01' }])
    + ', debtData: ' + JSON.stringify({
      manual_1: { label: 'Card A', balance: 400000, rate: 19.9, payment: 30000 },
      manual_2: { label: 'Card B', balance: 150000, rate: 11.5, payment: 12000 },
    }) + ',');
  const stuck = [];
  const { ctx, page } = await ctxPage({ stub: debt });
  const escapes = async (route, open, label) => {
    await page.goto(BASE + route, { waitUntil: 'load' });
    await page.waitForTimeout(1400);
    const nudge = page.getByRole('button', { name: 'Remind me later' });
    if (await nudge.count() > 0) await nudge.click().catch(() => {});
    await open();
    await page.waitForTimeout(600);
    const opened = await page.locator('.modal-overlay').count();
    if (!opened) { stuck.push(label + ' never opened'); return; }
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
    if (await page.locator('.modal-overlay').count() >= opened) stuck.push(label + ' ignored Escape');
  };
  // "+ Add Goal" while the list is empty, "+ Add" in the populated list's
  // toolbar — and this fixture has a goal in it.
  await escapes('#/plan/goals', () => page.getByRole('button', { name: /^\+ Add( Goal)?$/ }).first().click(), 'the goal form');
  await escapes('#/plan/goals', async () => {
    // The row kebab, as it renders — the phone and desktop rows both put one
    // in the markup and CSS hides one of them, so take the visible one.
    await page.locator('main .row-menu-btn').locator('visible=true').first().click();
    await page.waitForTimeout(400);
    await page.locator('.ctx-menu-item', { hasText: 'Add funds' }).click();
  }, 'the funding form');
  await escapes('#/plan/debt', () => page.getByRole('button', { name: '+ Add', exact: true }).click(), 'the debt form');
  await escapes('#/plan/strategy', () => page.getByRole('button', { name: 'Change', exact: true }).first().click(), 'the debt picker');
  await ctx.close();
  if (stuck.length) throw new Error(stuck.join('; '));
});

// The balance alerts themselves had no test at all — which is how the page
// could list sixty rows for one dip without anything objecting, and how
// replacing the whole thing left the suite green. What it lists is now the
// thing under test.
//
// An alert is an episode: a contiguous stretch below the buffer. The fixture
// here goes $42k under and never recovers inside the horizon, so sixty-odd
// events fall below the threshold and all of them are one problem.
await test('alerts: a dip is one alert, however many events fall inside it', async () => {
  const { ctx, page } = await ctxPage({ touch: true,
    stub: (t) => t.replace(/openingBalance: 1250000/g, 'openingBalance: -4200000') });
  // The fixture is a 2026 household and the page projects ninety days from
  // today, so "today" walks off the end of its own data. Left to the real
  // clock this test reports correct behaviour as a failure twice: from about
  // 24 September the dip reaches the thin tail of the year and recovers on
  // Dec 18 instead of running open-ended, and from about 20 December the
  // horizon contains no fixture events at all and there is no episode to find.
  // Pinning the day is what lets the assertions below name exact strings.
  await page.clock.setFixedTime(new Date('2026-09-01T12:00:00'));
  await page.goto(BASE + '#/alerts', { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  const r = await page.evaluate(() => {
    const sc = document.querySelector('.app-scroll');
    const under = [...document.querySelectorAll('.episode')];
    return { eps: under.length, screens: sc.scrollHeight / sc.clientHeight,
      slop: sc.scrollWidth - sc.clientWidth,
      title: (document.querySelector('.alerts-title') || {}).textContent || '',
      card: under.length ? under[0].innerText.replace(/\s+/g, ' ') : '',
      tone: under.length ? under[0].dataset.tone : null,
      badge: (document.querySelector('.alert-bell-badge') || {}).textContent || '',
      // The banner is a summary of the page you are already on, and its
      // "View alerts" action would go nowhere.
      notices: document.querySelectorAll('.notice-stack .notice, .notice-stack .notice-summary').length,
      // The retired shape, so this cannot quietly come back.
      oldRows: document.querySelectorAll('.alert-row').length };
  });
  if (r.oldRows) throw new Error(r.oldRows + ' one-row-per-event alerts are back');
  if (r.eps !== 1) throw new Error('expected 1 episode for one continuous dip, got ' + r.eps);
  if (r.tone !== 'critical') throw new Error('a dip below zero is not marked critical: ' + r.tone);
  if (!/1 thing to watch/.test(r.title)) throw new Error('the page says "' + r.title + '"');
  if (r.badge !== '1') throw new Error('the bell badge says "' + r.badge + '" for one episode');
  if (r.notices) throw new Error('the low-balance banner is repeated on the alerts page itself');
  if (r.slop > 1) throw new Error('the page overflows sideways by ' + r.slop + 'px');
  // It used to be 6.9 screens for this household.
  if (r.screens > 2) throw new Error('the page is ' + r.screens.toFixed(1) + ' screens for a single dip');
  // The card has to answer: when, how deep, what it would take, what caused it.
  // On 1 September this household crosses on the 1st, on Rent and Fuel — the
  // two entries that land that day, not the sixty that fall inside the dip.
  for (const [what, re] of [['the crossing date', /Below zero from Sep 1/],
                            ['the low point', /lowest on Sep 10/],
                            ['the shortfall', /\$14,655\.00 more would clear it/],
                            ['that it never recovers', /Still below at the end/],
                            ['what takes it under', /Take it under: Rent .* Fuel /]]) {
    if (!re.test(r.card)) throw new Error('the card does not say ' + what + ': ' + r.card);
  }
  // Everything else that day is already under, and saying so is the whole
  // point of an episode. If the trigger ever becomes the full event list this
  // line is what catches it.
  const listed = entries.map((e) => e.desc).filter((d) => r.card.includes(d));
  if (listed.length > 2) {
    throw new Error(listed.length + ' entries take it under — that is the dip, not the crossing day');
  }
  // And the banner is still there on the pages that are not this one.
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  await page.waitForTimeout(1200);
  const onToday = await page.evaluate(() =>
    document.querySelectorAll('.notice-stack .notice, .notice-stack .notice-summary').length);
  if (!onToday) throw new Error('suppressing the banner on Alerts also removed it from Today');
  await ctx.close();
});

// Two separate dips are two alerts, and one that ends says when.
await test('alerts: separate dips are separate, and a recovery is dated', async () => {
  const { ctx, page } = await ctxPage({ touch: true,
    stub: (t) => t.replace(/alertThreshold: 50000/g, 'alertThreshold: 4500000') });
  // The fixture is a 2026 household. Pinned so this stays a test of how two dips are told apart,
  // rather than of whether today still falls inside the fixture's budget year.
  await page.clock.setFixedTime(new Date('2026-09-01T12:00:00'));
  await page.goto(BASE + '#/alerts', { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  const r = await page.evaluate(() => ({
    title: (document.querySelector('.alerts-title') || {}).textContent || '',
    badge: (document.querySelector('.alert-bell-badge') || {}).textContent || '',
    cards: [...document.querySelectorAll('.episode')]
      .map((e) => ({ tone: e.dataset.tone, t: e.innerText.replace(/\s+/g, ' ') })) }));
  if (r.cards.length !== 2) throw new Error('expected 2 episodes, got ' + r.cards.length);
  if (!/2 things to watch/.test(r.title)) throw new Error('the page says "' + r.title + '"');
  if (r.badge !== '2') throw new Error('the bell badge says "' + r.badge + '"');
  for (const c of r.cards) {
    // Above zero but under the buffer is a warning, not a crisis.
    if (c.tone !== 'warn') throw new Error('a dip that stays above zero is marked ' + c.tone);
    if (!/Back above on \w+ \d+/.test(c.t)) throw new Error('no dated recovery: ' + c.t);
    if (/Still below at the end/.test(c.t)) throw new Error('a recovering dip claims it never recovers: ' + c.t);
  }
  await ctx.close();
});

// "Centralised" has to mean the Alerts centre lists everything the app worked
// out, not only the balance warnings.
await test('alerts: the centre carries the findings, not just the balance warnings', async () => {
  const { ctx, page } = await ctxPage({ stub: (t) => DEBT_FIXTURE(t)
    .replace(/openingBalance: 1250000/g, 'openingBalance: -4200000') });
  await page.goto(BASE + '#/alerts', { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  const found = await page.evaluate(() => [...document.querySelectorAll('.alerts-finding')]
    .map((e) => (e.innerText || '').replace(/\s+/g, ' ')));
  if (!found.some((f) => /Avalanche saves you/.test(f))) {
    throw new Error('the payoff finding is not in the centre: ' + found.join(' | '));
  }
  if (!found.some((f) => /spending/i.test(f))) {
    throw new Error('the spending insight is not in the centre: ' + found.join(' | '));
  }
  // And it is a way in, not just a restatement.
  await page.locator('.alerts-finding', { hasText: 'Avalanche' }).first().click();
  await page.waitForTimeout(600);
  const at = await page.evaluate(() => location.hash);
  if (at !== '#/plan/strategy') throw new Error('the finding led to ' + at);
  await ctx.close();
});

// Ten shapes. Before this, every page-level bar in the app had its own
// geometry — radii of 6, 8 and 10px, and paddings of 6/10, 8/12, 9/14, 10/14,
// 12/14 and 12/16 — so bars sitting one above the other read as a family and
// then missed each other by a few pixels, which looks like a mistake rather
// than a choice. They all render through .notice now, in one of two sizes.
await test('every notice bar in the app resolves to one of two shapes', async () => {
  const { ctx, page } = await ctxPage({ stub: (t) => t
    .replace(/openingBalance: 1250000/g, 'openingBalance: -4200000')
    .replace(/alertThreshold: 50000/g, 'alertThreshold: 150000') });
  // The bespoke classes are gone from the stylesheet, not just unused: leaving
  // them behind is how a tenth shape comes back.
  const retired = await page.evaluate(() => {
    const want = ['insight-banner', 'forecast-danger-banner', 'ai-error-banner', 'ai-noapikey-banner',
      'budget-search-banner', 'entries-headersearch-banner', 'search-filter-banner',
      'strat-delta-banner', 'cf-error-banner', 'cf-info-banner', 'low-balance-banner',
      'alert-banner-wrap', 'sample-banner', 'backup-nudge'];
    const css = [...document.styleSheets].flatMap((sh) => {
      try { return [...sh.cssRules].map((r) => r.selectorText || ''); } catch (e) { return []; }
    }).join(' ');
    return want.filter((c) => css.includes('.' + c + '{') || css.includes('.' + c + ' ') ||
      new RegExp('\\.' + c + '\\b').test(css));
  });
  if (retired.length) throw new Error('retired banner rules still in the stylesheet: ' + retired.join(', '));

  const shapes = new Map();
  for (const hash of ['#/today', '#/flow/list', '#/flow/curve', '#/flow/entries', '#/envelopes',
                      '#/plan/goals', '#/plan/strategy', '#/plan/debt', '#/plan/insights', '#/you']) {
    await page.goto(BASE + hash, { waitUntil: 'load' });
    await page.waitForTimeout(900);
    const found = await page.evaluate(() => [...document.querySelectorAll('.notice')].map((e) => {
      const c = getComputedStyle(e);
      return { key: c.padding + '|' + c.borderRadius + '|' + c.borderLeftWidth + '|' + c.fontSize,
               tone: e.dataset.tone };
    }));
    for (const f of found) {
      if (!f.tone) throw new Error('a notice on ' + hash + ' carries no data-tone');
      if (!['critical', 'warn', 'info', 'good'].includes(f.tone)) {
        throw new Error('unknown tone "' + f.tone + '" on ' + hash);
      }
      if (!shapes.has(f.key)) shapes.set(f.key, hash);
    }
  }
  if (shapes.size === 0) throw new Error('no notices rendered at all — the sweep proves nothing');
  if (shapes.size > 2) {
    throw new Error(shapes.size + ' distinct notice shapes: ' +
      [...shapes].map(([k, v]) => k + ' (' + v + ')').join(' / '));
  }
  await ctx.close();
});

// Notices used to be scattered: a low-balance banner and a backup nudge at app
// level, an alert banner and a sample-data strip inside Today, four shapes and
// four spacing scales. On an overdrawn household two of them printed the same
// figure and the same date in two differently sized red boxes, 238px of banner
// before the first real content — and they only rarely appeared together
// because each had its own dismiss.
// Dismissing the low-balance banner used to mean "for today" — the stored
// value was a date, so the same warning about the same dip came back every
// morning. What is stored now is which warning was dismissed: the day the
// balance bottoms out, and whether that bottom is below zero or merely under
// the alert threshold.
//
// Both halves have to be tested against a reload. A banner that stays gone
// for the rest of the session and returns on the next visit is exactly the
// bug, and it looks fixed right up until you reload.
await test('notices: a dismissed low-balance warning stays dismissed, and a different one does not', async () => {
  const { ctx, page } = await ctxPage({ stub: (t) => t
    .replace(/openingBalance: 1250000/g, 'openingBalance: -4200000')
    .replace(/alertThreshold: 50000/g, 'alertThreshold: 150000') });
  try {
    await page.clock.setFixedTime(new Date('2026-09-01T12:00:00'));
    const banner = () => page.getByText('forecast to dip to', { exact: false });
    const open = async () => {
      // goto() to a URL that differs only in its hash is a same-document
      // navigation: React never remounts and useLS never re-reads storage.
      // An earlier version of this test used it and proved nothing — the
      // banner stayed gone because the component had not been rebuilt, which
      // is precisely the state the bug hides in. reload() is the only thing
      // here that asks the question.
      await page.goto(BASE + '#/today', { waitUntil: 'load' });
      await page.reload({ waitUntil: 'load' });
      await page.waitForTimeout(1200);
      // The stack collapses to a summary line when more than one notice is
      // up, and the banner's own words are only in the open state. Expand it
      // when it is closed so this test is about dismissal and not about which
      // other notices happened to be raised alongside it.
      const sum = page.locator('.notice-summary');
      if (await sum.count() > 0) await sum.first().click().catch(() => {});
      await page.waitForTimeout(300);
    };

    await open();
    if (await banner().count() === 0) throw new Error('the low-balance banner never appeared to be dismissed');
    await page.getByRole('button', { name: 'Dismiss this alert' }).first().click();
    await page.waitForTimeout(300);
    if (await banner().count() !== 0) throw new Error('Dismiss did not take the banner off the page');

    const stored = await page.evaluate(() => {
      try { return localStorage.getItem('cf_lowbal_dismissed'); } catch (e) { return null; }
    });
    // useLS stores JSON, so this is a quoted string. What is inside it has to
    // name the dip: the day it lands on and how bad it is. A date is the old
    // snooze; a bare number is the forecast figure, which moves by a few cents
    // on any edit and would resurface the same warning for no reason.
    if (!stored || /^"?\d{4}-\d{2}-\d{2}"?$/.test(stored)) {
      throw new Error(`what was remembered is ${stored} — a date is a snooze, not a dismissal`);
    }
    if (!/^"\d+-\d+:(below-zero|under-threshold)"$/.test(stored)) {
      throw new Error(`what was remembered is ${stored}, which does not identify which dip was dismissed`);
    }

    // The part that matters: it is still gone after a reload.
    await open();
    if (await banner().count() !== 0) {
      throw new Error('the dismissed warning came back on the next visit');
    }
    // And on the day after, which is what the old behaviour turned on. Moving
    // the clock a day forward also makes the app think it has been idle for a
    // day, so the idle lock takes the screen and every notice with it — the
    // last-active marker is in sessionStorage, and it moves with the clock.
    await page.clock.setFixedTime(new Date('2026-09-02T12:00:00'));
    await page.evaluate(() => {
      try { sessionStorage.setItem('cf_last_active_at', String(Date.now())); } catch (e) {}
    });
    await open();
    if (await banner().count() === 0 && await page.locator('.lockscreen-wrap').count() > 0) {
      throw new Error('the idle lock took the screen, so nothing about notices was tested');
    }
    if (await banner().count() !== 0) throw new Error('the dismissed warning came back the next day');

    // A different warning is news again. Pushing the threshold up moves the
    // dip from "below zero" to a shallower one the household still wants to
    // hear about — a different identity, so it speaks.
    await page.evaluate(() => {
      try {
        // Written the way useLS writes it. An unquoted string fails
        // JSON.parse, useLS falls back to its default, and the assertion below
        // then passes for the wrong reason — it did, until this line was JSON.
        localStorage.setItem('cf_lowbal_dismissed', JSON.stringify('99-99:below-zero'));
        sessionStorage.setItem('cf_last_active_at', String(Date.now()));
      } catch (e) {}
    });
    await open();
    if (await banner().count() === 0) {
      throw new Error('a warning about a different dip stayed hidden behind an old dismissal');
    }
  } finally { await ctx.close(); }
});

await test('every notice comes through one stack, collapsed when there is more than one', async () => {
  // Overdrawn, a backup overdue, and sample data: all three at once.
  const { ctx, page } = await ctxPage({ touch: true, stub: (t) => t
    .replace(/openingBalance: 1250000/g, 'openingBalance: -4200000')
    .replace(/alertThreshold: 50000/g, 'alertThreshold: 150000')
    .replace(/const payload = \{ entries,/, 'entries[0].sample = true;\n  const payload = { entries,') });
  // The fixture is a 2026 household. Pinned so this stays a test of how notices collapse,
  // rather than of whether today still falls inside the fixture's budget year.
  await page.clock.setFixedTime(new Date('2026-09-01T12:00:00'));
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  await page.waitForTimeout(6500); // the backup nudge fires five seconds in

  // The retired banners are gone, not merely restyled.
  for (const dead of ['.alert-banner-wrap', '.low-balance-banner', '.backup-nudge', '.sample-banner']) {
    if (await page.locator(dead).count() > 0) throw new Error(dead + ' is still rendered');
  }
  const stacks = await page.locator('.notice-stack').count();
  if (stacks !== 1) throw new Error(stacks + ' notice stacks, expected exactly 1');

  // Three notices collapse behind a count led by the worst one, so a bad month
  // cannot rebuild the wall.
  const sum = page.locator('.notice-summary');
  await sum.waitFor(V);
  const label = (await sum.innerText()).replace(/\s+/g, ' ');
  const said = /^(\d+) notices —/.exec(label);
  if (!said) throw new Error('summary does not lead with the count: ' + label);
  if (+said[1] !== 3) throw new Error('the household has three findings, the summary counts ' + said[1]);
  if (!/dips to/.test(label)) throw new Error('summary does not lead with the worst notice: ' + label);
  if (await page.locator('.notice-stack-body').count() > 0) throw new Error('the stack is open before anyone asked');
  const shutH = await page.locator('.notice-stack').evaluate((el) => el.getBoundingClientRect().height);
  if (shutH > 90) throw new Error('the collapsed stack is ' + Math.round(shutH) + 'px tall');

  await sum.tap({ force: true });
  await page.waitForTimeout(500);
  const rows = await page.locator('.notice-stack-body .notice').evaluateAll(
    (els) => els.map((e) => e.dataset.tone));
  if (rows.join(',') !== 'critical,warn,info') throw new Error('not sorted by severity: ' + rows.join(','));

  // One shape and one scale within the stack: that mismatch is what made them
  // read as a family and then look wrong. Scoped to the stack, not the page —
  // the inline .notice--sm scale (a search filter, a form error, the spending
  // insight panel) is the app's documented second shape, and the sweep above
  // is what holds the app to those two. This used to read the whole page and
  // pass only because Today's insight panel was hidden below the fold.
  const box = await page.locator('.notice-stack .notice').evaluateAll((els) => els.map((e) => {
    const c = getComputedStyle(e);
    return c.padding + '|' + c.borderRadius + '|' + c.borderLeftWidth;
  }));
  if (!box.length) throw new Error('no notices in the stack to compare');
  if (new Set(box).size !== 1) throw new Error('notices disagree on shape: ' + [...new Set(box)].join(' vs '));

  // And the dip is *announced* once outside the stack. The Next-low-point tile
  // keeps it — that is a figure you read, not a notice you dismiss — but the
  // two banners that both announced it are what this guards against.
  //
  // The Upcoming list is discounted, because a running balance that happens to
  // equal the low point is not a second announcement of it: the card shows the
  // balance after every row it lists, and one of those rows is the dip. That
  // began to matter when the card became the next seven outstanding rather
  // than a seven-day window — it now routinely reaches the dip. Counting raw
  // occurrences of the figure would make this test fail every time the card
  // reaches further ahead, which is not what it is protecting. The 90-day
  // strip's low-point label is discounted for the same reason: it labels a
  // chart, the way an axis does, rather than announcing anything.
  const outside = await page.evaluate(() => {
    const m = document.querySelector('main').cloneNode(true);
    m.querySelectorAll('.notice-stack,.upcoming-list,.runway-figs').forEach((n) => n.remove());
    return ((m.innerText || '').match(/[-\u2212]\$14,155\.00/g) || []).length;
  });
  if (outside !== 1) {
    throw new Error(outside === 0
      ? 'the dip is stated nowhere outside the stack — the Next-low-point tile has lost it'
      : 'the dip figure is announced ' + outside + ' times outside the notice stack');
  }
  await ctx.close();
});

// Four ids were still keyed to routes the IA change retired: the bell toggled
// to "dashboard", the session fallback restored "dashboard", and the desktop
// tab bar hung its alert and search dots on "dashboard"/"budget". None of them
// errored — they just silently did nothing, or landed on a tab that no longer
// exists.
await test('no control still points at a route the IA change retired', async () => {
  const { ctx, page } = await ctxPage({ stub: (t) => t
    .replace(/openingBalance: 1250000/g, 'openingBalance: -4200000') });
  // The fixture is a 2026 household. Pinned so this stays a test of where the bell goes,
  // rather than of whether today still falls inside the fixture's budget year.
  await page.clock.setFixedTime(new Date('2026-09-01T12:00:00'));
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  await page.waitForTimeout(1400);
  const bell = page.locator('.alert-bell-btn');
  await bell.waitFor(V);
  await bell.click();
  await page.waitForTimeout(500);
  if (await page.evaluate(() => location.hash) !== '#/alerts') throw new Error('the bell did not open Alerts');
  await bell.click();               // toggling off used to land on "dashboard"
  await page.waitForTimeout(500);
  const back = await page.evaluate(() => location.hash);
  if (back !== '#/today') throw new Error('toggling the bell off landed on ' + back);
  // The desktop tab bar's alert dot hung off the retired id, so it never drew.
  if (await page.locator('.tab-bar .tab-alert-dot').count() === 0) {
    throw new Error('no alert dot on the tab bar for an overdrawn household');
  }
  await ctx.close();
});

// Today led with eight panels and kept the other ten behind a "More on 2026"
// disclosure. That made a 1.6-screen page cost a tap to finish reading, and it
// made the panels the reader had chosen in Customize into panels the page had
// chosen for them. The disclosure is gone: Today is one page, and Customize —
// which takes a panel off for good — is the only thing that shortens it.
//
// The same change put the full-width panels on the phone's full width. They
// were inset cards: a 10px page gutter, a border, then 24px of card padding
// each side, so a 390px phone drew its charts into 320px. This checks both,
// because the second is the reason the first was affordable.
await test('today is one page, and its panels use the whole phone', async () => {
  const { ctx, page } = await ctxPage({ touch: true });
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  const r = await page.evaluate(() => {
    const sc = document.querySelector('.app-scroll');
    const page_ = document.querySelector('.dash-page');
    const vw = sc.clientWidth;
    // The panels that span the page. The tile grids are banded the same way;
    // the toolbar, the foot and the inline chips are deliberately inset.
    const wide = [...page_.querySelectorAll(':scope > .cf-card, :scope > .chart-grid, :scope > .glance-grid, :scope > .kpi-grid-4')];
    return {
      disclosure: !!document.querySelector('.dash-more-btn, .dash-more-body'),
      // The foot of the page — Reports and Customize — rendered without a
      // tap. (The monthly summary that used to be checked here is on Reports.)
      tail: !!document.querySelector('.dash-foot-reports'),
      slop: sc.scrollWidth - sc.clientWidth,
      vw,
      narrow: wide.filter((e) => {
        const b = e.getBoundingClientRect();
        return b.left > 0.5 || b.right < vw - 0.5;
      }).map((e) => e.className.slice(0, 28) + ' ' + Math.round(e.getBoundingClientRect().width)),
      wideCount: wide.length,
      // What a chart actually gets to draw in, inside the widest panel.
      inner: Math.max(...wide.map((e) => {
        const cs = getComputedStyle(e.classList.contains('chart-grid') ? (e.firstElementChild || e) : e);
        return e.getBoundingClientRect().width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      }))
    };
  });
  if (r.disclosure) throw new Error('Today still hides panels behind a disclosure');
  if (!r.tail) throw new Error('a panel that used to sit below the fold does not render on load');
  if (r.slop > 1) throw new Error('Today overflows sideways by ' + r.slop + 'px');
  if (!r.wideCount) throw new Error('no full-width panels found — the selector has drifted');
  if (r.narrow.length) throw new Error('inset panels on a phone: ' + r.narrow.join(', '));
  // 320px was the old content width at this viewport. The floor is what the
  // change bought, so restoring the gutter-and-24px-padding shape fails here.
  if (r.inner < 350) throw new Error('panel content is only ' + Math.round(r.inner) + 'px wide inside a ' + r.vw + 'px phone');

  // Customize is now the only way a panel leaves Today, so it has to work.
  const before = await page.evaluate(() => document.querySelectorAll('.dash-page > *').length);
  await page.locator('.dash-foot-customize').tap({ force: true });
  await page.waitForTimeout(600);
  const ticked = await page.evaluate(() => document.querySelectorAll('.customize-list input:checked').length);
  if (ticked < 2) throw new Error('Customize lists ' + ticked + ' shown panels');
  await page.locator('.customize-list input:checked').first().click({ force: true });
  await page.waitForTimeout(400);
  await page.locator('.customize-done-row button').click({ force: true });
  await page.waitForTimeout(700);
  const after = await page.evaluate(() => document.querySelectorAll('.dash-page > *').length);
  if (after >= before) throw new Error('unticking a panel left it on the page');
  await ctx.close();
});

// The month strip used to tell you only which month you were in. Finding the
// month your balance dips below your buffer meant opening all twelve. Now each
// pill carries its closing balance, and the ones that close under the
// threshold are underscored in the rail's own colour.
//
// The shipped fixture is a comfortable year, so the marking never fires
// against its $500 threshold. Raising the threshold rather than authoring a
// second fixture keeps the money identical: same household, fatter buffer.
await test('the month strip marks the months that close below the alert threshold', async () => {
  const { ctx, page } = await ctxPage({ stub: (x) => x.replace(/alertThreshold: 50000/g, 'alertThreshold: 3000000') });
  await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
  await page.waitForTimeout(1200);
  await page.locator('.month-current').first().click();
  await page.locator('.month-grid').waitFor(V);
  const pills = await page.evaluate(() => [...document.querySelectorAll('.month-pill')]
    .filter((b) => /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)$/.test(b.textContent.trim()))
    .map((b) => ({ m: b.textContent.trim(), title: b.getAttribute('title'),
                   marked: getComputedStyle(b).boxShadow !== 'none', active: b.dataset.active === 'true' })));
  if (pills.length !== 12) throw new Error(pills.length + ' month pills, expected 12');
  const untitled = pills.filter((p) => !p.title || !/Closing balance/.test(p.title));
  if (untitled.length) throw new Error('no closing balance on ' + untitled.map((p) => p.m).join(','));
  const cents = (p) => Math.round(parseFloat(p.title.replace(/\u2212/g, '-').replace(/[^0-9.-]/g, '')) * 100);
  // Marked exactly when it closes under the buffer. The active pill is drawn
  // by its own fill, so it is the one legitimate exception.
  for (const p of pills) {
    const low = cents(p) < 3000000;
    if (!p.active && low !== p.marked) throw new Error(p.m + ' closes ' + p.title + ' but marked=' + p.marked);
  }
  if (!pills.some((p) => p.marked)) throw new Error('no month marked at a $30,000 threshold');
  await ctx.close();
});

await test('mobile dark mode: the active nav item is highlighted, not dimmed', async () => {
  const { ctx, page } = await ctxPage({ touch: true, dark: true });
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  await page.waitForTimeout(1200);
  const activeColor = await page.locator('.cf-bottomnav button[aria-current="page"]').evaluate((el) => getComputedStyle(el).color);
  const inactiveColor = await page.locator('.cf-bottomnav button:not([aria-current])').first().evaluate((el) => getComputedStyle(el).color);
  const lum = (c) => { const m = c.match(/\d+/g); return 0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]; };
  if (lum(activeColor) <= lum(inactiveColor)) throw new Error(`active ${activeColor} darker than inactive ${inactiveColor}`);
  await ctx.close();
});

// Daily was cut from a phone because it restated the ledger one row per day.
// Calendar does not restate anything, so it renders at both widths.
await test('mobile: the Calendar lens renders on a phone, unlike the Daily view it replaced', async () => {
  const { ctx, page } = await ctxPage({ touch: true });
  await page.goto(BASE + '#/flow/calendar', { waitUntil: 'load' });
  await page.waitForTimeout(900);
  await page.getByRole('button', { name: 'Calendar' }).waitFor(V);
  if (await page.locator('.cal-grid').count() !== 1) throw new Error('no calendar grid at phone width');
  // The phone cell trades the event lines for a dot per event; both are the
  // same day, so the grid is the same 7 columns either way.
  const cols = await page.locator('.cal-row').first().evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length);
  if (cols !== 7) throw new Error(`calendar has ${cols} columns on a phone, not 7`);
  if (await page.locator('.cal-dots').first().isVisible() !== true) throw new Error('phone cells show no event dots');
  await ctx.close();
});

// A keyboard shortcut renders nothing, so a rename can retire the route it
// points at and leave no visible trace: the digit map still said "budget" and
// "settings" long after those tabs became Flow and You, and pressing 2 wrote a
// dead hash and dropped you on Today. Every shortcut is asserted to land on a
// route the router actually has.
await test('keyboard: every tab shortcut lands on a real destination', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  await page.waitForTimeout(900);
  const moves = [
    ['1', '#/today'], ['2', '#/flow/list'], ['3', '#/envelopes'], ['4', '#/plan/'],
    ['d', '#/today'], ['b', '#/flow/'], ['p', '#/plan/'], ['a', '#/plan/insights'],
    ['s', '#/you'], ['f', '#/flow/curve'], ['r', '#/flow/entries']
  ];
  const wrong = [];
  for (const [key, prefix] of moves) {
    await page.keyboard.press(key);
    await page.waitForTimeout(350);
    const hash = await page.evaluate(() => location.hash);
    if (!hash.startsWith(prefix)) wrong.push(`${key} -> ${hash}, expected ${prefix}*`);
  }
  await ctx.close();
  if (wrong.length) throw new Error(wrong.join('; '));
});

// Bookmarks, shared links and home-screen shortcuts outlive an information
// architecture. Every route the app has ever published is in LEGACY_ROUTES,
// and a link that quietly lands on the home screen is worse than one that
// errors, because nothing tells you it went wrong — so each mapping is
// asserted rather than assumed.
await test('every retired route still lands where its view moved to', async () => {
  const { ctx, page } = await ctxPage();
  const moves = [
    ['#/dashboard', '#/today'],
    ['#/budget', '#/flow/list'],
    ['#/budget/monthly', '#/flow/list'],
    ['#/budget/daily', '#/flow/list'],
    ['#/budget/calendar', '#/flow/calendar'],
    ['#/budget/forecast', '#/flow/curve'],
    ['#/budget/entries', '#/flow/entries'],
    ['#/budget/bva', '#/envelopes'],
    ['#/ai', '#/plan/insights'],
    ['#/settings', '#/you']
  ];
  const wrong = [];
  for (const [from, to] of moves) {
    await page.goto(BASE + from, { waitUntil: 'load' });
    await page.waitForTimeout(700);
    const hash = await page.evaluate(() => location.hash);
    if (hash !== to) wrong.push(`cold load ${from} -> ${hash}, expected ${to}`);
  }
  // Now the same list without reloading between them: an old link tapped while
  // the app is already open, which is the commoner case and the one that broke.
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  await page.waitForTimeout(700);
  for (const [from, to] of moves) {
    await page.evaluate((h) => { location.hash = h.slice(1); }, from);
    await page.waitForTimeout(400);
    const hash = await page.evaluate(() => location.hash);
    if (hash !== to) wrong.push(`in-app ${from} -> ${hash}, expected ${to}`);
  }
  await ctx.close();
  if (wrong.length) throw new Error(wrong.join('; '));
});

// ── Auth surfaces ────────────────────────────────────────────────────────
await test('auth: the login screen renders when signed out', async () => {
  const { ctx, page } = await ctxPage({ loggedIn: false });
  await page.goto(BASE, { waitUntil: 'load' });
  await page.getByText('Sign in to your account', V).waitFor(V);
  await page.getByPlaceholder('your@email.com').waitFor(V);
  await ctx.close();
});

await test('auth: the login screen switches to create-account mode', async () => {
  const { ctx, page } = await ctxPage({ loggedIn: false });
  await page.goto(BASE, { waitUntil: 'load' });
  await page.getByText('Create account', { exact: true }).first().click();
  await page.waitForTimeout(300);
  await page.getByRole('button', { name: /Create account/ }).first().waitFor(V);
  await ctx.close();
});

// The app's chrome — header, footer, sign-in, dark sheets — is dark in both
// themes, and its ink is the --on-dark-* family: white at six strengths. When
// those tokens were declared as themselves (`--on-dark-30:var(--on-dark-30)`)
// every rule using one fell back to inherited ink, and the sign-in tagline,
// the footer and the header search went near-black on dark green. The token
// tests read the stylesheet as text and passed. This asks the browser what it
// actually painted: no text on a dark surface may be darker than the surface.
const DARK_INK_PROBE = () => {
  const rgba = (s) => { const m = s.match(/[\d.]+/g) || []; return { r: +m[0], g: +m[1], b: +m[2], a: m[3] === undefined ? 1 : +m[3] }; };
  const lum = ({ r, g, b }) => {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const bgOf = (el) => {
    for (let n = el; n; n = n.parentElement) {
      const c = rgba(getComputedStyle(n).backgroundColor);
      if (c.a > 0.5) return c;
    }
    return { r: 255, g: 255, b: 255, a: 1 };
  };
  const bad = [];
  for (const el of document.querySelectorAll('body *')) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (!own || !el.getClientRects().length) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || +cs.opacity === 0) continue;
    const bg = bgOf(el);
    if (lum(bg) > 0.1) continue; // only dark surfaces
    const c = rgba(cs.color);
    const ink = { r: c.r * c.a + bg.r * (1 - c.a), g: c.g * c.a + bg.g * (1 - c.a), b: c.b * c.a + bg.b * (1 - c.a) };
    if (lum(ink) <= lum(bg)) bad.push(`"${el.textContent.trim().slice(0, 40)}" ${cs.color} on rgb(${bg.r},${bg.g},${bg.b})`);
  }
  return bad;
};
await test('auth: text on the dark chrome is lighter than the chrome, signed out and in', async () => {
  const { ctx, page } = await ctxPage({ loggedIn: false });
  await page.goto(BASE, { waitUntil: 'load' });
  await page.getByText('Sign in to your account', V).waitFor(V);
  const signedOut = await page.evaluate(DARK_INK_PROBE);
  await ctx.close();
  const { ctx: ctx2, page: page2 } = await ctxPage();
  await page2.goto(BASE + '#/plan/goals', { waitUntil: 'load' });
  await page2.locator('.app-footer').waitFor(V);
  const signedIn = await page2.evaluate(DARK_INK_PROBE);
  await ctx2.close();
  const bad = [...signedOut.map((s) => 'sign-in: ' + s), ...signedIn.map((s) => 'app: ' + s)];
  if (bad.length) throw new Error(`dark ink on dark chrome — ${bad.slice(0, 3).join('; ')}`);
});

// The server now refuses create_invite() from a view-only member (it would
// seat a writer — tests/viewer-role.sql). The button should say so before it
// is pressed, and an ordinary owner's button must be untouched.
await test('household: a view-only member cannot generate an invite code', async () => {
  const { ctx, page } = await ctxPage({ stub: (x) => x.replace("role: 'owner'", "role: 'viewer'") });
  await page.goto(BASE + '#/you/household', { waitUntil: 'load' });
  const btn = page.getByRole('button', { name: 'Generate invite code' });
  await btn.waitFor(V);
  if (!(await btn.isDisabled())) throw new Error('a viewer is offered an active "Generate invite code" button');
  await page.getByText("View-only members can't invite people", V).waitFor(V);
  await ctx.close();
  const { ctx: ctx2, page: page2 } = await ctxPage();
  await page2.goto(BASE + '#/you/household', { waitUntil: 'load' });
  const ownerBtn = page2.getByRole('button', { name: 'Generate invite code' });
  await ownerBtn.waitFor(V);
  if (await ownerBtn.isDisabled()) throw new Error('the owner can no longer generate an invite code');
  await ctx2.close();
});

// The fixture's car loan is $385 a month from January to 18 September. The
// "ends soon" line used to divide the year's nine payments by twelve and say
// it freed $288.75 a month. Pinned to early September, when it is ending soon.
await test('today: a bill that is ending says what it frees per month, not a twelfth of the year', async () => {
  const { ctx, page } = await ctxPage();
  await page.clock.setFixedTime(new Date('2026-09-03T12:00:00'));
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  const line = page.getByText(/Car loan/).locator('xpath=ancestor::*[contains(., "ends")][1]').filter({ hasText: 'frees' }).first();
  await line.waitFor(V);
  const text = (await line.textContent()) || '';
  if (!/frees \$385\.00\/mo/.test(text)) throw new Error('expected "frees $385.00/mo", got: ' + text.trim().slice(0, 80));
  await ctx.close();
});

// The low-balance warning looks sixty days ahead, which from November on runs
// into January. It used to read only the active year's flow, so a dip in the
// first week of the new year was never mentioned until the year had turned.
await test('today: the low-balance warning sees a dip just past the new year', async () => {
  const bigJanBill = (t) => spansYearEnd(t).replace('const monthTargets',
    `entries.push({ id: 900, desc: 'Roof', type: 'expense', amount: 9000000, category: 'Housing', repeats: false, recurUnit: 'month', recurEvery: 1, startDate: '${FIXTURE_YEAR + 1}-01-08', notes: '' }); const monthTargets`);
  const { ctx, page } = await ctxPage({ stub: bigJanBill });
  await page.clock.setFixedTime(new Date(`${FIXTURE_YEAR}-12-10T12:00:00`));
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  const banner = page.getByText(/forecast to dip to/).first();
  await banner.waitFor({ timeout: 6000 }).catch(() => {
    throw new Error('no low-balance warning for a dip on 8 January, 29 days away');
  });
  const text = (await banner.locator('xpath=..').textContent()) || '';
  // The bottom is a few days after the bill, once the next ones land too.
  if (!new RegExp(`Jan \\d+, ${FIXTURE_YEAR + 1}`).test(text)) throw new Error('the warning does not name a January date in the new year: ' + text.slice(0, 120));
  await ctx.close();
});

// Theme, forecast window, column orders, dashboard layout and the Entries
// filters are each member's own now (member_preferences). They used to ride in
// the household payload, so one person switching to dark mode switched
// everyone. This records every RPC the page makes, serves a stored preference
// back, and checks a change goes to the member's own row and never into the
// household's.
const recordRpc = (prefs) => (t) => t.replace(
  "rpc: (name) => name === 'load_household' ? resolved({ data: payload, receipts: [] }) : resolved(null),",
  `rpc: (name, args) => { (window.__rpc = window.__rpc || []).push({ name, args: JSON.parse(JSON.stringify(args || null)) });
     if (name === 'load_household') return resolved({ data: payload, receipts: [] });
     if (name === 'load_my_preferences') return resolved(${JSON.stringify(prefs)});
     return resolved(null); },`);
await test('preferences: each member\'s own — loaded from their row, saved to it, never to the household', async () => {
  // This device last had light; the member's row says dark and a 30-day window.
  const { ctx, page } = await ctxPage({ stub: recordRpc({ darkMode: true, forecastHorizon: 30 }) });
  await page.goto(BASE + '#/you/appearance', { waitUntil: 'load' });
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark', null, { timeout: 5000 })
    .catch(() => { throw new Error('the member\'s stored dark theme was not applied on load'); });
  const horizon = await page.evaluate(() => localStorage.getItem('cf_forecastHorizon'));
  if (horizon !== '30') throw new Error('the member\'s forecast window was not applied: ' + horizon);
  // Applying what the server sent is not an edit: nothing is saved back yet.
  await page.waitForTimeout(1500);
  const early = await page.evaluate(() => (window.__rpc || []).filter((c) => c.name === 'save_my_preferences').length);
  if (early) throw new Error('loading the member\'s preferences saved them straight back');

  await page.getByRole('switch', { name: 'Dark Mode' }).click();
  await page.waitForTimeout(1800);
  const calls = await page.evaluate(() => window.__rpc || []);
  const mine = calls.filter((c) => c.name === 'save_my_preferences');
  if (!mine.length) throw new Error('turning dark mode off saved nothing to the member\'s row');
  const last = mine[mine.length - 1].args.p;
  if (last.darkMode !== false || last.forecastHorizon !== 30) throw new Error('the saved preferences are wrong: ' + JSON.stringify(last));
  const leaked = calls.filter((c) => c.name === 'save_household')
    .filter((c) => ['darkMode', 'forecastHorizon', 'colOrder', 'regFilter'].some((k) => c.args && c.args.p_data && k in c.args.p_data));
  if (leaked.length) throw new Error('a member preference went into the household save: ' + Object.keys(leaked[0].args.p_data).join(', '));
  await ctx.close();
});

// A preference changed offline is waiting to be saved (cf_prefs_unsaved). The
// next launch must push it, not replace it with the server's older copy.
await test('preferences: a change made offline wins over the older copy on the next launch', async () => {
  const { ctx, page } = await ctxPage({ dark: true, stub: recordRpc({ darkMode: false }) });
  await page.addInitScript("try{localStorage.setItem('cf_prefs_unsaved', new Date().toISOString())}catch(e){}");
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  await page.waitForTimeout(1800);
  const theme = await page.evaluate(() => document.documentElement.dataset.theme);
  if (theme !== 'dark') throw new Error('the server\'s older light theme replaced the dark one chosen offline');
  const saves = await page.evaluate(() => (window.__rpc || []).filter((c) => c.name === 'save_my_preferences').map((c) => c.args.p.darkMode));
  if (!saves.includes(true)) throw new Error('the offline change was never pushed: ' + JSON.stringify(saves));
  if (await page.evaluate(() => localStorage.getItem('cf_prefs_unsaved'))) throw new Error('the unsaved marker survived a successful save');
  await ctx.close();
});

// An envelope used to call every expense dated in the month "spent", so on the
// 3rd a groceries envelope read as nearly empty with the month's shopping
// still ahead. Pinned to 3 September: rent (1st) and one fuel fill (1st) have
// gone; the month's groceries have not.
await test('envelopes: what has gone out is spent, what is still to come is scheduled', async () => {
  const { ctx, page } = await ctxPage();
  await page.clock.setFixedTime(new Date(`${FIXTURE_YEAR}-09-03T12:00:00`));
  await page.goto(BASE + '#/envelopes', { waitUntil: 'load' });
  await page.locator('.bva-row').first().waitFor(V);
  const rows = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.bva-row')].map((r) => [
    (r.querySelector('.cat-chip') || {}).textContent.trim(),
    { spent: (r.querySelector('.bva-actual-amt') || {}).textContent.trim(),
      scheduled: ((r.querySelector('.bva-scheduled-note') || {}).textContent || '').trim(),
      note: ((r.querySelector('.left-note,.over-note') || {}).textContent || '').trim() }])));
  const food = rows.Food, housing = rows.Housing;
  if (!food || food.spent !== '$0.00' || !/\$520\.00 scheduled/.test(food.scheduled)) {
    throw new Error('groceries still to come are not shown as scheduled: ' + JSON.stringify(food));
  }
  if (!housing || housing.spent !== '$1,650.00' || housing.scheduled || housing.note !== 'Fully spent') {
    throw new Error('rent paid on the 1st is not shown as spent: ' + JSON.stringify(housing));
  }
  // The bar draws the two parts differently.
  if (await page.locator('.bva-progress-fill--scheduled').count() === 0) throw new Error('no scheduled segment on any bar');
  await ctx.close();
});

// Adding an expense used to raise its category's target in every month of
// every year, silently — so the envelope compared the plan with a copy of the
// plan. Targets now move only when someone moves them.
await test('envelopes: adding an expense leaves the budget targets alone', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/flow/entries', { waitUntil: 'load' });
  await page.waitForTimeout(800);
  const targets = () => page.evaluate(() => localStorage.getItem('cf_budgtargets'));
  const before = await targets();
  await page.getByRole('button', { name: '+ Add Entry' }).first().click();
  await page.getByPlaceholder('e.g. Rent').fill('Target check');
  await page.getByPlaceholder('0.00').first().fill('77.00');
  await pickCategory(page, 'Housing');
  const nudge = page.getByRole('button', { name: 'Remind me later' });
  if (await nudge.count() > 0) await nudge.click().catch(() => {});
  await page.getByRole('button', { name: 'Save Entry' }).click();
  await page.waitForTimeout(600);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('cf_entries') || '[]').some((e) => e.desc === 'Target check'));
  if (!saved) throw new Error('setup: the entry was not added');
  if ((await targets()) !== before) throw new Error('adding an expense changed the budget targets');
  await ctx.close();
});

// The one-tap replacement: a month with spending and no targets offers to take
// its plan as targets — for every empty month of the year, leaving the months
// someone has set alone — and it can be undone.
await test('envelopes: "Use the plan as targets" fills the empty months only, and undoes', async () => {
  // Targets for January to August only; September onward has none.
  const { ctx, page } = await ctxPage({ stub: (t) => t.replace('for (let m = 0; m <= 11; m++) budgetTargets', 'for (let m = 0; m <= 7; m++) budgetTargets') });
  await page.goto(BASE + '#/envelopes', { waitUntil: 'load' });
  await pickMonth(page, 'Sep').catch(() => {});
  const btn = page.getByRole('button', { name: 'Use the plan as targets' });
  await btn.waitFor(V).catch(() => { throw new Error('a month with spending and no targets offers no way to set them'); });
  const read = () => page.evaluate((y) => {
    const t = JSON.parse(localStorage.getItem('cf_budgtargets') || '{}');
    return { jan: t[y + ':0'], sep: t[y + ':8'], dec: t[y + ':11'] };
  }, FIXTURE_YEAR);
  const before = await read();
  await btn.click();
  await page.waitForTimeout(500);
  const after = await read();
  if (!after.sep || !after.sep.Housing || !after.dec) throw new Error('the empty months were not filled: ' + JSON.stringify(after).slice(0, 160));
  if (JSON.stringify(after.jan) !== JSON.stringify(before.jan)) throw new Error('a month that already had targets was changed');
  if (after.sep.Housing !== 165000) throw new Error('September\'s housing target is not its plan: ' + after.sep.Housing);
  await page.getByRole('button', { name: /Undo/i }).first().click();
  await page.waitForTimeout(400);
  if ((await read()).sep) throw new Error('undo did not take the new targets back');
  await ctx.close();
});

// Receipt images used to ride inside cf_overrides in localStorage — every
// photo, in the one ~5 MB budget every field shares — and every load carried
// every one of them. Now the load carries a manifest (key + SHA-256), images
// are fetched once with get_receipt and kept in IndexedDB, and localStorage
// holds none.
if (sharedUnit()) { // these tests share one page: a shard runs them all or none
  const RPNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const RSIG = createHash('sha256').update(Buffer.from(RPNG, 'base64')).digest('hex');
  const OCC = `4-${FIXTURE_YEAR}-8-1`;
  const KEY = `override:${FIXTURE_YEAR}:${OCC}`;
  // The household has a September rent override; the server holds its receipt.
  const withManifest = (overrideJson) => (t) => t
    .replace('overridesByYr: {},', `overridesByYr: { ${FIXTURE_YEAR}: { '${OCC}': ${overrideJson} } },`)
    .replace("rpc: (name) => name === 'load_household' ? resolved({ data: payload, receipts: [] }) : resolved(null),",
      `rpc: (name, args) => { (window.__rpc = window.__rpc || []).push({ name, args: JSON.parse(JSON.stringify(args || null)) });
         if (name === 'load_household') return resolved({ data: payload, receipts: [{ ownerKey: '${KEY}', mime: 'image/png', sig: '${RSIG}' }] });
         if (name === 'get_receipt') return resolved({ ownerKey: '${KEY}', mime: 'image/png', sig: '${RSIG}', b64: '${RPNG}' });
         return resolved(null); },`);
  const calls = (page, name) => page.evaluate((n) => (window.__rpc || []).filter((c) => c.name === n).length, name);

  await test('receipts: fetched once, kept on the device, never in localStorage', async () => {
    const { ctx, page } = await ctxPage({ stub: withManifest('{ amount: 165000 }') });
    await page.clock.setFixedTime(new Date(`${FIXTURE_YEAR}-09-03T12:00:00`));
    await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
    await page.locator('.attach-indicator').first().waitFor(V)
      .catch(() => { throw new Error('a receipt listed in the manifest never reached the ledger'); });
    if (await calls(page, 'get_receipt') !== 1) throw new Error('expected one get_receipt, got ' + await calls(page, 'get_receipt'));
    const load = await page.evaluate(() => (window.__rpc || []).find((c) => c.name === 'load_household'));
    if (!load || !load.args || load.args.p_receipt_bodies !== false) throw new Error('the load still asks for every image inline: ' + JSON.stringify(load && load.args));
    await page.waitForTimeout(600);
    const stored = await page.evaluate(() => localStorage.getItem('cf_overrides') || '');
    if (/data:image/.test(stored)) throw new Error('a receipt image is in localStorage');
    // Same device, next launch: the image is already here with the same
    // fingerprint, so nothing is fetched.
    await page.reload({ waitUntil: 'load' });
    await page.locator('.attach-indicator').first().waitFor(V)
      .catch(() => { throw new Error('the receipt did not survive a reload'); });
    await page.waitForTimeout(800);
    if (await calls(page, 'get_receipt') !== 0) throw new Error('a receipt already on the device was fetched again');
    await ctx.close();
  });

  await test('receipts: images left in localStorage by the old build move to the device store', async () => {
    const { ctx, page } = await ctxPage({ stub: withManifest('{ amount: 165000 }') });
    await page.clock.setFixedTime(new Date(`${FIXTURE_YEAR}-09-03T12:00:00`));
    // What the previous build left behind: the image inside the stored overrides.
    await page.addInitScript(`try{ if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded','1');
      localStorage.setItem('cf_overrides', JSON.stringify({ ${FIXTURE_YEAR}: { '${OCC}': { amount: 165000, attachment: 'data:image/png;base64,${RPNG}' } } })); } }catch(e){}`);
    await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
    await page.locator('.attach-indicator').first().waitFor(V);
    await page.waitForTimeout(1200);
    const stored = await page.evaluate(() => localStorage.getItem('cf_overrides') || '');
    if (/data:image/.test(stored)) throw new Error('the old build\'s images are still in localStorage');
    const inIdb = await page.evaluate((k) => new Promise((res) => {
      const r = indexedDB.open('cf-receipts');
      r.onsuccess = () => { const g = r.result.transaction('receipts').objectStore('receipts').get(k); g.onsuccess = () => res(!!(g.result && g.result.dataUrl)); g.onerror = () => res(false); };
      r.onerror = () => res(false);
    }), KEY);
    if (!inIdb) throw new Error('the image did not arrive in the device store');
    // It was already on the device, so the manifest entry is not fetched.
    if (await calls(page, 'get_receipt') !== 0) throw new Error('a migrated receipt was fetched from the server anyway');
    await ctx.close();
  });

  // Removing a receipt has to reach the server as delete_receipt, not only
  // vanish from this device's state and store. The occurrence already carries
  // every field the editor writes, so the receipt is the only thing changed.
  await test('receipts: removing one reaches the server', async () => {
    const { ctx, page } = await ctxPage({ stub: withManifest("{ desc: 'Rent', amount: 165000, month: 8, day: 1, notes: '' }") });
    await page.clock.setFixedTime(new Date(`${FIXTURE_YEAR}-09-03T12:00:00`));
    await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
    await page.locator('.attach-indicator').first().waitFor(V);
    await page.locator('tr.budget-event-tr').filter({ hasText: 'Rent' }).first().click();
    await page.locator('.modal-card').waitFor(V);
    await page.locator('.modal-card').getByRole('button', { name: 'Remove', exact: true }).click();
    await page.locator('.modal-card').getByRole('button', { name: 'Save', exact: true }).click();
    await page.waitForTimeout(3500);
    const del = await page.evaluate(() => (window.__rpc || []).filter((c) => c.name === 'delete_receipt').map((c) => c.args.p_owner_key));
    await ctx.close();
    if (!del.includes(KEY)) throw new Error('removing the receipt never called delete_receipt for it: ' + JSON.stringify(del));
  });
  endShared();
}

// The dashboard's "My entries / All users" toggle filtered occurrences by
// ev.userId, which expandEntries never set — so "My entries" showed everyone's
// and the toggle did nothing. Two members; the summer vacation is the other
// member's. "All users" stays the default, which is what everyone saw.
await test('dashboard: "My entries" leaves out another member\'s entries, and "All users" is the default', async () => {
  const twoMembers = (t) => t
    .replace("const members = [{ user_id: 'u-demo', full_name: 'Demo User', disabled: false, role: 'owner', joined_at: '${Y}-01-01T00:00:00Z' }];".replace('${Y}', FIXTURE_YEAR),
      `const members = [{ user_id: 'u-demo', full_name: 'Demo User', disabled: false, role: 'owner', joined_at: '${FIXTURE_YEAR}-01-01T00:00:00Z' }, { user_id: 'u-other', full_name: 'Other Member', disabled: false, role: 'member', joined_at: '${FIXTURE_YEAR}-01-02T00:00:00Z' }];`)
    .replace('const monthTargets', "entries.forEach((e) => { if (e.desc === 'Summer vacation') e.userId = 'u-other'; }); const monthTargets");
  const { ctx, page } = await ctxPage({ stub: twoMembers });
  // Reports, where the year's totals show whose entries are counted. Today
  // leads with the account balance, which is the household's either way.
  await page.goto(BASE + '#/reports', { waitUntil: 'load' });
  const all = page.getByRole('button', { name: 'All users' }).or(page.getByRole('radio', { name: 'All users' })).first();
  await all.waitFor(V).catch(() => { throw new Error('a two-member household is not offered the toggle'); });
  const pressed = async (el) => (await el.getAttribute('aria-pressed')) === 'true' || (await el.getAttribute('aria-checked')) === 'true';
  if (!(await pressed(all))) throw new Error('"All users" is not the default');
  const text = () => page.locator('main').innerText();
  // Let the page finish arriving (the balance counts up to its figure) so the
  // snapshot is of the settled page, not of a frame of the animation.
  await page.waitForTimeout(1200);
  const before = await text();
  await page.getByRole('button', { name: 'My entries' }).or(page.getByRole('radio', { name: 'My entries' })).first().click();
  await page.waitForTimeout(500);
  const mine = await text();
  if (mine === before) throw new Error('"My entries" changed nothing — another member\'s $1,800 entry is still counted');
  await all.click();
  await page.waitForTimeout(900);
  const back = await text();
  if (back !== before) {
    const a = before.split('\n'), b = back.split('\n');
    const i = a.findIndex((l, k) => l !== b[k]);
    throw new Error('"All users" did not bring back the same picture: "' + a[i] + '" became "' + b[i] + '"');
  }
  await ctx.close();
});

// The built page carries a Content-Security-Policy that pins its four inline
// scripts by hash and names every host it talks to. Nothing the app does on
// any main screen may trip it — a violation is either a blocked feature or a
// policy that has drifted from the code.
await test('csp: the page declares a policy, and no screen violates it', async () => {
  const { ctx, page } = await ctxPage();
  await page.addInitScript(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  const meta = await page.evaluate(() => (document.querySelector('meta[http-equiv="Content-Security-Policy"]') || {}).content || '');
  if (!/script-src 'self'( 'sha256-[^']+'){4}/.test(meta)) throw new Error('no hash-pinned script-src in the page: ' + meta.slice(0, 120));
  if (/unsafe-eval/.test(meta) || /script-src[^;]*unsafe-inline/.test(meta)) throw new Error('the script policy allows unsafe-inline or unsafe-eval');
  for (const r of ['today', 'flow/list', 'flow/calendar', 'flow/curve', 'flow/entries', 'envelopes', 'plan/goals', 'plan/debt', 'plan/networth', 'plan/insights', 'alerts', 'help', 'you', 'you/backup']) {
    await page.goto(BASE + '#/' + r, { waitUntil: 'load' });
    await page.waitForTimeout(500);
  }
  const v = await page.evaluate(() => window.__csp);
  await ctx.close();
  if (v.length) throw new Error('CSP violations: ' + [...new Set(v)].slice(0, 4).join('; '));
});

// Members could be disabled but never removed, nobody could leave, and there
// was no way to delete an account. The rules are the database's
// (tests/member-lifecycle.sql); these check the controls reach it, and say the
// right thing before they do.
if (sharedUnit()) { // these tests share one page: a shard runs them all or none
  const household = (me, other) => (t) => t
    .replace(/const members = \[[^\n]*\];/, `const members = [{ user_id: 'u-demo', full_name: 'Demo User', disabled: false, role: '${me}', joined_at: '${FIXTURE_YEAR}-01-01T00:00:00Z' }${other ? `, { user_id: 'u-other', full_name: 'Sam', disabled: false, role: '${other}', joined_at: '${FIXTURE_YEAR}-01-02T00:00:00Z' }` : ''}];`)
    .replace("rpc: (name) => name === 'load_household' ? resolved({ data: payload, receipts: [] }) : resolved(null),",
      `rpc: (name, args) => { (window.__rpc = window.__rpc || []).push({ name, args: JSON.parse(JSON.stringify(args || null)) });
         return name === 'load_household' ? resolved({ data: payload, receipts: [] }) : resolved(null); },`);
  const rpcs = (page, name) => page.evaluate((n) => (window.__rpc || []).filter((c) => c.name === n).map((c) => c.args), name);

  await test('household: an owner can make another member an owner, or remove them, after confirming', async () => {
    const { ctx, page } = await ctxPage({ stub: household('owner', 'member') });
    await page.goto(BASE + '#/you/household', { waitUntil: 'load' });
    await page.getByRole('button', { name: 'Remove Sam from the household' }).click();
    await page.getByRole('button', { name: 'Remove', exact: true }).last().click();
    await page.waitForTimeout(400);
    const removed = await rpcs(page, 'remove_member');
    if (!removed.length || removed[0].p_user_id !== 'u-other') throw new Error('remove_member was not called for Sam: ' + JSON.stringify(removed));
    // Make owner: until now the interface could only toggle view-only, so an
    // owner could never hand over and therefore never leave.
    await page.getByRole('button', { name: 'Make Sam an owner' }).click();
    await page.getByRole('button', { name: 'Make owner', exact: true }).last().click();
    await page.waitForTimeout(400);
    await ctx.close();
  });

  await test('household: a member who is not an owner is not offered remove or make-owner', async () => {
    const { ctx, page } = await ctxPage({ stub: household('member', 'owner') });
    await page.goto(BASE + '#/you/household', { waitUntil: 'load' });
    await page.getByText('Leave this household').first().waitFor(V);
    if (await page.getByRole('button', { name: /Remove Sam|Make Sam an owner/ }).count()) throw new Error('a plain member is offered owner-only controls');
    await page.getByRole('button', { name: 'Leave household' }).click();
    await page.getByRole('button', { name: 'Leave', exact: true }).click();
    await page.waitForTimeout(400);
    if (!(await rpcs(page, 'leave_household')).length) throw new Error('leaving never called leave_household');
    await ctx.close();
  });

  await test('household: the only owner is told to hand over before leaving', async () => {
    const { ctx, page } = await ctxPage({ stub: household('owner', 'member') });
    await page.goto(BASE + '#/you/household', { waitUntil: 'load' });
    await page.getByText(/only owner\. Make another member an owner first/).waitFor(V)
      .catch(() => { throw new Error('the only owner is not told why leaving would fail'); });
    await ctx.close();
  });

  await test('danger zone: deleting your account asks first, then signs you out', async () => {
    const { ctx, page } = await ctxPage({ stub: household('owner') });
    await page.goto(BASE + '#/you/danger', { waitUntil: 'load' });
    await page.getByRole('button', { name: 'Delete my account' }).click();
    await page.getByText(/only member, so the household and everything in it is deleted/).waitFor(V)
      .catch(() => { throw new Error('the only member is not told the household goes too'); });
    await page.getByRole('button', { name: 'Delete my account' }).last().click();
    await page.getByText('Sign in to your account').waitFor(V)
      .catch(() => { throw new Error('after deleting the account the app is still signed in'); });
    if (!(await rpcs(page, 'delete_my_account')).length) throw new Error('delete_my_account was never called');
    await ctx.close();
  });
  endShared();
}

// ── Money schema migration (schema v8: dollars -> cents) ────────────────
// Every other test's fixture payload declares schemaVersion: 999, so it's
// taken as already-cents and never exercises the upgrade path. This test
// simulates a real existing household's save from before this migration
// shipped — no schemaVersion field, amounts still dollar-scale — the exact
// shape applyPayload's migrateHouseholdPayload (household-sync.js) must
// catch and convert on load.
await test('migration: a pre-v8 dollar-scale cloud payload is upgraded to cents on display', async () => {
  const oldPayload = {
    entries: [{ id: 1, desc: 'Old Format Rent', type: 'expense', amount: 1234.56, category: 'Housing', repeats: false, recurEvery: 1, recurUnit: 'month', recurDays: [], recurEnd: '', startDate: '2026-01-05', notes: '' }],
    overridesByYr: {}, yearConfigs: [{ year: 2026, openingBalance: 5000 }], budgetTargets: {}, templates: [],
    completed: {}, activeYear: 2026, alertThreshold: 500, darkMode: false, goals: [], dashHidden: {}, dashOrder: []
    // schemaVersion intentionally omitted
  };
  const members = [{ user_id: 'u-demo', full_name: 'Demo User', disabled: false, role: 'owner', joined_at: '2026-01-01T00:00:00Z' }];
  const stub = `
  (() => {
    const session = { user: { id: 'u-demo', email: 'demo@example.com' }, access_token: 'demo' };
    const payload = ${JSON.stringify(oldPayload)};
    const members = ${JSON.stringify(members)};
    const resolved = (data) => Promise.resolve({ data, error: null });
    function chain(table) {
      const c = {};
      for (const m of ['select','eq','limit','order','update','insert','delete','neq','in']) {
        c[m] = () => { if (m === 'order') return resolved(table === 'household_members' ? members : []); return c; };
      }
      c.maybeSingle = () => resolved(table === 'household_members' ? { household_id: 'hh-demo' } : { id: 'hh-demo', name: 'Demo Household' });
      c.single = c.maybeSingle;
      c.then = (res, rej) => resolved(null).then(res, rej);
      return c;
    }
    const fakeClient = {
      auth: {
        getSession: () => resolved({ session }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe(){} } } }),
        signOut: () => resolved(null),
      },
      from: (t) => chain(t),
      rpc: (name) => name === 'load_household' ? resolved({ data: payload, receipts: [] }) : resolved(null),
      channel: () => { const ch = { on: () => ch, subscribe: () => ({ unsubscribe(){} }) }; return ch; },
      removeChannel(){},
    };
    const fake = { createClient: () => fakeClient };
    Object.defineProperty(window, 'supabase', { get: () => fake, set: () => {} });
  })();
  `;
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  lastPage = page;
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 200) + '  [' + (page.url().split('#')[1] || page.url()) + ']'));
  await page.addInitScript(stub);
  await page.goto(BASE + '#/flow/entries', { waitUntil: 'load' });
  await page.getByText('Old Format Rent', { exact: false }).first().waitFor(V);
  await page.getByText('\u2212$1,234.56', { exact: false }).first().waitFor(V);
  const wrongScale = await page.getByText('$123,456', { exact: false }).count();
  if (wrongScale > 0) throw new Error('pre-v8 payload was not upgraded — rendered 100x too large');
  await ctx.close();
});

// ── Field-level help ────────────────────────────────────────────────────────
await test('help tips: a field explains itself on hover instead of in permanent body copy', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/flow/entries', { waitUntil: 'load' });
  await page.waitForTimeout(1000);
  await page.getByRole('button', { name: '+ Add Entry' }).first().click();
  await page.getByPlaceholder('e.g. Rent').waitFor(V);
  await page.getByRole('radio', { name: 'Monthly', exact: true }).click();
  await page.waitForTimeout(300);

  const tip = page.getByRole('button', { name: 'Help: Until' });
  await tip.waitFor(V);
  const bubble = page.locator('#' + (await tip.getAttribute('aria-describedby')));
  if (await bubble.isVisible()) throw new Error('the help bubble is showing before anyone asked for it');
  // The copy it replaced must not also still be sitting under the field.
  const form = page.locator('.modal-card').first();
  if ((await form.innerText()).includes('Leave blank to recur indefinitely')) {
    throw new Error('the old inline hint is still rendered as body copy');
  }

  await tip.hover();
  await page.waitForTimeout(250);
  if (!(await bubble.isVisible())) throw new Error('hovering the help icon did not open the bubble');
  if (!/Leave blank to recur indefinitely/.test(await bubble.innerText())) {
    throw new Error('bubble does not carry the field help: ' + (await bubble.innerText()).slice(0, 80));
  }
  if (await tip.getAttribute('aria-expanded') !== 'true') throw new Error('aria-expanded stayed false while open');

  // Keyboard: focus opens it, Escape closes it — and Escape must not take the
  // form down with it.
  await page.mouse.move(0, 0);
  await page.waitForTimeout(250);
  await tip.focus();
  await page.waitForTimeout(200);
  if (!(await bubble.isVisible())) throw new Error('focusing the help icon did not open the bubble');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);
  if (await bubble.isVisible()) throw new Error('Escape did not close the bubble');
  if (await page.getByPlaceholder('e.g. Rent').count() === 0) {
    throw new Error('Escape closed the whole entry form, losing what was typed');
  }
  await page.getByRole('button', { name: 'Cancel' }).first().click();
  await ctx.close();
});

// ── Weekend payroll deposits ─────────────────────────────────────────────
// Its own fixture rather than an addition to the shared one: this needs a
// payroll entry on a date whose weekday matters (Aug 15 2026 is a Saturday),
// and dropping one into the shared payload would move every balance the B*
// tests read. The date maths itself is pinned by the built-in self-tests
// (A1); what this checks is that the ledger renders the adjusted date, the
// row explains itself, and the entry definition is left on the real payday.
await test('payroll: a payday on a weekend or a stat holiday stays put and is marked with its deposit date', async () => {
  const payload = {
    entries: [
      { id: 1, desc: 'Ken - Payroll (15th)', type: 'income', amount: 250000, category: 'Income', repeats: true, recurEvery: 1, recurUnit: 'month', recurDays: [], recurEnd: '', startDate: '2026-01-15', notes: '' },
      { id: 2, desc: 'Rent', type: 'expense', amount: 165000, category: 'Housing', repeats: true, recurEvery: 1, recurUnit: 'month', recurDays: [], recurEnd: '', startDate: '2026-01-05', notes: '' },
      { id: 3, desc: 'Mel - Payroll (1st)', type: 'income', amount: 180000, category: 'Income', repeats: true, recurEvery: 1, recurUnit: 'month', recurDays: [], recurEnd: '', startDate: '2026-01-01', notes: '' },
    ],
    overridesByYr: {}, yearConfigs: [{ year: 2026, openingBalance: 500000 }], budgetTargets: {}, templates: [],
    completed: {}, activeYear: 2026, alertThreshold: 50000, darkMode: false, goals: [], dashHidden: {}, dashOrder: [],
    schemaVersion: 999,
  };
  const stub = `
  (() => {
    const session = { user: { id: 'u-demo', email: 'demo@example.com' }, access_token: 'demo' };
    const payload = ${JSON.stringify(payload)};
    const members = [{ user_id: 'u-demo', full_name: 'Demo User', disabled: false, role: 'owner', joined_at: '2026-01-01T00:00:00Z' }];
    const resolved = (data) => Promise.resolve({ data, error: null });
    function chain(table) {
      const c = {};
      for (const m of ['select','eq','limit','order','update','insert','delete','neq','in']) {
        c[m] = () => { if (m === 'order') return resolved(table === 'household_members' ? members : []); return c; };
      }
      c.maybeSingle = () => resolved(table === 'household_members' ? { household_id: 'hh-demo' } : { id: 'hh-demo', name: 'Demo Household' });
      c.single = c.maybeSingle;
      c.then = (res, rej) => resolved(null).then(res, rej);
      return c;
    }
    const fakeClient = {
      auth: { getSession: () => resolved({ session }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe(){} } } }), signOut: () => resolved(null) },
      from: (t) => chain(t),
      rpc: (name) => name === 'load_household' ? resolved({ data: payload, receipts: [] }) : resolved(null),
      channel: () => { const ch = { on: () => ch, subscribe: () => ({ unsubscribe(){} }) }; return ch; },
      removeChannel(){},
    };
    Object.defineProperty(window, 'supabase', { get: () => ({ createClient: () => fakeClient }), set: () => {} });
  })();
  `;
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  lastPage = page;
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 200) + '  [' + (page.url().split('#')[1] || page.url()) + ']'));
  await page.addInitScript(stub);

  await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
  await page.waitForTimeout(1200);
  await pickMonth(page, 'Aug');
  await page.waitForTimeout(500);

  // The row stays on the payday — moving it would drag the money into
  // another month's totals, which is the whole reason it doesn't move.
  const payRow = page.locator('tr', { hasText: 'Ken - Payroll (15th)' }).first();
  const dayCell = payRow.locator('.budget-day-cell');
  const dayText = (await dayCell.innerText()).trim();
  if (!dayText.startsWith('15')) throw new Error('the payday moved off the 15th: day cell reads ' + JSON.stringify(dayText));
  // Both paycheques are still counted in August, which is the point of not
  // moving them: $2,500 on the 15th + $1,800 on the 1st.
  const totalsRow = page.locator('tr', { hasText: /monthly totals/i }).first();
  const totals = await totalsRow.innerText();
  if (!totals.includes('4,300')) throw new Error("August's income total changed: " + totals.replace(/\s+/g, ' '));

  // ...and the marker beside it says when the money actually lands.
  const mark = dayCell.locator('.helptip-btn--mark');
  if (await mark.count() === 0) throw new Error('no deposit-date marker on a payday that falls on a Saturday');
  const bubble = page.locator('#' + (await mark.getAttribute('aria-describedby')));
  if (await bubble.isVisible()) throw new Error('the marker bubble is open before anyone asked');
  await mark.hover();
  await page.waitForTimeout(250);
  const why = await bubble.innerText();
  if (!/Fri Aug 14/.test(why)) throw new Error('marker does not name the deposit date: ' + why);
  if (!/weekend/i.test(why)) throw new Error('marker does not say why: ' + why);

  // September's 15th is a Tuesday — no marker at all.
  await pickMonth(page, 'Sep');
  await page.waitForTimeout(500);
  const sepRow = page.locator('tr', { hasText: 'Ken - Payroll (15th)' }).first();
  if (!(await sepRow.locator('.budget-day-cell').innerText()).trim().startsWith('15')) throw new Error('a weekday payday moved off the 15th');
  if (await sepRow.locator('.helptip-btn--mark').count() > 0) throw new Error('a weekday payday got a deposit marker');

  // A BC statutory holiday counts the same as a weekend: Canada Day 2026 is a
  // Wednesday, so a 1 July payday is in the account on Tuesday 30 June.
  await pickMonth(page, 'Jul');
  await page.waitForTimeout(500);
  const holRow = page.locator('tr', { hasText: 'Mel - Payroll (1st)' }).first();
  if (!(await holRow.locator('.budget-day-cell').innerText()).trim().startsWith('1')) throw new Error('the Canada Day payday moved off the 1st');
  const holMark = holRow.locator('.helptip-btn--mark');
  if (await holMark.count() === 0) throw new Error('no marker on a payday that falls on Canada Day');
  await holMark.hover();
  await page.waitForTimeout(250);
  const holWhy = await page.locator('#' + (await holMark.getAttribute('aria-describedby'))).innerText();
  if (!/Canada Day/.test(holWhy) || !/Tue Jun 30/.test(holWhy)) throw new Error('marker does not name the holiday and the deposit date: ' + holWhy);

  // The entry itself still pays on the 15th — only the marker moved.
  await page.goto(BASE + '#/flow/entries', { waitUntil: 'load' });
  await page.waitForTimeout(800);
  const entryRow = page.locator('tr', { hasText: 'Ken - Payroll (15th)' }).first();
  if (!/Jan 15,? 2026/.test(await entryRow.innerText())) throw new Error("the recurring entry's date was rewritten: " + await entryRow.innerText());
  await ctx.close();
});

// ── Statutory holidays in Settings ──────────────────────────────────────────
// One fixture, two tests: the holiday list is household data now, so what
// matters is that Settings can see and change it and that a change reaches the
// budget. The API is stubbed — the real one is a third party, and a suite that
// depends on it fails for reasons that have nothing to do with this code.
const holidayFixture = () => {
  const payload = {
    entries: [
      { id: 1, desc: 'Ken - Payroll (15th)', type: 'income', amount: 250000, category: 'Income', repeats: true, recurEvery: 1, recurUnit: 'month', recurDays: [], recurEnd: '', startDate: '2026-01-15', notes: '' },
    ],
    overridesByYr: {}, yearConfigs: [{ year: 2026, openingBalance: 500000 }], budgetTargets: {}, templates: [],
    completed: {}, activeYear: 2026, alertThreshold: 50000, darkMode: false, goals: [], dashHidden: {}, dashOrder: [],
    schemaVersion: 999,
  };
  return `
  (() => {
    const session = { user: { id: 'u-demo', email: 'demo@example.com' }, access_token: 'demo' };
    const payload = ${JSON.stringify(payload)};
    const members = [{ user_id: 'u-demo', full_name: 'Demo User', disabled: false, role: 'owner', joined_at: '2026-01-01T00:00:00Z' }];
    const resolved = (data) => Promise.resolve({ data, error: null });
    function chain(table) {
      const c = {};
      for (const m of ['select','eq','limit','order','update','insert','delete','neq','in']) {
        c[m] = () => { if (m === 'order') return resolved(table === 'household_members' ? members : []); return c; };
      }
      c.maybeSingle = () => resolved(table === 'household_members' ? { household_id: 'hh-demo' } : { id: 'hh-demo', name: 'Demo Household' });
      c.single = c.maybeSingle;
      c.then = (res, rej) => resolved(null).then(res, rej);
      return c;
    }
    const fakeClient = {
      auth: { getSession: () => resolved({ session }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe(){} } } }), signOut: () => resolved(null) },
      from: (t) => chain(t),
      rpc: (name) => name === 'load_household' ? resolved({ data: payload, receipts: [] }) : resolved(null),
      channel: () => { const ch = { on: () => ch, subscribe: () => ({ unsubscribe(){} }) }; return ch; },
      removeChannel(){},
    };
    Object.defineProperty(window, 'supabase', { get: () => ({ createClient: () => fakeClient }), set: () => {} });

    // Stand in for canada-holidays.ca. 15 Sep 2026 is an ordinary Tuesday by
    // every rule the app knows, so a marker on it can only have come from here.
    window.__holidayFetches = [];
    const realFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      if (url.includes('canada-holidays.ca')) {
        window.__holidayFetches.push(url);
        const year = Number((url.match(/year=(\\d{4})/) || [])[1]);
        const holidays = year === 2026
          ? [{ id: 99, date: '2026-09-15', observedDate: '2026-09-15', nameEn: 'Test Proclaimed Holiday', optional: 0 }]
          : [];
        return Promise.resolve(new Response(JSON.stringify({ province: { id: 'BC', holidays } }), { status: 200, headers: { 'content-type': 'application/json' } }));
      }
      return realFetch(input, init);
    };
  })();
  `;
};

await test('holidays: Settings lists the BC dates the app is using, and a manual one reaches the budget', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  lastPage = page;
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 200) + '  [' + (page.url().split('#')[1] || page.url()) + ']'));
  await page.addInitScript(holidayFixture());

  await page.goto(BASE + '#/you/holidays', { waitUntil: 'load' });
  await page.waitForTimeout(1400);
  const section = page.locator('#sec-holidays');
  await section.scrollIntoViewIfNeeded();
  const rowCount = await section.locator('.holiday-row').count();
  if (rowCount < 12) throw new Error('expected the BC list, got ' + rowCount + ' rows');
  if (!(await section.innerText()).includes('Canada Day')) throw new Error('Canada Day is missing from the list');
  if (!(await section.innerText()).includes('built-in')) throw new Error('an untouched year should say it is using the built-in rules');
  // BC's optional holidays are in the list and labelled as such.
  const boxing = section.locator('.holiday-row', { hasText: 'Boxing Day' }).first();
  if (await boxing.locator('.holiday-chip--optional').count() === 0) throw new Error('Boxing Day is not marked optional');

  // Add one by hand on a date the rules would never produce: 16 Sep 2026 is a
  // Wednesday, so the 15th (a Tuesday payday) becomes the last banking day
  // before it only if this holiday actually took effect... and 15 Sep is the
  // payday itself, so mark the 15th and expect the deposit on the 14th.
  await section.getByRole('button', { name: '+ Add holiday' }).click();
  await page.locator('#holiday-date').fill('2026-09-15');
  await page.locator('#holiday-name').fill('QA Company Shutdown');
  await section.getByRole('button', { name: 'Add holiday' }).click();
  await page.waitForTimeout(400);
  const added = section.locator('.holiday-row', { hasText: 'QA Company Shutdown' }).first();
  await added.waitFor(V);
  if (await added.locator('.holiday-chip--manual').count() === 0) throw new Error('a hand-added holiday is not labelled as one');
  if (!(await section.innerText()).includes('saved in your household')) throw new Error('the year did not become household-stored after an edit');

  // It reaches the budget: the September payday is now marked.
  await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
  await page.waitForTimeout(900);
  await pickMonth(page, 'Sep');
  await page.waitForTimeout(500);
  const row = page.locator('tr', { hasText: 'Ken - Payroll (15th)' }).first();
  const mark = row.locator('.helptip-btn--mark');
  if (await mark.count() === 0) throw new Error('the manual holiday never reached the budget');
  await mark.hover();
  await page.waitForTimeout(250);
  const why = await page.locator('#' + (await mark.getAttribute('aria-describedby'))).innerText();
  if (!/QA Company Shutdown/.test(why)) throw new Error('marker does not name the manual holiday: ' + why);
  if (!/Mon Sep 14/.test(why)) throw new Error('deposit date not worked out from the manual holiday: ' + why);

  // Removing it puts the payday back to depositing on the day.
  await page.goto(BASE + '#/you/holidays', { waitUntil: 'load' });
  await page.waitForTimeout(900);
  await section.scrollIntoViewIfNeeded();
  await section.locator('.holiday-row', { hasText: 'QA Company Shutdown' }).getByRole('button', { name: /Remove/ }).click();
  await page.getByRole('button', { name: 'Remove', exact: true }).last().click();
  await page.waitForTimeout(400);
  if (await section.locator('.holiday-row', { hasText: 'QA Company Shutdown' }).count() > 0) throw new Error('the holiday was not removed');
  await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
  await page.waitForTimeout(900);
  await pickMonth(page, 'Sep');
  await page.waitForTimeout(500);
  if (await page.locator('tr', { hasText: 'Ken - Payroll (15th)' }).first().locator('.helptip-btn--mark').count() > 0) {
    throw new Error('the marker survived removing the holiday');
  }
  await ctx.close();
});

await test('holidays: fetching a year on demand replaces the list and re-marks the budget', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  lastPage = page;
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 200) + '  [' + (page.url().split('#')[1] || page.url()) + ']'));
  await page.addInitScript(holidayFixture());

  await page.goto(BASE + '#/you/holidays', { waitUntil: 'load' });
  await page.waitForTimeout(1400);
  const section = page.locator('#sec-holidays');
  await section.scrollIntoViewIfNeeded();
  // Nothing is fetched until asked — an automatic refresh would overwrite
  // hand-corrected dates and sync that to the whole household.
  if ((await page.evaluate(() => window.__holidayFetches || [])).length !== 0) {
    throw new Error('the app fetched holidays without being asked');
  }
  await section.getByRole('button', { name: /Fetch 2026 for BC from canada-holidays\.ca/ }).click();
  await page.getByRole('button', { name: 'Fetch', exact: true }).click();
  await page.waitForTimeout(700);
  const asked = await page.evaluate(() => window.__holidayFetches || []);
  if (!asked.some((u) => /year=2026/.test(u) && /optional=true/.test(u))) {
    throw new Error('fetch did not ask for 2026 including optional holidays: ' + JSON.stringify(asked));
  }
  if (!/1 dates for 2026|dates for 2026/.test(await section.innerText())) throw new Error('no result reported after fetching');
  const fetched = section.locator('.holiday-row', { hasText: 'Test Proclaimed Holiday' }).first();
  await fetched.waitFor(V);
  if (await fetched.locator('.holiday-chip--published').count() === 0) throw new Error('a fetched date is not labelled published');
  // The published list replaces the computed one outright.
  if ((await section.innerText()).includes('Canada Day')) throw new Error('the computed list survived a fetch that did not include it');

  await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
  await page.waitForTimeout(900);
  await pickMonth(page, 'Sep');
  await page.waitForTimeout(500);
  const mark = page.locator('tr', { hasText: 'Ken - Payroll (15th)' }).first().locator('.helptip-btn--mark');
  if (await mark.count() === 0) throw new Error('the fetched holiday never reached the budget');
  await mark.hover();
  await page.waitForTimeout(250);
  const why = await page.locator('#' + (await mark.getAttribute('aria-describedby'))).innerText();
  if (!/Test Proclaimed Holiday/.test(why)) throw new Error('marker does not name the fetched holiday: ' + why);
  await ctx.close();
});

// ── Vendored libraries ──────────────────────────────────────────────────────
await test('vendor: the Supabase client bundle exposes the API the app calls', async () => {
  // Every other test replaces window.supabase with a stub, so a broken or
  // mis-regenerated vendor file would sail straight through the suite. This
  // one loads the file on its own — no app, no network — and checks the shape
  // the app actually depends on. (The React bundle has the equivalent already:
  // the in-page self-tests render real components against it.)
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  lastPage = page;
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 200) + '  [' + (page.url().split('#')[1] || page.url()) + ']'));
  await page.setContent('<!doctype html><html><body></body></html>');
  await page.addScriptTag({ path: join(ROOT, 'src', 'vendor', 'supabase-client.js') });

  const shape = await page.evaluate(() => {
    const sb = window.supabase;
    if (!sb || typeof sb.createClient !== 'function') return { loaded: false };
    // A syntactically valid URL and a dummy key: constructing a client makes no
    // request, so this never touches a real project.
    const c = sb.createClient('https://example.supabase.co', 'not-a-real-key');
    const table = c.from('entries');
    // Two levels, matching how the app chains them:
    //   from(t).select(...).eq(...).limit(...).maybeSingle()
    const filter = table.select('*');
    return {
      loaded: true,
      auth: ['getSession', 'onAuthStateChange', 'signOut', 'signInWithPassword', 'resetPasswordForEmail']
        .filter((m) => !c.auth || typeof c.auth[m] !== 'function'),
      table: ['select', 'insert', 'update', 'delete', 'upsert']
        .filter((m) => typeof table[m] !== 'function'),
      filter: ['eq', 'neq', 'in', 'limit', 'order', 'maybeSingle', 'single', 'then']
        .filter((m) => typeof filter[m] !== 'function'),
      rpc: typeof c.rpc === 'function',
      channel: typeof c.channel === 'function' && typeof c.removeChannel === 'function',
    };
  });

  if (!shape.loaded) throw new Error('the vendored bundle did not define window.supabase.createClient');
  if (shape.auth.length) throw new Error('auth methods missing from the client: ' + shape.auth.join(', '));
  if (shape.table.length) throw new Error('table-builder methods missing: ' + shape.table.join(', '));
  if (shape.filter.length) throw new Error('filter-builder methods missing: ' + shape.filter.join(', '));
  if (!shape.rpc) throw new Error('client.rpc is missing — every load and save goes through it');
  if (!shape.channel) throw new Error('client.channel/removeChannel are missing');
  await ctx.close();
});

// ── Sync ────────────────────────────────────────────────────────────────────
// A stateful stand-in for the backend: save_household stores the payload and
// bumps savedAt, load_household returns whatever was saved last, and the
// conflict check behaves like the SQL — a save quoting a savedAt that no
// longer matches is rejected. `saveDelay` makes the request slow enough to
// still be in the air while the next edit is made, which is the whole point.
const syncFixture = (saveDelay = 0) => {
  const seed = {
    entries: [{ id: 1, desc: 'Seed Rent', type: 'expense', amount: 165000, category: 'Housing', repeats: true, recurEvery: 1, recurUnit: 'month', recurDays: [], recurEnd: '', startDate: '2026-01-05', notes: '' }],
    overridesByYr: {}, yearConfigs: [{ year: 2026, openingBalance: 500000 }], budgetTargets: {}, templates: [],
    completed: {}, activeYear: 2026, alertThreshold: 50000, darkMode: false, goals: [], dashHidden: {}, dashOrder: [],
    schemaVersion: 999, savedAt: '2026-08-14T00:00:00.000Z',
  };
  return `
  (() => {
    const session = { user: { id: 'u-demo', email: 'demo@example.com' }, access_token: 'demo' };
    const members = [{ user_id: 'u-demo', full_name: 'Demo User', disabled: false, role: 'owner', joined_at: '2026-01-01T00:00:00Z' }];
    const store = { data: ${JSON.stringify(seed)} };
    window.__saves = [];
    window.__conflicts = 0;
    const resolved = (data) => Promise.resolve({ data, error: null });
    function chain(table) {
      const c = {};
      for (const m of ['select','eq','limit','order','update','insert','delete','neq','in']) {
        c[m] = () => { if (m === 'order') return resolved(table === 'household_members' ? members : []); return c; };
      }
      c.maybeSingle = () => resolved(table === 'household_members' ? { household_id: 'hh-demo' } : { id: 'hh-demo', name: 'Demo Household' });
      c.single = c.maybeSingle;
      c.then = (res, rej) => resolved(null).then(res, rej);
      return c;
    }
    const fakeClient = {
      auth: { getSession: () => resolved({ session }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe(){} } } }), signOut: () => resolved(null) },
      from: (t) => chain(t),
      rpc: (name, args) => {
        if (name === 'load_household') return resolved({ data: JSON.parse(JSON.stringify(store.data)), receipts: [] });
        if (name === 'save_household') {
          const expected = args && args.p_expected_saved_at;
          const payload = (args && args.p_data) || {};
          const commit = () => {
            if (expected && expected !== store.data.savedAt) {
              window.__conflicts++;
              return { data: null, error: { message: 'CONFLICT: household data changed since you last loaded it.' } };
            }
            const savedAt = new Date().toISOString();
            store.data = Object.assign({}, payload, { savedAt });
            window.__saves.push({ entries: (payload.entries || []).length, holidays: payload.holidays || null });
            return { data: savedAt, error: null };
          };
          return ${saveDelay} ? new Promise((res) => setTimeout(() => res(commit()), ${saveDelay})) : Promise.resolve(commit());
        }
        return resolved(null);
      },
      channel: () => { const ch = { on: () => ch, subscribe: () => ({ unsubscribe(){} }) }; return ch; },
      removeChannel(){},
    };
    Object.defineProperty(window, 'supabase', { get: () => ({ createClient: () => fakeClient }), set: () => {} });
  })();
  `;
};

const addEntryVia = async (page, desc, amount) => {
  await page.getByRole('button', { name: '+ Add Entry' }).first().click();
  await page.getByPlaceholder('e.g. Rent').waitFor(V);
  await page.getByPlaceholder('e.g. Rent').fill(desc);
  await page.getByPlaceholder('0.00').first().fill(amount);
  await pickCategory(page, 'Housing');
  const nudge = page.getByRole('button', { name: 'Remind me later' });
  if (await nudge.count() > 0) await nudge.click().catch(() => {});
  await page.getByRole('button', { name: 'Save Entry' }).click();
  await page.waitForTimeout(400);
};

// The same stand-in, speaking the per-field protocol: load_household hands out
// a version per field and save_household_fields refuses a field whose version
// moved since the caller's base, as the SQL does. window.__server lets a test
// play the other device.
const versionedSyncFixture = () => syncFixture(0)
  .replace("const store = { data:", "const store = { n: 1, versions: {}, data:")
  .replace("if (name === 'load_household') return resolved({ data: JSON.parse(JSON.stringify(store.data)), receipts: [] });",
    `if (name === 'load_household') return resolved({ data: JSON.parse(JSON.stringify(store.data)), receipts: [], versions: Object.assign({}, store.versions) });
        if (name === 'save_household_fields') {
          if (sessionStorage.getItem('__offline')) return Promise.resolve({ data: null, error: { message: 'Failed to fetch' } });
          const p = (args && args.p_data) || {}, b = (args && args.p_base) || {};
          const keys = Object.keys(p).filter((k) => k !== 'schemaVersion');
          const conflict = keys.filter((k) => (store.versions[k] || null) !== (b[k] || null));
          if (conflict.length) { window.__conflicts++; return resolved({ conflict, versions: Object.assign({}, store.versions) }); }
          keys.forEach((k) => { store.data[k] = p[k]; store.versions[k] = 'v' + (++store.n); });
          store.data.savedAt = new Date().toISOString();
          sessionStorage.setItem('__store', JSON.stringify(store));
          window.__saves.push({ entries: (store.data.entries || []).length });
          return resolved({ versions: Object.assign({}, store.versions), savedAt: store.data.savedAt });
        }`)
  .replace("window.__saves = [];", `window.__saves = [];
    store.versions = Object.keys(store.data).reduce((o, k) => { o[k] = 'v1'; return o; }, {});
    // The "server" outlives a reload, as a real one would.
    try { Object.assign(store, JSON.parse(sessionStorage.getItem('__store')) || {}); } catch (e) {}
    window.__server = { get data() { return store.data; }, write(k, v) {
      store.data[k] = v; store.versions[k] = 'v' + (++store.n); store.data.savedAt = new Date().toISOString();
      sessionStorage.setItem('__store', JSON.stringify(store));
    } };`);

await test('sync: a clash on one entry asks about that entry only; "Keep theirs" keeps every other change', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  lastPage = page;
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 200) + '  [' + (page.url().split('#')[1] || page.url()) + ']'));
  await page.addInitScript(versionedSyncFixture());
  await page.goto(BASE + '#/flow/entries', { waitUntil: 'load' });
  await page.waitForTimeout(1500);

  // The other device raises the rent...
  await page.evaluate(() => window.__server.write('entries', window.__server.data.entries.map((e) => e.desc === 'Seed Rent' ? Object.assign({}, e, { amount: 170000 }) : e)));
  // ...while this one, not having heard, adds an entry and deletes the rent.
  // (A delete rather than an edit: editing a repeating entry that has history
  // splits it into a new entry, which would be an addition, not a clash. A
  // repeating entry that has already run is ended rather than removed, which
  // changes the same entry in place, so it clashes all the same.)
  await addEntryVia(page, 'QA Mine Too', '9.00');
  await page.locator('tbody tr', { hasText: 'Seed Rent' }).first().locator('.row-menu-btn').click();
  await page.getByText('Delete entry', { exact: false }).first().click();
  await page.getByRole('button', { name: /^(Delete|End entry)$/ }).click();

  // The save is refused, the lists merge, and only the rent needs a person.
  const dialog = page.getByRole('alertdialog');
  await dialog.getByText('You both changed the same thing').waitFor({ timeout: 10000 });
  const listed = await dialog.locator('.sync-clash-list li').allTextContents();
  if (listed.length !== 1 || !/Seed Rent/.test(listed[0])) throw new Error('the dialog lists ' + JSON.stringify(listed) + ', not just the rent');
  await dialog.getByRole('button', { name: 'Keep theirs' }).click();
  await page.waitForTimeout(3500);

  const server = await page.evaluate(() => window.__server.data.entries.map((e) => e.desc + ':' + e.amount));
  if (!server.includes('Seed Rent:170000')) throw new Error('their rent is not what was kept: ' + JSON.stringify(server));
  if (!server.some((x) => x.startsWith('QA Mine Too:'))) throw new Error('this device\'s other change was lost: ' + JSON.stringify(server));
  if (await page.getByText('Seed Rent').count() === 0) throw new Error('the rent was not restored on screen after "Keep theirs"');
  if (await page.getByText('QA Mine Too').count() === 0) throw new Error('this device\'s new entry is gone from the screen');
  if (await page.getByRole('alertdialog').count() > 0) throw new Error('the dialog did not close');
  await ctx.close();
});

await test('sync: edits made offline survive a reload and merge with what others saved meanwhile', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  lastPage = page;
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 200) + '  [' + (page.url().split('#')[1] || page.url()) + ']'));
  await page.addInitScript(versionedSyncFixture());
  await page.goto(BASE + '#/flow/entries', { waitUntil: 'load' });
  await page.waitForTimeout(1500);

  // Offline: the save fails and the entry stays on this device, unsaved.
  await page.evaluate(() => sessionStorage.setItem('__offline', '1'));
  await addEntryVia(page, 'QA Offline Entry', '11.00');
  await page.waitForTimeout(3000);
  if (!(await page.evaluate(() => localStorage.getItem('cf_unsaved_since')))) throw new Error('a failed save did not mark the edit unsaved');
  // Meanwhile another member adds one of their own.
  await page.evaluate(() => window.__server.write('entries', window.__server.data.entries.concat([{ id: 'other-1', desc: 'QA Their Entry', type: 'expense', amount: 500, category: 'Housing', startDate: '2026-02-02', repeats: false }])));

  // Back online, and the app is opened again.
  await page.evaluate(() => sessionStorage.removeItem('__offline'));
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(6000);
  if (await page.getByRole('alertdialog').count() > 0) throw new Error('two different entries were put to the user as a clash');
  const server = await page.evaluate(() => window.__server.data.entries.map((e) => e.desc));
  if (!server.includes('QA Offline Entry') || !server.includes('QA Their Entry')) throw new Error('after the reload the server has ' + JSON.stringify(server));
  if (await page.getByText('QA Their Entry').count() === 0 || await page.getByText('QA Offline Entry').count() === 0) throw new Error('both entries are not on screen');
  if (await page.evaluate(() => localStorage.getItem('cf_unsaved_since'))) throw new Error('still marked unsaved after the merge was saved');
  await ctx.close();
});

await test('sync: an entry added while a save is still in flight is not swallowed by a self-inflicted conflict', async () => {
  // The bug this pins: two overlapping saves both quote the savedAt they
  // loaded with, the second loses its own conflict check, and the CONFLICT
  // branch recovers by reloading — throwing away the newer entry a few
  // seconds after it was added, blaming another device for it.
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  lastPage = page;
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 200) + '  [' + (page.url().split('#')[1] || page.url()) + ']'));
  await page.addInitScript(syncFixture(4000));

  await page.goto(BASE + '#/flow/entries', { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  await addEntryVia(page, 'QA First Entry', '42.00');
  // 2s debounce + a slow request: the first save is now in the air.
  await page.waitForTimeout(2600);
  await addEntryVia(page, 'QA Second Entry', '7.00');

  // Long enough for both saves to have run to completion.
  await page.waitForTimeout(12000);
  if (await page.getByText('QA Second Entry').count() === 0) {
    throw new Error('the entry added during the in-flight save was removed again');
  }
  if (await page.getByText('QA First Entry').count() === 0) throw new Error('the first entry disappeared');
  const conflicts = await page.evaluate(() => window.__conflicts);
  if (conflicts > 0) throw new Error(conflicts + ' conflict(s) against a single device — saves are racing each other');
  const saves = await page.evaluate(() => window.__saves);
  if (!saves.length || saves[saves.length - 1].entries !== 3) {
    throw new Error('the server never ended up with all three entries: ' + JSON.stringify(saves));
  }
  await ctx.close();
});

await test('sync: editing a holiday schedules a save of its own', async () => {
  // Holidays reach the server through the same payload as everything else, so
  // they need to be in the autosave effect's dependency list — a field left
  // out of it is only ever saved as a passenger on somebody else's edit.
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  lastPage = page;
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 200) + '  [' + (page.url().split('#')[1] || page.url()) + ']'));
  await page.addInitScript(syncFixture(0));

  await page.goto(BASE + '#/you/holidays', { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  const section = page.locator('#sec-holidays');
  await section.scrollIntoViewIfNeeded();
  await section.getByRole('button', { name: '+ Add holiday' }).click();
  await page.locator('#holiday-date').fill('2026-09-15');
  await page.locator('#holiday-name').fill('QA Shutdown');
  await section.getByRole('button', { name: 'Add holiday' }).click();

  // Nothing else is touched — if holidays aren't watched, no save ever fires.
  await page.waitForTimeout(4000);
  const saves = await page.evaluate(() => window.__saves);
  const withHoliday = saves.filter((s) => s.holidays && s.holidays['2026'] && s.holidays['2026']['2026-09-15']);
  if (!withHoliday.length) {
    throw new Error('adding a holiday never reached the server: ' + JSON.stringify(saves));
  }
  if (withHoliday[0].holidays['2026']['2026-09-15'].name !== 'QA Shutdown') {
    throw new Error('the saved holiday lost its name: ' + JSON.stringify(withHoliday[0]));
  }
  await ctx.close();
});

// ── Rolling into the next budget year ────────────────────────────────────────
// The mechanics are covered without a browser in tests/year-copy.mjs. What
// these check is the part that file can't: that all three buttons which offer
// to roll the year forward actually run it, and run the same one. They used to
// differ — the pill at the end of the Budget month picker copied budget targets
// and nothing else, so December (when a user would most naturally reach for it)
// was the worst time to use it.
if (sharedUnit()) { // these tests share one page: a shard runs them all or none
  const yearState = (page) => page.evaluate(() => {
    const g = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
    const entries = g('cf_entries') || [];
    const targets = g('cf_budgtargets') || {};
    return {
      years: (g('cf_years') || []).map((y) => y.year).sort(),
      copies: entries.filter((e) => e.copiedFrom !== undefined).map((e) => e.startDate).sort(),
      singles2027: entries.filter((e) => !e.repeats && (e.startDate || '').startsWith('2027-')).map((e) => e.desc).sort(),
      targetMonths2027: Object.keys(targets).filter((k) => k.startsWith('2027:')).length,
      overrides2027: Object.keys((g('cf_overrides') || {})['2027'] || {}).length,
    };
  });
  // The fixture's one-time entries: Tax refund (Apr), Summer vacation (Jul),
  // Vet checkup (Aug). Named here so a fixture change fails loudly.
  const SINGLES = ['Summer vacation', 'Tax refund', 'Vet checkup'];

  await test('year copy: Settings "+ Add" creates the year and carries the work forward', async () => {
    const { ctx, page } = await ctxPage();
    await page.goto(BASE + '#/you/years', { waitUntil: 'load' });
    await page.waitForTimeout(1600);
    await page.getByRole('button', { name: '+ Add 2027' }).click();
    await page.waitForTimeout(900);
    const s = await yearState(page);
    if (JSON.stringify(s.years) !== JSON.stringify([2026, 2027])) throw new Error('years: ' + JSON.stringify(s.years));
    if (JSON.stringify(s.singles2027) !== JSON.stringify(SINGLES)) throw new Error('one-time entries in 2027: ' + JSON.stringify(s.singles2027));
    if (s.copies.length !== 3) throw new Error('copies not stamped with provenance: ' + JSON.stringify(s.copies));
    if (s.targetMonths2027 !== 12) throw new Error('budget target months copied: ' + s.targetMonths2027);
    await ctx.close();
  });

  // Same button, different door. This is the one that was doing less.
  await test('year copy: the Budget grid\'s "+ Add" pill does exactly what Settings does', async () => {
    const { ctx, page } = await ctxPage();
    await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
    await page.waitForTimeout(1600);
    // The pill only appears once the month picker is late in the year.
    await pickMonth(page, 'Dec');
    await page.waitForTimeout(500);
    const pill = page.locator('.month-nextyear-pill');
    if (await pill.count() === 0) throw new Error('no "+ Add 2027" pill on December');
    await pill.click();
    await page.waitForTimeout(1000);
    const s = await yearState(page);
    if (JSON.stringify(s.years) !== JSON.stringify([2026, 2027])) throw new Error('years: ' + JSON.stringify(s.years));
    if (JSON.stringify(s.singles2027) !== JSON.stringify(SINGLES)) throw new Error('one-time entries did not come with the year: ' + JSON.stringify(s.singles2027));
    if (s.copies.length !== 3) throw new Error('copies not stamped with provenance: ' + JSON.stringify(s.copies));
    if (s.targetMonths2027 !== 12) throw new Error('budget target months copied: ' + s.targetMonths2027);
    await ctx.close();
  });

  // Review §3: from 1 December, Today offers the year with a three-step
  // review. Unticking a one-off and the targets keeps them out; one undo
  // takes the whole year back off.
  await test('year rollover: the December card sets up next year as reviewed, and undoes', async () => {
    const { ctx, page } = await ctxPage();
    await page.clock.setFixedTime(new Date(`${FIXTURE_YEAR}-12-05T12:00:00`));
    await page.goto(BASE + '#/today', { waitUntil: 'load' });
    await page.waitForTimeout(1500);
    const card = page.locator('.rollover-card');
    await card.waitFor(V);
    await card.getByRole('button', { name: `Set up ${FIXTURE_YEAR + 1}` }).click();
    const sheet = page.getByRole('dialog', { name: `Set up ${FIXTURE_YEAR + 1}` });
    await sheet.getByText('Opening balance').waitFor(V);
    await sheet.getByRole('button', { name: 'Next' }).click();
    await sheet.locator('.rollover-item', { hasText: 'Vet checkup' }).locator('input').uncheck();
    await sheet.getByRole('button', { name: 'Next' }).click();
    await sheet.locator('.rollover-item input').uncheck();
    await sheet.getByRole('button', { name: `Add ${FIXTURE_YEAR + 1}` }).click();
    await page.waitForTimeout(900);
    const s1 = await yearState(page);
    if (JSON.stringify(s1.years) !== JSON.stringify([FIXTURE_YEAR, FIXTURE_YEAR + 1])) throw new Error('years: ' + JSON.stringify(s1.years));
    if (JSON.stringify(s1.singles2027) !== JSON.stringify(['Summer vacation', 'Tax refund'])) throw new Error('one-offs copied: ' + JSON.stringify(s1.singles2027));
    if (s1.targetMonths2027 !== 0) throw new Error('targets came although unticked: ' + s1.targetMonths2027);
    if (await page.locator('.rollover-card').count()) throw new Error('the card is still offered once the year exists');
    await page.locator('.undo-btn').click();
    await page.waitForTimeout(700);
    const s2 = await yearState(page);
    if (JSON.stringify(s2.years) !== JSON.stringify([FIXTURE_YEAR]) || s2.singles2027.length) throw new Error('undo left ' + JSON.stringify(s2));
    await ctx.close();
  });

  await test('year copy: "Copy →" is safe to press twice', async () => {
    const { ctx, page } = await ctxPage();
    await page.goto(BASE + '#/you/years', { waitUntil: 'load' });
    await page.waitForTimeout(1600);
    await page.getByRole('button', { name: '+ Add 2027' }).click();
    await page.waitForTimeout(900);
    const before = await yearState(page);
    // Now the Copy button exists for 2026 → 2027. Pressing it changes nothing,
    // because "+ Add" already ran the same routine.
    const copy = page.getByRole('button', { name: /^Copy .*2027$/ });
    if (await copy.count() === 0) throw new Error('no Copy button for 2026 → 2027');
    await copy.click();
    await page.waitForTimeout(400);
    await page.getByRole('button', { name: 'Copy', exact: true }).click();
    await page.waitForTimeout(900);
    const after = await yearState(page);
    if (JSON.stringify(after) !== JSON.stringify(before)) {
      throw new Error('a second run changed things:\n  before ' + JSON.stringify(before) + '\n  after  ' + JSON.stringify(after));
    }
    const msg = await page.locator('#sec-years').getByText(/already matches|→ 2027/).first().textContent().catch(() => '');
    if (!/already matches/i.test(msg || '')) throw new Error('expected "already matches", got: ' + msg);
    await ctx.close();
  });

  // The tombstone that stops a deliberately-deleted copy coming back on the
  // next run. It is keyed by source entry rather than by year, and the
  // "+ Add" path used not to pass it at all.
  await test('year copy: a copy the user deletes does not come back on the next copy', async () => {
    const { ctx, page } = await ctxPage();
    await page.goto(BASE + '#/you/years', { waitUntil: 'load' });
    await page.waitForTimeout(1600);
    await page.getByRole('button', { name: '+ Add 2027' }).click();
    await page.waitForTimeout(900);
    // Delete the 2027 copy the way a user would — the row menu in Entries,
    // which is what records the tombstone in the first place.
    await page.goto(BASE + '#/flow/entries', { waitUntil: 'load' });
    await page.waitForTimeout(1200);
    await page.getByPlaceholder(/search/i).first().fill('Vet checkup');
    await page.waitForTimeout(600);
    const rows = page.locator('.entries-table tbody tr', { hasText: '2027' });
    if (await rows.count() === 0) throw new Error('no 2027 "Vet checkup" row to delete');
    await rows.first().locator('.row-menu-btn').click();
    await page.waitForTimeout(300);
    await page.getByText('Delete entry', { exact: false }).first().click();
    await page.waitForTimeout(300);
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.waitForTimeout(700);
    const tomb = await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('cf_deleted_copy_ids') || '{}')).length);
    if (tomb !== 1) throw new Error('deleting a copy recorded ' + tomb + ' tombstones, expected 1');
    // Now re-run the copy. The entry is "missing" from 2027, but deliberately.
    await page.goto(BASE + '#/you/years', { waitUntil: 'load' });
    await page.waitForTimeout(1400);
    const copy = page.getByRole('button', { name: /^Copy .*2027$/ });
    if (await copy.count() === 0) throw new Error('no Copy button after the delete');
    await copy.click();
    await page.waitForTimeout(400);
    await page.getByRole('button', { name: 'Copy', exact: true }).click();
    await page.waitForTimeout(900);
    const s = await yearState(page);
    if (s.singles2027.includes('Vet checkup')) throw new Error('the deleted copy was resurrected: ' + JSON.stringify(s.singles2027));
    if (s.singles2027.length !== 2) throw new Error('the other copies should still be there: ' + JSON.stringify(s.singles2027));
    await ctx.close();
  });
  endShared();
}

// A repeating entry can run across several budget years, so deleting it
// outright also wiped every earlier year it had been part of. Delete now ends
// a repeating entry that has already run the day before, and only removes
// what has nothing behind it.
await test('entries: deleting a repeating entry that has run ends it yesterday; undo puts it back', async () => {
  // Plus a repeating entry that has not started yet: it has no past to keep.
  const future = { id: 99, desc: 'Future lessons', type: 'expense', amount: 5000, category: 'Personal', repeats: true, recurUnit: 'month', recurEvery: 1, recurDays: [], recurEnd: '', startDate: `${FIXTURE_YEAR}-07-01`, notes: '' };
  const { ctx, page } = await ctxPage({ stub: (x) => x.replace('const entries = [', 'const entries = [' + JSON.stringify(future) + ',') });
  await page.clock.setFixedTime(new Date(`${FIXTURE_YEAR}-06-15T12:00:00`));
  await page.goto(BASE + '#/flow/entries', { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  const stored = (desc) => page.evaluate((d) => JSON.parse(localStorage.getItem('cf_entries') || '[]').find((e) => e.desc === d) || null, desc);
  const del = async (desc, button) => {
    await page.getByPlaceholder(/search/i).first().fill(desc);
    await page.waitForTimeout(500);
    await page.locator('.entries-table tbody tr', { hasText: desc }).first().locator('.row-menu-btn').click();
    await page.waitForTimeout(300);
    await page.getByText('Delete entry', { exact: false }).first().click();
    await page.waitForTimeout(300);
    await page.getByRole('button', { name: button, exact: true }).click();
    await page.waitForTimeout(700);
  };
  await del('Internet', 'End entry');
  const ended = await stored('Internet');
  if (!ended) throw new Error('the repeating entry was removed instead of ended');
  if (ended.recurEnd !== `${FIXTURE_YEAR}-06-14`) throw new Error('ended on ' + ended.recurEnd + ', expected the day before the delete');
  await page.locator('.undo-btn').click();
  await page.waitForTimeout(500);
  const back = await stored('Internet');
  if (!back || back.recurEnd) throw new Error('undo did not restore the open-ended entry: ' + JSON.stringify(back));
  // Review §3: the dialog's other two choices. "End it on…" keeps it to a
  // chosen last date; "Delete everywhere" needs the word typed and then
  // removes it from every year. Each is undone before the next.
  const open = async (desc) => {
    await page.getByPlaceholder(/search/i).first().fill(desc);
    await page.waitForTimeout(500);
    await page.locator('.entries-table tbody tr', { hasText: desc }).first().locator('.row-menu-btn').click();
    await page.getByText('Delete entry', { exact: false }).first().click();
    return page.getByRole('alertdialog', { name: /repeating entry/ });
  };
  let dlg = await open('Internet');
  await dlg.getByText('End it on', { exact: false }).click();
  await dlg.getByRole('textbox', { name: 'Last date' }).fill(`${FIXTURE_YEAR}-08-31`);
  await dlg.getByRole('button', { name: 'End entry', exact: true }).click();
  await page.waitForTimeout(600);
  const endedOn = await stored('Internet');
  if (!endedOn || endedOn.recurEnd !== `${FIXTURE_YEAR}-08-31`) throw new Error('"End it on" saved ' + JSON.stringify(endedOn && endedOn.recurEnd));
  await page.locator('.undo-btn').click();
  await page.waitForTimeout(500);
  dlg = await open('Internet');
  await dlg.getByText('Delete everywhere', { exact: false }).first().click();
  const go = dlg.getByRole('button', { name: 'Delete everywhere', exact: true });
  if (await go.isEnabled()) throw new Error('"Delete everywhere" ran without the word typed');
  await dlg.getByLabel(/Type delete to confirm/).fill('delete');
  await go.click();
  await page.waitForTimeout(600);
  if (await stored('Internet')) throw new Error('"Delete everywhere" left the entry in place');
  await page.locator('.undo-btn').click();
  await page.waitForTimeout(500);
  const back2 = await stored('Internet');
  if (!back2 || back2.recurEnd) throw new Error('undo after "Delete everywhere" did not restore it: ' + JSON.stringify(back2));
  // A one-time entry has nothing to end: it is still removed.
  await del('Tax refund', 'Delete');
  if (await stored('Tax refund')) throw new Error('the one-time entry was not removed');
  // Neither does a repeating entry with no dates behind it: it is removed too.
  await del('Future lessons', 'Delete');
  if (await stored('Future lessons')) throw new Error('the repeating entry with no past dates was not removed');
  await ctx.close();
});

// ── Backup & restore ─────────────────────────────────────────────────────────
// Settings names local export as the only backup path and the app nudges for
// one every 30 days, so this is the last copy of a household's data when a
// sync goes wrong. The round trip is asserted field by field rather than
// "a file appeared": the export list is derived from HOUSEHOLD_FIELDS, so a
// field that stops being marked `backup: true` disappears from the file
// silently, and a restore that quietly keeps the current value looks exactly
// like a restore that worked.
if (sharedUnit()) { // these tests share one page: a shard runs them all or none
  // downloadBlob hands the bytes to an <a download>, which a headless browser
  // will not write anywhere useful — capture the Blob on its way past instead.
  const CAPTURE_DOWNLOADS = `
  (() => {
    const real = URL.createObjectURL.bind(URL);
    window.__downloads = [];
    URL.createObjectURL = (blob) => {
      const r = new FileReader();
      r.onload = () => window.__downloads.push({ text: r.result, type: blob.type });
      r.readAsText(blob);
      return real(blob);
    };
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (this.download) { window.__lastDownloadName = this.download; return; }
      return click.apply(this, arguments);
    };
  })();
  `;
  const openSettings = async () => {
    const { ctx, page } = await ctxPage();
    await page.addInitScript(CAPTURE_DOWNLOADS);
    await page.goto(BASE + '#/you/backup', { waitUntil: 'load' });
    await page.waitForTimeout(1600);
    return { ctx, page };
  };
  const exportBackup = async (page) => {
    await page.evaluate(() => { window.__downloads = []; });
    await page.getByRole('button', { name: 'Export Backup' }).click();
    await page.waitForTimeout(700);
    const d = await page.evaluate(() => window.__downloads[0] || null);
    if (!d) throw new Error('Export Backup produced no file');
    return { json: JSON.parse(d.text), type: d.type, name: await page.evaluate(() => window.__lastDownloadName) };
  };
  const pickFile = async (page, body, fileName = 'CashFlow_Backup_2026-08-25.json') => {
    await page.setInputFiles('input[type=file][accept=".json"]', {
      name: fileName, mimeType: 'application/json',
      buffer: Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)),
    });
    await page.waitForTimeout(500);
  };
  const confirmRestore = async (page) => {
    const btn = page.getByRole('button', { name: 'Restore', exact: true });
    if (await btn.count() === 0) return false;
    await btn.click();
    await page.waitForTimeout(800);
    return true;
  };

  // Two buttons make a backup: Settings → Export Backup, and the 30-day
  // reminder's "Export backup". The reminder's used to list its fields by hand
  // and missed nine — accounts, currency, holidays among them — so a restore
  // from that file left entries pointing at accounts that no longer existed.
  await test('backup: the 30-day reminder exports the same fields as Settings', async () => {
    const { ctx, page } = await openSettings();
    const fromSettings = await exportBackup(page);
    await ctx.close();
    const { ctx: ctx2, page: page2 } = await ctxPage();
    await page2.addInitScript(CAPTURE_DOWNLOADS);
    await page2.addInitScript("try{localStorage.removeItem('cf_last_backup')}catch(e){}");
    await page2.goto(BASE + '#/today', { waitUntil: 'load' });
    // The reminder waits five seconds before it speaks.
    const btn = page2.getByRole('button', { name: /Export backup/ });
    await btn.waitFor({ timeout: 9000 });
    await btn.click();
    await page2.waitForTimeout(700);
    const d = await page2.evaluate(() => window.__downloads[0] || null);
    await ctx2.close();
    if (!d) throw new Error('the reminder\'s Export backup produced no file');
    const want = Object.keys(fromSettings.json).filter((k) => k !== 'exportedAt').sort();
    const got = Object.keys(JSON.parse(d.text)).filter((k) => k !== 'exportedAt').sort();
    const missing = want.filter((k) => !got.includes(k));
    if (missing.length) throw new Error('the reminder\'s backup is missing: ' + missing.join(', '));
    if (got.length !== want.length) throw new Error('the two backups differ: ' + got.filter((k) => !want.includes(k)).join(', '));
  });
  const stored = (page) => page.evaluate(() => {
    const g = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
    return { entries: g('cf_entries'), overrides: g('cf_overrides'), years: g('cf_years'),
      categories: g('cf_categories'), targets: g('cf_budgtargets'), goals: g('cf_goals'),
      debt: g('cf_debt_data'), holidays: g('cf_holidays'), thresh: g('cf_alertThresh') };
  });

  await test('backup: the export carries every field the app stores', async () => {
    const { ctx, page } = await openSettings();
    const { json, type, name } = await exportBackup(page);
    if (type !== 'application/json') throw new Error('blob type ' + type);
    if (!/^CashFlow_Backup_\d{4}-\d{2}-\d{2}\.json$/.test(name || '')) throw new Error('filename ' + name);
    if (json.schemaVersion !== 10) throw new Error('schemaVersion ' + json.schemaVersion);
    if (isNaN(Date.parse(json.exportedAt))) throw new Error('exportedAt ' + json.exportedAt);
    // Every field HOUSEHOLD_FIELDS marks `backup: true`. Update this list in
    // the same commit that changes that flag — the point is that dropping a
    // field from the backup has to be a decision, not a side effect.
    for (const k of ['entries', 'overridesByYr', 'yearConfigs', 'categories', 'categoryColors',
      'activeYear', 'alertThreshold', 'goals', 'budgetTargets', 'templates',
      'completed', 'debtData', 'deletedCopyIds', 'holidays', 'activity', 'accounts']) {
      if (!(k in json)) throw new Error('missing from the export: ' + k);
    }
    if (!json.entries.length) throw new Error('exported an empty entry list');
    if (await page.evaluate(() => !localStorage.getItem('cf_last_backup'))) throw new Error('cf_last_backup not stamped, so the 30-day nudge will not clear');
    await ctx.close();
  });

  await test('backup: exporting then restoring puts every value back', async () => {
    const { ctx, page } = await openSettings();
    const { json } = await exportBackup(page);
    // Compared against the file, not against localStorage before the export: a
    // field still sitting at its useLS default has no localStorage row yet, so
    // "what was on disk" and "what the app was using" legitimately differ. What
    // the file says is the contract.
    await page.evaluate(() => {
      localStorage.setItem('cf_entries', '[]');
      localStorage.setItem('cf_goals', '[]');
      localStorage.setItem('cf_alertThresh', '1');
      localStorage.setItem('cf_categories', '["Wiped"]');
    });
    await page.reload({ waitUntil: 'load' });
    await page.waitForTimeout(1400);
    await pickFile(page, json);
    if (!await confirmRestore(page)) throw new Error('no confirm dialog for a valid backup');
    const after = await stored(page);
    const asFiled = {
      entries: json.entries, overrides: json.overridesByYr, years: json.yearConfigs,
      categories: json.categories, targets: json.budgetTargets, goals: json.goals,
      debt: json.debtData, holidays: json.holidays, thresh: json.alertThreshold,
    };
    for (const k of Object.keys(asFiled)) {
      if (JSON.stringify(after[k]) !== JSON.stringify(asFiled[k])) {
        throw new Error(`${k} did not come back: stored ${JSON.stringify(after[k]).slice(0, 80)} vs filed ${JSON.stringify(asFiled[k]).slice(0, 80)}`);
      }
    }
    await ctx.close();
  });

  // The dialog says the file replaces the current data (undoable only from the
  // notice straight afterwards).
  // A field the file does not carry used to be left alone, so restoring a
  // backup taken before a goal existed left that goal in place — the user is
  // handed a blend of two points in time and told it is the backup.
  await test('backup: restoring replaces data the file omits instead of keeping it', async () => {
    const { ctx, page } = await openSettings();
    if (!(await stored(page)).goals) throw new Error('fixture has no goals to lose');
    await pickFile(page, { schemaVersion: 9, exportedAt: '2026-08-25T00:00:00Z', entries: [] });
    if (!await confirmRestore(page)) throw new Error('no confirm dialog');
    const after = await stored(page);
    if (after.entries.length) throw new Error('entries not replaced');
    if (after.goals && after.goals.length) throw new Error('goals survived: ' + JSON.stringify(after.goals));
    if (Object.keys(after.targets || {}).length) throw new Error('budget targets survived');
    if (Object.keys(after.holidays || {}).length) throw new Error('holidays survived');
    await ctx.close();
  });

  // "Backup restored successfully!" over a file that restored nothing is worse
  // than an error: the user stops looking for their data.
  await test('backup: a file that is not a CashFlow backup is refused, not celebrated', async () => {
    const { ctx, page } = await openSettings();
    const before = await stored(page);
    await pickFile(page, 'not json at all', 'notes.json');
    let msg = await page.locator('.backup-msg').first().textContent().catch(() => '');
    if (!/could not read/i.test(msg || '')) throw new Error('unparseable file said: ' + msg);
    await pickFile(page, { totals: 42, rows: [] }, 'some-other-app.json');
    if (await confirmRestore(page)) throw new Error('offered to restore a foreign JSON file');
    msg = await page.locator('.backup-msg').first().textContent().catch(() => '');
    if (/restored successfully/i.test(msg || '')) throw new Error('reported success for a foreign file');
    if (!/isn.t a CashFlow backup/i.test(msg || '')) throw new Error('unhelpful message: ' + msg);
    const after = await stored(page);
    if (JSON.stringify(after) !== JSON.stringify(before)) throw new Error('a rejected file still changed stored data');
    await ctx.close();
  });

  // Money is cents from v8 and debt figures from v9. A v8 file is already in
  // cents everywhere but debtData: running the v8 pass over it again turned
  // $1,650.00 rent into $165,000.00, and said nothing.
  await test('backup: a v8 backup restores at face value, with only its debt figures converted', async () => {
    const { ctx, page } = await openSettings();
    const { json } = await exportBackup(page);
    const v8 = JSON.parse(JSON.stringify(json));
    v8.schemaVersion = 8;
    v8.debtData = { visa: { balance: '4500', rate: '19.99', payment: '200' } };
    const rent = json.entries.find((e) => e.desc === 'Rent');
    if (!rent) throw new Error('fixture lost its Rent entry');
    await pickFile(page, v8);
    if (!await confirmRestore(page)) throw new Error('no confirm dialog');
    const after = await stored(page);
    const back = after.entries.find((e) => e.desc === 'Rent');
    if (back.amount !== rent.amount) throw new Error(`rent restored as ${back.amount}, backed up as ${rent.amount}`);
    if (after.years[0].openingBalance !== json.yearConfigs[0].openingBalance) throw new Error('opening balance changed scale');
    if (after.thresh !== json.alertThreshold) throw new Error('alert threshold changed scale');
    // Numbers, since debt figures are normalised on load (they used to be
    // written as strings of cents while the cloud handed back numbers).
    if (after.debt.visa.balance !== 450000) throw new Error('v8 debt dollars not converted to cents: ' + JSON.stringify(after.debt.visa.balance));
    if (after.debt.visa.rate !== 19.99) throw new Error('interest rate was treated as money: ' + JSON.stringify(after.debt.visa.rate));
    await ctx.close();
  });

  await test('backup: a pre-v8 backup with no version stamp is converted to cents', async () => {
    const { ctx, page } = await openSettings();
    await pickFile(page, {
      exportedAt: '2026-01-01T00:00:00Z',
      entries: [{ id: 'legacy', desc: 'Old Rent', type: 'expense', amount: 1650, category: 'Housing',
        repeats: false, recurEvery: 1, recurUnit: 'month', recurDays: [], recurEnd: '', startDate: '2026-01-01', notes: '' }],
      yearConfigs: [{ year: 2026, openingBalance: 12500 }],
      alertThreshold: 500,
    });
    if (!await confirmRestore(page)) throw new Error('no confirm dialog');
    const after = await stored(page);
    if (after.entries[0].amount !== 165000) throw new Error('legacy dollars not converted: ' + after.entries[0].amount);
    if (after.years[0].openingBalance !== 1250000) throw new Error('legacy opening balance not converted');
    if (after.thresh !== 50000) throw new Error('legacy threshold not converted: ' + after.thresh);
    await ctx.close();
  });
  endShared();
}


// ── Usability & layout ───────────────────────────────────────────────────────

// The Forecast is the one view whose whole job is "where is this heading", and
// it answered with a paginated table: three pages for a 90-day horizon, the low
// point unmarked even though the Dashboard puts it in a tile.
// A variable entry's amount is a range, and the shared household has no
// variable entry at all — which is why the desktop table shipped for months
// with the one column able to wrap. This pushes one in, at amounts that
// produce the widest string the formatter makes: "$3.7k\u2013$4.6k", where the
// separator is an en dash and a browser is entitled to break after one.
await test('entries: a variable amount stays on one line in the desktop table', async () => {
  const months = {};
  // 3,712 to 4,638 — k-formatted to one decimal, so the range reads at its
  // full width rather than collapsing to "$4k".
  for (let m = 1; m <= 12; m++) months[m] = m % 2 ? 371200 : 463800;
  const varEntry = JSON.stringify([{ id: 9950, desc: 'Ken \u2014 Payroll (1st)', type: 'income',
    amount: 371200, monthlyAmounts: months, category: 'Income', repeats: true,
    recurUnit: 'month', recurEvery: 1, startDate: `${FIXTURE_YEAR}-01-01`, notes: '' }]);
  const { ctx, page } = await ctxPage({
    stub: (t) => t.replace('const payload = {', `entries.push(...${varEntry}); const payload = {`) });
  try {
    await page.goto(BASE + '#/flow/entries', { waitUntil: 'load' });
    await page.waitForTimeout(1200);
    const nudge = page.getByRole('button', { name: 'Remind me later' });
    if (await nudge.count() > 0) await nudge.first().click().catch(() => {});
    await page.waitForTimeout(300);
    const report = await page.evaluate(() => {
      const cells = [...document.querySelectorAll('.entries-col-amount')];
      if (!cells.length) return { err: 'the desktop entries table did not render' };
      // Range() measures the text itself rather than the cell box, so cell
      // padding and row height cannot mask or manufacture a second line.
      const lines = (el) => {
        const r = document.createRange();
        r.selectNodeContents(el);
        return r.getClientRects().length;
      };
      const ranged = cells.filter((c) => /\u2013/.test(c.textContent));
      return {
        total: cells.length,
        ranged: ranged.map((c) => c.textContent.trim()),
        wrapped: cells.filter((c) => lines(c) > 1).map((c) => c.textContent.trim()),
        nowrap: cells.length ? getComputedStyle(cells[0]).whiteSpace : null,
      };
    });
    if (report.err) throw new Error(report.err);
    // Without a range on the page this test passes by never seeing one — which
    // is exactly how the shared household let the bug through.
    if (!report.ranged.length) {
      throw new Error(`no amount rendered as a range, so nothing was checked `
        + `(${report.total} amount cells, whiteSpace=${report.nowrap})`);
    }
    if (report.wrapped.length) {
      throw new Error(`amount cells wrapped onto a second line: ${report.wrapped.join(', ')}`);
    }
  } finally { await ctx.close(); }
});

await test('forecast: a balance curve marks the low point and the alert threshold', async () => {
  // A one-off expense far enough out to dip the curve and let it recover, so
  // the low point is genuinely ahead rather than being today's opening balance
  // (which the chart deliberately does not mark — a low on day one is just
  // today's balance, and a marker on it draws a line down the y axis).
  // Twenty days after the day the *page* believes in, not the day the runner
  // is having. Read off the wall clock, this expense landed twenty days after
  // the real today and therefore in the past whenever the sweep pushed the
  // page's clock forward — no dip ahead, no low point, and a failure the test
  // had manufactured for itself. (CF_FAKE_TODAY=2026-10-20 found it.)
  const when = new Date(FAKE_TODAY || Date.now()); when.setDate(when.getDate() + 20);
  const roof = JSON.stringify([{ id: 9901, desc: 'Roof repair', type: 'expense', amount: 3800000,
    category: 'Housing', repeats: false, recurUnit: 'month', recurEvery: 1,
    startDate: when.toISOString().slice(0, 10), notes: '' }]);
  const { ctx, page } = await ctxPage({ stub: (t) => spansYearEnd(t.replace('const payload = {', `entries.push(...${roof}); const payload = {`)) });
  await page.goto(BASE + '#/flow/curve', { waitUntil: 'load' });
  await page.waitForTimeout(1400);
  const svg = page.locator('svg[role="img"]').first();
  if (await svg.count() !== 1) throw new Error('the forecast renders no chart');
  const alt = await svg.getAttribute('aria-label');
  if (!/projected balance/i.test(alt || '')) throw new Error('chart has no useful description: ' + alt);
  const marks = await svg.evaluate((el) => [...el.querySelectorAll('text')].map((t) => t.textContent));
  if (!marks.some((t) => /^Alert /.test(t))) throw new Error('no alert-threshold reference line: ' + marks.join(' | '));
  if (!marks.some((t) => /^Low .*\d/.test(t))) throw new Error('the low point is not marked: ' + marks.join(' | '));
  if (!/dipping to a low of/.test(alt)) throw new Error('the description does not name the low point: ' + alt);
  // Month boundaries are named; the other ~87 days are not, or the axis would
  // be a smear.
  // "Jan 1, 2027" once the ninety days cross a year boundary — the axis is
  // right to disambiguate, and a tick pattern that only allowed "Jan 1" read
  // that as no tick at all.
  const ticks = marks.filter((t) => /^[A-Z][a-z]{2} \d+(, \d{4})?$/.test(t));
  if (ticks.length < 2 || ticks.length > 8) throw new Error(`x axis prints ${ticks.length} date labels across 90 days: ${ticks.join(' ')}`);
  await ctx.close();
});

// A rolling window cut into pages stops rolling the moment you have to press
// Next, and the run-up to the low point is as likely to straddle a break as not.
// The Help page describes this column and nothing drove it, which is how it
// spent its life printing a ratio where the docs promised a variance: "107%"
// for a category seven per cent past its target. The test pins the reading
// rather than the number, by deriving what the cell should say from the two
// figures its own tooltip quotes — so it holds whatever the fixture's targets
// happen to be, and a slip back to the ratio shows up as 118 where 18 belongs.
await test('forecast: "vs Target" shows how far past the target, not what fraction of it', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/flow/curve', { waitUntil: 'load' });
  // Not settled(): it is declared below this point in the file, and the
  // neighbouring forecast tests wait the same way.
  await page.waitForTimeout(1600);
  const cells = await page.evaluate(() => {
    const out = [];
    document.querySelectorAll('.forecast-tr').forEach((tr) => {
      const tds = tr.querySelectorAll('td');
      const span = tds[tds.length - 1].querySelector('span');
      if (span) out.push({ text: span.innerText.trim(), title: span.title || '' });
    });
    return out;
  });
  if (!cells.length) throw new Error('the forecast ledger rendered no vs Target cells');
  const money = (t) => Math.round(parseFloat(t.replace(/[^0-9.]/g, '')) * 100);
  const over = cells.filter((c) => /%$/.test(c.text));
  if (!over.length) throw new Error('no row in the fixture is over its target, so the percentage is unexercised');
  over.forEach((c) => {
    // "Transportation in Sep: $400.00 of the $340.00 target, $60.00 over"
    const m = c.title.match(/: (\$[\d,.]+) of the (\$[\d,.]+) target/);
    if (!m) throw new Error('a vs Target cell does not say what it compared: ' + JSON.stringify(c));
    const spent = money(m[1]), target = money(m[2]);
    const expected = Math.round(spent / target * 100) - 100;
    if (c.text !== `+${expected}%`) {
      throw new Error(`${m[1]} against a ${m[2]} target should read +${expected}%, the overage \u2014 the cell says ${c.text}`);
    }
    if (expected <= 0) throw new Error('a cell within its target prints a percentage instead of a tick: ' + c.text);
  });
  // Under target is a tick, not a negative percentage: the figure appears only
  // when there is something to act on.
  const ticks = cells.filter((c) => c.text === '\u2713');
  if (!ticks.length) throw new Error('no row in the fixture is within its target');
  ticks.forEach((c) => {
    const m = c.title.match(/: (\$[\d,.]+) of the (\$[\d,.]+) target/);
    if (m && Math.round(money(m[1]) / money(m[2]) * 100) > 100) {
      throw new Error(`a row over its target shows a tick: ${c.title}`);
    }
  });
  // The legend has to describe the same scale the cells are printing on.
  const legend = await page.locator('.forecast-legend').innerText();
  if (!/\+1\u201320%/.test(legend) || !/more than \+20%/.test(legend)) {
    throw new Error('the legend still describes the old ratio scale: ' + legend);
  }
  await ctx.close();
});

await test('forecast: the ledger scrolls rather than paginating', async () => {
  const { ctx, page } = await ctxPage({ stub: spansYearEnd });
  await page.goto(BASE + '#/flow/curve', { waitUntil: 'load' });
  await page.waitForTimeout(1400);
  if (await page.locator('[aria-label="Next page"]').count() !== 0) throw new Error('the forecast still paginates');
  const before = await page.locator('.forecast-tr').count();
  if (before === 0) throw new Error('no forecast rows rendered');
  const info = await page.locator('.grid-pagination-info').first().innerText();
  if (!/(Showing \d+ of|All) \d+ events/.test(info)) throw new Error('no running count of events: ' + info);
  await ctx.close();
});

// The month laid out as a month, which is the shape the question comes in.
await test('calendar: the month is a grid, with a running balance and the low days marked', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/flow/calendar', { waitUntil: 'load' });
  await page.waitForTimeout(1400);
  const cells = page.locator('.cal-cell:not(.cal-cell--blank)');
  const n = await cells.count();
  if (n < 28 || n > 31) throw new Error(`calendar rendered ${n} day cells`);
  // Every day carries a balance, including the quiet ones — the carry is what
  // makes the grid a running balance rather than a scatter of busy days.
  const withBalance = await page.locator('.cal-cell:not(.cal-cell--blank) .cal-bal').count();
  if (withBalance !== n) throw new Error(`${withBalance} of ${n} days show a balance`);
  const label = await cells.first().getAttribute('aria-label');
  if (!/balance /.test(label || '')) throw new Error('a day cell says nothing to a screen reader: ' + label);
  // Picking a day opens what is on it, with the same card the other views use.
  const busy = page.locator('.cal-cell:not(.cal-cell--quiet):not(.cal-cell--blank)').first();
  await busy.click();
  await page.locator('.cal-day-hdr').waitFor(V);
  if (await page.locator('.cal-day-hdr + .budget-card-row, .cal-day-hdr ~ .budget-card-row').count() === 0) {
    throw new Error('opening a day showed none of its events');
  }
  await ctx.close();
});

// Every page said "CashFlow Budget" and no page had an h1 at all, so a screen
// reader navigating by heading had no way to confirm where it had landed and
// six history entries read identically.
await test('a11y: each view names itself in a heading and in the document title', async () => {
  const { ctx, page } = await ctxPage();
  const seen = new Set();
  for (const [route, expected] of [
    ['#/today', 'Today'],
    ['#/flow/calendar', 'Flow · Calendar'],
    ['#/flow/entries', 'Flow · Entries'],
    ['#/flow/curve', 'Flow · Curve'],
    ['#/plan/goals', 'Plan · Goals'],
    ['#/you', 'You'],
  ]) {
    await page.goto(BASE + route, { waitUntil: 'load' });
    await page.waitForTimeout(900);
    const h1s = await page.locator('h1').allInnerTexts();
    if (h1s.length !== 1) throw new Error(`${route} has ${h1s.length} h1 elements, not 1`);
    if (h1s[0] !== expected) throw new Error(`${route} heading is "${h1s[0]}", expected "${expected}"`);
    const title = await page.title();
    if (title !== expected + ' — CashFlow Budget') throw new Error(`${route} title is "${title}"`);
    if (seen.has(title)) throw new Error(`two views share the title "${title}"`);
    seen.add(title);
  }
  await ctx.close();
});

// The charts were the conspicuous gap in an otherwise well-labelled app: three
// SVGs wider than 200px with no role, no name and no title element.
await test('a11y: every chart is either described or hidden, never bare', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/reports', { waitUntil: 'load' });
  await page.waitForTimeout(1600);
  const bare = await page.$$eval('svg', (els) => els
    .filter((e) => e.getAttribute('aria-hidden') !== 'true' && e.getAttribute('role') !== 'img')
    .map((e) => e.parentElement && e.parentElement.className));
  if (bare.length) throw new Error(`${bare.length} chart SVG(s) exposed with no description: ${bare.join(', ')}`);
  const described = await page.$$eval('svg[role="img"]', (els) => els.map((e) => e.getAttribute('aria-label')));
  if (described.length < 3) throw new Error(`only ${described.length} described charts on the dashboard`);
  for (const d of described) {
    if (!d || d.length < 40) throw new Error('a chart description says nothing useful: ' + d);
    // A description that only names the chart type is no better than none; each
    // one has to carry the figures a sighted reader takes from the picture.
    if (!/\$/.test(d)) throw new Error('a chart description carries no figures: ' + d);
  }
  await ctx.close();
});

// The nudge is right — a static site with a 30-day export reminder is exactly
// right — but as a fixed bottom-right card it sat on top of the numbers it
// exists to protect.
await test('backup nudge: it sits in the page, not on top of the data', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/envelopes', { waitUntil: 'load' });
  // The nudge fires five seconds after load.
  await page.waitForTimeout(6500);
  const nudge = page.locator('.notice', { hasText: 'Time for a backup' });
  await nudge.waitFor(V);
  const pos = await nudge.evaluate((el) => getComputedStyle(el).position);
  if (pos === 'fixed' || pos === 'absolute') throw new Error(`the nudge is ${pos}, so it floats over the page`);
  // Nothing of the page is underneath it: sample its box and check every hit
  // is the nudge itself.
  const covered = await page.evaluate(() => {
    const n = [...document.querySelectorAll('.notice')]
      .find((e) => (e.innerText || '').includes('Time for a backup'));
    const r = n.getBoundingClientRect();
    const hits = new Set();
    for (let x = r.left + 4; x < r.right - 4; x += 40) {
      for (let y = r.top + 4; y < r.bottom - 4; y += 10) {
        const el = document.elementFromPoint(x, y);
        if (el && !n.contains(el)) hits.add(el.tagName + '.' + el.className);
      }
    }
    return [...hits];
  });
  if (covered.length) throw new Error('the nudge covers: ' + covered.join(', '));
  await ctx.close();
});

// A card was as tall as its neighbour rather than as tall as its content, so a
// short chart beside a dense one rendered as a large empty area in a stretched
// card; and lists of small cards ran the full width of a 1440px page one per
// row, leaving 400-500px of empty page below the last.
await test('wide screens: cards size to their content, and card lists use the width', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/reports', { waitUntil: 'load' });
  await page.waitForTimeout(1600);
  const align = await page.locator('.chart-grid').first().evaluate((el) => getComputedStyle(el).alignItems);
  if (align !== 'start') throw new Error(`paired dashboard cards are ${align}, so the shorter one stretches`);

  await ctx.close();

  // Measured on what actually renders, not on the computed grid-template: a
  // display:none grid reports its unresolved template, which counts tokens
  // rather than columns and would pass at any width.
  const goals = JSON.stringify([
    { id: 'g1', name: 'Emergency fund', target: 1000000, saved: 420000, monthly: 50000, targetDate: '2027-06-01' },
    { id: 'g2', name: 'Kitchen reno', target: 1800000, saved: 230000, monthly: 60000, targetDate: '2028-01-01' },
    { id: 'g3', name: 'Trip to Japan', target: 700000, saved: 610000, monthly: 30000, targetDate: '2026-12-01' },
    { id: 'g4', name: 'New laptop', target: 300000, saved: 90000, monthly: 20000, targetDate: '2027-02-01' },
  ]);
  const withGoals = (t) => t.replace('goals: [],', `goals: ${goals},`);
  // The goals list is .goal-list now — a flat, full-bleed column on a phone
  // and the same two-abreast grid it always was once there is room. The
  // behaviour asserted below is unchanged; only the class holding it moved.
  const rowsOf = async (p) => p.locator('.goal-list').first().evaluate((el) =>
    new Set([...el.children].map((c) => Math.round(c.getBoundingClientRect().top))).size);

  const wide = await ctxPage({ stub: withGoals });
  await wide.page.goto(BASE + '#/plan/goals', { waitUntil: 'load' });
  await wide.page.waitForTimeout(1300);
  const wideRows = await rowsOf(wide.page);
  if (wideRows !== 2) throw new Error(`four goal cards fill ${wideRows} rows at 1440px, expected 2 side-by-side pairs`);
  await wide.ctx.close();

  const narrow = await ctxPage({ touch: true, stub: withGoals });
  await narrow.page.goto(BASE + '#/plan/goals', { waitUntil: 'load' });
  await narrow.page.waitForTimeout(1300);
  const narrowRows = await rowsOf(narrow.page);
  if (narrowRows !== 4) throw new Error(`four goal cards fill ${narrowRows} rows on a phone, expected one each`);
  await narrow.ctx.close();
});


// ── The printed-numbers invariant ────────────────────────────────────────────
// The suite had a shaped hole: plenty of tests over what the app computes, none
// over whether the figures it *prints* agree with each other. That is exactly
// how D-01 shipped and stayed — a surplus that silently disagreed with the two
// balances printed beside it, on screen, in every month, for as long as the
// view existed, with a green suite the whole time.
//
// So: one invariant, asserted against rendered text only, over a fixture that
// carries transfers in both directions — the case that broke.
await test('invariant: every printed surplus agrees with the balances printed beside it', async () => {
  const transfers = JSON.stringify([
    { id: 801, desc: 'To savings', type: 'transfer', transferDirection: 'out', amount: 50000,
      category: 'Savings / RRSP', repeats: true, recurUnit: 'month', recurEvery: 1, startDate: '2026-01-20', notes: '' },
    { id: 802, desc: 'From savings', type: 'transfer', transferDirection: 'in', amount: 120000,
      category: 'Savings / RRSP', repeats: false, recurUnit: 'month', recurEvery: 1, startDate: '2026-07-05', notes: '' },
  ]);
  const { ctx, page } = await ctxPage({ stub: (t) => t.replace('const payload = {', `entries.push(...${transfers}); const payload = {`) });
  // Cents, from whatever the cell says. Everything is compared as integers —
  // the app stores cents, so a penny of drift is a real disagreement, not a
  // rounding artefact to be tolerated with an epsilon.
  const cents = (s) => {
    const neg = /[-\u2212]/.test(s);
    const n = Math.round(parseFloat((s || '').replace(/[^0-9.]/g, '') || '0') * 100);
    return neg ? -n : n;
  };
  const OPENING = 1250000;

  // ── The Dashboard's Monthly Summary ───────────────────────────────────────
  await page.goto(BASE + '#/reports', { waitUntil: 'load' });
  await page.waitForTimeout(1800);
  const table = await page.evaluate(() => {
    const tb = [...document.querySelectorAll('table')].find((t) =>
      [...t.querySelectorAll('thead th')].some((h) => /Surplus/.test(h.textContent)));
    if (!tb) return null;
    return {
      head: [...tb.querySelectorAll('thead th')].map((h) => h.textContent.trim()),
      rows: [...tb.querySelectorAll('tbody tr')].map((r) => [...r.querySelectorAll('td,th')].map((c) => c.textContent.trim())),
    };
  });
  if (!table) throw new Error('no Monthly Summary table on the dashboard');
  const col = (name) => {
    const i = table.head.findIndex((h) => h.startsWith(name));
    if (i < 0) throw new Error(`no "${name}" column: ${table.head.join(' | ')}`);
    return i;
  };
  const [cM, cIn, cEx, cTr, cSur, cCl] = [col('Month'), col('Income'), col('Expenses'), col('Transfers'), col('Surplus'), col('Closing')];
  const months = table.rows.filter((r) => !/Annual/i.test(r[cM]));
  if (months.length !== 12) throw new Error(`summary has ${months.length} month rows`);

  let prevClose = OPENING;
  let sumIn = 0, sumEx = 0, sumTr = 0, sumSur = 0;
  for (const r of months) {
    const inc = cents(r[cIn]), exp = cents(r[cEx]), tr = cents(r[cTr]);
    const sur = cents(r[cSur]), close = cents(r[cCl]);
    // The row has to add up on its own terms. Transfers are neither income nor
    // expense — that is the documented rule — so a surplus that ignores them is
    // a surplus that disagrees with the balance in the next cell along.
    if (inc - exp + tr !== sur) {
      throw new Error(`${r[cM]}: income ${r[cIn]} − expenses ${r[cEx]} + transfers ${r[cTr]} = ${(inc - exp + tr) / 100}, but the row prints ${r[cSur]}`);
    }
    // And the surplus has to be the movement between the two balances the app
    // prints either side of it.
    if (close - prevClose !== sur) {
      throw new Error(`${r[cM]}: balance moved ${(close - prevClose) / 100} but the row prints a surplus of ${r[cSur]}`);
    }
    prevClose = close;
    sumIn += inc; sumEx += exp; sumTr += tr; sumSur += sur;
  }
  if (sumSur !== prevClose - OPENING) {
    throw new Error(`the twelve surpluses total ${sumSur / 100}, but the year moved ${(prevClose - OPENING) / 100}`);
  }
  const annual = table.rows.find((r) => /Annual/i.test(r[cM]));
  if (annual) {
    for (const [label, got, want] of [
      ['income', cents(annual[cIn]), sumIn], ['expenses', cents(annual[cEx]), sumEx],
      ['transfers', cents(annual[cTr]), sumTr], ['surplus', cents(annual[cSur]), sumSur],
    ]) {
      if (got !== want) throw new Error(`the Annual Total row prints ${got / 100} of ${label}, but its twelve months add to ${want / 100}`);
    }
  }
  // The fixture has to actually exercise the case that broke, or the invariant
  // above is being asserted over a year with no transfers in it.
  if (sumTr === 0) throw new Error('the fixture carries no transfers, so this proves nothing');

  // ── Budget → Monthly, every month ─────────────────────────────────────────
  // Same invariant one level down: the running balance printed against each row
  // has to be the previous one plus that row's own In and Out, and the totals
  // bar has to be the sum of the column above it.
  await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
  await page.waitForTimeout(1400);
  for (const mon of ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']) {
    await pickMonth(page, mon);
    await page.waitForTimeout(350);
    // Every row, not just the first page of them.
    const sizeSel = page.locator('.grid-pagination-size select').first();
    if (await sizeSel.count()) await sizeSel.selectOption('all');
    await page.waitForTimeout(350);
    const grid = await page.evaluate(() => {
      const open = document.querySelector('.openbal-row');
      const totals = document.querySelector('.budget-totals-row');
      const rows = [...document.querySelectorAll('tbody tr')]
        .filter((r) => r !== open && r !== totals && r.querySelector('.budget-col-balance'))
        .map((r) => ({
          desc: (r.querySelector('.budget-col-desc') || {}).textContent || '',
          inc: (r.querySelector('.budget-col-income') || {}).textContent || '',
          exp: (r.querySelector('.budget-col-expense') || {}).textContent || '',
          bal: (r.querySelector('.budget-col-balance') || {}).textContent || '',
        }));
      const cellsOf = (row) => row ? [...row.querySelectorAll('td')].map((c) => c.textContent.trim()).filter(Boolean) : [];
      return { opening: cellsOf(open), totals: cellsOf(totals), rows };
    });
    if (!grid.rows.length) continue;
    const opening = cents(grid.opening[grid.opening.length - 1]);
    let running = opening, tIn = 0, tOut = 0;
    for (const r of grid.rows) {
      const inc = cents(r.inc), exp = cents(r.exp);
      running += inc - exp;
      tIn += inc; tOut += exp;
      if (running !== cents(r.bal)) {
        throw new Error(`${mon} "${r.desc.trim()}": in ${r.inc || '—'} out ${r.exp || '—'} leaves ${running / 100}, but the row prints ${r.bal}`);
      }
    }
    // "Monthly Totals", then In, Out, and the net.
    const [, tin, tout, tnet] = grid.totals;
    if (cents(tin) !== tIn) throw new Error(`${mon}: the totals bar prints ${tin} of income, the column adds to ${tIn / 100}`);
    if (cents(tout) !== tOut) throw new Error(`${mon}: the totals bar prints ${tout} of expenses, the column adds to ${tOut / 100}`);
    if (cents(tnet) !== tIn - tOut) throw new Error(`${mon}: the totals bar prints a net of ${tnet}, but ${tin} − ${tout} is ${(tIn - tOut) / 100}`);
    if (opening + cents(tnet) !== running) {
      throw new Error(`${mon}: opening ${grid.opening[grid.opening.length - 1]} plus the printed net ${tnet} is not the last printed balance ${running / 100}`);
    }
  }
  await ctx.close();
});


// ── Service worker ───────────────────────────────────────────────────────────
// Navigations used to be network-first with `cache: 'no-store'`, which made the
// cache an offline fallback and nothing else: every launch re-downloaded the
// whole app — 1.5 MB uncompressed, 387 KB gzipped — before anything could
// start. Serving the cached shell first is only safe because a deploy still
// reaches the user, so both halves are asserted here: the fast path, and the
// update path that keeps it honest.
await test('service worker: a repeat launch is served from cache, and a deploy still lands', async () => {
  const ctx = await newContextRealClock({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await page.addInitScript(mkStub(false, true));
  await page.goto(BASE, { waitUntil: 'load' });
  // Wait for install + activate; the worker precaches the shell on install.
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 15000 });
  await page.waitForTimeout(1200);

  // A repeat launch: the document comes out of the cache, not the network.
  await page.goto('about:blank');
  await page.goto(BASE, { waitUntil: 'load' });
  await page.waitForTimeout(800);
  const transferred = await page.evaluate(() => performance.getEntriesByType('navigation')[0].transferSize);
  if (transferred !== 0) throw new Error(`a repeat launch still pulled ${transferred} bytes over the network`);

  // ...but the worker still asks, every time, or a deploy would go unnoticed.
  const before = requestLog.length;
  await page.goto('about:blank');
  await page.goto(BASE, { waitUntil: 'load' });
  await page.waitForTimeout(1200);
  const asked = requestLog.slice(before).filter((p) => p === '/' || p === '/index.html');
  if (!asked.length) throw new Error('the worker served from cache without revalidating — a deploy would never be noticed');

  // Now deploy: a different page, behind a worker with a different cache name.
  // The real build derives that name from a hash of the page, so any change to
  // the app changes the worker too; this mimics that by hand.
  const realSw = readFileSync(join(ROOT, 'sw.js'), 'utf8');
  const realHtml = readFileSync(join(ROOT, 'index.html'), 'utf8');
  // The marker is the build tag, not the <title>: the app rewrites the title
  // from the route on every render, so a title marker is erased by the very
  // build you are trying to detect.
  serverOverride.set('/sw.js', realSw.replace(/const CACHE = '[^']+'/, "const CACHE = 'cf-deploy-test'"));
  // The stamp changes the app script, so its pinned hash in the page's CSP
  // no longer matches and the browser would (rightly) refuse to run it. A real
  // build writes a policy for its own scripts; this hand-made one drops it.
  const nextHtml = realHtml.replace(/const CF_VERSION='[^']+'/, "const CF_VERSION='v-deploy-test'")
    .replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, '');
  if (nextHtml === realHtml) throw new Error('could not stamp a new build tag into the page');
  serverOverride.set('/', nextHtml);
  serverOverride.set('/index.html', nextHtml);
  try {
    await page.goto('about:blank');
    await page.goto(BASE, { waitUntil: 'load' });
    // The launch may well start on the cached build — that is the whole point.
    // What has to happen is that it does not stay there: the new worker
    // installs, activates, and the controllerchange handler in
    // bootstrap-head.js reloads the app onto the new bundle.
    await page.waitForFunction(() => typeof CF_VERSION !== 'undefined' && CF_VERSION === 'v-deploy-test', null, { timeout: 40000 })
      .catch(() => { throw new Error('the app never picked up the new build — a deploy would strand every installed client on the old one'); });
  } finally {
    serverOverride.clear();
  }
  await ctx.close();
});


// The worker is for the app's own files. It used to answer every GET
// cache-first, cross-origin ones included — so each Supabase REST read came
// back as the response to the read before it. Every other test replaces
// window.supabase with a stub, so no request of that shape ever reached the
// worker and nothing noticed. This one sends real cross-origin reads through a
// controlled page and counts what the server actually answered.
await test('service worker: cross-origin reads (the Supabase API) always reach the network', async () => {
  let hits = 0;
  const api = createServer((req, res) => {
    hits++;
    res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
    res.end(JSON.stringify({ call: hits }));
  });
  await new Promise((r) => api.listen(PORT - 1, '127.0.0.1', r));
  // The page's CSP allows the real Supabase host, not this stand-in for it.
  // What is under test is the worker, so the policy is set aside here.
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, bypassCSP: true });
  try {
    const page = await ctx.newPage();
    await page.addInitScript(mkStub(false, true));
    await page.goto(BASE, { waitUntil: 'load' });
    await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 15000 });
    // "localhost" against a page on 127.0.0.1: a different origin, as the
    // Supabase project is.
    const url = `http://localhost:${PORT - 1}/rest/v1/household_members?user_id=eq.x`;
    const seen = [];
    for (let i = 0; i < 3; i++) seen.push(await page.evaluate((u) => fetch(u).then((r) => r.json()).then((j) => j.call), url));
    if (seen.join() !== '1,2,3') {
      throw new Error(`three reads came back as calls ${seen.join(', ')} — the worker answered from its cache instead of the network`);
    }
    const cached = await page.evaluate(async () => {
      const out = [];
      for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) out.push(r.url);
      return out.filter((u) => new URL(u).origin !== location.origin);
    });
    if (cached.length) throw new Error('cross-origin responses are in the cache: ' + cached.join(', '));
  } finally {
    await ctx.close();
    await new Promise((r) => api.close(r));
  }
});

// ── Worth building ───────────────────────────────────────────────────────────

// The banking-day rule was inferred from the description and nothing else, so
// a direct deposit called "Salary" behaved differently from one called
// "Payroll" for no reason a user could see. The description heuristic stays as
// the default; this is the per-entry answer that overrides it.
await test('deposit dates: an entry can opt in or out of the banking-day rule', async () => {
  // "Acme deposit" is not payroll to the description heuristic — that is the
  // point. Before this setting existed it could never be marked, however
  // obviously it was a direct deposit.
  //
  // The start date is computed, not written down: the next Saturday at least a
  // week out. It used to be a hard-coded 2026-08-15, with a comment claiming
  // every monthly occurrence landed on a day the banks are shut — only two in
  // that year did. Worse, the deposit marker is a projection and is not drawn
  // on occurrences that have already happened, so the case only held while
  // August was still ahead. It passed for as long as "now" was August and
  // failed the day it became September.
  //
  // Deriving it from the real today fixed that and broke a different way: from
  // December the next Saturday is in 2027, outside the fixture household's
  // only budget year, so the occurrence is not in the ledger to be marked.
  // Both the page and the arithmetic take the same pinned day, which keeps the
  // derivation readable while landing it inside the year every time.
  const PINNED = new Date('2026-09-01T12:00:00');
  const sat = new Date(PINNED);
  sat.setDate(sat.getDate() + 7 + ((6 - ((sat.getDay() + 7) % 7)) % 7));
  const iso = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')
    + '-' + String(d.getDate()).padStart(2, '0');
  const MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][sat.getMonth()];
  const deposits = JSON.stringify([{ id: 9101, desc: 'Acme deposit', type: 'income', amount: 250000,
    category: 'Income', repeats: true, recurUnit: 'month', recurEvery: 1, recurDays: [],
    recurEnd: '', startDate: iso(sat), notes: '' }]);
  const { ctx, page } = await ctxPage({ stub: (t) => t.replace('const payload = {', `entries.push(...${deposits}); const payload = {`) });
  await page.clock.setFixedTime(PINNED);
  const marksOnIt = async () => {
    await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
    await page.waitForTimeout(1200);
    await pickMonth(page, MON);
    await page.waitForTimeout(700);
    return page.locator('tbody tr', { hasText: 'Acme deposit' }).first().locator('.helptip-btn--mark').count();
  };
  const setRule = async (value) => {
    await page.goto(BASE + '#/flow/entries', { waitUntil: 'load' });
    await page.waitForTimeout(1100);
    const nudge = page.getByRole('button', { name: 'Remind me later' });
    if (await nudge.count() > 0) await nudge.click().catch(() => {});
    await page.locator('tbody tr', { hasText: 'Acme deposit' }).first().locator('.row-menu-btn').click();
    await page.getByText('Edit entry').first().click();
    await page.getByPlaceholder('e.g. Rent').waitFor(V);
    const sel = page.locator('#ef-banking-day');
    if (await sel.count() !== 1) throw new Error('repeating income has no deposit-date control');
    const opts = await sel.locator('option').allTextContents();
    if (opts.length !== 3) throw new Error('deposit-date control offers ' + opts.length + ' choices: ' + opts.join(' / '));
    await sel.selectOption(value);
    await page.getByRole('button', { name: 'Save Entry' }).scrollIntoViewIfNeeded();
    await page.getByRole('button', { name: 'Save Entry' }).click();
    await page.waitForTimeout(900);
  };

  // Left to the description heuristic, nothing is marked: "Acme deposit" does
  // not read as payroll.
  if (await marksOnIt() !== 0) throw new Error('a non-payroll description was shifted without being asked');
  await setRule('yes');
  if (await marksOnIt() === 0) throw new Error('opting in marked no deposit date on Saturday ' + iso(sat));
  await setRule('no');
  if (await marksOnIt() !== 0) throw new Error('opting out still marked a deposit date');
  await ctx.close();
});

// A shared budget that appears to edit itself. The Audit page could only ever
// show occurrence overrides — one kind of change out of seven — so an entry
// somebody added, a target somebody moved and a goal somebody archived all
// happened silently.
await test('activity: what changed, who changed it, across every kind of change', async () => {
  const { ctx, page } = await ctxPage();
  // The fixture is a 2026 household. Pinned so this stays a test of what the audit feed records,
  // rather than of whether today still falls inside the fixture's budget year.
  await page.clock.setFixedTime(new Date('2026-09-01T12:00:00'));
  const feed = async () => {
    await page.goto(BASE + '#/you/activity', { waitUntil: 'load' });
    await page.waitForTimeout(1100);
    return page.$$eval('.activity-row', (rs) => rs.map((r) => r.innerText.replace(/\s+/g, ' ')));
  };
  if ((await feed()).length !== 0) throw new Error('the feed is not empty on a fresh household');

  // An entry.
  await page.goto(BASE + '#/flow/entries', { waitUntil: 'load' });
  await page.waitForTimeout(1000);
  const nudge = page.getByRole('button', { name: 'Remind me later' });
  if (await nudge.count() > 0) await nudge.click().catch(() => {});
  await page.getByRole('button', { name: '+ Add Entry' }).first().click();
  await page.getByPlaceholder('e.g. Rent').waitFor(V);
  await page.getByPlaceholder('e.g. Rent').fill('Window cleaner');
  await page.getByPlaceholder('0.00').first().fill('45');
  await pickCategory(page, 'Housing');
  await page.getByRole('button', { name: 'Save Entry' }).scrollIntoViewIfNeeded();
  await page.getByRole('button', { name: 'Save Entry' }).click();
  await page.waitForTimeout(800);

  // A budget target.
  await page.goto(BASE + '#/envelopes', { waitUntil: 'load' });
  await page.waitForTimeout(1200);
  await page.getByRole('button', { name: '+ Add' }).first().click();
  await page.waitForTimeout(500);
  await page.locator('.modal-card select').first().selectOption({ index: 1 });
  await page.locator('.modal-card input[type=number]').first().fill('250');
  await page.getByRole('button', { name: 'Add Line' }).click();
  await page.waitForTimeout(800);

  const rows = await feed();
  if (rows.length < 2) throw new Error('the feed recorded ' + rows.length + ' of 2 changes: ' + rows.join(' | '));
  const joined = rows.join(' | ');
  if (!/ENTRY Added Window cleaner/.test(joined)) throw new Error('no entry line: ' + joined);
  if (!/TARGET Set the .* target/.test(joined)) throw new Error('no target line: ' + joined);
  // Every line carries an author id and a timestamp. Asserted against what is
  // stored, not what is printed: memberName deliberately renders nothing when
  // the author is you, and the fixture household has one member — so a text
  // check here would pass on a record with no author at all, which is the
  // exact thing this is for.
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('cf_activity') || '[]'));
  if (stored.length !== rows.length) throw new Error(`${stored.length} records stored against ${rows.length} rows shown`);
  for (const a of stored) {
    if (!a.by) throw new Error('a change was recorded with no author: ' + JSON.stringify(a));
    if (!a.at || Number.isNaN(Date.parse(a.at))) throw new Error('a change has no usable timestamp: ' + JSON.stringify(a));
    if (!a.kind || !a.what) throw new Error('a change says nothing about itself: ' + JSON.stringify(a));
  }
  // Newest first, so "what changed while I was away" is the top of the list.
  if (stored.length > 1 && Date.parse(stored[0].at) < Date.parse(stored[1].at)) {
    throw new Error('the feed is in oldest-first order');
  }
  await ctx.close();
});

// The app could project a year and rank debt strategies, but not answer the one
// question a low-balance warning provokes: what would I have to change?
await test('what-if: a scenario draws a second curve and says what it is worth', async () => {
  const { ctx, page } = await ctxPage({ stub: spansYearEnd });
  await page.goto(BASE + '#/flow/curve', { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  const nudge = page.getByRole('button', { name: 'Remind me later' });
  if (await nudge.count() > 0) await nudge.click().catch(() => {});
  const dashedBefore = await page.$$eval('svg[role=img] path[stroke-dasharray]', (p) => p.length);
  await page.getByRole('switch', { name: 'Try a change' }).click();
  await page.waitForTimeout(600);
  const listed = await page.locator('.scenario-row').count();
  if (listed === 0) throw new Error('no recurring entries offered to vary');
  // Only recurring entries: a one-time expense is a decision already made on a
  // date, not something to ask "what if I dropped this" about.
  const names = await page.locator('.scenario-desc').allTextContents();
  if (names.includes('Summer vacation')) throw new Error('a one-time entry is offered as a scenario knob');

  // Dropping the largest expense has to move both numbers the right way.
  const rent = page.locator('.scenario-row', { hasText: 'Rent' }).first();
  await rent.getByRole('button', { name: 'Drop' }).click();
  await page.waitForTimeout(900);
  const summary = (await page.locator('.scenario-summary').innerText()).replace(/\s+/g, ' ');
  if (!/would end \+\$/.test(summary)) throw new Error('dropping the rent did not improve the end balance: ' + summary);
  if (!/low point moves to/.test(summary)) throw new Error('no low-point comparison: ' + summary);
  const dashedAfter = await page.$$eval('svg[role=img] path[stroke-dasharray]', (p) => p.length);
  if (dashedAfter <= dashedBefore) throw new Error('the chart drew no second curve');
  const alt = await page.locator('svg[role=img]').getAttribute('aria-label');
  if (!/dashed line shows the what-if/.test(alt || '')) throw new Error('the scenario is invisible to a screen reader: ' + alt);

  // A scenario is a question, not an edit: the budget behind it is untouched.
  await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
  await page.waitForTimeout(1100);
  if (await page.getByText('Rent').count() === 0) throw new Error('the scenario deleted the real entry');
  await ctx.close();
});

// Reconcile already posted the adjustment; what it could not say was whether
// that gap was a bad week or a year of small drift.
await test('reconcile: the adjustment is reported as drift over the time since the last one', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  const nudge = page.getByRole('button', { name: 'Remind me later' });
  if (await nudge.count() > 0) await nudge.click().catch(() => {});
  const open = async () => {
    await page.getByRole('button', { name: /Reconcile/i }).first().click();
    await page.locator('#rec-actual').waitFor(V);
  };
  // First time round there is nothing to measure against, so no drift line —
  // an invented rate over an unknown period would be worse than silence.
  await open();
  await page.locator('#rec-actual').fill('40000');
  await page.waitForTimeout(400);
  if (await page.locator('.reconcile-drift').count() !== 0) {
    throw new Error('drift reported with no previous reconciliation to measure from');
  }
  await page.getByRole('button', { name: 'Record adjustment' }).click();
  await page.waitForTimeout(900);
  // Now there is. The adjustment just recorded is dated today, so the second
  // one spans zero days and still has nothing to divide by — which is the
  // same case, and has to stay silent rather than divide by zero.
  await open();
  await page.locator('#rec-actual').fill('39000');
  await page.waitForTimeout(400);
  const lastLine = await page.locator('.oem-editedby').innerText();
  if (!/Last reconciled/.test(lastLine)) throw new Error('the modal does not say when it was last reconciled: ' + lastLine);
  if (!/0 days ago|day/.test(lastLine)) throw new Error('no elapsed time on the last-reconciled line: ' + lastLine);
  const drift = await page.locator('.reconcile-drift').count();
  if (drift !== 0) throw new Error('a same-day reconciliation reported a drift rate');
  await ctx.close();
});


// ── Accounts ─────────────────────────────────────────────────────────────────

// The whole app assumed one pot of money, which is why the transfer type had
// nothing coherent to mean: "out of this account" had no other account to be
// out of. A household that predates accounts has to see nothing change.
await test('accounts: a household that predates them gets one, and nothing it can see changes', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
  await page.waitForTimeout(1400);
  const nudge = page.getByRole('button', { name: 'Remind me later' });
  if (await nudge.count() > 0) await nudge.click().catch(() => {});
  // Asserted through the UI, not localStorage: a field still sitting at its
  // default has no storage row yet, so an absent row means "the default", not
  // "no accounts".
  await page.goto(BASE + '#/you/accounts', { waitUntil: 'load' });
  await page.waitForTimeout(1300);
  const names = await page.$$eval('#sec-accounts .account-name', (els) => els.map((e) => e.value));
  if (names.length !== 1 || names[0] !== 'Chequing') throw new Error('accounts are ' + JSON.stringify(names));
  await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
  await page.waitForTimeout(1200);
  // Nothing is stamped onto the entries: "unset" already means the default
  // account, so rewriting several hundred entries to say so would be churn.
  const stamped = await page.evaluate(() => (JSON.parse(localStorage.getItem('cf_entries') || '[]')).filter((e) => e.accountId).length);
  if (stamped !== 0) throw new Error(stamped + ' entries were rewritten with an accountId they did not need');
  // One account means no filter and no per-row account tag: both would name
  // the only place the money could be.
  if (await page.locator('#account-filter-select').count() !== 0) throw new Error('the account filter shows with a single account');
  if (await page.locator('.row-account-tag').count() !== 0) throw new Error('rows are tagged with the only account there is');
  await ctx.close();
});

// The property that lets "combined" stay the default and still be right: an
// internal transfer is two equal and opposite movements, so it changes each
// account's balance and leaves the household's alone.
await test('accounts: a transfer moves money between two accounts and nets to nothing overall', async () => {
  const accts = JSON.stringify([
    { id: 'acct-main', name: 'Chequing', kind: 'chequing' },
    { id: 'acct-sav', name: 'Savings', kind: 'savings', opening: 500000 },
  ]);
  const xfer = JSON.stringify([{ id: 7001, desc: 'To savings', type: 'transfer', transferDirection: 'out',
    amount: 40000, category: 'Savings / RRSP', repeats: true, recurUnit: 'month', recurEvery: 1,
    recurDays: [], recurEnd: '', startDate: '2026-01-20', notes: '',
    accountId: 'acct-main', toAccountId: 'acct-sav' }]);
  const cents = (s) => { const neg = /[-\u2212]/.test(s); const n = Math.round(parseFloat((s || '').replace(/[^0-9.]/g, '') || '0') * 100); return neg ? -n : n; };
  // January, because the Monthly view's "Opening Balance" is the month's, not
  // the year's — by August an account has absorbed seven months of movement
  // and no longer opens on the share it was configured with.
  const toJanuary = async (page) => {
    await pickMonth(page, 'Jan');
    await page.waitForTimeout(600);
  };
  const read = async (page) => ({
    opening: cents(await page.locator('.openbal-row').innerText()),
    closing: cents(await page.locator('.budget-col-balance').nth(-2).innerText()),
    net: cents((await page.locator('.budget-totals-row').innerText()).trim().split(/\s+/).pop()),
  });

  // Baseline: the same household with no transfer at all.
  const plain = await ctxPage({ stub: (t) => t.replace('goals: [],', `goals: [], accounts: ${accts},`) });
  await plain.page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
  await plain.page.waitForTimeout(1400);
  const nudge0 = plain.page.getByRole('button', { name: 'Remind me later' });
  if (await nudge0.count() > 0) await nudge0.click().catch(() => {});
  await toJanuary(plain.page);
  const before = await read(plain.page);
  await plain.ctx.close();

  const { ctx, page } = await ctxPage({ stub: (t) => t
    .replace('const payload = {', `entries.push(...${xfer}); const payload = {`)
    .replace('goals: [],', `goals: [], accounts: ${accts},`) });
  await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
  await page.waitForTimeout(1400);
  const nudge = page.getByRole('button', { name: 'Remind me later' });
  if (await nudge.count() > 0) await nudge.click().catch(() => {});
  await toJanuary(page);

  // Combined: the transfer appears twice — leaving one account, arriving in
  // the other — and the month's net movement is exactly what it was without it.
  const legs = await page.locator('tbody tr', { hasText: 'To savings' }).count();
  if (legs !== 2) throw new Error(`an internal transfer produced ${legs} rows, expected both legs`);
  const combined = await read(page);
  if (combined.net !== before.net) {
    throw new Error(`an internal transfer moved the household's net by ${(combined.net - before.net) / 100}`);
  }
  if (combined.opening !== before.opening) throw new Error('the combined opening balance changed');

  // Narrowed: each account carries its own share of the opening balance and
  // only its own side of the transfer.
  const per = {};
  for (const name of ['Chequing', 'Savings']) {
    await page.locator('#account-filter-select').selectOption({ label: name });
    await page.waitForTimeout(800);
    await toJanuary(page);
    per[name] = await read(page);
    const rows = await page.locator('tbody tr', { hasText: 'To savings' }).count();
    if (rows !== 1) throw new Error(`${name} shows ${rows} sides of the transfer, expected exactly one`);
  }
  if (per.Chequing.opening + per.Savings.opening !== combined.opening) {
    throw new Error(`the account openings (${per.Chequing.opening} + ${per.Savings.opening}) do not add to the household's ${combined.opening}`);
  }
  if (per.Savings.opening !== 500000) throw new Error('savings did not get the opening share it was given: ' + per.Savings.opening);
  // The transfer is money out of one and into the other, in equal measure.
  if (per.Chequing.net + per.Savings.net !== combined.net) {
    throw new Error(`the accounts' net movements do not add to the household's`);
  }
  if (per.Savings.net !== 40000) throw new Error('savings did not receive the transfer: ' + per.Savings.net);
  await ctx.close();
});

// A credit card is an ordinary account whose balance runs below zero. There is
// one arithmetic in this app and it has been kept carefully; a second one for
// liabilities would be the thing that breaks it.
await test('accounts: a credit card is an ordinary account that runs negative', async () => {
  const accts = JSON.stringify([
    { id: 'acct-main', name: 'Chequing', kind: 'chequing' },
    { id: 'acct-visa', name: 'Visa', kind: 'credit', opening: -120000 },
  ]);
  const card = JSON.stringify([{ id: 7101, desc: 'Card groceries', type: 'expense', amount: 20000,
    category: 'Food', repeats: true, recurUnit: 'month', recurEvery: 1, recurDays: [],
    recurEnd: '', startDate: '2026-01-06', notes: '', accountId: 'acct-visa' }]);
  const { ctx, page } = await ctxPage({ stub: (t) => t
    .replace('const payload = {', `entries.push(...${card}); const payload = {`)
    .replace('goals: [],', `goals: [], accounts: ${accts},`) });
  await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
  await page.waitForTimeout(1400);
  const nudge = page.getByRole('button', { name: 'Remind me later' });
  if (await nudge.count() > 0) await nudge.click().catch(() => {});
  await page.locator('#account-filter-select').selectOption({ label: 'Visa' });
  await page.waitForTimeout(900);
  // January: by August the card has absorbed seven months of purchases.
  await pickMonth(page, 'Jan');
  await page.waitForTimeout(700);
  const opening = (await page.locator('.openbal-row').innerText()).replace(/\s+/g, ' ');
  if (!/[-\u2212]\$1,200\.00/.test(opening)) throw new Error('the card did not open where it was told to: ' + opening);
  // Spending on it takes the balance further below zero, exactly as spending
  // from a chequing account takes it towards zero. Same arithmetic.
  const balances = await page.locator('.budget-col-balance').allInnerTexts();
  if (!balances.some((b) => /[-\u2212]\$1,[34]\d\d\.00/.test(b))) {
    throw new Error('a card purchase did not deepen the balance: ' + balances.join(' | '));
  }
  await ctx.close();
});

// Removing an account must not remove the money filed under it.
await test('accounts: removing one re-homes its entries rather than deleting them', async () => {
  const accts = JSON.stringify([
    { id: 'acct-main', name: 'Chequing', kind: 'chequing' },
    { id: 'acct-sav', name: 'Savings', kind: 'savings', opening: 0 },
  ]);
  const saved = JSON.stringify([{ id: 7201, desc: 'Interest', type: 'income', amount: 500,
    category: 'Income', repeats: true, recurUnit: 'month', recurEvery: 1, recurDays: [],
    recurEnd: '', startDate: '2026-01-28', notes: '', accountId: 'acct-sav' }]);
  const { ctx, page } = await ctxPage({ stub: (t) => t
    .replace('const payload = {', `entries.push(...${saved}); const payload = {`)
    .replace('goals: [],', `goals: [], accounts: ${accts},`) });
  await page.goto(BASE + '#/you/accounts', { waitUntil: 'load' });
  await page.waitForTimeout(1400);
  const nudge = page.getByRole('button', { name: 'Remind me later' });
  if (await nudge.count() > 0) await nudge.click().catch(() => {});
  await page.locator('#sec-accounts button[aria-label="Remove Savings"]').click();
  await page.waitForTimeout(400);
  const warning = await page.locator('.modal-card').innerText();
  if (!/1 entry moves/.test(warning)) throw new Error('the dialog does not say what happens to the entries: ' + warning.replace(/\s+/g, ' '));
  // Scoped to the dialog: "Remove" also matches the "Remove Savings" button
  // behind the overlay, which is exactly the one that cannot be clicked.
  await page.locator('.confirm-dialog-card button.cf-btn--danger-solid').click();
  await page.waitForTimeout(900);
  const after = await page.evaluate(() => ({
    accounts: JSON.parse(localStorage.getItem('cf_accounts') || '[]'),
    interest: (JSON.parse(localStorage.getItem('cf_entries') || '[]')).find((e) => e.desc === 'Interest'),
  }));
  if (after.accounts.length !== 1) throw new Error('the account was not removed');
  if (!after.interest) throw new Error('removing an account deleted an entry filed under it');
  if (after.interest.accountId) throw new Error('the entry still points at an account that is gone: ' + after.interest.accountId);
  await ctx.close();
});


// ── The four flows that carry data between builds ────────────────────────────
// Add/copy year, export, restore and cloud sync all move a whole household
// between shapes, so every field added anywhere else has to be carried by all
// four. The failure mode is silent: the save succeeds, the app looks right, and
// the field is simply gone next time. These pin the fields added most recently
// — the ones with no history of being carried.

await test('carry-through: adding a year keeps the newest entry fields on the copies', async () => {
  const extra = JSON.stringify([
    // One-time, so the year roll actually clones it rather than letting the
    // recurrence span the boundary on its own.
    { id: 8003, desc: 'Card groceries', type: 'expense', amount: 20000, category: 'Food',
      repeats: false, recurUnit: 'month', recurEvery: 1, recurDays: [], recurEnd: '',
      startDate: '2026-03-06', notes: '', accountId: 'acct-visa', bankingDay: false },
  ]);
  const accts = JSON.stringify([
    { id: 'acct-main', name: 'Chequing', kind: 'chequing' },
    { id: 'acct-visa', name: 'Visa', kind: 'credit', opening: -120000 },
  ]);
  const { ctx, page } = await ctxPage({ stub: (t) => t
    .replace('const payload = {', `entries.push(...${extra}); const payload = {`)
    .replace('goals: [],', `goals: [], accounts: ${accts},`) });
  await page.goto(BASE + '#/you/years', { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  const nudge = page.getByRole('button', { name: 'Remind me later' });
  if (await nudge.count() > 0) await nudge.click().catch(() => {});
  // Named after the year it adds; "+ Add" alone is the category button and
  // "+ Add account" is the Accounts card.
  await page.getByRole('button', { name: '+ Add 2027' }).click();
  await page.waitForTimeout(1800);
  const copy = await page.evaluate(() => (JSON.parse(localStorage.getItem('cf_entries') || '[]'))
    .find((e) => String(e.copiedFrom) === '8003'));
  if (!copy) throw new Error('the one-time entry was not copied into the new year');
  if (copy.accountId !== 'acct-visa') throw new Error('the copy lost its account: ' + JSON.stringify(copy.accountId));
  if (copy.bankingDay !== false) throw new Error('the copy lost its deposit-date setting: ' + JSON.stringify(copy.bankingDay));

  // And each account's new year opens exactly where its old one closed —
  // the carry is per account, not just for the household total.
  await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  const cents = (s2) => { const neg = /[-\u2212]/.test(s2); const n = Math.round(parseFloat((s2 || '').replace(/[^0-9.]/g, '') || '0') * 100); return neg ? -n : n; };
  const at = async (year, acct, month) => {
    await page.getByRole('button', { name: 'Budget year ' + year }).click();
    await page.waitForTimeout(700);
    await page.locator('#account-filter-select').selectOption({ label: acct });
    await page.waitForTimeout(700);
    await pickMonth(page, month);
    await page.waitForTimeout(700);
  };
  for (const acct of ['Chequing', 'Visa']) {
    await at(2026, acct, 'Dec');
    const bals = (await page.locator('.budget-col-balance').allInnerTexts()).filter((b) => /\$/.test(b));
    const open26 = cents(await page.locator('.openbal-row').innerText());
    const close26 = bals.length > 1 ? cents(bals[bals.length - 2]) : open26;
    await at(2027, acct, 'Jan');
    const open27 = cents(await page.locator('.openbal-row').innerText());
    if (open27 !== close26) {
      throw new Error(`${acct}: 2026 closed at ${close26 / 100} but 2027 opens at ${open27 / 100}`);
    }
  }
  await ctx.close();
});

await test('carry-through: a backup round-trips accounts, activity and the entry fields', async () => {
  const extra = JSON.stringify([
    { id: 8001, desc: 'To savings', type: 'transfer', transferDirection: 'out', amount: 40000,
      category: 'Savings / RRSP', repeats: true, recurUnit: 'month', recurEvery: 1, recurDays: [],
      recurEnd: '', startDate: '2026-01-20', notes: '', accountId: 'acct-main', toAccountId: 'acct-sav' },
    { id: 8002, desc: 'Acme deposit', type: 'income', amount: 250000, category: 'Income', repeats: true,
      recurUnit: 'month', recurEvery: 1, recurDays: [], recurEnd: '', startDate: '2026-08-15',
      notes: '', bankingDay: true },
  ]);
  const accts = JSON.stringify([
    { id: 'acct-main', name: 'Chequing', kind: 'chequing' },
    { id: 'acct-sav', name: 'Savings', kind: 'savings', opening: 500000 },
  ]);
  const capture = `(() => {
    window.__downloads = [];
    const orig = URL.createObjectURL;
    URL.createObjectURL = (b) => { try { b.text().then((t) => window.__downloads.push(t)); } catch (e) {} return orig ? orig.call(URL, b) : 'blob:stub'; };
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () { if (this.download) return; return click.apply(this, arguments); };
  })();`;
  const { ctx, page } = await ctxPage({ stub: (t) => t
    .replace('const payload = {', `entries.push(...${extra}); const payload = {`)
    .replace('goals: [],', `goals: [], accounts: ${accts},`) });
  await page.addInitScript(capture);
  await page.goto(BASE + '#/you/backup', { waitUntil: 'load' });
  await page.waitForTimeout(1600);
  const nudge = page.getByRole('button', { name: 'Remind me later' });
  if (await nudge.count() > 0) await nudge.click().catch(() => {});
  await page.getByRole('button', { name: 'Export Backup' }).click();
  await page.waitForTimeout(900);
  const raw = await page.evaluate(() => window.__downloads[0] || null);
  if (!raw) throw new Error('Export Backup produced no file');
  const json = JSON.parse(raw);
  if (!Array.isArray(json.accounts) || json.accounts.length !== 2) throw new Error('accounts missing from the export: ' + JSON.stringify(json.accounts));
  if (!Array.isArray(json.activity)) throw new Error('activity missing from the export');
  const xf = json.entries.find((e) => String(e.id) === '8001');
  if (!xf || xf.accountId !== 'acct-main' || xf.toAccountId !== 'acct-sav') throw new Error('the export lost the account references: ' + JSON.stringify(xf));
  if (!json.entries.some((e) => e.bankingDay === true)) throw new Error('the export lost bankingDay');

  // Wipe, restore, and check it all comes back.
  await page.evaluate(() => {
    localStorage.setItem('cf_entries', '[]');
    localStorage.setItem('cf_accounts', JSON.stringify([{ id: 'x', name: 'Wrong', kind: 'other' }]));
  });
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(1600);
  const nudge2 = page.getByRole('button', { name: 'Remind me later' });
  if (await nudge2.count() > 0) await nudge2.click().catch(() => {});
  await page.setInputFiles('input[type=file][accept=".json"]', {
    name: 'CashFlow_Backup_2026-08-25.json', mimeType: 'application/json', buffer: Buffer.from(raw),
  });
  await page.waitForTimeout(600);
  await page.getByRole('button', { name: 'Restore', exact: true }).last().click();
  await page.waitForTimeout(1600);
  const back = await page.evaluate(() => ({
    accounts: JSON.parse(localStorage.getItem('cf_accounts') || '[]'),
    entries: JSON.parse(localStorage.getItem('cf_entries') || '[]'),
  }));
  if (JSON.stringify(back.accounts) !== JSON.stringify(json.accounts)) throw new Error('accounts did not come back: ' + JSON.stringify(back.accounts));
  const rxf = back.entries.find((e) => String(e.id) === '8001');
  if (!rxf || rxf.accountId !== 'acct-main' || rxf.toAccountId !== 'acct-sav') throw new Error('the restore lost the account references: ' + JSON.stringify(rxf));
  if (!back.entries.some((e) => e.bankingDay === true)) throw new Error('the restore lost bankingDay');
  await ctx.close();
});

// A backup taken before accounts existed carries no accounts key. Restore
// *replaces*, so the field falls to its default — and the default has to be
// one account, never none: a household with zero accounts is the single state
// the rest of the app cannot render.
await test('carry-through: restoring a backup that predates accounts leaves exactly one', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/you/backup', { waitUntil: 'load' });
  await page.waitForTimeout(1600);
  const nudge = page.getByRole('button', { name: 'Remind me later' });
  if (await nudge.count() > 0) await nudge.click().catch(() => {});
  await page.setInputFiles('input[type=file][accept=".json"]', {
    name: 'CashFlow_Backup_2026-08-01.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({
      schemaVersion: 9, exportedAt: '2026-08-01T00:00:00Z',
      entries: [{ id: 1, desc: 'Rent', type: 'expense', amount: 165000, category: 'Housing', repeats: true,
        recurUnit: 'month', recurEvery: 1, recurDays: [], recurEnd: '', startDate: '2026-01-01', notes: '' }],
      yearConfigs: [{ year: 2026, openingBalance: 1000000 }],
      overridesByYr: {}, categories: ['Housing'], goals: [], budgetTargets: {},
    })),
  });
  await page.waitForTimeout(600);
  await page.getByRole('button', { name: 'Restore', exact: true }).last().click();
  await page.waitForTimeout(1700);
  const accounts = await page.evaluate(() => JSON.parse(localStorage.getItem('cf_accounts') || 'null'));
  if (!Array.isArray(accounts) || accounts.length !== 1) throw new Error('accounts after restore: ' + JSON.stringify(accounts));
  if (accounts[0].id !== 'acct-main') throw new Error('the wrong account survived: ' + JSON.stringify(accounts));
  await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  if (await page.locator('.budget-totals-row').count() !== 1) throw new Error('the restored household renders no budget');
  if (await page.locator('#account-filter-select').count() !== 0) throw new Error('a filter appeared for a single account');
  await ctx.close();
});

// A household with zero accounts is the one state the rest of the app cannot
// render — every entry would point at an account that is not there. An absent
// accounts key is safe (restore falls back to the default, a cloud load leaves
// what the device has); an explicitly empty array is the case that needs a
// guard of its own, and it can arrive from either.
await test('accounts: a payload carrying an empty account list never leaves a household with none', async () => {
  const { ctx, page } = await ctxPage({ stub: (t) => t.replace('goals: [],', 'goals: [], accounts: [],') });
  await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
  await page.waitForTimeout(1600);
  const nudge = page.getByRole('button', { name: 'Remind me later' });
  if (await nudge.count() > 0) await nudge.click().catch(() => {});
  if (pageErrors.length) throw new Error('the empty list threw: ' + pageErrors[0]);
  if (await page.locator('.budget-totals-row').count() !== 1) throw new Error('an empty account list left no budget to render');
  // ...and the same through a restore.
  await page.goto(BASE + '#/you/backup', { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  await page.setInputFiles('input[type=file][accept=".json"]', {
    name: 'CashFlow_Backup_2026-08-25.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({
      schemaVersion: 10, exportedAt: '2026-08-25T00:00:00Z', accounts: [],
      entries: [{ id: 1, desc: 'Rent', type: 'expense', amount: 165000, category: 'Housing', repeats: true,
        recurUnit: 'month', recurEvery: 1, recurDays: [], recurEnd: '', startDate: '2026-01-01', notes: '' }],
      yearConfigs: [{ year: 2026, openingBalance: 1000000 }], overridesByYr: {}, categories: ['Housing'],
    })),
  });
  await page.waitForTimeout(600);
  await page.getByRole('button', { name: 'Restore', exact: true }).last().click();
  await page.waitForTimeout(1700);
  const accounts = await page.evaluate(() => JSON.parse(localStorage.getItem('cf_accounts') || 'null'));
  if (!Array.isArray(accounts) || accounts.length !== 1) throw new Error('after restoring an empty list: ' + JSON.stringify(accounts));
  await ctx.close();
});

// The filter is device-local, so signing into a different household — or an
// account deleted on another device — can leave it naming an id that is gone.
// Showing an empty budget for that would read as data loss.
await test('accounts: a filter naming an account that is gone falls back to combined', async () => {
  const accts = JSON.stringify([
    { id: 'acct-main', name: 'Chequing', kind: 'chequing' },
    { id: 'acct-sav', name: 'Savings', kind: 'savings', opening: 500000 },
  ]);
  const { ctx, page } = await ctxPage({ stub: (t) => t.replace('goals: [],', `goals: [], accounts: ${accts},`) });
  await page.addInitScript('try{localStorage.setItem("cf_account_filter", JSON.stringify("acct-gone"))}catch(e){}');
  await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
  await page.waitForTimeout(1600);
  const nudge = page.getByRole('button', { name: 'Remind me later' });
  if (await nudge.count() > 0) await nudge.click().catch(() => {});
  const sel = await page.locator('#account-filter-select').inputValue();
  if (sel !== '') throw new Error('the filter settled on a missing account: "' + sel + '"');
  if (await page.locator('tbody tr').count() < 4) throw new Error('the budget came back empty');
  await ctx.close();
});

// The feed advertised a "Year" kind it never emitted, and account changes went
// unrecorded — both of which are exactly the "the budget edited itself"
// complaint the feed exists to answer.
await test('activity: budget years and accounts are recorded too', async () => {
  const { ctx, page } = await ctxPage();
  const feed = () => page.evaluate(() => JSON.parse(localStorage.getItem('cf_activity') || '[]'));
  await page.goto(BASE + '#/you/years', { waitUntil: 'load' });
  await page.waitForTimeout(1600);
  const nudge = page.getByRole('button', { name: 'Remind me later' });
  if (await nudge.count() > 0) await nudge.click().catch(() => {});

  await page.getByRole('button', { name: '+ Add 2027' }).click();
  await page.waitForTimeout(1200);
  if (!(await feed()).some((a) => a.kind === 'year' && /Added budget year 2027/.test(a.what))) {
    throw new Error('adding a budget year was not recorded');
  }
  await page.goto(BASE + '#/you/accounts', { waitUntil: 'load' });
  await page.waitForTimeout(1000);
  await page.getByRole('button', { name: '+ Add account' }).click();
  await page.waitForTimeout(700);
  if (!(await feed()).some((a) => a.kind === 'account' && /Added an account/.test(a.what))) {
    throw new Error('adding an account was not recorded');
  }
  // A rename is one line, on blur — not one per keystroke.
  const before = (await feed()).length;
  const name = page.locator('#sec-accounts .account-name').nth(1);
  await name.fill('Rainy day');
  await name.blur();
  await page.waitForTimeout(700);
  const afterRename = await feed();
  if (afterRename.length !== before + 1) throw new Error(`${afterRename.length - before} lines written for one rename`);
  if (!afterRename.some((a) => a.kind === 'account' && /Rainy day/.test(a.what))) throw new Error('the rename says nothing useful: ' + JSON.stringify(afterRename[0]));

  await page.locator('#sec-accounts button[aria-label="Remove Rainy day"]').click();
  await page.waitForTimeout(400);
  await page.locator('.confirm-dialog-card button.cf-btn--danger-solid').click();
  await page.waitForTimeout(900);
  if (!(await feed()).some((a) => a.kind === 'account' && /Removed the account Rainy day/.test(a.what))) {
    throw new Error('removing an account was not recorded');
  }
  await ctx.close();
});

// ── The phone layout ────────────────────────────────────────────────────────
// Three properties the mobile pass fixed, each of which had drifted quietly
// because nothing measured it: a control small enough to miss with a thumb, a
// toolbar whose buttons came from two different type scales, and a section
// heading that had ended up right-aligned. All three are measured on what
// actually renders at 393px, across every view — the defects were spread
// thinly over many screens rather than concentrated in one.
await test('phone: every control is big enough to hit', async () => {
  const stub = (t) => t
    .replace('goals: [],', 'goals: ' + JSON.stringify([
      { id: 'g1', name: 'Emergency fund', target: 1000000, saved: 420000, monthly: 50000, targetDate: '2027-06-01' },
    ]) + ', accounts: ' + JSON.stringify([
      { id: 'acct-main', name: 'Chequing', kind: 'chequing' },
      { id: 'acct-sav', name: 'Savings', kind: 'savings', opening: 500000 },
    ]) + ',');
  const small = [];
  // Two touch viewports, not one. A phone is narrow enough that a control
  // carrying a sentence wraps onto a second line and clears 44px by accident —
  // which is how the Alerts centre shipped its findings at 32px and how the
  // collapsed notice stack shipped at 42px before them. Rotate the same phone,
  // or hand it to an iPad in portrait, and the sentence fits on one line and
  // the control is under the floor. The tablet width is where that shows.
  for (const [vpLabel, viewport] of [['phone', { width: 393, height: 852 }],
    ['tablet', { width: 768, height: 1024 }]]) {
    const { ctx, page } = await ctxPage({ touch: true, stub, viewport });
    for (const [route, label] of [['#/today', 'Today'], ['#/flow/list', 'Monthly'],
      ['#/envelopes', 'BvA'], ['#/flow/curve', 'Forecast'], ['#/flow/entries', 'Entries'],
      ['#/plan/debt', 'Debt'], ['#/plan/goals', 'Goals'], ['#/alerts', 'Alerts'],
      ['#/you', 'You']]) {
      await page.goto(BASE + route, { waitUntil: 'load' });
      await page.waitForTimeout(1200);
      const nudge = page.getByRole('button', { name: 'Remind me later' });
      if (await nudge.count() > 0) await nudge.click().catch(() => {});
      await page.waitForTimeout(250);
      const found = await page.evaluate(() => {
        // A tap target is the border box grown by any absolutely-positioned
        // pseudo-element hanging outside it — the padded-halo pattern the app
        // uses to keep a control visually small without shrinking its hit area.
        const halo = (el) => {
          let dx = 0, dy = 0;
          for (const pe of ['::after', '::before']) {
            const s = getComputedStyle(el, pe);
            if (s.content === 'none' || s.position !== 'absolute') continue;
            const px = (v) => (v.endsWith('px') ? -parseFloat(v) : 0);
            dx = Math.max(dx, px(s.left) + px(s.right));
            dy = Math.max(dy, px(s.top) + px(s.bottom));
          }
          return [Math.max(0, dx), Math.max(0, dy)];
        };
        const out = [];
        document.querySelectorAll('main button, main a[href], main select, .cf-bottomnav button').forEach((el) => {
          const cs = getComputedStyle(el);
          if (cs.display === 'none' || cs.visibility === 'hidden' || !el.getClientRects().length) return;
          // A link inside a sentence is exempt (WCAG 2.5.5) and a halo there
          // would cover the field under it — and worse, a 44px inline-block in a
          // paragraph stretches the leading of every line it touches.
          if (['link-primary', 'ai-settings-link', 'strat-suggest-btn']
            .some((c) => el.classList.contains(c))) return;
          const r = el.getBoundingClientRect();
          const [hx, hy] = halo(el);
          const w = Math.round(r.width + hx), h = Math.round(r.height + hy);
          if (w < 44 || h < 44) out.push((el.className || el.tagName) + ' ' + w + 'x' + h);
        });
        return out;
      });
      found.forEach((f) => small.push(vpLabel + ' ' + label + ': ' + f));
    }
    await ctx.close();
  }
  if (small.length) throw new Error(small.length + ' controls under 44px — ' + small.slice(0, 4).join('; '));
});

await test('phone: a toolbar\'s buttons are all the same size', async () => {
  const { ctx, page } = await ctxPage({ touch: true, stub: (t) => t.replace('goals: [],', 'goals: ' + JSON.stringify([
    { id: 'g1', name: 'Emergency fund', target: 1000000, saved: 420000, monthly: 50000, targetDate: '2027-06-01' },
  ]) + ',') });
  const off = [];
  let seen = 0;
  for (const [route, label] of [['#/today', 'Today'], ['#/flow/list', 'Monthly'],
    ['#/flow/calendar', 'Calendar'], ['#/flow/curve', 'Forecast'], ['#/plan/debt', 'Debt'], ['#/plan/goals', 'Goals']]) {
    await page.goto(BASE + route, { waitUntil: 'load' });
    await page.waitForTimeout(1200);
    const nudge = page.getByRole('button', { name: 'Remind me later' });
    if (await nudge.count() > 0) await nudge.click().catch(() => {});
    await page.waitForTimeout(250);
    // Found through the CSV button rather than through a class name, so the
    // test measures the toolbar as it renders and not the markup that
    // happens to describe it today.
    const boxes = await page.evaluate(() => {
      const bars = new Set([...document.querySelectorAll('main button')]
        .filter((b) => b.textContent.trim() === 'CSV').map((b) => b.parentElement));
      return [...bars].map((bar) => [...bar.querySelectorAll('button')].map((b) => {
        const s = getComputedStyle(b);
        return s.fontSize + ' / ' + s.paddingTop + ' ' + s.paddingLeft;
      }));
    });
    seen += boxes.length;
    boxes.forEach((sizes) => {
      if (new Set(sizes).size > 1) off.push(label + ': ' + [...new Set(sizes)].join(' vs '));
    });
  }
  await ctx.close();
  if (seen < 6) throw new Error(`only ${seen} export toolbars found across six views — the selector has gone stale`);
  if (off.length) throw new Error('mixed button sizes in one toolbar — ' + off.join('; '));
});

await test('phone: a section heading reads from the left, whatever else is in its row', async () => {
  const { ctx, page } = await ctxPage({ touch: true });
  await page.goto(BASE + '#/plan/debt', { waitUntil: 'load' });
  await page.waitForTimeout(1400);
  // The Debt Payoff header carries no controls, so its title used to be the
  // last child of the header row and inherited the row's right alignment.
  const gap = await page.evaluate(() => {
    const title = [...document.querySelectorAll('h2')].find((h) => /Debt Payoff Tracker/i.test(h.textContent));
    if (!title) return null;
    const card = title.closest('.cf-card');
    const cs = getComputedStyle(card);
    return Math.round(title.getBoundingClientRect().left - (card.getBoundingClientRect().left + parseFloat(cs.paddingLeft)));
  });
  await ctx.close();
  if (gap === null) throw new Error('no Debt Payoff heading rendered');
  if (gap > 2) throw new Error(`the heading starts ${gap}px in from the card's text edge, so it is not left-aligned`);
});


// The compose button's mark is 42px where every other icon slot is 24px. It
// used to buy that back out of the button's top padding, which pushed its
// label 13px below the other four and to within 4px of the viewport floor —
// before the safe-area inset a home indicator adds on top.
await test('phone: every bottom-nav label sits on one baseline', async () => {
  const { ctx, page } = await ctxPage({ touch: true });
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  await page.waitForTimeout(1400);
  const nav = await page.evaluate(() => {
    const bar = document.querySelector('.cf-bottomnav');
    if (!bar) return null;
    return { barBottom: Math.round(bar.getBoundingClientRect().bottom),
      labels: [...bar.querySelectorAll('.bottomnav-label')].map((l) => ({
        text: l.textContent.trim(),
        top: Math.round(l.getBoundingClientRect().top),
        bottom: Math.round(l.getBoundingClientRect().bottom) })) };
  });
  await ctx.close();
  if (!nav) throw new Error('no bottom nav on a phone');
  if (nav.labels.length !== 5) throw new Error(nav.labels.length + ' nav labels, expected 5');
  const tops = [...new Set(nav.labels.map((l) => l.top))];
  if (tops.length !== 1) {
    throw new Error('nav labels sit on ' + tops.length + ' baselines: '
      + nav.labels.map((l) => l.text + '@' + l.top).join(', '));
  }
  // And the row clears the bar's own floor, which is where the safe-area
  // inset gets added on a device that has one.
  const tight = nav.labels.filter((l) => nav.barBottom - l.bottom < 6);
  if (tight.length) throw new Error(tight[0].text + ' sits ' + (nav.barBottom - tight[0].bottom)
    + 'px off the bar floor, so a home indicator would cross it');
});

// A name on the left and its value on the right reads perfectly on a phone,
// where that is the whole width. Left to fill a 1440px page the pair came
// more than a thousand pixels apart — "Budget years" and "2026" at opposite
// ends of an empty bar — and stopped reading as a pair at all.
await test('wide screens: a name-and-value row keeps the two within reach', async () => {
  const { ctx, page } = await ctxPage();
  await page.setViewportSize({ width: 1440, height: 900 });
  const worst = [];
  for (const [hash, sel] of [['#/you', '.set-row'], ['#/today', '.upcoming-desktop-row']]) {
    await page.goto(BASE + hash, { waitUntil: 'load' });
    await page.waitForTimeout(1500);
    const w = await page.evaluate((s) => {
      const rows = [...document.querySelectorAll(s)].filter((r) => r.getClientRects().length);
      if (!rows.length) return null;
      return Math.max(...rows.map((r) => Math.round(r.getBoundingClientRect().width)));
    }, sel);
    // A household whose budget year has ended renders no rows at all. That is
    // a different subject; this test is about how wide a row runs when there
    // is one.
    if (w !== null) worst.push({ hash, sel, w });
  }
  await ctx.close();
  if (!worst.length) throw new Error('neither route rendered a row to measure');
  // The measure is 760px; anything near the 1120px content width means the
  // cap stopped applying.
  const over = worst.filter((r) => r.w > 860);
  if (over.length) {
    throw new Error(over.map((r) => r.sel + ' on ' + r.hash + ' runs ' + r.w + 'px').join('; ')
      + ' — the label and its value are back at opposite ends of the page');
  }
});


// Every January an untouched household empties out: the active year is last
// year, so the forecast projects ninety days containing nothing and the ledger
// opens on a month long gone. Nothing was wrong with those screens — there
// really is nothing scheduled — but nothing said why either, and the only clue
// was a year badge in the header.
await test('the year you are looking at says so when it is not this one', async () => {
  // A context per clock: setFixedTime pins the page it is called on, and
  // re-pinning a live one to an earlier date does not survive the reload.
  const noticeAt = async (when) => {
    const { ctx, page } = await ctxPage();
    await page.clock.setFixedTime(new Date(when));
    await page.goto(BASE + '#/flow/curve', { waitUntil: 'load' });
    await page.waitForTimeout(1600);
    const n = await page.evaluate(() =>
      [...document.querySelectorAll('.notice-stack .notice, .notice-stack .notice-summary')]
        .map((e) => e.innerText.replace(/\s+/g, ' ')));
    await ctx.close();
    return { all: n, stale: n.find((t) => /looking at/.test(t)) || null };
  };

  // A year that has ended, and no replacement set up.
  const gone = await noticeAt('2027-03-01T12:00:00');
  if (!gone.stale) throw new Error('a household stranded in last year is told nothing: ' + JSON.stringify(gone.all));
  for (const want of [/looking at 2026/, /today is in 2027/, /not been set up/, /Set up 2027/]) {
    if (!want.test(gone.stale)) throw new Error('the notice does not say ' + want + ': ' + gone.stale);
  }

  // And it stays quiet while the active year is the one you are living in.
  const now = await noticeAt('2026-09-01T12:00:00');
  if (now.stale) throw new Error('the notice fires on a household whose year is current: ' + now.stale);
});

// ── Features the suite above never visited ──────────────────────────────────
//
// Everything from here down was found by walking the Help page's own list of
// what the app does and asking which of it any test had ever driven. Templates,
// duplicating an entry, the schedule picker, "Ends on", rollover, resetting an
// occurrence, the PDF button, "Set targets to what's planned", receipts and renaming
// a category: ten features, no coverage between them. One of them was broken.

const openAddEntry = async (page) => {
  await page.getByRole('button', { name: '+ Add Entry' }).first().click();
  await page.locator('#ef-desc').waitFor(V);
};
const settled = async (page, ms = 1500) => {
  await page.waitForTimeout(ms);
  const nudge = page.getByRole('button', { name: 'Remind me later' });
  if (await nudge.count() > 0) await nudge.first().click().catch(() => {});
  await page.waitForTimeout(250);
};

await test('templates: one saved from the entry form is offered on the next entry', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/flow/entries', { waitUntil: 'load' });
  await settled(page);
  await openAddEntry(page);
  await page.locator('#ef-desc').fill('Template Source');
  await page.locator('#ef-amount').fill('42.50');
  await pickCategory(page, 'Utilities');
  await page.getByRole('button', { name: /Save as template/ }).click();
  await page.waitForTimeout(500);
  await page.getByRole('button', { name: 'Save Entry' }).click();
  await page.waitForTimeout(800);
  await openAddEntry(page);
  const picker = page.locator('.modal-card').getByText(/Templates/).first();
  if (await picker.count() === 0) throw new Error('no Templates picker after saving one');
  await picker.click();
  await page.waitForTimeout(500);
  const shown = await page.locator('.modal-card').innerText();
  if (!/Template Source/.test(shown)) throw new Error('the saved template is not listed');
  await ctx.close();
});

await test('templates: applying one fills the form with its values', async () => {
  const tpl = (t) => t.replace('templates: [],', 'templates: ' + JSON.stringify([
    { desc: 'Quarterly water', type: 'expense', amount: 9800, category: 'Utilities',
      repeats: true, recurUnit: 'month', recurEvery: 3 },
  ]) + ',');
  const { ctx, page } = await ctxPage({ stub: tpl });
  await page.goto(BASE + '#/flow/entries', { waitUntil: 'load' });
  await settled(page);
  await openAddEntry(page);
  await page.locator('.modal-card').getByText(/Templates/).first().click();
  await page.waitForTimeout(400);
  await page.locator('.modal-card').getByText('Quarterly water').first().click();
  await page.waitForTimeout(600);
  const desc = await page.locator('#ef-desc').inputValue();
  const amt = await page.locator('#ef-amount').inputValue();
  const cat = await page.locator('#ef-category').inputValue();
  if (desc !== 'Quarterly water') throw new Error('description not applied: "' + desc + '"');
  // Stored in cents, entered and shown in dollars.
  if (Number(String(amt).replace(/[^\d.]/g, '')) !== 98) throw new Error('amount not applied as dollars: "' + amt + '"');
  if (cat !== 'Utilities') throw new Error('category not applied: "' + cat + '"');
  await ctx.close();
});

// Review §2.5: a sum in the amount field is worked out, shown under the field,
// and saved as its answer — never as the first number in it.
await test('entry form: an amount typed as a sum saves as its total', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/flow/entries', { waitUntil: 'load' });
  await settled(page);
  await openAddEntry(page);
  await page.locator('#ef-desc').fill('Sum Test Groceries');
  await page.locator('#ef-amount').fill('120+45.50');
  const calc = await page.locator('#ef-amount-calc').innerText();
  if (!/165\.50/.test(calc)) throw new Error('the worked-out figure reads "' + calc + '"');
  await pickCategory(page, 'Food');
  await page.locator('#ef-desc').click();
  const after = await page.locator('#ef-amount').inputValue();
  if (after !== '165.50') throw new Error('on leaving the field it holds "' + after + '"');
  await page.locator('#ef-amount').fill('12+');
  await page.getByRole('button', { name: 'Save Entry' }).click();
  await page.waitForTimeout(300);
  { const mt = await page.locator('.modal-card').innerText(); if (!/sum doesn/.test(mt)) throw new Error('a broken sum was not refused: ' + mt.replace(/\s+/g, ' ').slice(0, 400)); }
  await page.locator('#ef-amount').fill('3*12.50');
  await page.getByRole('button', { name: 'Save Entry' }).click();
  await page.waitForTimeout(800);
  const row = page.locator('.entries-tr, .budget-card-row', { hasText: 'Sum Test Groceries' }).first();
  const t = await row.innerText();
  if (!/37\.50/.test(t)) throw new Error('the saved row reads ' + t.replace(/\s+/g, ' '));
  await ctx.close();
});

// Review §3: finding an entry opens it. From the ⌘K palette the entry's
// editor opens; on Entries, Enter in a search with one match does the same.
await test('search: an entry found from the palette opens in its editor', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  await settled(page);
  await page.keyboard.press('Control+k');
  const pal = page.getByRole('dialog', { name: 'Command palette' });
  await pal.waitFor(V).catch(() => { throw new Error('Control+k opened no palette'); });
  await page.keyboard.type('Internet');
  await pal.getByRole('option', { name: /Internet/ }).first().click();
  await page.locator('#ef-desc').waitFor(V).catch(async () => { throw new Error('no editor; url ' + page.url() + ' ; ' + (await page.locator('main').innerText()).slice(0, 200)); });
  if (await page.locator('#ef-desc').inputValue() !== 'Internet') throw new Error('the editor opened on ' + await page.locator('#ef-desc').inputValue());
  await page.getByRole('button', { name: 'Cancel' }).first().click();
  await page.waitForTimeout(300);
  // Coming back to Entries later does not reopen it.
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  await page.goto(BASE + '#/flow/entries', { waitUntil: 'load' });
  await page.waitForTimeout(800);
  if (await page.locator('#ef-desc').count()) throw new Error('the editor reopened on its own');
  const box = page.locator('#global-search');
  await box.fill('Phone plan');
  await page.waitForTimeout(400);
  await box.press('Enter');
  await page.locator('#ef-desc').waitFor(V).catch(async () => { throw new Error('Enter opened no editor; rows: ' + await page.locator('.entries-tr').count()); });
  if (await page.locator('#ef-desc').inputValue() !== 'Phone plan') throw new Error('Enter opened ' + await page.locator('#ef-desc').inputValue());
  await ctx.close();
});

await test('entries: duplicating one leaves two', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/flow/entries', { waitUntil: 'load' });
  await settled(page);
  const row = page.locator('tr.entries-tr').filter({ hasText: 'Internet' }).first();
  await row.hover();
  await row.locator('.row-menu-btn').click();
  await page.waitForTimeout(400);
  await page.locator('.ctx-menu-item', { hasText: 'Duplicate' }).click();
  await page.waitForTimeout(800);
  const n = await page.locator('tr.entries-tr').filter({ hasText: 'Internet' }).count();
  if (n < 2) throw new Error('duplicate produced ' + n + ' row(s)');
  await ctx.close();
});

// The AI features are off without a key, and a control that is off for a
// reason has to say the reason — otherwise it reads as broken.
await test('entries: describing an entry in words is disabled without a key, and says why', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/flow/entries', { waitUntil: 'load' });
  await settled(page);
  await openAddEntry(page);
  const fill = page.getByRole('button', { name: /Fill in/ });
  if (await fill.count() === 0) throw new Error('no "Fill in" control on the form');
  if (await fill.isEnabled()) throw new Error('it is enabled with no API key configured');
  const why = await fill.getAttribute('title');
  if (!/API key|ai-proxy/i.test(why || '')) throw new Error('disabled, with no reason given: ' + why);
  await ctx.close();
});

// The recurrence *maths* is covered by the in-page self-tests. What was not
// covered is the path a person actually takes to it: the picker on the form.
await test('entries: every schedule the form offers saves and reads back', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/flow/entries', { waitUntil: 'load' });
  await settled(page);
  await openAddEntry(page);
  await page.getByRole('radio', { name: 'Custom…' }).click();
  await page.waitForTimeout(400);
  const units = await page.locator('#ef-recur-unit').evaluate((el) => [...el.options].map((o) => o.value));
  if (units.length < 5) throw new Error('only ' + units.length + ' schedules offered: ' + units.join(','));
  await page.getByRole('button', { name: /Cancel/ }).click();
  await page.waitForTimeout(400);
  const bad = [];
  for (const u of units) {
    await openAddEntry(page);
    await page.locator('#ef-desc').fill('Sched ' + u);
    await page.locator('#ef-amount').fill('10');
    await pickCategory(page, 'Utilities');
    await page.getByRole('radio', { name: 'Custom…' }).click();
    await page.waitForTimeout(300);
    await page.locator('#ef-recur-unit').selectOption(u);
    await page.waitForTimeout(300);
    await page.getByRole('button', { name: 'Save Entry' }).click();
    await page.waitForTimeout(700);
    const stored = await page.evaluate((d) => (JSON.parse(localStorage.getItem('cf_entries') || '[]'))
      .find((e) => e.desc === d), 'Sched ' + u);
    if (!stored) { bad.push(u + ': not saved'); continue; }
    if (stored.recurUnit !== u) bad.push(u + ': stored as ' + stored.recurUnit);
    if (stored.repeats !== true) bad.push(u + ': not marked repeating');
  }
  if (bad.length) throw new Error(bad.join('; '));
  await ctx.close();
});

await test('entries: an entry with an end date stops after it', async () => {
  const ends = (t) => t.replace('const payload = {', `entries.push({ id: 9910, desc: 'Ends In June',
    type: 'expense', amount: 5000, category: 'Utilities', repeats: true, recurUnit: 'month',
    recurEvery: 1, startDate: '${FIXTURE_YEAR}-01-20', recurEnd: '${FIXTURE_YEAR}-06-20', notes: '' });
    const payload = {`);
  const { ctx, page } = await ctxPage({ stub: ends });
  await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
  await settled(page);
  await pickMonth(page, 'Jun');
  await page.waitForTimeout(700);
  if (!/Ends In June/.test(await page.locator('main').innerText())) throw new Error('missing from the month it ends in');
  await pickMonth(page, 'Jul');
  await page.waitForTimeout(700);
  if (/Ends In June/.test(await page.locator('main').innerText())) throw new Error('still listed after its end date');
  await ctx.close();
});

await test('envelopes: a category can be set to carry its unspent budget forward', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/envelopes', { waitUntil: 'load' });
  await settled(page);
  await page.getByRole('button', { name: 'Edit Utilities budget target' }).click();
  await page.waitForTimeout(400);
  await page.locator('.ctx-menu-item', { hasText: /Edit target/i }).first().click();
  await page.waitForTimeout(600);
  const ro = page.locator('.rollover-label input');
  if (await ro.count() === 0) throw new Error('the target dialog offers no rollover checkbox');
  await ro.check();
  await page.locator('.modal-overlay').getByRole('button', { name: /^Save Target$/ }).click();
  await page.waitForTimeout(800);
  const flags = await page.evaluate(() => (JSON.parse(localStorage.getItem('cf_budgtargets') || '{}'))._rollover || null);
  if (!flags || !flags.Utilities) throw new Error('rollover was not recorded: ' + JSON.stringify(flags));
  await ctx.close();
});

await test('budget: an edited occurrence can be reset to what the schedule says', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
  await settled(page);
  await page.locator('tr.budget-event-tr').filter({ hasText: 'Rent' }).first().click();
  await page.locator('.modal-card').waitFor(V);
  await page.locator('.modal-card input').filter({ hasNot: page.locator('[type=checkbox]') }).nth(1).fill('1999');
  await page.locator('.modal-card').getByRole('button', { name: /^Save$/ }).last().click();
  await page.waitForTimeout(800);
  if (!/1,999/.test(await page.locator('main').innerText())) throw new Error('the occurrence edit did not take');
  await page.locator('tr.budget-event-tr').filter({ hasText: 'Rent' }).first().click();
  await page.locator('.modal-card').waitFor(V);
  await page.locator('.modal-card').getByRole('button', { name: /Reset/i }).first().click();
  await page.waitForTimeout(900);
  const after = await page.locator('main').innerText();
  if (/1,999/.test(after)) throw new Error('reset left the edited amount in place');
  if (!/1,650/.test(after)) throw new Error('reset did not restore the scheduled amount');
  await ctx.close();
});

// There is nothing to catch downstream of window.print() in a headless
// browser, so the assertion is that the button reaches it at all. What the
// printed page looks like is the print-stylesheet test further up.
await test('flow: the PDF button hands the page to the browser to print', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
  await settled(page);
  await page.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
  await page.getByRole('button', { name: 'PDF', exact: true }).first().click();
  await page.waitForTimeout(700);
  if (!await page.evaluate(() => window.__printed)) throw new Error('the PDF button did not call window.print()');
  await ctx.close();
});

await test('settings: "Set targets to what\'s planned" rewrites the targets and leaves the entries', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/you/reset', { waitUntil: 'load' });
  await settled(page);
  const before = await page.evaluate(() => JSON.parse(localStorage.getItem('cf_budgtargets') || '{}'));
  await page.getByRole('button', { name: /Set targets to what's planned/i }).click();
  await page.waitForTimeout(500);
  const confirm = page.getByRole('button', { name: /^Set targets$|^Reset|^Confirm|^Yes/i }).last();
  if (await confirm.count() > 0) await confirm.click().catch(() => {});
  await page.waitForTimeout(1000);
  const after = await page.evaluate(() => JSON.parse(localStorage.getItem('cf_budgtargets') || '{}'));
  if (JSON.stringify(before) === JSON.stringify(after)) throw new Error('the targets are unchanged');
  if (await page.evaluate(() => (JSON.parse(localStorage.getItem('cf_entries') || '[]')).length) === 0) {
    throw new Error('it also removed the entries');
  }
  await ctx.close();
});

await test('receipts: one attached to an occurrence is flagged in the ledger and opens', async () => {
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const withReceipt = (t) => t.replace('overridesByYr: {},',
    `overridesByYr: { ${FIXTURE_YEAR}: { '4-${FIXTURE_YEAR}-8-1': { amount: 165000, attachment: '${PNG}' } } },`);
  const { ctx, page } = await ctxPage({ stub: withReceipt });
  // The ledger opens on the current month, so pin "today" into the receipt's
  // month. Read from the real clock, this passed from September and failed
  // every other month of the year.
  await page.clock.setFixedTime(new Date(`${FIXTURE_YEAR}-09-10T12:00:00`));
  await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
  await settled(page);
  if (await page.locator('.attach-indicator').count() === 0) throw new Error('a receipt is not indicated in the ledger');
  await page.locator('tr.budget-event-tr').filter({ hasText: 'Rent' }).first().click();
  await page.locator('.modal-card').waitFor(V);
  const img = page.locator('.modal-card img');
  if (await img.count() === 0) throw new Error('the occurrence editor shows no receipt thumbnail');
  await img.first().click();
  await page.waitForTimeout(600);
  if (await page.locator('.receipt-lightbox, .modal-overlay img').count() === 0) throw new Error('the receipt does not open');
  await ctx.close();
});

// A category's name is the key its data is filed under, not a label beside it.
// Renaming used to move the list and leave everything else behind: the entries
// kept the old category, Budget vs Actual grew a row for a category the list no
// longer had, and the target you had set was stranded under the old name.
await test('settings: renaming a category takes its entries and targets with it', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/you/categories', { waitUntil: 'load' });
  await settled(page);
  await page.locator('.cat-row', { hasText: 'Utilities' }).first().click();
  await page.waitForTimeout(500);
  // Not `input[type=text]`: the attribute is absent and text is the default.
  const field = page.locator('main input.settings-input').locator('visible=true').first();
  await field.fill('Hydro & Gas');
  // A rename commits on Enter or Save, never on blur.
  await page.locator('main').getByRole('button', { name: 'Save', exact: true }).first().click();
  await page.waitForTimeout(1000);

  const st = await page.evaluate(() => ({
    cats: JSON.parse(localStorage.getItem('cf_categories') || '[]'),
    old: (JSON.parse(localStorage.getItem('cf_entries') || '[]')).filter((e) => e.category === 'Utilities').length,
    moved: (JSON.parse(localStorage.getItem('cf_entries') || '[]')).filter((e) => e.category === 'Hydro & Gas').length,
    targets: JSON.parse(localStorage.getItem('cf_budgtargets') || '{}'),
  }));
  if (!st.cats.includes('Hydro & Gas')) throw new Error('the category list did not take the new name');
  if (st.old) throw new Error(st.old + ' entries still point at the old name');
  if (!st.moved) throw new Error('no entry moved to the new name');
  const months = Object.keys(st.targets).filter((k) => /^\d{4}:\d+$/.test(k));
  if (months.some((k) => 'Utilities' in (st.targets[k] || {}))) throw new Error('a budget target is stranded under the old name');
  if (!months.some((k) => 'Hydro & Gas' in (st.targets[k] || {}))) throw new Error('no budget target moved to the new name');

  // Budget vs Actual groups by the entry's category, so a stranded entry shows
  // up there as a category the list does not have.
  await page.goto(BASE + '#/envelopes', { waitUntil: 'load' });
  await page.waitForTimeout(1200);
  const bva = await page.locator('main').innerText();
  if (/Utilities/.test(bva)) throw new Error('Budget vs Actual still lists the old category');
  if (!/Hydro & Gas/.test(bva)) throw new Error('Budget vs Actual does not list the new one');

  // And because it now moves the entries, it is worth being able to take back.
  await page.goto(BASE + '#/you/categories', { waitUntil: 'load' });
  await page.waitForTimeout(1000);
  const undo = page.getByRole('button', { name: /Undo/i }).first();
  if (await undo.count() === 0) throw new Error('a rename that moves entries offers no undo');
  await ctx.close();
});

// Ctrl/⌘+Z is the undo toast's button under a keyboard. Its comment said it
// never fired under an open dialog, but the guard sat below it, so pressing it
// with a form open reverted the last action behind the form.
await test('undo: Ctrl+Z does nothing under an open dialog, and undoes once it is closed', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/you/categories', { waitUntil: 'load' });
  await settled(page);
  const cats = () => page.evaluate(() => JSON.parse(localStorage.getItem('cf_categories') || '[]'));
  await page.locator('.cat-row', { hasText: 'Subscriptions' }).first().click();
  await page.waitForTimeout(400);
  await page.locator('main').getByRole('button', { name: 'Remove', exact: true }).first().click();
  await page.waitForTimeout(400);
  if ((await cats()).includes('Subscriptions')) throw new Error('setup: the category was not removed');
  // Open the entry form (the "n" shortcut) and press Ctrl+Z on the dialog.
  await page.locator('body').click({ position: { x: 5, y: 5 } }).catch(() => {});
  await page.keyboard.press('n');
  await page.locator('.modal-overlay').first().waitFor(V);
  await page.locator('.modal-overlay button').first().focus();
  await page.keyboard.press('ControlOrMeta+z');
  await page.waitForTimeout(300);
  if ((await cats()).includes('Subscriptions')) throw new Error('Ctrl+Z undid the removal behind the open dialog');
  await page.keyboard.press('Escape');
  await page.locator('.modal-overlay').first().waitFor({ state: 'detached', timeout: 4000 });
  await page.keyboard.press('ControlOrMeta+z');
  await page.waitForTimeout(300);
  if (!(await cats()).includes('Subscriptions')) throw new Error('Ctrl+Z did not undo once the dialog was closed');
  await ctx.close();
});

// Adding a category refuses a name already in the list. Renaming to one did
// not — which left two rows with the same name, and once a rename carries the
// targets with it would have written one category's target over the other's.
await test('settings: a category cannot be renamed onto a name already in the list', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/you/categories', { waitUntil: 'load' });
  await settled(page);
  const targetOf = (cat) => page.evaluate((c) => {
    const t = JSON.parse(localStorage.getItem('cf_budgtargets') || '{}');
    const month = Object.keys(t).find((k) => /^\d{4}:\d+$/.test(k) && c in (t[k] || {}));
    return month ? t[month][c] : null;
  }, cat);
  const housingBefore = await targetOf('Housing');
  if (!housingBefore) throw new Error('the fixture has no Housing target to protect');

  await page.locator('.cat-row', { hasText: 'Utilities' }).first().click();
  await page.waitForTimeout(500);
  await page.locator('main input.settings-input').locator('visible=true').first().fill('Housing');
  await page.locator('main').getByRole('button', { name: 'Save', exact: true }).first().click();
  await page.waitForTimeout(900);

  if (!/already exists/.test(await page.locator('main').innerText())) {
    throw new Error('renaming onto an existing name was accepted without a word');
  }
  if (await targetOf('Housing') !== housingBefore) throw new Error("Housing's target was overwritten");
  if (!await targetOf('Utilities')) throw new Error("Utilities' target was moved despite the refusal");
  await ctx.close();
});

// ── Edge cases and the shapes of bad input ──────────────────────────────────

const countEntries = (page) => page.evaluate(() => (JSON.parse(localStorage.getItem('cf_entries') || '[]')).length);

await test('entry form: an empty save is refused, and the form says which field', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/flow/entries', { waitUntil: 'load' });
  await settled(page);
  const before = await countEntries(page);
  await openAddEntry(page);
  await page.getByRole('button', { name: 'Save Entry' }).click();
  await page.waitForTimeout(600);
  if (await countEntries(page) !== before) throw new Error('an empty entry was saved');
  if (await page.locator('#ef-desc').count() === 0) throw new Error('the form closed on an invalid save');
  if (await page.locator('.field-error-text').count() === 0) throw new Error('nothing says which field is wrong');
  await ctx.close();
});

// An amount is a magnitude here; which way it moves the balance is the *type*.
// A negative one would be an expense that pays you.
await test('entry form: a negative or zero amount is refused', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/flow/entries', { waitUntil: 'load' });
  await settled(page);
  const before = await countEntries(page);
  for (const amount of ['-50', '0']) {
    await openAddEntry(page);
    await page.locator('#ef-desc').fill('Bad amount ' + amount);
    await page.locator('#ef-amount').fill(amount);
    await pickCategory(page, 'Housing');
    await page.getByRole('button', { name: 'Save Entry' }).click();
    await page.waitForTimeout(700);
    if (await countEntries(page) !== before) throw new Error('an amount of ' + amount + ' was accepted');
    await page.getByRole('button', { name: /Cancel/ }).click();
    await page.waitForTimeout(300);
  }
  await ctx.close();
});

await test('entries: a description far longer than its column does not push the page sideways', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/flow/entries', { waitUntil: 'load' });
  await settled(page);
  await openAddEntry(page);
  await page.locator('#ef-desc').fill('X'.repeat(300));
  await page.locator('#ef-amount').fill('12');
  await pickCategory(page, 'Housing');
  await page.getByRole('button', { name: 'Save Entry' }).click();
  await page.waitForTimeout(900);
  for (const route of ['#/flow/entries', '#/flow/list', '#/today']) {
    await page.goto(BASE + route, { waitUntil: 'load' });
    await page.waitForTimeout(1200);
    const slop = await page.evaluate(() => {
      const sc = document.querySelector('.app-scroll');
      return sc ? sc.scrollWidth - sc.clientWidth : 0;
    });
    if (slop > 1) throw new Error(route + ' scrolls sideways by ' + slop + 'px on a 300-character description');
  }
  await ctx.close();
});

// A transfer into the account it is leaving is not a transfer. The destination
// list is built without the source in it, so the state is unreachable rather
// than merely rejected — which is the better way to make it impossible.
await test('transfers: the destination list never offers the account the money is leaving', async () => {
  const accts = (t) => t.replace('goals: [],', 'goals: [], accounts: ' + JSON.stringify([
    { id: 'acct-main', name: 'Chequing', kind: 'chequing' },
    { id: 'acct-sav', name: 'Savings', kind: 'savings', opening: 500000 },
  ]) + ',');
  const { ctx, page } = await ctxPage({ stub: accts });
  await page.goto(BASE + '#/flow/entries', { waitUntil: 'load' });
  await settled(page);
  await openAddEntry(page);
  await page.getByRole('radio', { name: 'Transfer', exact: true }).click();
  await page.waitForTimeout(500);
  for (const from of ['acct-main', 'acct-sav']) {
    await page.locator('#ef-account').selectOption(from);
    await page.waitForTimeout(400);
    const to = await page.locator('#ef-to-account').evaluate((el) => [...el.options].map((o) => o.value));
    if (to.includes(from)) throw new Error('with ' + from + ' as the source it is still offered as the destination');
    if (to.length < 2) throw new Error('no destination offered at all for ' + from);
  }
  await ctx.close();
});

// Two features the Help page names that nothing had ever driven, found by
// re-running the coverage sweep the README describes: every term the Help page
// defines, minus every term the suites mention.
//
// Yearly recurrence is the one that matters. Every balance in the app comes out
// of expandEntries, and "year" is a branch of it with its own arithmetic —
// (year - startYear) % every, and a day clamped to the month's length — that no
// test has ever executed. A bug here does not look like a bug: an annual
// insurance premium silently becoming twelve monthly ones is a plausible-looking
// ledger that is wrong by a factor of twelve.
await test('entries: a yearly entry happens once a year, on its own date', async () => {
  const Y = FIXTURE_YEAR;
  const yearly = [
    // Every year, on a day that exists in every month — the plain case.
    { id: 9501, desc: 'QA annual premium', type: 'expense', amount: 84000, category: 'Insurance',
      repeats: true, recurUnit: 'year', recurEvery: 1, startDate: `${Y}-03-15`, notes: '' },
    // Every second year, starting the year before the fixture's: it falls in
    // this one, and its twin below does not.
    { id: 9502, desc: 'QA biennial', type: 'expense', amount: 12000, category: 'Personal',
      repeats: true, recurUnit: 'year', recurEvery: 2, startDate: `${Y - 2}-06-10`, notes: '' },
    { id: 9503, desc: 'QA offbeat biennial', type: 'expense', amount: 12000, category: 'Personal',
      repeats: true, recurUnit: 'year', recurEvery: 2, startDate: `${Y - 1}-06-10`, notes: '' },
    // 29 February in a non-leap year has to clamp rather than skip or spill
    // into March.
    { id: 9504, desc: 'QA leap day', type: 'expense', amount: 5000, category: 'Personal',
      repeats: true, recurUnit: 'year', recurEvery: 1, startDate: '2024-02-29', notes: '' }
  ];
  const { ctx, page } = await ctxPage({
    stub: (t) => t.replace('const payload = {', `entries.length = 0; entries.push(...${JSON.stringify(yearly)}); const payload = {`)
  });
  await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
  await settled(page);

  // Walk the year by its month pills, not the Next arrow: the arrow disables
  // at December, so stepping forward from whatever month today happens to be
  // never reaches the earlier half of the year.
  const MONS = Object.keys(MONTH_LONG);
  const seen = {};
  for (let i = 0; i < 12; i++) {
    // pickMonth waits for the header to name the month rather than guessing
    // at a timeout: a fixed wait raced the re-render and silently read the
    // previous month's rows, which made every assertion below vacuous — the
    // test passed just as happily with the recurrence gate torn out.
    await pickMonth(page, MONS[i]);
    const rows = await page.locator('.budget-event-tr, .budget-card-row').allInnerTexts();
    ['QA annual premium', 'QA biennial', 'QA offbeat biennial', 'QA leap day'].forEach((d) => {
      if (rows.some((r) => r.includes(d))) (seen[d] = seen[d] || []).push(i);
    });
  }
  const perMonth = seen;

  // Once, in March, on the 15th.
  const premier = perMonth['QA annual premium'] || [];
  if (premier.length !== 1) throw new Error(`a yearly entry occurred ${premier.length} times in ${Y}, in month indexes ${premier.join(',') || '(none)'}`);
  if (premier[0] !== 2) throw new Error(`the yearly entry landed in month index ${premier[0]}, not March`);
  // every: 2 counted from the start year — two years back lands on this one,
  // one year back does not.
  const bi = (perMonth['QA biennial'] || []).length;
  const off = (perMonth['QA offbeat biennial'] || []).length;
  if (bi !== 1) throw new Error(`an every-2-years entry started in ${Y - 2} occurred ${bi} times in ${Y}`);
  if (off !== 0) throw new Error(`an every-2-years entry started in ${Y - 1} occurred ${off} times in ${Y}, which is an off year for it`);
  // 29 February clamps into February rather than skipping the year or spilling
  // into March.
  const leap = perMonth['QA leap day'] || [];
  if (leap.length !== 1 || leap[0] !== 1) throw new Error(`a 29 February entry landed in month indexes ${leap.join(',') || '(none)'} of ${Y}`);
  await ctx.close();
});

// The other half of the search feature. Help: "On Entries and on Plan it
// filters the list you are looking at. Anywhere else it jumps to the Budget
// month that matches." Three tests drive the filtering half, all of them on
// Entries; nothing had ever driven the jump.
await test('search: from the Budget grid it jumps to the month that matches', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
  await settled(page);
  const monthLabel = async () => (await page.locator('.month-pill.is-active, .month-pill[aria-current="true"]').first().innerText().catch(() => '')) ||
    (await page.locator('[aria-label="Next month"]').first().evaluate((el) => {
      const row = el.closest('div');
      return row ? row.innerText.replace(/\s+/g, ' ').trim().slice(0, 40) : '';
    }).catch(() => ''));
  const before = await monthLabel();
  // The fixture's summer holiday is a one-off in July — a month the grid does
  // not open on, so a jump is the only way to be looking at it.
  await page.locator('#global-search').fill('Summer vacation');
  await page.waitForTimeout(900);
  const rows = await page.locator('.budget-event-tr, .budget-card-row').allInnerTexts();
  if (!rows.some((r) => r.includes('Summer vacation'))) {
    throw new Error('searching from the Budget grid did not land on the month holding the match; still showing ' + (await monthLabel() || before));
  }
  await page.locator('#global-search').fill('');
  await ctx.close();
});

await test('search: the amount operators narrow the list', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/flow/entries', { waitUntil: 'load' });
  await settled(page);
  const all = await page.locator('tr.entries-tr').count();
  await page.locator('#global-search').fill('>1000');
  await page.waitForTimeout(700);
  const big = await page.locator('tr.entries-tr').count();
  if (big === 0) throw new Error('">1000" matched nothing');
  if (big >= all) throw new Error('">1000" did not narrow ' + all + ' rows');
  if (/\$80\.00/.test(await page.locator('main').innerText())) throw new Error('">1000" still shows an $80 row');
  await page.locator('#global-search').fill('');
  await ctx.close();
});

await test('years: a household can start its year in the red', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/you/years', { waitUntil: 'load' });
  await settled(page);
  const input = page.locator('main input').locator('visible=true').first();
  await input.fill('-2500');
  await input.blur();
  await page.waitForTimeout(900);
  const stored = await page.evaluate(() => (JSON.parse(localStorage.getItem('cf_years') || '[]'))[0]);
  if (!stored) throw new Error('no year config stored');
  if (!(stored.openingBalance < 0)) throw new Error('a negative opening balance was not kept: ' + stored.openingBalance);
  await ctx.close();
});

// A bank's export is not always clean. A row the parser cannot read must be
// shown as unread rather than dropped quietly or guessed at.
await test('CSV import: an unreadable row is reported and left out, and the rest import', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/flow/entries', { waitUntil: 'load' });
  await settled(page);
  await page.getByRole('button', { name: /Import CSV/i }).click();
  await page.waitForTimeout(600);
  await page.locator('input[type=file]').first().setInputFiles({
    name: 'bad.csv', mimeType: 'text/csv',
    buffer: Buffer.from('Date,Description,Amount\nnot-a-date,Broken Row,abc\n2026-07-10,Good Row,25.00\n'),
  });
  await page.waitForTimeout(1000);
  const sels = page.locator('.modal-card select');
  await sels.nth(0).selectOption('Date');
  await sels.nth(1).selectOption('Description');
  await sels.nth(2).selectOption('Amount');
  await page.waitForTimeout(400);
  await page.getByRole('button', { name: /Preview/ }).click();
  await page.waitForTimeout(1200);
  const preview = (await page.locator('.modal-card').innerText()).replace(/\s+/g, ' ');
  if (!/1 of 2 rows/.test(preview)) throw new Error('the count does not say one of two rows: ' + preview.slice(0, 160));
  if (!/Couldn't parse this row/.test(preview)) throw new Error('the unreadable row is not called out');
  await page.getByRole('button', { name: /Import 1 entry/ }).click();
  await page.waitForTimeout(1200);
  const got = await page.evaluate(() => (JSON.parse(localStorage.getItem('cf_entries') || '[]'))
    .filter((e) => /Row$/.test(e.desc)).map((e) => e.desc + '=' + e.amount));
  if (got.length !== 1 || got[0] !== 'Good Row=2500') throw new Error('imported: ' + JSON.stringify(got));
  await ctx.close();
});

// Reconciliation: statement rows that match scheduled bills are proof those
// bills went out. The import offers to tick them paid instead of adding them
// again, and a row that matches nothing imports as before.
await test('CSV import: rows matching scheduled bills mark those bills paid', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/flow/entries', { waitUntil: 'load' });
  await settled(page);
  const Y = await page.evaluate(() => JSON.parse(localStorage.getItem('cf_years') || '[]')[0].year);
  await page.getByRole('button', { name: /Import CSV/i }).click();
  await page.waitForTimeout(600);
  await page.locator('input[type=file]').first().setInputFiles({
    name: 'march.csv', mimeType: 'text/csv',
    // Rent is due Mar 1 and posts Mar 2; Internet is due Mar 8 and posts Mar 9.
    buffer: Buffer.from(`Date,Description,Amount\n${Y}-03-02,RENT PMT,-1650.00\n${Y}-03-09,ISP CO,-95.00\n${Y}-03-10,Recon Coffee,-4.50\n`),
  });
  await page.waitForTimeout(1000);
  const sels = page.locator('.modal-card select');
  await sels.nth(0).selectOption('Date');
  await sels.nth(1).selectOption('Description');
  await sels.nth(2).selectOption('Amount');
  await page.waitForTimeout(400);
  await page.getByRole('button', { name: /Preview/ }).click();
  await page.waitForTimeout(1200);
  const box = (await page.locator('.csvimport-reconcile').innerText()).replace(/\s+/g, ' ');
  if (!/Mark 2 scheduled bills paid/.test(box) || !/Rent/.test(box) || !/Internet/.test(box)) throw new Error('reconcile box: ' + box);
  await page.getByRole('button', { name: /Import 1 entry · mark 2 paid/ }).click();
  await page.waitForTimeout(1200);
  const state = await page.evaluate((y) => {
    const entries = JSON.parse(localStorage.getItem('cf_entries') || '[]');
    const done = JSON.parse(localStorage.getItem('cf_completed') || '{}');
    const id = (d) => (entries.find((e) => e.desc === d) || {}).id;
    return {
      rent: !!done[`${id('Rent')}-${y}-2-1`], internet: !!done[`${id('Internet')}-${y}-2-8`],
      added: entries.filter((e) => /RENT PMT|ISP CO|Recon Coffee/.test(e.desc)).map((e) => e.desc),
    };
  }, Y);
  if (!state.rent || !state.internet) throw new Error('bills not marked paid: ' + JSON.stringify(state));
  if (JSON.stringify(state.added) !== '["Recon Coffee"]') throw new Error('imported ' + JSON.stringify(state.added));
  await ctx.close();
});

// Review §4.5: an OFX or QFX statement needs no column mapping — its dates
// (YYYYMMDD) and signed amounts are unambiguous — and goes through the same
// preview as a CSV.
await test('import: an OFX statement imports without mapping columns', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/flow/entries', { waitUntil: 'load' });
  await settled(page);
  await page.getByRole('button', { name: /Import CSV/i }).click();
  await page.waitForTimeout(600);
  const ofx = ['OFXHEADER:100', 'DATA:OFXSGML', 'VERSION:102', '', '<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>CAD<BANKTRANLIST>',
    '<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260302<TRNAMT>-18.40<FITID>F1<NAME>OFX Bakery</STMTTRN>',
    '<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20260305<TRNAMT>60.00<FITID>F2<NAME>OFX Refund</STMTTRN>',
    '</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>'].join('\r\n');
  await page.locator('input[type=file]').first().setInputFiles({ name: 'statement.qfx', mimeType: 'application/x-ofx', buffer: Buffer.from(ofx) });
  await page.waitForTimeout(800);
  const mapStep = (await page.locator('.modal-card').innerText()).replace(/\s+/g, ' ');
  if (!/2 transactions in CAD/.test(mapStep)) throw new Error('the OFX file is not described: ' + mapStep.slice(0, 200));
  if (/Date column/.test(mapStep)) throw new Error('an OFX file still asks for columns');
  await page.getByRole('button', { name: /Preview/ }).click();
  await page.waitForTimeout(1000);
  await page.getByRole('button', { name: /Import 2 entries/ }).click();
  await page.waitForTimeout(1000);
  const got = await page.evaluate(() => (JSON.parse(localStorage.getItem('cf_entries') || '[]'))
    .filter((e) => /^OFX /.test(e.desc)).map((e) => `${e.desc}|${e.type}|${e.amount}|${e.startDate}`).sort());
  const want = ['OFX Bakery|expense|1840|2026-03-02', 'OFX Refund|income|6000|2026-03-05'];
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error('imported ' + JSON.stringify(got));
  await ctx.close();
});

// Review §4.3: the subscriptions audit on Reports.
await test('reports: the subscriptions audit lists repeating charges with a yearly cost', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/reports', { waitUntil: 'load' });
  await settled(page);
  const card = page.locator('.subs-card');
  await card.scrollIntoViewIfNeeded();
  const text = (await card.innerText()).replace(/\s+/g, ' ');
  if (!/Streaming bundle/.test(text) || !/Gym membership/.test(text)) throw new Error('subscriptions missing: ' + text.slice(0, 300));
  if (/Rent|Groceries/.test(text)) throw new Error('rent or groceries counted as a subscription: ' + text.slice(0, 300));
  if (!/\$540\.00 a year/.test(text)) throw new Error('the $45 monthly bundle is not $540.00 a year: ' + text.slice(0, 300));
  await card.getByRole('button', { name: 'Edit Streaming bundle' }).click();
  await page.waitForTimeout(800);
  const form = page.getByRole('dialog').filter({ hasText: /Edit/ }).first();
  if (!(await form.count())) throw new Error('Edit did not open the entry');
  const desc = await page.locator('input[value="Streaming bundle"]').count();
  if (!desc) throw new Error('the editor is not on Streaming bundle');
  await ctx.close();
});

// Review §4.4: bills as a calendar file.
await test('settings: bills download as a valid calendar file', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/you/notifications', { waitUntil: 'load' });
  await settled(page);
  const [dl] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /Download calendar/ }).click(),
  ]);
  if (dl.suggestedFilename() !== 'cashflow-bills.ics') throw new Error('file named ' + dl.suggestedFilename());
  const path = await dl.path();
  const { readFileSync } = await import('fs');
  const text = readFileSync(path, 'utf8');
  if (!text.startsWith('BEGIN:VCALENDAR\r\n') || !text.includes('END:VCALENDAR')) throw new Error('not a calendar: ' + text.slice(0, 120));
  const events = (text.match(/BEGIN:VEVENT/g) || []).length;
  if (events < 10) throw new Error('only ' + events + ' events for a year of bills');
  if (!/SUMMARY:Rent/.test(text)) throw new Error('rent is not in the calendar');
  if (/SUMMARY:Salary/.test(text)) throw new Error('income is in the calendar without being asked for');
  // A year of bills from 3 September runs into the next year, which isn't set up.
  if (!/DTSTART;VALUE=DATE:2027/.test(text)) throw new Error('the calendar stops at Dec 31');
  await ctx.close();
});

// Review §4.12: Activity links an entry line to its entry and restores the
// version from before a change.
await test('activity: a deleted entry is restored from its log line', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/flow/entries', { waitUntil: 'load' });
  await settled(page);
  await page.getByPlaceholder(/search/i).first().fill('Tax refund');
  await page.waitForTimeout(500);
  await page.locator('.entries-table tbody tr', { hasText: 'Tax refund' }).first().locator('.row-menu-btn').click();
  await page.waitForTimeout(300);
  await page.getByText('Delete entry', { exact: false }).first().click();
  await page.waitForTimeout(300);
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.waitForTimeout(800);
  const has = () => page.evaluate(() => JSON.parse(localStorage.getItem('cf_entries') || '[]').filter((e) => e.desc === 'Tax refund').length);
  if (await has()) throw new Error('the entry was not deleted');
  await page.evaluate(() => { location.hash = '#/you/activity'; });
  await page.waitForTimeout(900);
  const row = page.locator('.activity-row', { hasText: 'Deleted Tax refund' }).first();
  await row.getByRole('button', { name: /^Restore/ }).click();
  await page.waitForTimeout(800);
  if ((await has()) !== 1) throw new Error('Restore did not put the entry back');
  // Now the entry exists again, the same line offers Open rather than Restore.
  const again = page.locator('.activity-row', { hasText: 'Deleted Tax refund' }).first();
  if (await again.getByRole('button', { name: /^Restore/ }).count()) throw new Error('Restore is still offered for an entry that is back');
  await again.getByRole('button', { name: 'Open Tax refund' }).click();
  await page.waitForTimeout(800);
  if (!(await page.locator('input[value="Tax refund"]').count())) throw new Error('Open did not open the entry');
  await ctx.close();
});

// Review §4.7: Goals v2 — milestones on the bar, and last month's surplus
// moved into goals (behind-schedule goals first), recorded as entries.
await test('tax: room counts the budget, warns when over, and the summary adds up tagged categories', async () => {
  const withTax = (x) => x.replace('goals: [],', 'goals: [], taxRooms: ' + JSON.stringify([
    { id: 'tr1', owner: 'Dev', kind: 'rrsp', year: FIXTURE_YEAR, room: 600000, contributed: 0, category: 'Savings / RRSP', note: '' },
  ]) + ', categoryTaxTags: ' + JSON.stringify({ 'Farm / Animals': 'business' }) + ',');
  const { ctx, page } = await ctxPage({ stub: withTax });
  await page.goto(BASE + '#/plan/tax', { waitUntil: 'load' });
  await settled(page);
  const main = page.locator('main');
  // $400 a month into Savings / RRSP, twelve times, against $6,000 of room.
  let text = (await main.innerText()).replace(/\s+/g, ' ');
  if (!/\$4,800\.00 of \$6,000\.00/.test(text)) throw new Error('the RRSP does not count the budget: ' + text.slice(0, 300));
  if (!/\$1,200\.00 left/.test(text)) throw new Error('no room left shown');
  // The summary: Farm / Animals is tagged business, and the vet bill is in it.
  if (!/Business expenses/.test(text) || !/\$240\.00/.test(text)) throw new Error('the summary is missing the tagged category');
  // Tag Savings / RRSP too, and it joins the summary.
  const tagsToggle = page.getByRole('button', { name: /Tax tags on categories/ });
  if ((await tagsToggle.getAttribute('aria-expanded')) !== 'true') await tagsToggle.click();
  await page.getByLabel('Tax tag for Savings / RRSP').selectOption('rrsp');
  await page.waitForTimeout(400);
  text = (await main.innerText()).replace(/\s+/g, ' ');
  if (!/RRSP contributions Line 20800/.test(text) || !/\$5,040\.00/.test(text)) throw new Error('tagging did not add to the summary: ' + text.slice(text.indexOf('TAX SUMMARY'), text.indexOf('TAX SUMMARY') + 400));
  const tags = await page.evaluate(() => JSON.parse(localStorage.getItem('cf_category_tax_tags') || '{}'));
  if (tags['Savings / RRSP'] !== 'rrsp') throw new Error('the tag was not saved: ' + JSON.stringify(tags));
  // Add a TFSA already over its room.
  await page.getByRole('button', { name: '+ Add room' }).click();
  const dlg = page.getByRole('dialog', { name: 'Contribution room' });
  await dlg.waitFor();
  await dlg.getByLabel('Whose').fill('Dev');
  await dlg.getByLabel('Account').selectOption('tfsa');
  // The helper fills the room in from a year of birth.
  await dlg.getByLabel('Never contributed? Year of birth').fill('2007');
  await dlg.getByRole('button', { name: /^Use \$14,000\.00$/ }).click();
  const roomBox = dlg.getByLabel('Room for the year');
  if ((await roomBox.inputValue()).replace(/,/g, '') !== '14000.00' && (await roomBox.inputValue()).replace(/,/g, '') !== '14000') throw new Error('the helper did not fill the room: ' + await roomBox.inputValue());
  const put = dlg.getByLabel('Put in outside the budget');
  await put.click();
  await put.fill('14500');
  await dlg.getByRole('button', { name: 'Save' }).click();
  await page.waitForTimeout(500);
  const alert = page.getByRole('alert').filter({ hasText: 'Over by $500.00' });
  if (!(await alert.count())) throw new Error('no over-contribution warning');
  if (!/\$5\.00\/mo/.test(await alert.first().innerText())) throw new Error('the monthly charge is wrong: ' + await alert.first().innerText());
  const rooms = await page.evaluate(() => JSON.parse(localStorage.getItem('cf_tax_rooms') || '[]'));
  const tfsa = rooms.find((r) => r.kind === 'tfsa');
  if (!tfsa || tfsa.room !== 1400000 || tfsa.contributed !== 1450000 || tfsa.owner !== 'Dev') throw new Error('saved: ' + JSON.stringify(rooms));
  await ctx.close();
});

await test('shared: a cost split equally shows who owes whom, and settling up squares it', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/plan/shared', { waitUntil: 'load' });
  await settled(page);
  const main = page.locator('main');
  if (!/Nothing shared yet/.test(await main.innerText())) throw new Error('no empty state');
  await page.getByRole('button', { name: '+ Add shared cost' }).first().click();
  const dlg = page.getByRole('dialog', { name: 'Shared cost' });
  await dlg.waitFor();
  await dlg.getByLabel('What for').fill('Cabin weekend');
  const amt = dlg.getByLabel('Amount', { exact: true });
  await amt.click();
  await amt.fill('300');
  await dlg.getByLabel('Paid by').fill('Sam');
  for (const who of ['Sam', 'Dev', 'Alex']) {
    const box = dlg.getByRole('checkbox', { name: who, exact: true });
    if (await box.count()) { if (!(await box.isChecked())) await box.check(); continue; }
    await dlg.getByLabel('Add someone to the split').fill(who);
    await dlg.getByRole('button', { name: 'Add', exact: true }).click();
  }
  // Only the three of them share it.
  const boxes = dlg.getByRole('checkbox');
  for (let i = 0; i < await boxes.count(); i++) {
    const name = (await boxes.nth(i).evaluate((el) => el.closest('label')?.innerText || '')).trim();
    if (!['Sam', 'Dev', 'Alex'].includes(name) && await boxes.nth(i).isChecked()) await boxes.nth(i).uncheck();
  }
  await dlg.getByRole('button', { name: 'Save' }).click();
  await dlg.waitFor({ state: 'hidden' });
  let text = (await main.innerText()).replace(/\s+/g, ' ');
  if (!/Dev owes Sam \$100\.00/.test(text) || !/Alex owes Sam \$100\.00/.test(text)) throw new Error('who owes whom: ' + text.slice(0, 400));
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('cf_shared_items') || '[]'));
  if (saved.length !== 1 || saved[0].amount !== 30000 || saved[0].shares.reduce((a, s) => a + s.amount, 0) !== 30000) throw new Error('saved: ' + JSON.stringify(saved));
  for (const who of ['Dev', 'Alex']) {
    await page.getByRole('button', { name: `Settle up: ${who} pays Sam` }).click();
    const st = page.getByRole('dialog', { name: 'Settle up' });
    await st.waitFor();
    await st.getByRole('button', { name: 'Record payment' }).click();
    await st.waitFor({ state: 'hidden' });
  }
  text = (await main.innerText()).replace(/\s+/g, ' ');
  if (!/Everyone's square/.test(text)) throw new Error('not square after settling: ' + text.slice(0, 400));
  if (!/Dev paid Sam/.test(text) || !/Alex paid Sam/.test(text)) throw new Error('the settlements are not listed');
  await ctx.close();
});

await test('goals: milestones show, and last month\'s surplus moves into goals', async () => {
  const G = [
    { id: 'gl1', name: 'New car', target: 1000000, saved: 200000, monthly: 20000, targetDate: `${FIXTURE_YEAR + 1}-03-01` },
    { id: 'gl2', name: 'Trip', target: 300000, saved: 100000, monthly: 50000, targetDate: `${FIXTURE_YEAR + 1}-12-01` },
  ];
  const { ctx, page } = await ctxPage({ stub: (x) => x.replace('goals: [],', 'goals: ' + JSON.stringify(G) + ',') });
  await page.goto(BASE + '#/plan/goals', { waitUntil: 'load' });
  await settled(page);
  const car = page.locator('.goal-row-cursor', { hasText: 'New car' });
  const carText = (await car.innerText()).replace(/\s+/g, ' ');
  if (!/Next milestone: 25% at \$2,500\.00/.test(carText)) throw new Error('the next milestone is not shown: ' + carText);
  if ((await car.locator('.goal-ms-tick').count()) !== 3) throw new Error('milestone ticks missing');
  const btn = page.getByRole('button', { name: /Move Aug surplus/ });
  if (!(await btn.count())) throw new Error('no offer to move August\'s surplus');
  await btn.click();
  const dlg = page.getByRole('dialog', { name: 'Move surplus into goals' });
  await dlg.waitFor();
  const before = await page.evaluate(() => JSON.parse(localStorage.getItem('cf_entries') || '[]').length);
  // Behind its date, the car comes first and gets it all up to its need.
  const carAmt = await dlg.getByLabel('Amount for New car').inputValue();
  if (!(parseFloat(carAmt.replace(/,/g, '')) > 0)) throw new Error('the goal behind its date was not given the surplus first: ' + carAmt);
  // Focus first: the field shows its plain figure while it is being edited.
  for (const [label, v] of [['Amount for New car', '100'], ['Amount for Trip', '50']]) {
    const box = dlg.getByLabel(label);
    await box.click();
    await box.fill(v);
  }
  await dlg.getByRole('button', { name: /^Move \$150\.00/ }).click();
  await page.waitForTimeout(800);
  const goals = await page.evaluate(() => JSON.parse(localStorage.getItem('cf_goals') || '[]'));
  const byId = Object.fromEntries(goals.map((g) => [g.id, g.saved]));
  if (byId.gl1 !== 210000 || byId.gl2 !== 105000) throw new Error('saved amounts: ' + JSON.stringify(byId));
  const added = await page.evaluate(() => JSON.parse(localStorage.getItem('cf_entries') || '[]').filter((e) => /Aug surplus/.test(e.desc)).map((e) => e.amount).sort((a, b) => a - b));
  if (JSON.stringify(added) !== JSON.stringify([5000, 10000])) throw new Error('recorded entries: ' + JSON.stringify(added));
  const after = await page.evaluate(() => JSON.parse(localStorage.getItem('cf_entries') || '[]').length);
  if (after !== before + 2) throw new Error('expected two new entries, got ' + (after - before));
  if (await page.getByRole('button', { name: /Move Aug surplus/ }).count()) throw new Error('the offer is still there after moving August\'s surplus');
  await ctx.close();
});

await test('budget: an occurrence can be moved to another month', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
  await settled(page);
  // Pinned to a month rather than starting from today's: the assertion is that
  // the occurrence leaves one month and lands in another, which needs both
  // months named rather than "the one we happen to be in".
  await pickMonth(page, 'Mar');
  await page.waitForTimeout(600);
  if (!/Rent/.test(await page.locator('main').innerText())) throw new Error('no Rent in March to move');
  await page.locator('tr.budget-event-tr').filter({ hasText: 'Rent' }).first().click();
  await page.locator('.modal-card').waitFor(V);
  await page.locator('#oem-date').fill(FIXTURE_YEAR + '-10-17');
  await page.locator('#oem-date').blur();
  await page.locator('.modal-card').getByRole('button', { name: /^Save$/ }).last().click();
  await page.waitForTimeout(1000);
  if (/Rent/.test(await page.locator('main').innerText())) throw new Error('the moved occurrence is still in March');
  await pickMonth(page, 'Oct');
  await page.waitForTimeout(900);
  if (!/Rent/.test(await page.locator('main').innerText())) throw new Error('it did not arrive in October');
  const ov = await page.evaluate((yr) => {
    const y = (JSON.parse(localStorage.getItem('cf_overrides') || '{}'))[String(yr)] || {};
    return Object.values(y)[0] || null;
  }, FIXTURE_YEAR);
  if (!ov || ov.month !== 9 || ov.day !== 17) throw new Error('the move was not recorded: ' + JSON.stringify(ov));
  await ctx.close();
});

// The last thing on the Help page's list with no test behind it. It needs two
// budget years to mean anything, which is why the shared fixture — one year —
// never exercised it.
await test('budget: the year-over-year comparison lines this year up against last', async () => {
  const twoYears = (t) => t
    .replace(`yearConfigs: [{ year: ${FIXTURE_YEAR}, openingBalance: 1250000 }]`,
      `yearConfigs: [{ year: ${FIXTURE_YEAR - 1}, openingBalance: 900000 }, `
      + `{ year: ${FIXTURE_YEAR}, openingBalance: 1250000 }]`)
    // Something that runs through both years, so the two columns have
    // something to compare rather than reporting an empty prior year.
    .replace('const payload = {', `entries.push({ id: 9920, desc: 'Long Running Rent', type: 'expense',
      amount: 140000, category: 'Housing', repeats: true, recurUnit: 'month', recurEvery: 1,
      startDate: '${FIXTURE_YEAR - 1}-01-05', notes: '' }); const payload = {`);
  const { ctx, page } = await ctxPage({ stub: twoYears });
  await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
  await settled(page);
  const toggle = page.getByRole('button', { name: new RegExp('Compare ' + (FIXTURE_YEAR - 1)) });
  if (await toggle.count() === 0) throw new Error('no year-over-year toggle with a previous year configured');
  if (await toggle.first().getAttribute('aria-pressed') !== 'false') throw new Error('it starts switched on');
  await toggle.first().click();
  await page.waitForTimeout(900);
  if (await toggle.first().getAttribute('aria-pressed') !== 'true') throw new Error('the toggle did not turn on');

  const card = page.locator('.yoy-card');
  if (await card.count() === 0) throw new Error('no comparison appeared');
  const text = (await card.innerText()).replace(/\s+/g, ' ');
  for (const want of [String(FIXTURE_YEAR), String(FIXTURE_YEAR - 1), 'Long Running Rent']) {
    if (!text.includes(want)) throw new Error('the comparison does not mention ' + want + ': ' + text.slice(0, 200));
  }
  // An entry that only exists this year has nothing to compare against, and
  // the table says so rather than showing it as a change from zero.
  if (!/NEW/.test(text)) throw new Error('an entry with no counterpart last year is not marked: ' + text.slice(0, 200));
  await ctx.close();
});

await test('keyboard: the arrow keys step through the budget months', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
  await settled(page);
  const month = () => page.evaluate(() => { try { return JSON.parse(localStorage.getItem('cf_budgetMonth')); } catch { return null; } });
  // Land on a known month first. The arrows clamp at either end of the year,
  // so starting from "whatever month it is today" makes this test fail every
  // December for a reason that has nothing to do with the arrows.
  await pickMonth(page, 'Mar');
  await page.waitForTimeout(500);
  const start = await month();
  if (start !== 2) throw new Error('clicking Mar did not select March: ' + start);
  // Clicking a month pill leaves focus on it, and the pill strip is a roving
  // tab group that swallows the arrows to move focus between pills. That is
  // deliberate — one press should not both move focus and change the month —
  // so step off the strip before testing the global shortcut.
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(500);
  if (await month() !== start + 1) throw new Error('→ did not move forward a month from ' + start);
  await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(500);
  if (await month() !== start) throw new Error('← did not come back');
  await ctx.close();
});

// "Reset Local Cache" is a repair tool: it drops this device's copy of the
// household and pulls it again from Supabase. It used to sweep every cf_ key,
// which took things that are the *device's* and that no reload can bring back
// — the browser-held Anthropic key (the AI features then quietly stop working),
// the WebAuthn credential (biometric unlock silently unenrols), the
// notification hour, the app-lock timeout and the remembered sign-in email.
// None of that is named in the dialog, and none of it is cached household data.
await test('settings: resetting the local cache keeps what belongs to the device', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/you/danger', { waitUntil: 'load' });
  await settled(page);
  // Seeded through the page rather than an init script: the reset ends in a
  // reload, and an init script would run again and put them straight back —
  // which is how this looked like it passed the first time it was written.
  await page.evaluate(() => {
    localStorage.setItem('cf_ai_key', JSON.stringify('sk-ant-test'));
    localStorage.setItem('cf_webauthn_u-demo', 'credential-blob');
    localStorage.setItem('cf_saved_email', 'demo@example.invalid');
    // A sentinel in the household cache. If the reset does its job this is
    // gone and the fixture's own entries are back, fetched fresh.
    localStorage.setItem('cf_entries', JSON.stringify([{ id: 'sentinel', desc: 'Stale Cached Entry',
      type: 'expense', amount: 100, category: 'Housing', repeats: false, recurUnit: 'month',
      recurEvery: 1, startDate: '2026-01-01', notes: '' }]));
  });

  await page.getByRole('button', { name: /Reset Local Cache/ }).click();
  await page.waitForTimeout(500);
  await Promise.all([
    page.waitForNavigation({ waitUntil: 'load', timeout: 15000 }).catch(() => {}),
    page.getByRole('button', { name: /Reset Everything/ }).click(),
  ]);
  await page.waitForTimeout(2500);

  const after = await page.evaluate(() => ({
    ai: localStorage.getItem('cf_ai_key'),
    webauthn: localStorage.getItem('cf_webauthn_u-demo'),
    email: localStorage.getItem('cf_saved_email'),
    entries: (JSON.parse(localStorage.getItem('cf_entries') || '[]')).map((e) => e.id),
  }));
  const lost = Object.entries({ ai: after.ai, webauthn: after.webauthn, email: after.email })
    .filter(([, v]) => v == null).map(([k]) => k);
  if (lost.length) throw new Error("the reset took this device's own settings: " + lost.join(', '));
  // And it still does the job it exists for: the stale cache is gone and the
  // household came back from the cloud.
  if (after.entries.includes('sentinel')) throw new Error('the stale cached entry survived the reset');
  if (!after.entries.length) throw new Error('nothing was re-fetched after the reset');
  await ctx.close();
});

// Rollover ("envelope carry") is the one number on Budget vs Actual that is
// not read straight out of the targets table: for an opted-in category, every
// earlier month's unspent target this year is added to this month's, floored
// at zero. Nothing tested it, so the whole carry loop could have been deleted
// without a failure.
await test('budget: an envelope category carries its unspent target forward', async () => {
  // Utilities is budgeted 290/month and costs 280/month (Hydro & gas 185 +
  // Internet 95), so it banks 10 a month. By March two months have banked:
  // the target reads 310, and the row says so rather than silently inflating.
  const optIn = (t) => t.replace('const session =', "budgetTargets._rollover = { Utilities: true };\n  const session =");
  const { ctx, page } = await ctxPage({ stub: optIn });
  await page.goto(BASE + '#/envelopes', { waitUntil: 'load' });
  await settled(page);
  await pickMonth(page, 'Mar');
  await page.waitForTimeout(600);
  const row = page.locator('.bva-row', { hasText: 'Utilities' }).first();
  await row.waitFor();
  const target = (await row.locator('.bva-target').innerText()).replace(/[^0-9.]/g, '');
  if (target !== '310.00') throw new Error('March Utilities target is ' + target + ', not 310.00 (290 + two months of 10 carried)');
  const note = await row.locator('.carry-note').innerText();
  if (!/\$?20\.00/.test(note)) throw new Error('the row does not say what was carried: ' + JSON.stringify(note));
  // A category that never opted in must not carry — otherwise "rollover" is
  // just a label on behaviour every category already had.
  const food = page.locator('.bva-row', { hasText: 'Food' }).first();
  if (await food.locator('.carry-note').count() > 0) throw new Error('Food carried a balance without being opted in');
  // January is the first month, so there is nothing behind it to carry.
  await pickMonth(page, 'Jan');
  await page.waitForTimeout(500);
  const janTarget = (await page.locator('.bva-row', { hasText: 'Utilities' }).first().locator('.bva-target').innerText()).replace(/[^0-9.]/g, '');
  if (janTarget !== '290.00') throw new Error('January Utilities target is ' + janTarget + ', not the plain 290.00');
  await ctx.close();
});

// "Upcoming — Next 7 Days" shows at most six rows. The count beside the
// heading used to be that shown length, so a busy week read "6 events" while
// hiding the rest — on the one card whose job is that nothing surprises you.
// Seven days from the 28th of December end on the 4th of January, and the card
// used to filter a single budget year's events by that range — so the January
// half of the week was not missing from the card, it was missing from the array
// the card filters. Four things due read "2 events", count and all.
//
// Pins its own clock rather than following the sweep: the whole point is a
// specific week, the one that straddles New Year.
await test('dashboard: a week that straddles New Year shows both halves of it', async () => {
  const Y = FIXTURE_YEAR;
  const week = [
    { id: 9301, desc: 'QA gym', type: 'expense', amount: 5500, category: 'Personal', startDate: `${Y}-12-29` },
    { id: 9302, desc: 'QA hydro', type: 'expense', amount: 18500, category: 'Utilities', startDate: `${Y}-12-30` },
    { id: 9303, desc: 'QA rent', type: 'expense', amount: 165000, category: 'Housing', startDate: `${Y}-01-02` },
    { id: 9304, desc: 'QA insurance', type: 'expense', amount: 21000, category: 'Insurance', startDate: `${Y}-01-03` }
  ].map((e) => ({ repeats: true, recurUnit: 'month', recurEvery: 1, notes: '', ...e }));
  const { ctx, page } = await ctxPage({
    stub: (t) => spansYearEnd(t.replace('const payload = {', `entries.length = 0; entries.push(...${JSON.stringify(week)}); const payload = {`))
  });
  await page.clock.setFixedTime(new Date(`${Y}-12-28T12:00:00`));
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  await settled(page);
  await page.locator('.upcoming-header-row').first().waitFor();
  const rows = await page.locator('.upcoming-desktop-row').allInnerTexts();
  const text = rows.join(' | ');
  const missing = ['QA gym', 'QA hydro', 'QA rent', 'QA insurance'].filter((d) => !text.includes(d));
  if (missing.length) {
    throw new Error(`the week of 28 Dec is missing ${missing.join(', ')} \u2014 everything after 31 December fell outside the year the card reads`);
  }
  // The count has to agree with the window, not with one year of it. Both
  // being wrong together is how this hid: nothing on the card contradicted
  // anything else on the card.
  // Both halves of the turn of the year are on the card, in order, with
  // December before January rather than the year restarting the sort.
  const idx = (d) => rows.findIndex((r) => r.includes(d));
  const seq = ['QA gym', 'QA hydro', 'QA rent', 'QA insurance'].map(idx);
  if (seq.join(',') !== '0,1,2,3') throw new Error('the turn of the year is out of order: ' + seq.join(','));
  // The January rows carry a balance that follows on from December rather than
  // restarting at the new year's opening figure.
  const jan = rows.find((r) => /Jan 2/.test(r));
  if (!jan || !/\$/.test(jan)) throw new Error('the 2 January row shows no balance: ' + jan);
  await ctx.close();
});

// The card is seven things, not seven days. It used to be a window capped at
// six, which made it a hostage to the shape of the week — a quiet stretch
// showed two rows on a card whose job is "nothing is about to surprise you",
// and that is what the report was. So: always seven when seven are left, in
// date order, with anything ticked off absent and the next one moved up.
await test('dashboard: Upcoming shows the next seven outstanding, whatever the week looks like', async () => {
  // The entries reach 26 days ahead and the household has one budget year,
  // so from early December on they fall in a year it doesn't have and the
  // card rightly can't show them. Follow the sweep's day when the month
  // still fits in the year; otherwise pin a day that does.
  const fits = (d) => { const end = new Date(d); end.setDate(end.getDate() + 26); return d.getFullYear() === FIXTURE_YEAR && end.getFullYear() === FIXTURE_YEAR; };
  const now = fits(FAKE_TODAY) ? FAKE_TODAY : new Date(`${FIXTURE_YEAR}-06-03T12:00:00`);
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  // A deliberately lopsided month: two things this week, then a gap, then a
  // cluster. Under the old window the card would have shown the two and
  // looked broken.
  const extra = [];
  [1, 2, 20, 21, 22, 23, 24, 25, 26].forEach((offset, i) => {
    const d = new Date(now);
    d.setDate(d.getDate() + offset);
    extra.push({ id: 9400 + i, desc: 'QA ahead ' + i, type: 'expense', amount: 1100 + i,
      category: 'Personal', repeats: false, startDate: iso(d), notes: '' });
  });
  const lopsided = (t) => t.replace('const payload = {',
    `entries.length = 0; entries.push(...${JSON.stringify(extra)}); const payload = {`);
  const { ctx, page } = await ctxPage({ stub: lopsided });
  await page.clock.setFixedTime(now);
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  await settled(page);
  await page.locator('.upcoming-header-row').first().waitFor();

  const rowText = () => page.locator('.upcoming-desktop-row').allInnerTexts();
  const before = await rowText();
  if (before.length !== 7) throw new Error(`the card shows ${before.length} rows for a household with nine things still ahead`);
  // In date order, and the two near ones first — the gap in the middle of the
  // month must not reorder anything or drop the far cluster.
  const order = before.map((r) => (r.match(/QA ahead (\d+)/) || [])[1]).join(',');
  if (order !== '0,1,2,3,4,5,6') throw new Error('the seven are not the seven soonest, in order: ' + order);
  // The heading says how far ahead they reach rather than repeating the count.
  const head = await page.locator('.upcoming-count').first().innerText();
  if (!/through /.test(head)) throw new Error('the heading does not say how far the seven reach: ' + head);

  // Ticking one off drops it and brings the eighth up, which is the whole
  // reason this is a count and not a window.
  await page.locator('.upcoming-desktop-row .paid-btn').first().click();
  await page.waitForTimeout(600);
  const after = await rowText();
  if (after.length !== 7) throw new Error(`after ticking one off the card shows ${after.length} rows, not seven`);
  if (after.some((r) => /QA ahead 0\b/.test(r))) throw new Error('the row that was ticked off is still on the card');
  if (!after.some((r) => /QA ahead 7\b/.test(r))) throw new Error('ticking one off did not bring the next one up');
  await ctx.close();
});

// In December the 90-day look-ahead runs into a year the household may not
// have added. The strip used to read the active year only, go flat on
// 1 January and still say "above your threshold the whole way" about days it
// knew nothing about. It now projects the missing year from the repeating
// entries, says that it has, and offers to add the year without moving the
// app to it.
await test('today: in December the look-ahead projects next year, says so, and can add it', async () => {
  const { ctx, page } = await ctxPage();
  await page.clock.setFixedTime(new Date(`${FIXTURE_YEAR}-12-17T12:00:00`));
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  await settled(page);
  const note = page.locator('.runway-note-projected');
  if (await note.count() === 0) throw new Error('no note that the days past Dec 31 are projected');
  if (!(await note.innerText()).includes(`${FIXTURE_YEAR + 1} isn't set up`)) throw new Error('the note does not name the missing year: ' + await note.innerText());
  // January has to have shape: paydays and bills move the balance. A strip
  // that only carried 31 December forward would be flat from offset 15 on.
  const janHeights = await page.locator('.runway-seg').evaluateAll((segs) => segs.slice(16, 60).map((s) => s.style.height));
  if (new Set(janHeights).size < 3) throw new Error('the strip is flat after New Year: ' + [...new Set(janHeights)].join(','));
  // Upcoming reaches across the year end as well.
  if (await page.locator('.upcoming-desktop-row').count() !== 7) throw new Error('Upcoming does not show seven rows in December');
  await note.getByRole('button', { name: `Add ${FIXTURE_YEAR + 1}` }).click();
  await page.waitForTimeout(800);
  const st = await page.evaluate(() => ({ years: JSON.parse(localStorage.getItem('cf_years') || '[]').map((y) => y.year), active: JSON.parse(localStorage.getItem('cf_activeYear') || 'null') }));
  if (!st.years.includes(FIXTURE_YEAR + 1)) throw new Error('the year was not added: ' + JSON.stringify(st.years));
  if (st.active !== FIXTURE_YEAR) throw new Error('adding it from Today moved the app to ' + st.active);
  if (await page.locator('.runway-note-projected').count() !== 0) throw new Error('the projected note is still there once the year exists');
  await ctx.close();
});

// "Next low point" is the lowest balance after today. When the balance only
// rises, that figure is above today's, and a "low point" higher than the
// balance beside it read as a mistake.
await test('today: the next low point is never a figure above today\'s balance', async () => {
  const { ctx, page } = await ctxPage();
  await page.clock.setFixedTime(new Date(`${FIXTURE_YEAR}-12-17T12:00:00`));
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  await settled(page);
  const tile = (title) => page.locator('.glance-tile').filter({ has: page.locator('.glance-tile-title', { hasText: title }) }).first();
  const text = (await tile('Next low point').innerText()).replace(/\s+/g, ' ');
  const bal = (await tile('Balance today').locator('.glance-value').innerText()).match(/\$[\d,]+\.\d\d/);
  const low = text.match(/\$[\d,]+\.\d\d/);
  const num = (m) => Number(m[0].replace(/[$,]/g, ''));
  if (low && bal && num(low) >= num(bal)) throw new Error(`low point ${low[0]} is not below today's ${bal[0]}`);
  if (!low && !/No dip/.test(text)) throw new Error('with no dip ahead the tile should say so: ' + text);
  await ctx.close();
});

// The 90-day strip drew heights from $0 up, so a household between $40k and
// $56k got a flat grey block. Heights now span the horizon's own range.
await test('today: the 90-day strip has visible shape, low point to high', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  await settled(page);
  const h = await page.locator('.runway-seg').evaluateAll((els) => els.map((e) => parseFloat(e.style.height)));
  if (h.length < 60) throw new Error('only ' + h.length + ' segments');
  const min = Math.min(...h), max = Math.max(...h);
  if (!(min <= 15 && max === 100)) throw new Error(`heights run ${min}%–${max}%, so the strip is flat`);
  await ctx.close();
});

// "Can I afford it?" answers with the same projection the strip draws: a
// small amount is a yes, an amount bigger than the balance is a no.
// A bill notification's "Mark paid" button hands its occurrence ids to the
// app: as ?paid=<ids> when it launches the app, or as a message from the
// service worker when the app is already open. Only real, unpaid occurrences
// are marked; a made-up id is ignored, and the flag comes off the URL.
await test('notifications: Mark paid from a notification marks those bills paid', async () => {
  const { ctx, page } = await ctxPage();
  const rentEntry = entries.find((e) => e.desc === 'Rent');
  const internet = entries.find((e) => e.desc === 'Internet');
  const m = FAKE_TODAY.getMonth();
  const y = FAKE_TODAY.getFullYear();
  const rentOcc = `${rentEntry.id}-${y}-${m}-1`;
  const netOcc = `${internet.id}-${y}-${m}-8`;
  await page.goto(BASE + `?paid=${rentOcc},not-a-real-bill#/today`, { waitUntil: 'load' });
  await settled(page);
  await page.waitForTimeout(600);
  let done = await page.evaluate(() => JSON.parse(localStorage.getItem('cf_completed') || '{}'));
  if (!done[rentOcc]) throw new Error('launch: rent not marked paid: ' + JSON.stringify(done));
  if (done['not-a-real-bill']) throw new Error('an id that names no bill was marked');
  if (/paid=/.test(page.url())) throw new Error('the flag is still on the URL: ' + page.url());
  if (!/Rent marked paid/.test(await page.locator('body').innerText())) throw new Error('no confirmation toast');
  // An already-open window: the worker posts a message instead.
  await page.evaluate((id) => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'cf-mark-paid', ids: [id, '<script>'] } })), netOcc);
  await page.waitForTimeout(600);
  done = await page.evaluate(() => JSON.parse(localStorage.getItem('cf_completed') || '{}'));
  if (!done[netOcc]) throw new Error('message: internet not marked paid: ' + JSON.stringify(done));
  if (Object.keys(done).some((k) => k.includes('<'))) throw new Error('a malformed id was stored');
  await ctx.close();
});

// The chart rule (tests/chart-a11y.mjs is the source half): every drawn chart
// is either a labelled picture that states real figures, or hidden from
// assistive technology. A label that sends the reader to a table must be
// telling the truth about it being there.
await test('charts: every chart says what it shows, and its table exists', async () => {
  const { ctx, page } = await ctxPage();
  let labelled = 0;
  for (const route of ['#/today', '#/reports', '#/flow/curve', '#/plan/payoff']) {
    await page.goto(BASE + route, { waitUntil: 'load' });
    await settled(page);
    await page.waitForTimeout(500);
    const found = await page.evaluate(() => {
      const out = { bad: [], labels: [], tables: document.querySelectorAll('main table').length };
      for (const svg of document.querySelectorAll('main svg')) {
        if (svg.querySelectorAll('path,rect,circle,line').length < 8) continue; // an icon, not a chart
        if (svg.closest('[aria-hidden="true"]')) continue;
        const label = svg.getAttribute('role') === 'img' ? (svg.getAttribute('aria-label') || '') : '';
        if (!label) out.bad.push(svg.outerHTML.slice(0, 80));
        else out.labels.push(label);
      }
      for (const el of document.querySelectorAll('main [role="img"]:not(svg)')) {
        const label = el.getAttribute('aria-label') || '';
        if (!label) out.bad.push(el.outerHTML.slice(0, 80));
        else out.labels.push(label);
      }
      return out;
    });
    if (found.bad.length) throw new Error(`${route}: a chart with no label and not hidden: ${found.bad[0]}`);
    for (const l of found.labels) {
      if (l.length < 40 || !/\$[\d,]+/.test(l)) throw new Error(`${route}: a label that states no figures: "${l}"`);
      if (/table below/i.test(l) && !found.tables) throw new Error(`${route}: "${l.slice(0, 60)}…" points to a table that isn't there`);
    }
    labelled += found.labels.length;
  }
  if (labelled < 5) throw new Error('only ' + labelled + ' labelled charts across four views; is the scan finding them?');
  await ctx.close();
});

// Settings detail pages stripped their cards (no padding, border or surface),
// so on desktop every form sat flush against the content edge. Each card on
// a detail page keeps its padding and background, at both widths.
for (const touch of [false, true]) {
  await test(`settings: detail page forms sit inside padded cards (${touch ? 'phone' : 'desktop'})`, async () => {
    const { ctx, page } = await ctxPage({ touch });
    for (const route of ['#/you/ai', '#/you/categories', '#/you/security', '#/you/notifications', '#/you/accounts']) {
      await page.goto(BASE + route, { waitUntil: 'load' });
      await settled(page);
      const cards = await page.evaluate(() => [...document.querySelectorAll('.set-detail > .cf-card')].map((c) => {
        const cs = getComputedStyle(c);
        return { pad: parseFloat(cs.paddingLeft), bg: cs.backgroundColor };
      }));
      if (!cards.length) throw new Error(route + ': no detail cards found');
      const bad = cards.find((c) => c.pad < 12 || c.bg === 'rgba(0, 0, 0, 0)');
      if (bad) throw new Error(`${route}: a card with ${bad.pad}px padding and background ${bad.bg}`);
    }
    await ctx.close();
  });
}

await test('today: can I afford it answers yes for small, no for huge', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  await settled(page);
  await page.getByRole('button', { name: 'Can I afford something?' }).click();
  const amt = page.locator('.runway-afford input[inputmode="decimal"]');
  const answer = page.locator('.runway-afford-answer');
  if (!/Enter an amount/.test(await answer.innerText())) throw new Error('empty state: ' + await answer.innerText());
  await amt.fill('5');
  if (!/^(Yes|Tight)\./.test((await answer.innerText()).trim())) throw new Error('$5 today: ' + await answer.innerText());
  await amt.fill('99999999');
  if (!/^Not by then\. You'd be overdrawn by \$/.test((await answer.innerText()).trim())) throw new Error('huge: ' + await answer.innerText());
  await page.getByRole('button', { name: 'Close the affordability check' }).click();
  if (await page.locator('.runway-afford').count() !== 0) throw new Error('did not close');
  await ctx.close();
});

// Every AI control without a key pointed to "Settings → General", a page
// that doesn't exist. The Insights notice is a button: it has to land on the
// page that takes the key.
await test('insights: the no-key notice opens Settings → AI key', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/plan/insights', { waitUntil: 'load' });
  await settled(page);
  const link = page.locator('.ai-settings-link');
  if (!/Settings → AI key/.test(await link.innerText())) throw new Error('the link says ' + await link.innerText());
  await link.click();
  await page.waitForTimeout(600);
  if (!page.url().endsWith('#/you/ai')) throw new Error('it opened ' + page.url().split('#')[1]);
  const general = await page.evaluate(() => document.body.innerText.includes('Settings → General'));
  if (general) throw new Error('"Settings → General" is still on the page');
  await ctx.close();
});

// The schedule engine honours several weekdays only on a weekly repeat, and
// the form's weekday picker enforces that. The "Describe it" fill didn't:
// "every 2 weeks on Monday and Thursday" saved both days and produced Mondays
// only. It now keeps the start date's weekday and says why.
await test('ask: a question is answered, and a hypothetical is checked against the forecast', async () => {
  const { ctx, page } = await ctxPage();
  await page.addInitScript(`try{localStorage.setItem('cf_ai_key', JSON.stringify('sk-test'))}catch(e){}`);
  const sent = [];
  const reply = {
    answer: 'Yes — a $2,000 purchase on Oct 15 fits. I assumed a one-time expense.',
    whatIf: { changes: [{ desc: 'Purchase', type: 'expense', amount: 2000, date: `${FIXTURE_YEAR}-10-15`, repeat: 'none', every: 1, until: '' }] },
    followUps: ['What about $5,000?', 'When is money tightest?'],
  };
  await page.route('https://api.anthropic.com/v1/messages', (route) => {
    sent.push(JSON.parse(route.request().postData() || '{}'));
    route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ content: [{ type: 'text', text: JSON.stringify(reply) }], stop_reason: 'end_turn', usage: {} }) });
  });
  await page.goto(BASE + '#/plan/insights', { waitUntil: 'load' });
  await settled(page);
  await page.getByLabel('Ask a question about your budget').fill('Can we afford $2,000 in October?');
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  const verdict = page.locator('.ask-verdict');
  await verdict.waitFor({ timeout: 8000 });
  if (sent.length !== 1) throw new Error('expected one request, saw ' + sent.length);
  const sys = String(sent[0].system || '');
  if (!/Balance today: /.test(sys) || !/Rent \| expense \| 1650/.test(sys)) throw new Error('the budget summary was not sent: ' + sys.slice(0, 300));
  if (!/Can we afford \$2,000 in October\?/.test(JSON.stringify(sent[0].messages))) throw new Error('the question was not sent');
  const card = (await page.locator('.ask-card').innerText()).replace(/\s+/g, ' ');
  if (!/a \$2,000 purchase on Oct 15 fits/.test(card)) throw new Error('the answer is not shown: ' + card.slice(0, 300));
  const v = (await verdict.innerText()).replace(/\s+/g, ' ');
  if (!/Checked against your forecast/i.test(v) || !/Purchase: −\$2,000\.00 from/.test(v)) throw new Error('verdict: ' + v);
  if (!/instead of/.test(v)) throw new Error('no before-and-after: ' + v);
  // Nothing in the budget changed.
  const n = await page.evaluate(() => JSON.parse(localStorage.getItem('cf_entries') || '[]').filter((e) => /Purchase/.test(e.desc)).length);
  if (n) throw new Error('the what-if was saved as an entry');
  // A follow-up chip asks again, with the first turn as history.
  await page.getByRole('button', { name: 'When is money tightest?' }).click();
  await page.waitForTimeout(800);
  if (sent.length !== 2 || sent[1].messages.length !== 3) throw new Error('the follow-up did not carry the conversation: ' + JSON.stringify(sent.map((x) => x.messages.length)));
  await ctx.close();
});

await test('dates: the date field follows the household\'s number format, and saves ISO', async () => {
  const { ctx, page } = await ctxPage({ stub: (x) => x.replace('goals: [],', "locale: 'de-DE', goals: [],") });
  await page.goto(BASE + '#/flow/entries', { waitUntil: 'load' });
  await settled(page);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('cf:quickadd')));
  await page.getByPlaceholder('e.g. Rent').waitFor();
  const date = page.getByRole('textbox', { name: /^Date/ });
  if ((await date.getAttribute('placeholder')) !== 'dd.mm.yyyy') throw new Error('placeholder: ' + await date.getAttribute('placeholder'));
  if (!/^\d{2}\.\d{2}\.\d{4}$/.test(await date.inputValue())) throw new Error('shown as: ' + await date.inputValue());
  await page.getByPlaceholder('e.g. Rent').fill('Date format check');
  await page.getByPlaceholder('0.00').first().fill('10');
  await pickCategory(page, 'Housing');
  await date.fill('15.10.' + FIXTURE_YEAR);
  await date.blur();
  const until = page.getByRole('button', { name: 'Save Entry' });
  await until.scrollIntoViewIfNeeded();
  await until.click();
  await page.waitForTimeout(500);
  const e = await page.evaluate(() => JSON.parse(localStorage.getItem('cf_entries') || '[]').find((x) => x.desc === 'Date format check'));
  if (!e || e.startDate !== `${FIXTURE_YEAR}-10-15`) throw new Error('saved: ' + JSON.stringify(e && e.startDate));
  await ctx.close();
});

await test('keypad: on a phone the amount takes a sum from the on-screen keys', async () => {
  const { ctx, page } = await ctxPage({ touch: true });
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  await settled(page);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('cf:quickadd')));
  const amt = page.locator('#ef-amount');
  await amt.waitFor();
  if ((await amt.getAttribute('inputmode')) !== 'none') throw new Error('the system keyboard is still asked for');
  await amt.tap();
  const pad = page.getByRole('group', { name: 'Amount keypad' });
  await pad.waitFor();
  for (const k of ['8', '4', 'Divide', '3']) await pad.getByRole('button', { name: k, exact: true }).tap();
  if ((await amt.inputValue()) !== '84/3') throw new Error('typed: ' + await amt.inputValue());
  if (!/= \$28\.00/.test(await page.locator('#ef-amount-calc').innerText())) throw new Error('no running total');
  await pad.getByRole('button', { name: 'Delete' }).tap();
  await pad.getByRole('button', { name: '4', exact: true }).tap();
  await pad.getByRole('button', { name: 'Done' }).tap();
  await pad.waitFor({ state: 'hidden' });
  if ((await amt.inputValue()) !== '21.00') throw new Error('after Done: ' + await amt.inputValue());
  // "Keyboard" hands back to the phone's own, and is remembered.
  await amt.tap();
  await pad.getByRole('button', { name: 'Keyboard' }).tap();
  await pad.waitFor({ state: 'hidden' });
  if ((await amt.getAttribute('inputmode')) !== 'decimal') throw new Error('still no system keyboard');
  if (!(await page.evaluate(() => JSON.parse(localStorage.getItem('cf_keypad_off') || 'false')))) throw new Error('the choice was not kept');
  await ctx.close();
});

await test('flow list: a narrow desktop shows one signed Amount column, and a wide one both', async () => {
  const { ctx, page } = await ctxPage({ viewport: { width: 1100, height: 900 } });
  await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
  await settled(page);
  const heads = async () => (await page.locator('.budget-monthly-table thead th').allInnerTexts()).map((t) => t.trim().toUpperCase()).filter(Boolean);
  let h = await heads();
  if (!h.includes('AMOUNT') || h.includes('INCOME') || h.includes('EXPENSE')) throw new Error('narrow headers: ' + h.join(', '));
  const rent = page.locator('.budget-monthly-table tbody tr', { hasText: 'Rent' }).first();
  if (!/\u2212\$1,650\.00/.test(await rent.locator('.budget-col-amount').innerText())) throw new Error('rent is not signed: ' + await rent.innerText());
  const pay = page.locator('.budget-monthly-table tbody tr', { hasText: 'Salary' }).first();
  if (!/\+\$3,250\.00/.test(await pay.locator('.budget-col-amount').innerText())) throw new Error('pay is not signed');
  // Every row spans the table: no phantom columns from a stale colspan.
  const widths = await page.evaluate(() => { const t = document.querySelector('.budget-monthly-table'); return [t.getBoundingClientRect().width, t.parentElement.getBoundingClientRect().width]; });
  if (Math.abs(widths[0] - widths[1]) > 2) throw new Error('the table does not fill its card: ' + widths.join(' vs '));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(300);
  h = await heads();
  if (h.includes('AMOUNT') || !h.includes('INCOME') || !h.includes('EXPENSE')) throw new Error('wide headers: ' + h.join(', '));
  await ctx.close();
});

await test('curve: a finger drag compares two dates on a phone', async () => {
  // Chrome ignores touch-action on shapes inside an SVG, so before v208 the
  // browser took the drag as a scroll and the compare never opened on Android.
  const { ctx, page } = await ctxPage({ touch: true });
  await page.goto(BASE + '#/flow/curve', { waitUntil: 'load' });
  await settled(page);
  const surf = page.locator('[data-range-surface]').first();
  await surf.waitFor();
  await surf.scrollIntoViewIfNeeded();
  const b = await surf.boundingBox();
  const y = b.y + b.height / 2, x0 = b.x + b.width * 0.2, x1 = b.x + b.width * 0.7;
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y }] });
  for (let i = 1; i <= 10; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + (x1 - x0) * i / 10, y }] });
    await page.waitForTimeout(20);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.getByTestId('curve-compare').waitFor({ timeout: 4000 });
  await ctx.close();
});

await test('curve: dragging across the chart compares two dates', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/flow/curve', { waitUntil: 'load' });
  await settled(page);
  const surf = page.locator('[data-range-surface]').first();
  await surf.waitFor();
  const box = await surf.boundingBox();
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width * 0.1, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.35, y, { steps: 8 });
  await page.mouse.move(box.x + box.width * 0.6, y, { steps: 8 });
  await page.mouse.up();
  const sum = page.getByTestId('curve-compare');
  await sum.waitFor();
  const t = (await sum.innerText()).replace(/\s+/g, ' ');
  if (!/→/.test(t) || !/over \d+ days/.test(t) || !/In \$/.test(t) || !/Lowest \$/.test(t)) throw new Error('summary: ' + t);
  // The two ends add up: start + in − out = end.
  const n = (re) => Number((t.match(re) || [])[1].replace(/[^0-9.]/g, ''));
  const start = n(/^(\$[\d,.]+)/), end = n(/→ (\$[\d,.]+)/), inn = n(/In (\$[\d,.]+)/), out = n(/Out (\$[\d,.]+)/);
  if (Math.abs(start + inn - out - end) > 0.005) throw new Error(`does not add up: ${start} + ${inn} - ${out} vs ${end}`);
  if (!(await page.locator('svg rect[fill-opacity="0.12"]').count())) throw new Error('the range is not shaded');
  // The selects are the keyboard way to the same thing.
  const to = page.getByLabel('Compare to');
  const opts = await to.locator('option').allInnerTexts();
  await to.selectOption({ index: opts.length - 1 });
  if (!/over \d+ days/.test(await sum.innerText())) throw new Error('the select did not compare');
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  if (await sum.count()) throw new Error('Clear did not clear');
  await ctx.close();
});

await test('calendar: the live link turns on, publishes the bills, and turns off', async () => {
  const TOK = 'c0ffee'.repeat(10) + 'beef';
  const withRpc = (x) => x.replace("rpc: (name) => name === 'load_household' ? resolved({ data: payload, receipts: [] }) : resolved(null),",
    `rpc: (name, args) => { (window.__rpcs = window.__rpcs || []).push({ name, args });
      if (name === 'load_household') return resolved({ data: payload, receipts: [] });
      if (name === 'enable_calendar_feed') return resolved('${TOK}');
      if (name === 'save_calendar_feed') return resolved(true);
      return resolved(null); },`);
  const { ctx, page } = await ctxPage({ stub: withRpc });
  await page.goto(BASE + '#/you/notifications', { waitUntil: 'load' });
  await settled(page);
  await page.getByRole('button', { name: 'Turn on live link' }).click();
  const box = page.getByLabel('Calendar link');
  await box.waitFor();
  const url = await box.inputValue();
  if (!url.endsWith('/functions/v1/ics-feed?t=' + TOK)) throw new Error('link: ' + url);
  const sub = await page.getByRole('link', { name: 'Apple Calendar or desktop app' }).getAttribute('href');
  if (!sub.startsWith('webcal://') || !sub.endsWith(TOK)) throw new Error('subscribe: ' + sub);
  const g = await page.getByRole('link', { name: /Google Calendar/ }).getAttribute('href');
  if (g !== 'https://calendar.google.com/calendar/render?cid=' + encodeURIComponent(sub)) throw new Error('google: ' + g);
  const o = await page.getByRole('link', { name: 'Outlook.com' }).getAttribute('href');
  if (!o.startsWith('https://outlook.live.com/calendar/0/addfromweb?url=' + encodeURIComponent(url))) throw new Error('outlook: ' + o);
  const rpcs = await page.evaluate(() => window.__rpcs.filter((r) => r.name !== 'load_household'));
  const pub = rpcs.find((r) => r.name === 'save_calendar_feed');
  if (!pub) throw new Error('nothing was published: ' + JSON.stringify(rpcs.map((r) => r.name)));
  const ics = pub.args.p_ics;
  if (!/^BEGIN:VCALENDAR/.test(ics) || !/SUMMARY:Internet/.test(ics) || /Salary/.test(ics)) throw new Error('published: ' + ics.slice(0, 400));
  // A new link asks first.
  await page.getByRole('button', { name: 'New link' }).click();
  await page.getByRole('button', { name: 'New link' }).last().click();
  await page.waitForTimeout(300);
  const rot = await page.evaluate(() => window.__rpcs.filter((r) => r.name === 'enable_calendar_feed').map((r) => r.args.p_rotate));
  if (rot.join() !== 'false,true') throw new Error('rotate: ' + rot.join());
  await page.getByRole('button', { name: 'Turn off' }).click();
  await page.getByRole('button', { name: 'Turn on live link' }).waitFor();
  if (!(await page.evaluate(() => window.__rpcs.some((r) => r.name === 'disable_calendar_feed')))) throw new Error('not turned off on the server');
  await ctx.close();
});

await test('backups: a server backup is listed, taken by hand, and restored through the usual confirm', async () => {
  const backupData = { schemaVersion: 10, savedAt: '2026-09-02T09:17:00Z',
    entries: [{ id: 'srv1', desc: 'Rent from the server copy', type: 'expense', amount: 160000, category: 'Housing', startDate: '2026-01-01', repeats: true, recurEvery: 1, recurUnit: 'month', recurDays: [], recurEnd: '', notes: '' }],
    categories: ['Housing', 'Income'], currency: 'CAD' };
  const list = [
    { id: 42, taken_at: '2026-09-02T09:17:00Z', saved_at: '2026-09-01T20:00:00Z', kind: 'nightly', bytes: 18432, entry_count: 1 },
    { id: 41, taken_at: '2026-09-01T09:17:00Z', saved_at: '2026-08-31T20:00:00Z', kind: 'manual', bytes: 512, entry_count: 12 },
  ];
  const withRpc = (x) => x.replace("rpc: (name) => name === 'load_household' ? resolved({ data: payload, receipts: [] }) : resolved(null),",
    `rpc: (name, args) => { (window.__rpcs = window.__rpcs || []).push({ name, args });
      if (name === 'load_household') return resolved({ data: payload, receipts: [] });
      if (name === 'list_server_backups') return resolved(${JSON.stringify(list)});
      if (name === 'get_server_backup') return resolved(args.p_id === 42 ? ${JSON.stringify(backupData)} : null);
      if (name === 'take_server_backup') return resolved(43);
      return resolved(null); },`);
  const { ctx, page } = await ctxPage({ stub: withRpc });
  await page.goto(BASE + '#/you/backup', { waitUntil: 'load' });
  await settled(page);
  const nudge = page.getByRole('button', { name: 'Remind me later' });
  if (await nudge.count() > 0) await nudge.click().catch(() => {});
  const panel = page.getByRole('region', { name: 'Server backups' });
  await panel.getByText(/18 KB · 1 entry$/).waitFor();
  if (!(await panel.getByText(/taken by hand/).count())) throw new Error('a manual backup is not marked as one');
  await panel.getByRole('button', { name: 'Back up now' }).click();
  await panel.getByText('Backed up.').waitFor();
  const restore = panel.getByRole('button', { name: /^Restore the backup from / });
  if ((await restore.count()) !== 2) throw new Error('expected a Restore on each backup');
  await restore.first().click();
  const dlg = page.getByRole('alertdialog', { name: 'Restore backup?' });
  await dlg.waitFor();
  const words = await dlg.textContent();
  if (!/Restoring the server backup from Sep 2, 2026/.test(words) || /this file/.test(words)) throw new Error('the confirm reads: ' + words);
  await dlg.getByRole('button', { name: 'Restore', exact: true }).click();
  await page.waitForTimeout(1200);
  const entries = await page.evaluate(() => JSON.parse(localStorage.getItem('cf_entries') || '[]'));
  if (entries.length !== 1 || entries[0].desc !== 'Rent from the server copy') throw new Error('restored: ' + JSON.stringify(entries.map((e) => e.desc)));
  const asked = await page.evaluate(() => window.__rpcs.filter((r) => r.name !== 'load_household').map((r) => r.name + (r.args && r.args.p_id ? ':' + r.args.p_id : '')));
  if (!asked.includes('take_server_backup') || !asked.includes('get_server_backup:42')) throw new Error('rpcs: ' + asked.join());
  await ctx.close();
});

await test('receipts: a shared photo lands in the inbox, is read, and is filed on the bill it pays', async () => {
  const { ctx, page } = await ctxPage();
  await page.addInitScript(`try{localStorage.setItem('cf_ai_key', JSON.stringify('sk-test'))}catch(e){}`);
  let asked = 0;
  await page.route('https://api.anthropic.com/v1/messages', (route) => {
    asked++;
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      content: [{ type: 'text', text: JSON.stringify({ readable: true, merchant: 'Bell Internet', date: `${FIXTURE_YEAR}-09-02`, total: 97.5, category: 'Utilities' }) }],
      stop_reason: 'end_turn', usage: {} }) });
  });
  const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  // What the service worker does with a share: park the file, then send the page to ?receipts=1.
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  await settled(page);
  await page.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const c = await caches.open('cf-share-inbox');
    await c.put(new Request(location.origin + '/__share/1-00'), new Response(new Blob([bytes], { type: 'image/png' }), { headers: { 'content-type': 'image/png' } }));
  }, PNG);
  await page.goto(BASE.replace('index.html', 'index.html?receipts=1') + '#/today', { waitUntil: 'load' });
  await settled(page);
  const dlg = page.getByRole('dialog', { name: 'Receipt inbox' });
  await dlg.waitFor({ timeout: 8000 });
  if (await page.evaluate(() => location.search.includes('receipts'))) throw new Error('the ?receipts flag was left in the address bar');
  if (await page.evaluate(async () => (await (await caches.open('cf-share-inbox')).keys()).length)) throw new Error('the share cache was not emptied');
  if ((await dlg.getByTestId('receipt-item').count()) !== 1) throw new Error('expected one receipt in the inbox');
  await dlg.getByRole('button', { name: 'Read receipt' }).click();
  await dlg.getByText('Looks like').waitFor({ timeout: 8000 });
  if (asked !== 1) throw new Error('the receipt was not sent to be read');
  if ((await dlg.getByLabel('What').inputValue()) !== 'Bell Internet') throw new Error('the merchant was not filled in');
  // $97.50 on Sep 2: the $95 Internet bill on Sep 8 is the match.
  await dlg.getByRole('button', { name: /^File on Internet, Sep 8/ }).click();
  await page.waitForTimeout(500);
  const occ = '8-' + FIXTURE_YEAR + '-8-8';
  const st = await page.evaluate((id) => ({
    paid: !!JSON.parse(localStorage.getItem('cf_completed') || '{}')[id],
    ov: (JSON.parse(localStorage.getItem('cf_overrides') || '{}')[String(new Date().getFullYear())] || {})[id] || null,
  }), occ);
  if (!st.paid) throw new Error('the bill was not marked paid');
  if (!st.ov || st.ov.actualAmount !== 9750) throw new Error('the receipt amount was not recorded: ' + JSON.stringify(st.ov));
  if (await dlg.getByTestId('receipt-item').count()) throw new Error('the filed receipt is still in the inbox');
  // Nothing left: Today has no inbox card.
  await dlg.getByRole('button', { name: 'Done' }).click();
  if (await page.locator('.rin-card').count()) throw new Error('an empty inbox still shows on Today');

  // A photo added by hand, with no bill near it, becomes a new expense.
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('cf:receipt-inbox')));
  await dlg.waitFor();
  await dlg.getByLabel('Add receipt photos').setInputFiles({ name: 'r.png', mimeType: 'image/png', buffer: Buffer.from(PNG, 'base64') });
  await dlg.getByTestId('receipt-item').waitFor();
  await dlg.getByLabel('What').fill('Hardware store');
  const amt = dlg.getByLabel('Amount', { exact: true });
  await amt.click();
  await amt.fill('63.20');
  await dlg.getByLabel('Date').fill(`${FIXTURE_YEAR}-09-01`);
  await dlg.getByText('No unpaid bill near this amount and date.').waitFor();
  await dlg.getByRole('button', { name: 'Add as new expense' }).click();
  await page.waitForTimeout(500);
  const added = await page.evaluate(() => JSON.parse(localStorage.getItem('cf_entries') || '[]').find((e) => e.desc === 'Hardware store'));
  if (!added || added.amount !== 6320 || added.repeats !== false || added.startDate !== `${FIXTURE_YEAR}-09-01` || added.type !== 'expense') throw new Error('entry: ' + JSON.stringify(added));
  const paid = await page.evaluate((id) => !!JSON.parse(localStorage.getItem('cf_completed') || '{}')[id], `${added.id}-${FIXTURE_YEAR}-8-1`);
  if (!paid) throw new Error('the new expense was not marked paid');
  await ctx.close();
});

await test('entries: "Describe it" keeps one weekday on a schedule every 2+ weeks, and says so', async () => {
  const { ctx, page } = await ctxPage();
  await page.addInitScript(`try{localStorage.setItem('cf_ai_key', JSON.stringify('sk-test'))}catch(e){}`);
  const reply = { desc: 'Swim lessons', type: 'expense', amount: 40, start_date: `${FIXTURE_YEAR}-09-07`, repeats: true,
    recur_every: 2, recur_unit: 'week', recur_days: [1, 4], recur_end: '', notes: '', category: 'Personal' };
  await page.route('https://api.anthropic.com/v1/messages', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ content: [{ type: 'text', text: JSON.stringify(reply) }], stop_reason: 'end_turn', usage: {} }),
  }));
  await page.goto(BASE + '#/flow/entries', { waitUntil: 'load' });
  await settled(page);
  await openAddEntry(page);
  await page.locator('#entry-nl').fill('swim lessons $40 every 2 weeks on monday and thursday');
  await page.getByRole('button', { name: /Fill in/ }).click();
  await page.waitForTimeout(1200);
  const form = await page.locator('.modal-card').innerText();
  if (!/can only fall on one weekday/.test(form)) throw new Error('no word that the second weekday was dropped');
  await page.getByRole('button', { name: 'Save Entry' }).click();
  await page.waitForTimeout(800);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('cf_entries') || '[]').find((e) => e.desc === 'Swim lessons'));
  if (!saved) throw new Error('the entry was not saved');
  // 7 September is a Monday.
  if (JSON.stringify(saved.recurDays) !== '[1]' || saved.recurEvery !== 2) throw new Error('saved as ' + JSON.stringify({ days: saved.recurDays, every: saved.recurEvery }));
  await ctx.close();
});

// The dashboard's fixed-height lists cut their last visible row in half with
// nothing else to say the list went on. The bottom edge now fades while
// there's more below, and stops fading at the end.
await test('reports: fixed-height dashboard lists fade at the bottom only while more is below', async () => {
  const { ctx, page } = await ctxPage();
  await page.clock.setFixedTime(new Date(`${FIXTURE_YEAR}-12-17T12:00:00`));
  await page.goto(BASE + '#/reports', { waitUntil: 'load' });
  await settled(page);
  for (const sel of ['.bva-rows-wrap', '.dash-cat-bar-wrap']) {
    const box = page.locator(sel).first();
    if (await box.count() === 0) throw new Error(sel + ' is not on the page');
    await box.scrollIntoViewIfNeeded();
    const over = await box.evaluate((el) => el.scrollHeight > el.clientHeight + 4);
    if (!over) continue; // nothing hidden, nothing to fade
    if (!(await box.getAttribute('class')).includes('scroll-more')) throw new Error(sel + ' hides rows with no fade');
    await box.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await page.waitForTimeout(300);
    if ((await box.getAttribute('class')).includes('scroll-more')) throw new Error(sel + ' still fades at the end of the list');
  }
  await ctx.close();
});

// The four headline numbers each carry a sparkline of the year's shape. They
// are drawn from `summaries`, so a tile whose sparkline is missing or flat
// means the tile is reading a different year than the number beside it.
// A recurring entry records what you expect to pay; the actuals recorded
// against its occurrences record what it really cost. Nothing in the app used
// to read one against the other, so a bill that had quietly risen kept every
// projection past today too optimistic. The logic and its thresholds are
// covered in tests/drift.mjs — what is checked here is that the panel reads
// real app state, and that accepting a suggestion edits the entry.
//
// The fixture carries no overrides, so the drift is seeded for this test
// alone rather than added to the shared fixture, where it would move every
// total in every other suite. Hydro & gas (entry 7) is $185 a month on the
// 12th; three months at ~$240 is a rise worth reporting.
// Net worth is the one figure the app could not form before: it knew the debts
// and it knew what was in the accounts, but there was nowhere to record the
// house. The arithmetic is covered in tests/networth.mjs; what matters here is
// that the page adds up on screen, and that adding an asset moves it.
//
// Seeded per test rather than added to the shared fixture, which carries no
// assets — the empty state is a case worth keeping.
const NW_ASSETS = JSON.stringify([
  { id: 'a-house', name: 'House', kind: 'property', value: 65000000, asOf: '2026-09-01', note: '' },
  { id: 'a-truck', name: 'Truck', kind: 'vehicle', value: 2800000, asOf: '2026-09-01', note: '' },
]);
const withAssets = (stub) => stub.replace('goals: []', 'goals: [], assets: ' + NW_ASSETS);
// The figures on the page, as cents.
const nwRead = async (page) => page.evaluate(() => {
  const cents = (el) => {
    const t = (el ? el.textContent : '').replace(/[^0-9.\-]/g, '');
    return t ? Math.round(parseFloat(t) * 100) : null;
  };
  const parts = [...document.querySelectorAll('.nw-part')].map((p) => ({
    label: (p.querySelector('.lbl') || {}).textContent,
    amt: cents(p.querySelector('.nw-part-amt')),
  }));
  return { total: cents(document.querySelector('.nw-total')), parts,
           rows: document.querySelectorAll('.nw-asset-row').length };
});

// The month-level insight names one driver. These name each category that is
// spending unlike itself, which is the case a single driver cannot cover: a
// month can look ordinary in total while two categories have both moved.
//
// Groceries (entry 5) runs biweekly at $260, so Food averages a little over
// $560 a month. One September occurrence is overridden to $2,000, which is
// far enough out to be worth saying and nothing like a rounding wobble.
const ANOMALY_OVERRIDES = JSON.stringify({ 2026: { '5-2026-8-13': { actualAmount: 200000 } } });
const withAnomaly = (stub) => stub.replace('overridesByYr: {}', 'overridesByYr: ' + ANOMALY_OVERRIDES);

await test('alerts: a category spending unlike itself is reported, with what it is being judged against', async () => {
  const { ctx, page } = await ctxPage({ stub: withAnomaly });
  await page.goto(BASE + '#/alerts', { waitUntil: 'load' });
  await settled(page);
  const body = (await page.locator('.alerts-page').innerText()).replace(/\s+/g, ' ');
  if (!/Food/.test(body)) throw new Error('no finding names the category that moved: ' + body.slice(0, 400));
  if (!/average/i.test(body)) throw new Error('the finding does not say what it is comparing against: ' + body.slice(0, 400));
  await ctx.close();
});

await test('alerts: an ordinary month raises no category findings', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/alerts', { waitUntil: 'load' });
  await settled(page);
  const body = (await page.evaluate(() => [...document.querySelectorAll('.alerts-finding')]
    .map((e) => e.innerText.replace(/\s+/g, ' ')).join(' | '))) || '';
  // The fixture spends the same every month, so nothing is unlike itself.
  if (/above its \d+-month average|below its \d+-month average/.test(body)) {
    throw new Error('a steady household was told a category is unusual: ' + body);
  }
  await ctx.close();
});

// A repeating goal is a sinking fund: insurance every August, tax every
// quarter. The app could express one cycle and not the next — the date passed,
// the contribution entry ended with it, and the whole thing had to be made
// again by hand at the one moment nobody is thinking about next year.
//
// Seeded past its date, so opening the app is what rolls it.
const DUE_GOAL = JSON.stringify([{
  id: 'g-ins', name: 'Car insurance', target: 120000, saved: 120000, monthly: 10000,
  targetDate: '2026-03-01', repeatMonths: 12, entryId: null, payoutEntryId: null,
}]);
const withDueGoal = (stub) => stub.replace('goals: []', 'goals: ' + DUE_GOAL);

await test('goals: a repeating fund rolls itself to the next cycle', async () => {
  const { ctx, page } = await ctxPage({ stub: withDueGoal });
  await page.goto(BASE + '#/plan/goals', { waitUntil: 'load' });
  await settled(page);
  const body = (await page.locator('body').innerText()).replace(/\s+/g, ' ');
  if (!/Car insurance/.test(body)) throw new Error('the goal is gone: ' + body.slice(0, 300));
  // March 2026 has passed, so the fund is now saving for March 2027.
  if (/2026-03-01|Mar 1, 2026/.test(body)) {
    throw new Error('the goal is still pointed at the date that has gone: ' + body.slice(0, 300));
  }
  if (!/2027/.test(body)) throw new Error('no next cycle date on the page: ' + body.slice(0, 300));
  await ctx.close();
});

await test('goals: a goal that does not repeat is left where it is', async () => {
  const once = JSON.stringify([{
    id: 'g-roof', name: 'New roof', target: 500000, saved: 100000, monthly: 25000,
    targetDate: '2026-03-01', repeatMonths: 0, entryId: null, payoutEntryId: null,
  }]);
  const { ctx, page } = await ctxPage({ stub: (stub) => stub.replace('goals: []', 'goals: ' + once) });
  await page.goto(BASE + '#/plan/goals', { waitUntil: 'load' });
  await settled(page);
  const body = (await page.locator('body').innerText()).replace(/\s+/g, ' ');
  if (/2027/.test(body)) throw new Error('a one-shot goal was rolled forward: ' + body.slice(0, 300));
  await ctx.close();
});

await test('net worth: Today carries the figure, and says so plainly when there is none', async () => {
  // Seeded: the headline on Today must agree with the page it links to.
  const { ctx, page } = await ctxPage({ stub: withAssets });
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  await settled(page);
  const tile = page.locator('.glance-tile').filter({ hasText: 'Net worth' });
  if (await tile.count() === 0) throw new Error('no net worth tile on Today');
  const shown = (await tile.first().innerText()).replace(/\s+/g, ' ');
  if (!/\$[\d,]+/.test(shown)) throw new Error('the tile shows no figure: ' + shown);
  // The same arithmetic as Plan, not a second version of it.
  await page.goto(BASE + '#/plan/networth', { waitUntil: 'load' });
  await settled(page);
  const onPage = (await page.locator('.nw-total').innerText()).replace(/\s+/g, ' ').trim();
  if (!shown.includes(onPage)) {
    throw new Error(`Today says "${shown}" but Plan says "${onPage}"`);
  }
  await ctx.close();
});

await test('net worth: with nothing owned, the tile does not claim a total of zero', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  await settled(page);
  const tile = page.locator('.glance-tile').filter({ hasText: 'Net worth' });
  const shown = (await tile.first().innerText()).replace(/\s+/g, ' ');
  // The fixture has no assets and no debts. A household that has recorded
  // nothing has an unknown net worth, not a net worth of nothing.
  if (/\$0\.00/.test(shown)) throw new Error('the tile reports $0.00 with nothing recorded: ' + shown);
  if (!/Nothing recorded/i.test(shown)) throw new Error('no empty state on the tile: ' + shown);
  await ctx.close();
});

await test('net worth: the page adds up — what you own, plus cash, less what you owe', async () => {
  const { ctx, page } = await ctxPage({ stub: withAssets });
  await page.goto(BASE + '#/plan/networth', { waitUntil: 'load' });
  await settled(page);
  const nw = await nwRead(page);
  if (nw.rows !== 2) throw new Error('expected two assets listed, found ' + nw.rows);
  if (nw.parts.length !== 3) throw new Error('expected three parts, found ' + JSON.stringify(nw.parts));
  const [owned, cash, owed] = nw.parts.map((p) => p.amt);
  if (owned !== 67800000) throw new Error('assets total is ' + owned + ', not the 678,000 seeded');
  // The invariant, rather than a number copied from the fixture: whatever the
  // projection says is in the accounts, the headline is the three parts summed.
  if (nw.total !== owned + cash + owed) {
    throw new Error(`the headline ${nw.total} is not ${owned} + ${cash} + ${owed}`);
  }
  await ctx.close();
});

await test('net worth: adding an asset moves the figure', async () => {
  const { ctx, page } = await ctxPage({ stub: withAssets });
  await page.goto(BASE + '#/plan/networth', { waitUntil: 'load' });
  await settled(page);
  const before = await nwRead(page);
  await page.getByRole('button', { name: /Add asset/i }).click();
  await page.waitForTimeout(400);
  await page.locator('#asset-name').fill('Pension');
  await page.locator('#asset-value').fill('1250.50');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.waitForTimeout(700);
  const after = await nwRead(page);
  if (after.rows !== before.rows + 1) throw new Error('the asset was not added to the list');
  if (after.total !== before.total + 125050) {
    throw new Error(`net worth moved from ${before.total} to ${after.total}, not by the 1,250.50 added`);
  }
  await ctx.close();
});

await test('net worth: with nothing recorded it invites you to start, rather than showing a total of nothing', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/plan/networth', { waitUntil: 'load' });
  await settled(page);
  if (await page.locator('.nw-asset-row').count() !== 0) throw new Error('assets listed with none recorded');
  const body = await page.locator('body').innerText();
  if (!/Nothing recorded yet/i.test(body)) throw new Error('no empty state on the net worth page');
  await ctx.close();
});

const DRIFT_OVERRIDES = JSON.stringify({
  2026: {
    '7-2026-0-12': { actualAmount: 24000 },
    '7-2026-1-12': { actualAmount: 24500 },
    '7-2026-2-12': { actualAmount: 23800 },
  },
});
const withDrift = (stub) => stub.replace('overridesByYr: {}', 'overridesByYr: ' + DRIFT_OVERRIDES);

await test('dashboard: a bill whose actuals have drifted is reported with the figure it settled at', async () => {
  const { ctx, page } = await ctxPage({ stub: withDrift });
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  await settled(page);
  const row = page.locator('.drift-row').filter({ hasText: 'Hydro' });
  if (await row.count() === 0) throw new Error('the drifted-bills panel does not list Hydro & gas');
  const text = (await row.first().innerText()).replace(/\s+/g, ' ');
  // The median of 240.00 / 245.00 / 238.00, not the mean, and not the planned
  // figure it is replacing.
  if (!/240\.00/.test(text)) throw new Error('the row does not offer the settled figure: ' + text);
  if (!/185\.00/.test(text)) throw new Error('the row does not say what the entry currently claims: ' + text);
  await ctx.close();
});

await test('dashboard: accepting a drifted bill updates the entry it names', async () => {
  const { ctx, page } = await ctxPage({ stub: withDrift });
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  await settled(page);
  await page.locator('.drift-row').filter({ hasText: 'Hydro' }).locator('button').click();
  await page.waitForTimeout(900);
  // The row is gone, which is the whole point: the bill has been corrected.
  // It is worth asserting rather than assuming, because the edit path splits
  // the entry — the old definition keeps the months already paid, and it is
  // the one holding the actuals the suggestion was read from.
  if (await page.locator('.drift-row').filter({ hasText: 'Hydro' }).count() !== 0) {
    throw new Error('the bill is still listed as drifted after being corrected');
  }
  // And the money moved: the entry carries the settled figure from here on.
  await page.goto(BASE + '#/flow/entries', { waitUntil: 'load' });
  await settled(page);
  const listed = (await page.locator('body').innerText()).replace(/\s+/g, ' ');
  if (!/Hydro & gas/.test(listed)) throw new Error('Hydro & gas vanished from Entries after the update');
  if (!/240\.00/.test(listed)) throw new Error('no entry carries the corrected amount: ' + listed.slice(0, 300));
  await ctx.close();
});

await test('dashboard: with nothing recorded against a bill, the drifted panel stays away', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  await settled(page);
  if (await page.locator('.drift-row').count() !== 0) {
    throw new Error('the drifted-bills panel appeared with no actuals recorded anywhere');
  }
  await ctx.close();
});

await test('dashboard: each headline number has a sparkline of the twelve months behind it', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/reports', { waitUntil: 'load' });
  await settled(page);
  const tiles = page.locator('.kpi-tile');
  const n = await tiles.count();
  if (n !== 4) throw new Error('expected four headline tiles, found ' + n);
  for (let i = 0; i < n; i++) {
    const label = (await tiles.nth(i).locator('.lbl').innerText()).trim();
    const svg = tiles.nth(i).locator('svg.sparkline-svg');
    if (await svg.count() === 0) throw new Error('"' + label + '" has no sparkline');
    const d = await svg.locator('path').last().getAttribute('d');
    const pts = (d || '').trim().split(/\s+/);
    if (pts.length !== 12) throw new Error('"' + label + '" plots ' + pts.length + ' points, not the twelve months');
    const ys = pts.map((p) => parseFloat(p.split(',')[1]));
    if (new Set(ys.map((y) => y.toFixed(1))).size < 2) throw new Error('"' + label + '" draws a flat line — it is not reading the monthly figures');
  }
  await ctx.close();
});

// The second coverage sweep came off the app itself rather than the Help page:
// every named, visible control on every route at both widths, minus every name
// any test mentions. Sixty were left. Most were navigation the layout sweep
// already walks; these are the ones with behaviour behind them.

// Customize is how a household decides what Today is. Only its Escape key was
// tested — not that unticking a panel takes it off the page, and not that the
// choice survives, which is the part that is a household field and syncs.
await test('dashboard: unticking a panel in Customize takes it off Reports, and re-ticking brings it back', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/reports', { waitUntil: 'load' });
  await settled(page);
  if (await page.locator('.kpi-tile').count() !== 4) throw new Error('the KPI tiles are not on Reports to begin with');
  await page.getByRole('button', { name: /Customize/ }).first().click();
  await page.locator('.customize-list').waitFor();
  const row = page.locator('.customize-item', { hasText: 'KPI tiles' }).first();
  await row.locator('input[type=checkbox]').uncheck();
  await page.getByRole('button', { name: 'Done' }).click();
  await page.waitForTimeout(700);
  if (await page.locator('.kpi-tile').count() !== 0) throw new Error('the tiles are still on the page after being unticked');
  // The choice is a household field, so what makes it stick is that it is
  // written and then synced. This asserts the write; that the field reaches
  // Supabase is tests/payload-fields.mjs and the cloud-sync suite. A reload
  // cannot show it here — the stub answers every load_household with the same
  // fixed payload, so a reload restores the fixture, not the household.
  const hidden = await page.evaluate(() => { try { return JSON.parse(localStorage.getItem('cf_dash_hidden')); } catch { return null; } });
  if (!hidden || hidden.kpis !== true) throw new Error('the choice was not written to cf_dash_hidden: ' + JSON.stringify(hidden));
  // And it is a choice, not a one-way door.
  await page.getByRole('button', { name: /Customize/ }).first().click();
  await page.locator('.customize-list').waitFor();
  await page.locator('.customize-item', { hasText: 'KPI tiles' }).first().locator('input[type=checkbox]').check();
  await page.getByRole('button', { name: 'Done' }).click();
  await page.waitForTimeout(700);
  if (await page.locator('.kpi-tile').count() !== 4) throw new Error('re-ticking did not bring the tiles back');
  await ctx.close();
});

await test('dashboard: Customize reorders the panels, and the order is what Today renders', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  await settled(page);
  await page.getByRole('button', { name: /Customize/ }).first().click();
  await page.locator('.customize-list').waitFor();
  const labels = () => page.locator('.customize-item .customize-label').allInnerTexts();
  const before = await labels();
  // The second panel moved above the first: the one move whose result cannot
  // be confused with the default order.
  await page.locator('.customize-item').nth(1).getByRole('button', { name: 'Move up' }).click();
  await page.waitForTimeout(400);
  const after = await labels();
  if (after[0] !== before[1] || after[1] !== before[0]) {
    throw new Error('Move up did not swap the first two: ' + JSON.stringify(before.slice(0, 2)) + ' -> ' + JSON.stringify(after.slice(0, 2)));
  }
  await page.getByRole('button', { name: 'Done' }).click();
  await page.waitForTimeout(600);
  const order = await page.evaluate(() => { try { return JSON.parse(localStorage.getItem('cf_dash_order')); } catch { return null; } });
  // Today leads with Balance today, then Safe to spend: the move puts Safe
  // to spend first.
  if (!Array.isArray(order) || order[0] !== 'safeToSpend') {
    throw new Error('cf_dash_order does not lead with the panel that was moved up: ' + JSON.stringify(order && order.slice(0, 3)));
  }
  // Reopening reads the stored order back rather than the default one. (Not a
  // reload: the stub answers every load with the same fixture — see the test
  // above.)
  await page.getByRole('button', { name: /Customize/ }).first().click();
  await page.locator('.customize-list').waitFor();
  const reopened = await labels();
  if (reopened[0] !== after[0]) throw new Error('reopening Customize shows ' + reopened[0] + ' on top again, not the panel that was moved up');
  await page.getByRole('button', { name: 'Done' }).click();
  await ctx.close();
});

// The "vs Prior Year" column used to be a dead end: one number, and no way to
// ask what was behind it. The claim the drill-down makes is arithmetic — the
// drivers it lists add up to that number, and a category's entries add up to
// the category — so that is what this drives, at both levels and against the
// cell it was opened from. A breakdown that does not reconcile sends a reader
// hunting for money that was never missing.
//
// The household needs a category where two entries moved, or the second level
// has nothing to open: the shared fixture's movers are one apiece. A Personal
// expense that stops in June gives Personal a second mover beside the summer
// holiday that only ever happens once.
const skiPass = JSON.stringify([{
  id: 901, desc: 'Ski pass', type: 'expense', amount: 12000, category: 'Personal',
  repeats: true, recurUnit: 'month', recurEvery: 1,
  startDate: `${FIXTURE_YEAR}-01-07`, recurEnd: `${FIXTURE_YEAR}-06-07`, notes: ''
}]);
await test('dashboard: the year-over-year change opens onto the lines that drove it, and they add up', async () => {
  const { ctx, page } = await ctxPage({
    stub: (t) => spansYearEnd(t.replace('const payload = {', `entries.push(...${skiPass}); const payload = {`))
  });
  await page.goto(BASE + '#/reports', { waitUntil: 'load' });
  await settled(page);
  // fmt() writes negatives as a leading minus, never parentheses, so the
  // stripped string is already signed.
  const cents = (t) => Math.round(parseFloat(String(t).replace(/\u2212/g, '-').replace(/[^0-9.-]/g, '')) * 100);

  const drill = page.locator('.yoy-drill-btn');
  if (await drill.count() !== 1) throw new Error(`two budget years give ${await drill.count()} openable changes, expected 1`);
  // The cell's visible text is a bare amount; the button has to say what it
  // opens and which two years it is about, or it is "+$8,525.00" to a reader
  // who cannot see the row it sits in.
  const label = await drill.getAttribute('aria-label');
  if (!new RegExp(`from ${FIXTURE_YEAR} to ${FIXTURE_YEAR + 1}`).test(label || '')) {
    throw new Error('the change does not name its two years to a screen reader: ' + label);
  }
  const cellTotal = cents(await drill.innerText());
  await drill.click();
  await page.locator('.yoy-detail-card').waitFor();

  const read = () => page.evaluate(() => {
    const num = (t) => Math.round(parseFloat(String(t).replace(/\u2212/g, '-').replace(/[^0-9.-]/g, '')) * 100);
    const effect = (tr) => num(tr.querySelector('td:last-child').innerText);
    const groups = [];
    document.querySelectorAll('.yoy-detail-card tbody tr').forEach((tr) => {
      if (tr.classList.contains('yoyd-child-tr')) groups[groups.length - 1].kids.push(effect(tr));
      else groups.push({ name: tr.querySelector('.yoyd-name').innerText.trim(), effect: effect(tr), kids: [] });
    });
    return { groups, foot: num(document.querySelector('[data-yoyd-total]').innerText) };
  });

  const { groups, foot } = await read();
  if (groups.length < 3) throw new Error(`only ${groups.length} drivers listed for a year that moved`);
  // The list is capped and the remainder rolled into one row, so what is on
  // screen still has to sum to the cell — that is the whole point of rolling
  // up rather than truncating. Both states are checked below.
  const summed = groups.reduce((a, g) => a + g.effect, 0);
  if (summed !== foot || foot !== cellTotal) {
    throw new Error(`the drivers do not reconcile: rows ${summed}, the modal's own total ${foot}, the cell it came from ${cellTotal}`);
  }
  // Biggest effect first — the whole point of the list is that its top is
  // where the year went.
  const mags = groups.map((g) => Math.abs(g.effect));
  if (mags.some((m, i) => i > 0 && m > mags[i - 1])) throw new Error('the drivers are not sorted by what they did: ' + mags.join(', '));

  // Second level: the entries inside a category, which must add up to it.
  const expanders = page.locator('.yoyd-expand');
  if (await expanders.count() === 0) throw new Error('no category offers the entries behind it');
  await expanders.first().click();
  await page.waitForTimeout(300);
  const opened = (await read()).groups.filter((g) => g.kids.length);
  if (opened.length !== 1) throw new Error(`expanding one category opened ${opened.length}`);
  const [g] = opened;
  if (g.kids.length < 2) throw new Error(`${g.name} opened onto ${g.kids.length} entry — a triangle onto a copy of the row above it`);
  const kidSum = g.kids.reduce((a, b) => a + b, 0);
  if (kidSum !== g.effect) throw new Error(`${g.name}'s entries come to ${kidSum}, the category says ${g.effect}`);

  // Escape closes it, like every other dialog here.
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  if (await page.locator('.yoy-detail-card').count() !== 0) throw new Error('Escape left the breakdown open');
  // And it does not remember which rows were open: a fresh comparison opens
  // collapsed rather than carrying the last one's disclosure state.
  await drill.click();
  await page.locator('.yoy-detail-card').waitFor();
  if (await page.locator('.yoyd-child-tr').count() !== 0) throw new Error('reopening the breakdown still has a category expanded');
  await ctx.close();
});

// Twice now this sheet has been shipped with the Effect column — the figure
// the whole thing is built to show — pushed off the right edge: once on a
// phone, once on a desktop with a long description in the household. Both
// times it rendered fine against the sparse fixture and broke against a real
// one, so this drives a household with eleven movers and a forty-character
// description, and asserts the property rather than the appearance: nothing
// in the sheet may overflow it sideways, at any width.
//
// It also pins the roll-up's arithmetic in both states. Collapsed, the eight
// biggest plus "All other movements" must sum to the cell; expanded, all
// eleven must sum to the same figure. A cap that did not carry its remainder
// would pass the first and fail the second.
const busyYear = JSON.stringify([
  { id: 911, desc: 'Consulting retainer — Northwind Logistics', type: 'income', amount: 140000, category: 'Income', repeats: true, recurUnit: 'month', recurEvery: 1, startDate: `${FIXTURE_YEAR}-05-01`, recurEnd: `${FIXTURE_YEAR}-12-01`, notes: '' },
  { id: 912, desc: 'Daycare', type: 'expense', amount: 90000, category: 'Childcare', repeats: true, recurUnit: 'month', recurEvery: 1, startDate: `${FIXTURE_YEAR}-02-01`, recurEnd: `${FIXTURE_YEAR}-11-01`, notes: '' },
  { id: 913, desc: 'Home insurance premium', type: 'expense', amount: 18500, category: 'Insurance', repeats: true, recurUnit: 'month', recurEvery: 1, startDate: `${FIXTURE_YEAR}-03-01`, recurEnd: `${FIXTURE_YEAR}-08-01`, notes: '' },
  { id: 914, desc: 'Vet bills', type: 'expense', amount: 24000, category: 'Farm / Animals', repeats: true, recurUnit: 'month', recurEvery: 3, startDate: `${FIXTURE_YEAR}-02-11`, notes: '' },
  { id: 915, desc: 'Roof repair', type: 'expense', amount: 650000, category: 'Housing', repeats: false, startDate: `${FIXTURE_YEAR}-08-03`, notes: '' },
  { id: 916, desc: 'New laptop', type: 'expense', amount: 240000, category: 'Subscriptions', repeats: false, startDate: `${FIXTURE_YEAR}-10-03`, notes: '' },
  { id: 917, desc: 'Transit pass', type: 'expense', amount: 14500, category: 'Transportation', repeats: true, recurUnit: 'month', recurEvery: 1, startDate: `${FIXTURE_YEAR}-01-02`, recurEnd: `${FIXTURE_YEAR}-07-02`, notes: '' },
  // A second mover inside Insurance, so one category has a disclosure
  // triangle. Without it the tap-target check below has nothing to measure
  // and passes by finding nothing — which is how it first went green against
  // the very clip it exists to catch.
  { id: 918, desc: 'Umbrella policy', type: 'expense', amount: 4200, category: 'Insurance', repeats: true, recurUnit: 'month', recurEvery: 1, startDate: `${FIXTURE_YEAR}-04-01`, recurEnd: `${FIXTURE_YEAR}-10-01`, notes: '' }
]);
for (const [label, opts] of [['on a phone', { touch: true }], ['on a desktop', {}]]) {
  await test(`dashboard: a busy year's breakdown fits the sheet ${label}, and the roll-up still adds up`, async () => {
    const { ctx, page } = await ctxPage(Object.assign({
      stub: (t) => spansYearEnd(t.replace('const payload = {', `entries.push(...${busyYear}); const payload = {`))
    }, opts));
    await page.goto(BASE + '#/reports', { waitUntil: 'load' });
    await settled(page);
    const drill = page.locator('.yoy-drill-btn').first();
    const cellTotal = Math.round(parseFloat((await drill.innerText()).replace(/\u2212/g, '-').replace(/[^0-9.-]/g, '')) * 100);
    await drill.click();
    await page.locator('.yoy-detail-card').waitFor();

    // Nothing in the sheet may stick out of it, and the sheet may not stick
    // out of the window. Measured rather than eyeballed, because the two
    // times this broke it looked plausible in a screenshot of the sparse
    // fixture.
    const over = await page.evaluate(() => {
      const card = document.querySelector('.yoy-detail-card');
      const cr = card.getBoundingClientRect();
      const out = [];
      if (Math.round(cr.right) > document.documentElement.clientWidth) out.push('the sheet itself');
      card.querySelectorAll('*').forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.width && (r.right > cr.right + 1 || r.left < cr.left - 1)) {
          out.push(`${el.className || el.tagName} (${Math.round(r.left)}\u2013${Math.round(r.right)} vs sheet ${Math.round(cr.left)}\u2013${Math.round(cr.right)})`);
        }
      });
      return { out: out.slice(0, 4), scroll: card.scrollWidth - card.clientWidth };
    });
    if (over.out.length) throw new Error(`the breakdown overflows its sheet ${label}: ` + over.out.join('; '));
    if (over.scroll > 0) throw new Error(`the breakdown scrolls sideways ${label} by ${over.scroll}px`);

    // Every line in a row shares one left edge. The disclosure triangle used
    // to sit in the flow with an empty spacer beside the rows that had none,
    // which lined the names up but left the kind and the amounts beneath them
    // starting 18px further left — two left edges per row, and the rows with
    // a triangle made it obvious. It hangs in a gutter now.
    const edges = await page.evaluate(() => {
      const xs = { name: new Set(), meta: new Set() };
      document.querySelectorAll('.yoy-detail-card tbody tr:not(.yoyd-child-tr)').forEach((tr) => {
        const n = tr.querySelector('.yoyd-name'), k = tr.querySelector('.yoyd-kind');
        if (n) xs.name.add(Math.round(n.getBoundingClientRect().left));
        if (k) xs.meta.add(Math.round(k.getBoundingClientRect().left));
      });
      return { name: [...xs.name], meta: [...xs.meta] };
    });
    if (edges.name.length !== 1) throw new Error('names start at ' + edges.name.length + ' different x: ' + edges.name.join(', '));
    if (edges.meta.length !== 1) throw new Error('the line under each name starts at ' + edges.meta.length + ' different x: ' + edges.meta.join(', '));
    if (edges.name[0] !== edges.meta[0]) throw new Error(`a row's two lines do not share a left edge: name at ${edges.name[0]}, the line under it at ${edges.meta[0]}`);

    // No figure may be truncated. An ellipsised description is still a
    // description; an ellipsised "$11,200.…" is a number nobody can check the
    // arithmetic with, and checking the arithmetic is what this sheet is for.
    const cut = await page.evaluate(() => [...document.querySelectorAll('.yoy-detail-card .yoy-num')]
      .filter((el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).textOverflow === 'ellipsis')
      .map((el) => el.innerText.trim()).slice(0, 3));
    if (cut.length) throw new Error('money is being truncated: ' + cut.join(', '));

    const sum = () => page.evaluate(() => {
      const num = (t) => Math.round(parseFloat(String(t).replace(/\u2212/g, '-').replace(/[^0-9.-]/g, '')) * 100);
      const rows = [...document.querySelectorAll('.yoy-detail-card tbody tr:not(.yoyd-child-tr)')];
      return { n: rows.length, total: rows.reduce((a, tr) => a + num(tr.querySelector('td:last-child').innerText), 0) };
    });
    // The disclosure triangle is 12px and clears the 44px floor on a padded
    // halo. Measured through every clipping ancestor rather than off its own
    // ::after: moving it into the gutter put it inside a cell that clipped,
    // and the halo went from 46x45 to 29x30 with nothing about the element
    // itself saying so.
    const expander = page.locator('.yoyd-expand').first();
    if (await expander.count() === 0) throw new Error('no category in this household offers a disclosure triangle, so the tap target below is unmeasured');
    if (opts.touch) {
      // Into view first: the clipping ancestors include the scrolling sheet,
      // so measuring a row that is still below the fold intersects the halo
      // with nothing and reports a negative height.
      await expander.scrollIntoViewIfNeeded();
      const tap = await expander.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const inset = Math.abs(parseFloat(getComputedStyle(el, '::after').top) || 0);
        const halo = { left: r.left - inset, right: r.right + inset, top: r.top - inset, bottom: r.bottom + inset };
        for (let n = el.parentElement; n; n = n.parentElement) {
          const cs = getComputedStyle(n);
          if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') {
            const b = n.getBoundingClientRect();
            halo.left = Math.max(halo.left, b.left); halo.right = Math.min(halo.right, b.right);
            halo.top = Math.max(halo.top, b.top); halo.bottom = Math.min(halo.bottom, b.bottom);
          }
        }
        return { w: Math.round(halo.right - halo.left), h: Math.round(halo.bottom - halo.top) };
      });
      if (tap.w < 44 || tap.h < 44) throw new Error(`the disclosure triangle is ${tap.w}x${tap.h} to a thumb, under the 44px floor`);
    }

    const collapsed = await sum();
    if (collapsed.total !== cellTotal) throw new Error(`collapsed, ${collapsed.n} rows come to ${collapsed.total}, the cell says ${cellTotal}`);
    const showAll = page.getByRole('button', { name: /Show all \d+ lines/ });
    if (await showAll.count() === 0) throw new Error('a year with more movers than the cap offers no way to see them all');
    await showAll.click();
    await page.waitForTimeout(300);
    const expanded = await sum();
    if (expanded.n <= collapsed.n) throw new Error(`"Show all" listed ${expanded.n} rows, no more than the ${collapsed.n} already shown`);
    if (expanded.total !== cellTotal) throw new Error(`expanded, ${expanded.n} rows come to ${expanded.total}, the cell says ${cellTotal}`);
    await ctx.close();
  });
}

// A bar on Today says Personal is $5,580 and, until now, said nothing else.
//
// The drill-down is only worth having if the lines behind the bar reconcile to
// it, so the numbers here are checked against the fixture rather than against
// the sheet's own arithmetic. That distinction matters: categoryDetail derives
// its headline total by summing the same rows it renders, so a check that the
// rows add up to the headline can only ever fail on a rendering mistake. The
// bar comes from a separate pass over the flow, and Gym membership is twelve
// known payments of a known amount, so those two are what the sheet is held to.
//
// Personal is the category with three entries in it, two of them recurring at
// different cadences and one a single summer holiday, so the sort, the drawer
// and the one-off row are all exercised by one open. Which events group into
// which line is decided in tests/cat-detail.mjs, against entries that share a
// description and dates that were renamed — cases the fixture does not have.
await test('dashboard: a top-expense category opens onto the payments behind it, and they add up', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/reports', { waitUntil: 'load' });
  await settled(page);
  const cents = (t) => Math.round(parseFloat(String(t).replace(/\u2212/g, '-').replace(/[^0-9.-]/g, '')) * 100);

  const bars = page.locator('.dash-cat-open');
  if (await bars.count() < 2) throw new Error(`the categories widget offers ${await bars.count()} openable bars`);
  // The row is a label and an amount. A screen reader gets those two and
  // nothing that says pressing it does anything, so the button has to say it.
  const label = await bars.first().getAttribute('aria-label');
  if (!/show the expenses behind it/.test(label || '')) {
    throw new Error('a category bar does not say what pressing it does: ' + label);
  }

  const bar = bars.filter({ hasText: 'Personal' }).first();
  if (await bar.count() === 0) throw new Error('the fixture has no Personal bar to open');
  const barTotal = cents(await bar.innerText());
  await bar.click();
  const card = page.locator('.catd-card');
  await card.waitFor();
  if ((await card.locator('.modal-title-lg').innerText()).trim() !== 'Personal') {
    throw new Error(`opened Personal and the sheet is titled ${await card.locator('.modal-title-lg').innerText()}`);
  }

  const read = () => page.evaluate(() => {
    const num = (t) => Math.round(parseFloat(String(t).replace(/\u2212/g, '-').replace(/[^0-9.-]/g, '')) * 100);
    const card = document.querySelector('.catd-card');
    return {
      total: num(card.querySelector('.catd-summary-amt').innerText),
      sub: card.querySelector('.catd-summary-sub').innerText.trim(),
      rows: [...card.querySelectorAll('.catd-row')].map((r) => ({
        desc: r.querySelector('.catd-desc').innerText.trim(),
        count: r.querySelector('.catd-count').innerText.trim(),
        total: num(r.querySelector('.catd-amt').innerText),
        occs: [...r.querySelectorAll('.catd-occ')].map((o) => num(o.querySelector('.catd-occ-amt').innerText))
      }))
    };
  });

  const sheet = await read();
  // The bar is computed by a separate pass over the flow, so this is the one
  // check that pits two independent sums of the same payments against each
  // other. A grouping that drops or double-counts an occurrence shows up here.
  if (sheet.total !== barTotal) throw new Error(`the bar says ${barTotal}, the sheet it opens says ${sheet.total}`);
  // The lines are the three entries the household files under Personal — not
  // two (a grouping that merged them) and not thirty-odd (one per payment).
  const descs = sheet.rows.map((r) => r.desc).sort();
  if (descs.join(' | ') !== 'Dining out | Gym membership | Summer vacation') {
    throw new Error('Personal opened onto ' + (descs.join(' | ') || 'nothing'));
  }
  // Twelve monthly payments of $55.00, known from the fixture rather than
  // from the sheet. This is the arithmetic the drawer below has to match.
  const gym = sheet.rows.find((r) => r.desc === 'Gym membership');
  if (gym.total !== 12 * 5500) throw new Error(`Gym membership comes to ${gym.total}, and twelve months at $55.00 is ${12 * 5500}`);
  if (gym.count !== '12 payments') throw new Error(`Gym membership says "${gym.count}", not 12 payments`);
  // The holiday happened once, so its row shows the day rather than a count —
  // there is no drawer behind it to open.
  const hol = sheet.rows.find((r) => r.desc === 'Summer vacation');
  if (hol.total !== 180000) throw new Error(`Summer vacation comes to ${hol.total}, not 180000`);
  if (/payment/.test(hol.count)) throw new Error(`a one-off line is labelled "${hol.count}" instead of its date`);
  // Every line says how many payments it is, or which day it was. A blank
  // there is a triangle onto nothing. Checked over all the rows, not just the
  // one-offs, so it cannot pass by finding nothing to look at.
  const blank = sheet.rows.filter((r) => !r.count);
  if (blank.length) throw new Error(`${blank.length} line(s) say neither a count nor a date: ` + blank.map((r) => r.desc).join(', '));
  // Biggest first: what a reader wants from a breakdown is which payment it
  // mostly is. Dining out outspends the holiday, which outspends the gym.
  const mags = sheet.rows.map((r) => r.total);
  if (mags.some((m, i) => i > 0 && m > mags[i - 1])) throw new Error('the lines are not sorted by size: ' + mags.join(', '));
  if (sheet.rows[0].desc !== 'Dining out') throw new Error('the largest line is ' + sheet.rows[0].desc);
  // The headline count is every payment in the category, not every line.
  if (!/across \d+ payments in 2026/.test(sheet.sub)) throw new Error('the sheet does not say what it is counting: ' + sheet.sub);

  // The dates inside a recurring line. Twelve figures of $55.00, because the
  // row above them is twelve months of it — a drawer showing the entry's
  // amount once, or the same figure with the per-date edits lost, fails here.
  const heads = page.locator('.catd-row-head');
  const gymHead = heads.filter({ hasText: 'Gym membership' }).first();
  await gymHead.click();
  await page.waitForTimeout(250);
  const opened = (await read()).rows.filter((r) => r.occs.length);
  if (opened.length !== 1) throw new Error(`opening one line expanded ${opened.length}`);
  const [row] = opened;
  if (row.desc !== 'Gym membership') throw new Error('pressing Gym membership expanded ' + row.desc);
  if (row.occs.length !== 12) throw new Error(`Gym membership says 12 payments and lists ${row.occs.length}`);
  if (row.occs.some((o) => o !== 5500)) throw new Error('a gym payment is not $55.00: ' + row.occs.join(', '));
  // A one-off line has nothing to open, and pressing it must not pretend
  // otherwise by opening an empty drawer.
  await heads.filter({ hasText: 'Summer vacation' }).first().click();
  await page.waitForTimeout(250);
  const stillOne = (await read()).rows.filter((r) => r.occs.length);
  if (stillOne.length !== 1 || stillOne[0].desc !== 'Gym membership') {
    throw new Error('pressing a one-off line opened a drawer: ' + stillOne.map((r) => r.desc).join(', '));
  }

  // Escape closes it, and reopening starts collapsed rather than remembering.
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);
  if (await page.locator('.catd-card').count() !== 0) throw new Error('Escape left the breakdown open');
  await bar.click();
  await card.waitFor();
  if (await page.locator('.catd-occ').count() !== 0) throw new Error('reopening the breakdown still has a line expanded');

  // Done closes it too — Escape is not discoverable on a touch device.
  await card.getByRole('button', { name: 'Done', exact: true }).click();
  await page.waitForTimeout(250);
  if (await page.locator('.catd-card').count() !== 0) throw new Error('Done left the breakdown open');

  // And the pie view of the same widget opens the same sheet. Two views of one
  // number, one of them silently not clickable, is the shape this would rot
  // into — and the pie is the one a reader is more likely to poke at.
  const widget = page.locator('.cf-card', { hasText: 'Top Expense Categories' }).first();
  await widget.getByRole('button', { name: 'Pie', exact: true }).click();
  await page.waitForTimeout(500);
  const slices = widget.locator('path.dash-cat-slice');
  if (await slices.count() < 3) throw new Error(`the pie has ${await slices.count()} slices to open`);
  // A wedge has no name of its own and its drawn label is a percentage, so it
  // has to carry the category and the amount for anyone not looking at it.
  const sliceLabel = await slices.first().getAttribute('aria-label');
  if (!/show the expenses behind it/.test(sliceLabel || '')) {
    throw new Error('a pie slice does not say what it opens: ' + sliceLabel);
  }
  // Operated by keyboard, not just by pointer. A path is not focusable and
  // carries no role, so both halves are asserted: that it is in the tab order
  // at all — .focus() succeeds on tabindex="-1" too, so pressing Enter proves
  // only the handler — and that Enter then opens it.
  const tabbable = await slices.first().evaluate((el) => ({ tab: el.getAttribute('tabindex'), role: el.getAttribute('role') }));
  if (tabbable.tab !== '0') throw new Error(`a pie slice has tabindex="${tabbable.tab}", so it cannot be tabbed to`);
  if (tabbable.role !== 'button') throw new Error(`a pie slice is announced as "${tabbable.role}", not a button`);
  await slices.first().focus();
  await page.keyboard.press('Enter');
  await card.waitFor();
  const slicedTotal = cents(await card.locator('.catd-summary-amt').innerText());
  const sliceName = (await card.locator('.modal-title-lg').innerText()).trim();
  const barFor = page.locator('.dash-cat-open').filter({ hasText: sliceName });
  await card.getByRole('button', { name: 'Done', exact: true }).click();
  await page.waitForTimeout(250);
  await widget.getByRole('button', { name: 'Bars', exact: true }).click();
  await page.waitForTimeout(300);
  if (cents(await barFor.first().innerText()) !== slicedTotal) {
    throw new Error(`the ${sliceName} slice opens ${slicedTotal}, its bar says ${cents(await barFor.first().innerText())}`);
  }
  await ctx.close();
});

// The sheet is opened from a widget on Today, the most-used screen on a phone.
// It has fit nothing until it has been measured there, against descriptions of
// the length real ones are and against a category with enough lines in it to
// scroll — both of which the fixture is too tidy to provide.
//
// The interesting failure is invisible to a rect: text that is nowrap and not
// ellipsised spills silently over the columns beside it while its own box stays
// exactly where it was. So the property asserted is not "nothing sticks out of
// the sheet" — it is that anything wider than its box is ellipsising, and that
// no figure is among them.
const longHousing = JSON.stringify([
  { id: 941, desc: 'Municipal property tax — Cariboo Regional District', type: 'expense', amount: 84500, category: 'Housing', repeats: true, recurUnit: 'month', recurEvery: 3, startDate: `${FIXTURE_YEAR}-02-15`, notes: '' },
  { id: 942, desc: 'Home & contents insurance — annual renewal', type: 'expense', amount: 142000, category: 'Housing', repeats: false, startDate: `${FIXTURE_YEAR}-04-02`, notes: '' },
  { id: 943, desc: 'Septic tank inspection and pump-out', type: 'expense', amount: 47500, category: 'Housing', repeats: false, startDate: `${FIXTURE_YEAR}-05-19`, notes: '' },
  { id: 944, desc: 'Woodstove chimney sweep', type: 'expense', amount: 21000, category: 'Housing', repeats: false, startDate: `${FIXTURE_YEAR}-09-08`, notes: '' },
  { id: 945, desc: 'Snow clearing — driveway contract', type: 'expense', amount: 36000, category: 'Housing', repeats: true, recurUnit: 'month', recurEvery: 1, startDate: `${FIXTURE_YEAR}-01-05`, recurEnd: `${FIXTURE_YEAR}-03-05`, notes: '' },
  { id: 946, desc: 'Gutter repair', type: 'expense', amount: 68000, category: 'Housing', repeats: false, startDate: `${FIXTURE_YEAR}-10-21`, notes: '' },
  { id: 947, desc: 'Well pump service', type: 'expense', amount: 53000, category: 'Housing', repeats: false, startDate: `${FIXTURE_YEAR}-06-30`, notes: '' }
]);
await test('dashboard: the category breakdown fits the sheet on a phone', async () => {
  const { ctx, page } = await ctxPage({
    touch: true,
    stub: (t) => t.replace('const payload = {', `entries.push(...${longHousing}); const payload = {`)
  });
  await page.goto(BASE + '#/reports', { waitUntil: 'load' });
  await settled(page);
  const housing = page.locator('.dash-cat-open').filter({ hasText: 'Housing' }).first();
  if (await housing.count() === 0) throw new Error('the fixture has no Housing bar to open');
  await housing.click();
  const card = page.locator('.catd-card');
  await card.waitFor();
  if (await page.locator('.catd-row').count() < 8) {
    throw new Error(`Housing opened onto ${await page.locator('.catd-row').count()} lines — too few to make the sheet scroll, so nothing below is measured`);
  }
  await page.locator('.catd-row-head').first().click();
  await page.waitForTimeout(300);

  // Text wider than its own box overlaps whatever is beside it. One element is
  // allowed to be in that state — the description — and only because it
  // ellipsises, which is what says "cut short" to the reader rather than
  // running the next column's figure through the middle of it.
  const spill = await page.evaluate(() => [...document.querySelector('.catd-card').querySelectorAll('*')]
    .filter((el) => el.scrollWidth > el.clientWidth + 1)
    .filter((el) => { const cs = getComputedStyle(el); return cs.textOverflow !== 'ellipsis' || cs.overflow === 'visible'; })
    .map((el) => `${el.className || el.tagName} (${el.scrollWidth} in ${el.clientWidth})`).slice(0, 4));
  if (spill.length) throw new Error('content spills over its neighbours without being cut short: ' + spill.join('; '));

  // And money is never the thing cut short. An ellipsised description is still
  // a description; an ellipsised "$1,420.…" is a number nobody can add up, and
  // adding them up is what this sheet is for.
  const cut = await page.evaluate(() => [...document.querySelectorAll('.catd-amt, .catd-occ-amt, .catd-summary-amt, .catd-count, .catd-occ-date')]
    .filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.innerText.trim()).slice(0, 3));
  if (cut.length) throw new Error('a figure is being truncated: ' + cut.join(', '));

  // Nothing may stick out of the sheet sideways either.
  const over = await page.evaluate(() => {
    const card = document.querySelector('.catd-card');
    const cr = card.getBoundingClientRect();
    const out = [];
    if (Math.round(cr.right) > document.documentElement.clientWidth) out.push('the sheet itself');
    card.querySelectorAll('*').forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.width && (r.right > cr.right + 1 || r.left < cr.left - 1)) out.push(`${el.className || el.tagName}`);
    });
    return { out: out.slice(0, 4), scroll: card.scrollWidth - card.clientWidth };
  });
  if (over.out.length) throw new Error('the breakdown overflows its sheet: ' + over.out.join('; '));
  if (over.scroll > 0) throw new Error(`the breakdown scrolls sideways by ${over.scroll}px`);

  // The way out has to be reachable without scrolling to the end of a long
  // category — the same reason the year-over-year sheet's Done is sticky. The
  // sheet is deliberately scrollable here, or this passes on a short list.
  if (await card.evaluate((el) => el.scrollHeight <= el.clientHeight + 1)) {
    throw new Error('the sheet does not scroll, so a sticky Done is untested');
  }
  const done = card.getByRole('button', { name: 'Done', exact: true });
  const inView = await done.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return r.top >= 0 && r.bottom <= window.innerHeight + 1;
  });
  if (!inView) throw new Error('Done is off screen before the reader has scrolled');
  await ctx.close();
});

// Selecting rows and acting on all of them at once writes `completed`, which
// is a household field. Nothing drove it.
await test('flow: selecting every row and marking the month paid marks all of them, and clearing lets go', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
  await settled(page);
  const paidCount = () => page.evaluate(() => {
    try { return Object.values(JSON.parse(localStorage.getItem('cf_completed') || '{}')).filter(Boolean).length; } catch { return -1; }
  });
  const before = await paidCount();
  const rows = await page.locator('tr.budget-tr, .ledger-row').count();
  await page.locator('[aria-label="Select all rows"]').first().click();
  await page.waitForTimeout(400);
  const markPaid = page.getByRole('button', { name: /Mark paid/ }).first();
  if (await markPaid.count() === 0) throw new Error('selecting every row offers no bulk action');
  await markPaid.click();
  await page.waitForTimeout(800);
  const after = await paidCount();
  if (after <= before) throw new Error('marking the month paid marked nothing (' + before + ' -> ' + after + ')');
  if (rows > 0 && after - before < 2) throw new Error('a bulk action over ' + rows + ' rows marked only ' + (after - before));
  // Clearing the selection puts the bulk bar away without undoing the work.
  const clear = page.getByRole('button', { name: 'Clear selection' }).first();
  if (await clear.count() > 0) {
    await clear.click();
    await page.waitForTimeout(500);
    if (await page.getByRole('button', { name: /Mark paid/ }).count() > 0) throw new Error('the bulk bar is still up after clearing the selection');
    if (await paidCount() !== after) throw new Error('clearing the selection unmarked what was just marked');
  }
  await ctx.close();
});

await test('flow: the month arrows either side of the strip step a month at a time', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
  await settled(page);
  const month = () => page.evaluate(() => { try { return JSON.parse(localStorage.getItem('cf_budgetMonth')); } catch { return null; } });
  // June: far enough from either end that both arrows have somewhere to go in
  // any month of the year the suite is run in.
  await pickMonth(page, 'Jun');
  await page.waitForTimeout(500);
  if (await month() !== 5) throw new Error('clicking Jun did not select June');
  await page.getByRole('button', { name: 'Next month' }).first().click();
  await page.waitForTimeout(500);
  if (await month() !== 6) throw new Error('"Next month" did not move to July');
  await page.getByRole('button', { name: 'Previous month' }).first().click();
  await page.waitForTimeout(500);
  if (await month() !== 5) throw new Error('"Previous month" did not come back to June');
  await ctx.close();
});

// The first thing a keyboard reaches on every page, and the one control whose
// whole job is to be invisible until it is needed — so nothing would ever
// notice it silently pointing at an id that no longer exists.
await test('a11y: the skip link is first to the keyboard and lands on the main content', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  await settled(page);
  // Blurring is not enough: something on Today takes focus on desktop, and a
  // blur leaves the sequential-focus starting point where that element was, so
  // the first Tab resumes from the middle of the page. Focusing the body moves
  // the starting point to the top, which is where a keyboard user arriving on
  // the page actually starts.
  await page.evaluate(() => {
    document.body.setAttribute('tabindex', '-1');
    document.body.focus();
    document.body.removeAttribute('tabindex');
  });
  await page.keyboard.press('Tab');
  const first = await page.evaluate(() => (document.activeElement.innerText || '').trim());
  if (!/skip to content/i.test(first)) throw new Error('the first tab stop is "' + first + '", not the skip link');
  const href = await page.evaluate(() => document.activeElement.getAttribute('href'));
  const target = await page.evaluate((h) => !!document.querySelector(h), href);
  if (!target) throw new Error('the skip link points at ' + href + ', which is not on the page');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(400);
  const landed = await page.evaluate((h) => {
    const el = document.querySelector(h);
    return !!el && (document.activeElement === el || el.contains(document.activeElement));
  }, href);
  if (!landed) throw new Error('following the skip link did not move focus into ' + href);
  // "#main-content" is not a route, and this app routes on the hash. The router
  // ignores it by design and leaves it in the address bar — but it used to
  // ignore it by claiming its guard, which then swallowed the *next* real tab
  // change's hash write and left the URL stuck. So: the view does not move, and
  // the next navigation still writes its own route.
  if (!await page.locator('.glance-hero').count()) throw new Error('following the skip link navigated away from Today');
  await page.getByRole('button', { name: 'Plan', exact: true }).first().click();
  await page.waitForTimeout(700);
  const hash = await page.evaluate(() => location.hash);
  if (!/^#\/plan/.test(hash)) throw new Error('after the skip link, the next navigation left the URL on ' + hash);
  await ctx.close();
});

await test('years: making another year the active one switches what every page is showing', async () => {
  const { ctx, page } = await ctxPage({ stub: spansYearEnd });
  await page.goto(BASE + '#/you/years', { waitUntil: 'load' });
  await settled(page);
  const rows = page.locator('main').getByText(String(FIXTURE_YEAR + 1), { exact: true });
  if (await rows.count() === 0) throw new Error('the second budget year is not listed');
  // The year in use says "Active"; every other year offers "Switch". Clicking
  // the badge on the year you are already in would be a no-op, so the switch
  // is the button that has to work.
  const switchBtn = page.getByRole('button', { name: /^Switch$/ });
  if (await switchBtn.count() === 0) throw new Error('no year offers to become the active one');
  await switchBtn.last().click();
  await page.waitForTimeout(800);
  const year = await page.evaluate(() => { try { return JSON.parse(localStorage.getItem('cf_activeYear')); } catch { return null; } });
  if (year !== FIXTURE_YEAR + 1) throw new Error('the active year is still ' + year);
  const pressed = await page.evaluate((y) => {
    const b = document.querySelector(`[aria-label="Budget year ${y}"]`);
    return b ? b.getAttribute('aria-pressed') : 'no pill';
  }, FIXTURE_YEAR + 1);
  if (pressed !== 'true') throw new Error('the year pill in the header does not show the new year as current: ' + pressed);
  await ctx.close();
});

await test('entries on a phone: the type pills narrow the list to income or to expenses', async () => {
  const { ctx, page } = await ctxPage({ touch: true });
  await page.goto(BASE + '#/flow/entries', { waitUntil: 'load' });
  await settled(page);
  const names = async () => (await page.locator('.row-menu-btn').evaluateAll(
    (els) => els.filter((e) => e.getClientRects().length).map((e) => (e.getAttribute('aria-label') || '').replace(/ actions$/, ''))));
  const all = await names();
  if (all.length < 5) throw new Error('the entries list is too short to filter meaningfully: ' + all.length);
  await page.getByRole('button', { name: 'Income', exact: true }).first().click();
  await page.waitForTimeout(600);
  const income = await names();
  if (income.length === 0 || income.length >= all.length) throw new Error('"Income" did not narrow the list (' + all.length + ' -> ' + income.length + ')');
  if (income.some((n) => /^Rent$/.test(n))) throw new Error('"Income" still lists Rent, which is an expense');
  if (!income.some((n) => /Salary/.test(n))) throw new Error('"Income" dropped the salary');
  await page.getByRole('button', { name: 'Expenses', exact: true }).first().click();
  await page.waitForTimeout(600);
  const expenses = await names();
  if (expenses.some((n) => /Salary/.test(n))) throw new Error('"Expenses" still lists the salary');
  if (!expenses.some((n) => /^Rent$/.test(n))) throw new Error('"Expenses" dropped the rent');
  await page.getByRole('button', { name: 'All Types', exact: true }).first().click();
  await page.waitForTimeout(600);
  if ((await names()).length !== all.length) throw new Error('"All Types" did not put every entry back');
  await ctx.close();
});

await browser.close();
server.close();

// ── Report ──────────────────────────────────────────────────────────────────
let pass = 0, fail = 0;
for (const r of results) {
  console.log((r.ok ? 'PASS ' : 'FAIL ') + r.name + (r.detail ? '  → ' + r.detail : ''));
  r.ok ? pass++ : fail++;
}
console.log(`\n${pass}/${results.length} passed, ${fail} failed` + (ONLY ? ` (filtered on "${ONLY}")` : '') + (SHARD ? ` (shard ${SHARD.k}/${SHARD.n})` : ''));
// Repeat the failures under the count: on a full run the PASS lines scroll the
// interesting ones off the top of a CI log, and "1 failed" on its own says
// nothing about what broke.
if (fail) {
  console.log('\nFailed:');
  for (const r of results.filter((x) => !x.ok)) console.log('  • ' + r.name + (r.detail ? '\n      ' + r.detail : ''));
}
if (pageErrors.length) console.log('total page errors seen: ' + pageErrors.length);
writeCoverage(SHARD ? `${SHARD.k}of${SHARD.n}` : 'all');
process.exit(fail ? 1 : 0);
