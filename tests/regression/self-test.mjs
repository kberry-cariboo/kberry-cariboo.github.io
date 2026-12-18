import { BASE, ctxPage, test, V } from './harness.mjs';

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

export { pickCategory, MONTH_LONG, pickMonth };
