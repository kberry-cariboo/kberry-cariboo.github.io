import { BASE, FIXTURE_YEAR, entries, ctxPage, sharedUnit, endShared, test, V } from './harness.mjs';
import { pickMonth } from './self-test.mjs';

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
