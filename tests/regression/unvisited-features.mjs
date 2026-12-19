import { BASE, FIXTURE_YEAR, entries, browser, ctxPage, test, V } from './harness.mjs';
import { pickCategory, pickMonth } from './self-test.mjs';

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

export { openAddEntry, settled };

// Review §B.5.3: "Export CSV" from the palette. The year's whole ledger, as the
// Flow list shows it, in a file a spreadsheet opens with dates as dates.
await test('palette: Export the year ledger downloads every event with a running balance', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  await settled(page);
  await page.keyboard.press('Control+k');
  const pal = page.getByRole('dialog', { name: 'Command palette' });
  await pal.waitFor(V);
  await page.keyboard.type('ledger');
  const opt = pal.getByRole('option', { name: /Export \d{4} ledger \(CSV\)/ }).first();
  await opt.waitFor(V).catch(() => { throw new Error('no ledger export in the palette'); });
  const [dl] = await Promise.all([page.waitForEvent('download'), opt.click()]);
  if (!/^CashFlow_Ledger_\d{4}\.csv$/.test(dl.suggestedFilename())) throw new Error('file named ' + dl.suggestedFilename());
  const { readFileSync } = await import('fs');
  const lines = readFileSync(await dl.path(), 'utf8').replace(/^\uFEFF/, '').split('\r\n');
  if (lines[0] !== 'Date,Description,Category,Account,Income,Expense,Balance') throw new Error('headers: ' + lines[0]);
  if (lines.length < 50) throw new Error('only ' + (lines.length - 1) + ' rows for a year');
  if (!lines.slice(1).every((l) => /^\d{4}-\d\d-\d\d,/.test(l))) throw new Error('a row without an ISO date: ' + lines.find((l, i) => i && !/^\d{4}-\d\d-\d\d,/.test(l)));
  const dates = lines.slice(1).map((l) => l.slice(0, 10));
  if (dates.join() !== [...dates].sort().join()) throw new Error('rows are not in date order');
  if (!lines.some((l) => /,Rent,/.test(l))) throw new Error('rent is missing');
  await ctx.close();
});

// An entry opens from the entry itself, not only from its ⋮ menu: tapping
// the card on a phone, clicking the name on desktop. Before, both were plain
// text and did nothing.
await test('entries: tapping an entry opens it, on a phone and on desktop', async () => {
  for (const touch of [true, false]) {
    const { ctx, page } = await ctxPage({ touch });
    await page.goto(BASE + '#/flow/entries', { waitUntil: 'load' });
    await settled(page);
    const where = touch ? 'phone' : 'desktop';
    if (touch) {
      // Anywhere on the card, not just the name: here, the category line.
      await page.locator('.entries-mobile-card', { hasText: 'Internet' }).first().locator('.entries-mobile-date').click();
    } else {
      await page.locator('tr.entries-tr', { hasText: 'Internet' }).first().getByRole('button', { name: 'Internet', exact: true }).click();
    }
    await page.locator('#ef-desc').waitFor(V).catch(() => { throw new Error(where + ': no editor opened'); });
    if (await page.locator('#ef-desc').inputValue() !== 'Internet') throw new Error(where + ': the editor opened on ' + await page.locator('#ef-desc').inputValue());
    await page.getByRole('button', { name: 'Cancel' }).first().click();
    // The ⋮ still opens the menu rather than the editor.
    const menuBtn = page.getByRole('button', { name: 'Internet actions' }).locator('visible=true').first();
    await menuBtn.click();
    await page.waitForTimeout(300);
    if (await page.locator('#ef-desc').count()) throw new Error(where + ': the ⋮ opened the editor instead of the menu');
    await ctx.close();
  }
});
