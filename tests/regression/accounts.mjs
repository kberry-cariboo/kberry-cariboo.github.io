import { BASE, entries, ctxPage, test } from './harness.mjs';
import { pickMonth } from './self-test.mjs';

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
