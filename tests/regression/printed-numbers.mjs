import { BASE, entries, ctxPage, test } from './harness.mjs';
import { pickMonth } from './self-test.mjs';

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
