import { BASE, FIXTURE_YEAR, entries, spansYearEnd, FAKE_TODAY, ctxPage, test, V } from './harness.mjs';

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
await test('backup nudge: it sits in the page, not on top of the data, and only on Today and Settings', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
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
  // Elsewhere it stays out of the way: a reminder, not a warning about the page.
  for (const r of ['envelopes', 'flow/list', 'plan/goals']) {
    await page.goto(BASE + '#/' + r, { waitUntil: 'load' });
    await page.waitForTimeout(6000);
    if (await page.locator('.notice', { hasText: 'Time for a backup' }).count()) throw new Error('the backup nudge shows on ' + r);
  }
  await page.goto(BASE + '#/you', { waitUntil: 'load' });
  await page.locator('.notice', { hasText: 'Time for a backup' }).waitFor({ timeout: 8000 }).catch(() => { throw new Error('no backup nudge in Settings'); });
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

// On a long grid the column headings stay in view, and nothing else does. At
// 1200px and up the app header is pinned, and the headings used to pin at the
// top of the window, underneath it, while the month summary floated over the
// ledger in their place. Checked partway down each long grid, at a width where
// the header is pinned and one where it scrolls away.
await test('tables: column headings stay visible below the header while a long grid scrolls', async () => {
  for (const width of [1440, 1000]) {
    const { ctx, page } = await ctxPage({ viewport: { width, height: 900 } });
    for (const route of ['flow/list', 'flow/curve', 'flow/entries']) {
      await page.goto(BASE + '#/' + route, { waitUntil: 'load' });
      await page.locator('main table thead th').first().waitFor(V);
      await page.waitForTimeout(400);
      const r = await page.evaluate(async () => {
        const t = [...document.querySelectorAll('main table')].find((x) => x.querySelector('thead th') && x.getBoundingClientRect().height > 600);
        if (!t) return { err: 'no long table' };
        const top = t.getBoundingClientRect().top + scrollY;
        scrollTo(0, top + t.getBoundingClientRect().height * 0.6 - 300);
        await new Promise((res) => setTimeout(res, 200));
        const th = t.querySelector('thead th:last-child');
        const b = th.getBoundingClientRect();
        const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
        const bar = document.querySelector('.tab-bar-outer');
        const barBottom = bar && getComputedStyle(bar).position === 'sticky' ? bar.getBoundingClientRect().bottom : 0;
        const floating = [...document.querySelectorAll('.month-summary')].some((e) => getComputedStyle(e).position === 'sticky');
        return { thTop: Math.round(b.top), barBottom: Math.round(barBottom), onTop: !!hit && (hit === th || th.contains(hit)), floating };
      });
      const where = `${route} at ${width}px`;
      if (r.err) throw new Error(`${where}: ${r.err}`);
      if (!r.onTop) throw new Error(`${where}: the headings are covered or scrolled away (top ${r.thTop}, header ends at ${r.barBottom})`);
      if (r.thTop < r.barBottom - 1 || r.thTop > r.barBottom + 2) throw new Error(`${where}: headings at ${r.thTop}px, expected just under the header at ${r.barBottom}px`);
      if (r.floating) throw new Error(`${where}: the month summary still floats over the grid`);
    }
    await ctx.close();
  }
});
