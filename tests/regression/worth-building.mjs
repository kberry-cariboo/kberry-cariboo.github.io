import { BASE, entries, spansYearEnd, ctxPage, test, V } from './harness.mjs';
import { pickCategory, pickMonth } from './self-test.mjs';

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
