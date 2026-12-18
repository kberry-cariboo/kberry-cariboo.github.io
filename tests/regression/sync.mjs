import { server, BASE, entries, browser, pageErrors, test, V, setLastPage } from './harness.mjs';
import { pickCategory } from './self-test.mjs';

// ── Sync ────────────────────────────────────────────────────────────────────
// A stateful stand-in for the backend: save_household stores the payload and
// bumps savedAt, load_household returns whatever was saved last, and the
// conflict check behaves like the SQL — a save quoting a savedAt that no
// longer matches is rejected. `saveDelay` makes the request slow enough to
// still be in the air while the next edit is made, which is the whole point.
const syncFixture = (saveDelay = 0) => {
  const seed = {
    entries: [{ id: 1, desc: 'Seed Rent', type: 'expense', amount: 165000, category: 'Housing', repeats: true, recurEvery: 1, recurUnit: 'month', recurDays: [], recurEnd: '', startDate: '2026-01-05', notes: '' }],
    overridesByYr: {}, yearConfigs: [{ year: 2026, openingBalance: 500000 }], budgetTargets: {}, templates: [],
    completed: {}, activeYear: 2026, alertThreshold: 50000, darkMode: false, goals: [], dashHidden: {}, dashOrder: [],
    schemaVersion: 999, savedAt: '2026-08-14T00:00:00.000Z',
  };
  return `
  (() => {
    const session = { user: { id: 'u-demo', email: 'demo@example.com' }, access_token: 'demo' };
    const members = [{ user_id: 'u-demo', full_name: 'Demo User', disabled: false, role: 'owner', joined_at: '2026-01-01T00:00:00Z' }];
    const store = { data: ${JSON.stringify(seed)} };
    window.__saves = [];
    window.__conflicts = 0;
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
      rpc: (name, args) => {
        if (name === 'load_household') return resolved({ data: JSON.parse(JSON.stringify(store.data)), receipts: [] });
        if (name === 'save_household') {
          const expected = args && args.p_expected_saved_at;
          const payload = (args && args.p_data) || {};
          const commit = () => {
            if (expected && expected !== store.data.savedAt) {
              window.__conflicts++;
              return { data: null, error: { message: 'CONFLICT: household data changed since you last loaded it.' } };
            }
            const savedAt = new Date().toISOString();
            store.data = Object.assign({}, payload, { savedAt });
            window.__saves.push({ entries: (payload.entries || []).length, holidays: payload.holidays || null });
            return { data: savedAt, error: null };
          };
          return ${saveDelay} ? new Promise((res) => setTimeout(() => res(commit()), ${saveDelay})) : Promise.resolve(commit());
        }
        return resolved(null);
      },
      channel: () => { const ch = { on: () => ch, subscribe: () => ({ unsubscribe(){} }) }; return ch; },
      removeChannel(){},
    };
    Object.defineProperty(window, 'supabase', { get: () => ({ createClient: () => fakeClient }), set: () => {} });
  })();
  `;
};

const addEntryVia = async (page, desc, amount) => {
  await page.getByRole('button', { name: '+ Add Entry' }).first().click();
  await page.getByPlaceholder('e.g. Rent').waitFor(V);
  await page.getByPlaceholder('e.g. Rent').fill(desc);
  await page.getByPlaceholder('0.00').first().fill(amount);
  await pickCategory(page, 'Housing');
  const nudge = page.getByRole('button', { name: 'Remind me later' });
  if (await nudge.count() > 0) await nudge.click().catch(() => {});
  await page.getByRole('button', { name: 'Save Entry' }).click();
  await page.waitForTimeout(400);
};

// The same stand-in, speaking the per-field protocol: load_household hands out
// a version per field and save_household_fields refuses a field whose version
// moved since the caller's base, as the SQL does. window.__server lets a test
// play the other device.
const versionedSyncFixture = () => syncFixture(0)
  .replace("const store = { data:", "const store = { n: 1, versions: {}, data:")
  .replace("if (name === 'load_household') return resolved({ data: JSON.parse(JSON.stringify(store.data)), receipts: [] });",
    `if (name === 'load_household') return resolved({ data: JSON.parse(JSON.stringify(store.data)), receipts: [], versions: Object.assign({}, store.versions) });
        if (name === 'save_household_fields') {
          if (sessionStorage.getItem('__offline')) return Promise.resolve({ data: null, error: { message: 'Failed to fetch' } });
          const p = (args && args.p_data) || {}, b = (args && args.p_base) || {};
          const keys = Object.keys(p).filter((k) => k !== 'schemaVersion');
          const conflict = keys.filter((k) => (store.versions[k] || null) !== (b[k] || null));
          if (conflict.length) { window.__conflicts++; return resolved({ conflict, versions: Object.assign({}, store.versions) }); }
          keys.forEach((k) => { store.data[k] = p[k]; store.versions[k] = 'v' + (++store.n); });
          store.data.savedAt = new Date().toISOString();
          sessionStorage.setItem('__store', JSON.stringify(store));
          window.__saves.push({ entries: (store.data.entries || []).length });
          return resolved({ versions: Object.assign({}, store.versions), savedAt: store.data.savedAt });
        }`)
  .replace("window.__saves = [];", `window.__saves = [];
    store.versions = Object.keys(store.data).reduce((o, k) => { o[k] = 'v1'; return o; }, {});
    // The "server" outlives a reload, as a real one would.
    try { Object.assign(store, JSON.parse(sessionStorage.getItem('__store')) || {}); } catch (e) {}
    window.__server = { get data() { return store.data; }, write(k, v) {
      store.data[k] = v; store.versions[k] = 'v' + (++store.n); store.data.savedAt = new Date().toISOString();
      sessionStorage.setItem('__store', JSON.stringify(store));
    } };`);

await test('sync: a clash on one entry asks about that entry only; "Keep theirs" keeps every other change', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  setLastPage(page);
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 200) + '  [' + (page.url().split('#')[1] || page.url()) + ']'));
  await page.addInitScript(versionedSyncFixture());
  await page.goto(BASE + '#/flow/entries', { waitUntil: 'load' });
  await page.waitForTimeout(1500);

  // The other device raises the rent...
  await page.evaluate(() => window.__server.write('entries', window.__server.data.entries.map((e) => e.desc === 'Seed Rent' ? Object.assign({}, e, { amount: 170000 }) : e)));
  // ...while this one, not having heard, adds an entry and deletes the rent.
  // (A delete rather than an edit: editing a repeating entry that has history
  // splits it into a new entry, which would be an addition, not a clash. A
  // repeating entry that has already run is ended rather than removed, which
  // changes the same entry in place, so it clashes all the same.)
  await addEntryVia(page, 'QA Mine Too', '9.00');
  await page.locator('tbody tr', { hasText: 'Seed Rent' }).first().locator('.row-menu-btn').click();
  await page.getByText('Delete entry', { exact: false }).first().click();
  await page.getByRole('button', { name: /^(Delete|End entry)$/ }).click();

  // The save is refused, the lists merge, and only the rent needs a person.
  const dialog = page.getByRole('alertdialog');
  await dialog.getByText('You both changed the same thing').waitFor({ timeout: 10000 });
  const listed = await dialog.locator('.sync-clash-list li').allTextContents();
  if (listed.length !== 1 || !/Seed Rent/.test(listed[0])) throw new Error('the dialog lists ' + JSON.stringify(listed) + ', not just the rent');
  await dialog.getByRole('button', { name: 'Keep theirs' }).click();
  await page.waitForTimeout(3500);

  const server = await page.evaluate(() => window.__server.data.entries.map((e) => e.desc + ':' + e.amount));
  if (!server.includes('Seed Rent:170000')) throw new Error('their rent is not what was kept: ' + JSON.stringify(server));
  if (!server.some((x) => x.startsWith('QA Mine Too:'))) throw new Error('this device\'s other change was lost: ' + JSON.stringify(server));
  if (await page.getByText('Seed Rent').count() === 0) throw new Error('the rent was not restored on screen after "Keep theirs"');
  if (await page.getByText('QA Mine Too').count() === 0) throw new Error('this device\'s new entry is gone from the screen');
  if (await page.getByRole('alertdialog').count() > 0) throw new Error('the dialog did not close');
  await ctx.close();
});

await test('sync: edits made offline survive a reload and merge with what others saved meanwhile', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  setLastPage(page);
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 200) + '  [' + (page.url().split('#')[1] || page.url()) + ']'));
  await page.addInitScript(versionedSyncFixture());
  await page.goto(BASE + '#/flow/entries', { waitUntil: 'load' });
  await page.waitForTimeout(1500);

  // Offline: the save fails and the entry stays on this device, unsaved.
  await page.evaluate(() => sessionStorage.setItem('__offline', '1'));
  await addEntryVia(page, 'QA Offline Entry', '11.00');
  await page.waitForTimeout(3000);
  if (!(await page.evaluate(() => localStorage.getItem('cf_unsaved_since')))) throw new Error('a failed save did not mark the edit unsaved');
  // Meanwhile another member adds one of their own.
  await page.evaluate(() => window.__server.write('entries', window.__server.data.entries.concat([{ id: 'other-1', desc: 'QA Their Entry', type: 'expense', amount: 500, category: 'Housing', startDate: '2026-02-02', repeats: false }])));

  // Back online, and the app is opened again.
  await page.evaluate(() => sessionStorage.removeItem('__offline'));
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(6000);
  if (await page.getByRole('alertdialog').count() > 0) throw new Error('two different entries were put to the user as a clash');
  const server = await page.evaluate(() => window.__server.data.entries.map((e) => e.desc));
  if (!server.includes('QA Offline Entry') || !server.includes('QA Their Entry')) throw new Error('after the reload the server has ' + JSON.stringify(server));
  if (await page.getByText('QA Their Entry').count() === 0 || await page.getByText('QA Offline Entry').count() === 0) throw new Error('both entries are not on screen');
  if (await page.evaluate(() => localStorage.getItem('cf_unsaved_since'))) throw new Error('still marked unsaved after the merge was saved');
  await ctx.close();
});

await test('sync: an entry added while a save is still in flight is not swallowed by a self-inflicted conflict', async () => {
  // The bug this pins: two overlapping saves both quote the savedAt they
  // loaded with, the second loses its own conflict check, and the CONFLICT
  // branch recovers by reloading — throwing away the newer entry a few
  // seconds after it was added, blaming another device for it.
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  setLastPage(page);
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 200) + '  [' + (page.url().split('#')[1] || page.url()) + ']'));
  await page.addInitScript(syncFixture(4000));

  await page.goto(BASE + '#/flow/entries', { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  await addEntryVia(page, 'QA First Entry', '42.00');
  // 2s debounce + a slow request: the first save is now in the air.
  await page.waitForTimeout(2600);
  await addEntryVia(page, 'QA Second Entry', '7.00');

  // Long enough for both saves to have run to completion.
  await page.waitForTimeout(12000);
  if (await page.getByText('QA Second Entry').count() === 0) {
    throw new Error('the entry added during the in-flight save was removed again');
  }
  if (await page.getByText('QA First Entry').count() === 0) throw new Error('the first entry disappeared');
  const conflicts = await page.evaluate(() => window.__conflicts);
  if (conflicts > 0) throw new Error(conflicts + ' conflict(s) against a single device — saves are racing each other');
  const saves = await page.evaluate(() => window.__saves);
  if (!saves.length || saves[saves.length - 1].entries !== 3) {
    throw new Error('the server never ended up with all three entries: ' + JSON.stringify(saves));
  }
  await ctx.close();
});

await test('sync: editing a holiday schedules a save of its own', async () => {
  // Holidays reach the server through the same payload as everything else, so
  // they need to be in the autosave effect's dependency list — a field left
  // out of it is only ever saved as a passenger on somebody else's edit.
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  setLastPage(page);
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 200) + '  [' + (page.url().split('#')[1] || page.url()) + ']'));
  await page.addInitScript(syncFixture(0));

  await page.goto(BASE + '#/you/holidays', { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  const section = page.locator('#sec-holidays');
  await section.scrollIntoViewIfNeeded();
  await section.getByRole('button', { name: '+ Add holiday' }).click();
  await page.locator('#holiday-date').fill('2026-09-15');
  await page.locator('#holiday-name').fill('QA Shutdown');
  await section.getByRole('button', { name: 'Add holiday' }).click();

  // Nothing else is touched — if holidays aren't watched, no save ever fires.
  await page.waitForTimeout(4000);
  const saves = await page.evaluate(() => window.__saves);
  const withHoliday = saves.filter((s) => s.holidays && s.holidays['2026'] && s.holidays['2026']['2026-09-15']);
  if (!withHoliday.length) {
    throw new Error('adding a holiday never reached the server: ' + JSON.stringify(saves));
  }
  if (withHoliday[0].holidays['2026']['2026-09-15'].name !== 'QA Shutdown') {
    throw new Error('the saved holiday lost its name: ' + JSON.stringify(withHoliday[0]));
  }
  await ctx.close();
});

export { syncFixture, addEntryVia, versionedSyncFixture };
