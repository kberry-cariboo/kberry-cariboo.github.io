import { readFileSync } from 'fs';
import { server, BASE, FIXTURE_YEAR, entries, spansYearEnd, FAKE_TODAY, ctxPage, test, V } from './harness.mjs';
import { pickCategory, MONTH_LONG, pickMonth } from './self-test.mjs';
import { openAddEntry, settled } from './unvisited-features.mjs';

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

// The personal key is the less safe transport (any script on the page can
// read it), so it sits behind "Advanced": closed with no key saved, open when
// one is, and the page says in words which kind of AI is in use.
await test('settings: the personal AI key is behind Advanced, open only when one is saved', async () => {
  for (const key of ['', 'sk-ant-test']) {
    const { ctx, page } = await ctxPage();
    if (key) await page.addInitScript(`try{localStorage.setItem('cf_ai_key', JSON.stringify('${key}'))}catch(e){}`);
    await page.goto(BASE + '#/you/ai', { waitUntil: 'load' });
    await settled(page);
    const open = await page.locator('details.ai-advanced').evaluate((d) => d.open);
    if (open !== !!key) throw new Error(`with${key ? '' : 'out'} a key, Advanced is ${open ? 'open' : 'closed'}`);
    const status = (await page.locator('.ai-status-line').innerText()).trim();
    if (!/^Shared AI /.test(status)) throw new Error('status line: ' + status);
    if (!key && await page.getByLabel('Anthropic API Key').isVisible()) throw new Error('the key field shows without opening Advanced');
    if (!key) {
      await page.getByText('Advanced: use your own Anthropic key on this device').click();
      await page.getByLabel('Anthropic API Key').waitFor({ state: 'visible', timeout: 3000 });
      // Typing a key and clearing it again must not snap the section shut.
      await page.getByLabel('Anthropic API Key').fill('sk-ant-x');
      await page.getByLabel('Anthropic API Key').fill('');
      await page.waitForTimeout(200);
      if (!await page.locator('details.ai-advanced').evaluate((d) => d.open)) throw new Error('clearing the key closed Advanced');
    }
    await ctx.close();
  }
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

export { countEntries, NW_ASSETS, withAssets, nwRead, ANOMALY_OVERRIDES, withAnomaly, DUE_GOAL, withDueGoal, DRIFT_OVERRIDES, withDrift, skiPass, busyYear, longHousing };

// GitHub Pages can't send frame-ancestors, so the page guards itself: framed
// by another site, it renders none of the app — nothing to lay a decoy over —
// only a notice with a link out. Checked with a signed-in session (the worst
// case: the full app would otherwise be one click away) and in a sandboxed
// frame that allows scripts but not top navigation.
await test('framing: another site that frames the app gets a notice, not the app', async () => {
  const { createServer } = await import('http');
  const framer = createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><title>framer</title>'); });
  await new Promise((r) => framer.listen(0, '127.0.0.1', r));
  const { ctx, page } = await ctxPage();
  try {
    // The same session, unframed, still runs the app.
    await page.goto(BASE + '#/today', { waitUntil: 'load' });
    await page.locator('.tab-bar-outer').waitFor();
    if (await page.locator('#framed-notice').count()) throw new Error('the notice showed on a normal visit');

    for (const sandbox of ['', ' sandbox="allow-scripts allow-same-origin"']) {
      await page.goto(`http://127.0.0.1:${framer.address().port}/`);
      await page.setContent(`<iframe id="f" src="${BASE}#/today" width="600" height="500"${sandbox}></iframe>`);
      const frame = await (await page.waitForSelector('#f')).contentFrame();
      await frame.waitForSelector('#framed-notice', { timeout: 8000 });
      const inside = await frame.evaluate(() => ({
        app: !!document.querySelector('.tab-bar-outer, .login-card, form'),
        controls: document.querySelectorAll('#root button, #root input, #root select').length,
        link: (() => { const a = document.querySelector('#framed-notice a'); return a && { target: a.target, rel: a.rel, href: a.href }; })(),
        text: document.querySelector('#framed-notice').textContent,
      }));
      const label = sandbox ? 'sandboxed frame' : 'plain frame';
      if (inside.app || inside.controls) throw new Error(label + ': app UI rendered inside the frame: ' + JSON.stringify(inside));
      if (!/another website/.test(inside.text)) throw new Error(label + ': notice text missing: ' + inside.text);
      if (!inside.link || inside.link.target !== '_blank' || !/noopener/.test(inside.link.rel) || !inside.link.href.startsWith(BASE)) {
        throw new Error(label + ': the way out is wrong: ' + JSON.stringify(inside.link));
      }
    }
  } finally {
    await ctx.close();
    framer.close();
  }
});

// ── Validation standards (src/lib/validate.ts) ──────────────────────────────

await test('entry form: an impossible typed date says so, and does not save', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/flow/entries', { waitUntil: 'load' });
  await settled(page);
  const before = await countEntries(page);
  await openAddEntry(page);
  await page.locator('#ef-desc').fill('Bad date');
  await page.locator('#ef-amount').fill('12');
  await pickCategory(page, 'Housing');
  const date = page.locator('#ef-date');
  await date.fill('2026-02-30');
  await date.blur();
  await page.waitForTimeout(300);
  const msg = page.locator('.date-field-err');
  if (await msg.count() === 0) throw new Error('February 30 was taken without a word');
  if (await date.getAttribute('aria-describedby') !== await msg.getAttribute('id')) throw new Error('the date error is not tied to the field');
  await page.getByRole('button', { name: 'Save Entry' }).click();
  await page.waitForTimeout(700);
  if (await countEntries(page) !== before) throw new Error('an entry with an impossible date was saved');
  await ctx.close();
});

await test('entry form: amounts past two decimals or past the money ceiling are refused', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/flow/entries', { waitUntil: 'load' });
  await settled(page);
  const before = await countEntries(page);
  for (const amount of ['12.345', '9999999999999']) {
    await openAddEntry(page);
    await page.locator('#ef-desc').fill('Bad amount ' + amount);
    await page.locator('#ef-amount').fill(amount);
    await pickCategory(page, 'Housing');
    await page.getByRole('button', { name: 'Save Entry' }).click();
    await page.waitForTimeout(700);
    if (await countEntries(page) !== before) throw new Error('an amount of ' + amount + ' was accepted');
    if (await page.locator('.field-error-text').count() === 0) throw new Error('nothing explains why ' + amount + ' was refused');
    await page.getByRole('button', { name: /Cancel/ }).click();
    await page.waitForTimeout(300);
  }
  await ctx.close();
});

await test('debts: a 500% interest rate is refused with a reason', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/plan/debt', { waitUntil: 'load' });
  await settled(page);
  await page.getByRole('button', { name: /^\+ Add$/ }).first().click();
  await page.locator('#debt-desc').fill('Payday loan');
  await page.locator('#debt-rate').fill('500');
  await page.locator('.modal-card').getByRole('button', { name: 'Add Debt', exact: true }).click();
  await page.waitForTimeout(400);
  const err = page.locator('.modal-card [role="alert"]');
  if (await err.count() === 0) throw new Error('a 500% rate was taken without a word');
  if (!/100/.test(await err.first().textContent())) throw new Error('the message does not give the limit: ' + await err.first().textContent());
  if (await page.locator('#debt-desc').count() === 0) throw new Error('the form closed on a refused save');
  await ctx.close();
});
