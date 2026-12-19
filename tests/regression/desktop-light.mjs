import { BASE, entries, browser, ctxPage, sharedUnit, endShared, test, V } from './harness.mjs';
import { pickCategory, pickMonth } from './self-test.mjs';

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
    if (scheduledAmount !== '1650.00') throw new Error('scheduled Amount field was overwritten by the actual: ' + scheduledAmount);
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
