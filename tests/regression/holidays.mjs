import { BASE, browser, pageErrors, test, V, setLastPage } from './harness.mjs';
import { pickMonth } from './self-test.mjs';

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
  setLastPage(page);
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
  setLastPage(page);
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

export { holidayFixture };
