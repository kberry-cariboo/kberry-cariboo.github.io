import { createHash } from 'crypto';
import { server, BASE, FIXTURE_YEAR, entries, spansYearEnd, ctxPage, mine, sharedUnit, endShared, test, V } from './harness.mjs';
import { pickCategory, pickMonth } from './self-test.mjs';

// ── Auth surfaces ────────────────────────────────────────────────────────
await test('auth: the login screen renders when signed out', async () => {
  const { ctx, page } = await ctxPage({ loggedIn: false });
  await page.goto(BASE, { waitUntil: 'load' });
  await page.getByText('Sign in to your account', V).waitFor(V);
  await page.getByPlaceholder('your@email.com').waitFor(V);
  await ctx.close();
});

await test('auth: the login screen switches to create-account mode', async () => {
  const { ctx, page } = await ctxPage({ loggedIn: false });
  await page.goto(BASE, { waitUntil: 'load' });
  await page.getByText('Create account', { exact: true }).first().click();
  await page.waitForTimeout(300);
  await page.getByRole('button', { name: /Create account/ }).first().waitFor(V);
  await ctx.close();
});

// The app's chrome — header, footer, sign-in, dark sheets — is dark in both
// themes, and its ink is the --on-dark-* family: white at six strengths. When
// those tokens were declared as themselves (`--on-dark-30:var(--on-dark-30)`)
// every rule using one fell back to inherited ink, and the sign-in tagline,
// the footer and the header search went near-black on dark green. The token
// tests read the stylesheet as text and passed. This asks the browser what it
// actually painted: no text on a dark surface may be darker than the surface.
const DARK_INK_PROBE = () => {
  const rgba = (s) => { const m = s.match(/[\d.]+/g) || []; return { r: +m[0], g: +m[1], b: +m[2], a: m[3] === undefined ? 1 : +m[3] }; };
  const lum = ({ r, g, b }) => {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const bgOf = (el) => {
    for (let n = el; n; n = n.parentElement) {
      const c = rgba(getComputedStyle(n).backgroundColor);
      if (c.a > 0.5) return c;
    }
    return { r: 255, g: 255, b: 255, a: 1 };
  };
  const bad = [];
  for (const el of document.querySelectorAll('body *')) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (!own || !el.getClientRects().length) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || +cs.opacity === 0) continue;
    const bg = bgOf(el);
    if (lum(bg) > 0.1) continue; // only dark surfaces
    const c = rgba(cs.color);
    const ink = { r: c.r * c.a + bg.r * (1 - c.a), g: c.g * c.a + bg.g * (1 - c.a), b: c.b * c.a + bg.b * (1 - c.a) };
    if (lum(ink) <= lum(bg)) bad.push(`"${el.textContent.trim().slice(0, 40)}" ${cs.color} on rgb(${bg.r},${bg.g},${bg.b})`);
  }
  return bad;
};
await test('auth: text on the dark chrome is lighter than the chrome, signed out and in', async () => {
  const { ctx, page } = await ctxPage({ loggedIn: false });
  await page.goto(BASE, { waitUntil: 'load' });
  await page.getByText('Sign in to your account', V).waitFor(V);
  const signedOut = await page.evaluate(DARK_INK_PROBE);
  await ctx.close();
  const { ctx: ctx2, page: page2 } = await ctxPage();
  await page2.goto(BASE + '#/plan/goals', { waitUntil: 'load' });
  await page2.locator('.app-footer').waitFor(V);
  const signedIn = await page2.evaluate(DARK_INK_PROBE);
  await ctx2.close();
  const bad = [...signedOut.map((s) => 'sign-in: ' + s), ...signedIn.map((s) => 'app: ' + s)];
  if (bad.length) throw new Error(`dark ink on dark chrome — ${bad.slice(0, 3).join('; ')}`);
});

// The server now refuses create_invite() from a view-only member (it would
// seat a writer — tests/viewer-role.sql). The button should say so before it
// is pressed, and an ordinary owner's button must be untouched.
await test('household: a view-only member cannot generate an invite code', async () => {
  const { ctx, page } = await ctxPage({ stub: (x) => x.replace("role: 'owner'", "role: 'viewer'") });
  await page.goto(BASE + '#/you/household', { waitUntil: 'load' });
  const btn = page.getByRole('button', { name: 'Generate invite code' });
  await btn.waitFor(V);
  if (!(await btn.isDisabled())) throw new Error('a viewer is offered an active "Generate invite code" button');
  await page.getByText("View-only members can't invite people", V).waitFor(V);
  await ctx.close();
  const { ctx: ctx2, page: page2 } = await ctxPage();
  await page2.goto(BASE + '#/you/household', { waitUntil: 'load' });
  const ownerBtn = page2.getByRole('button', { name: 'Generate invite code' });
  await ownerBtn.waitFor(V);
  if (await ownerBtn.isDisabled()) throw new Error('the owner can no longer generate an invite code');
  await ctx2.close();
});

// The fixture's car loan is $385 a month from January to 18 September. The
// "ends soon" line used to divide the year's nine payments by twelve and say
// it freed $288.75 a month. Pinned to early September, when it is ending soon.
await test('today: a bill that is ending says what it frees per month, not a twelfth of the year', async () => {
  const { ctx, page } = await ctxPage();
  await page.clock.setFixedTime(new Date('2026-09-03T12:00:00'));
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  const line = page.getByText(/Car loan/).locator('xpath=ancestor::*[contains(., "ends")][1]').filter({ hasText: 'frees' }).first();
  await line.waitFor(V);
  const text = (await line.textContent()) || '';
  if (!/frees \$385\.00\/mo/.test(text)) throw new Error('expected "frees $385.00/mo", got: ' + text.trim().slice(0, 80));
  await ctx.close();
});

// The low-balance warning looks sixty days ahead, which from November on runs
// into January. It used to read only the active year's flow, so a dip in the
// first week of the new year was never mentioned until the year had turned.
await test('today: the low-balance warning sees a dip just past the new year', async () => {
  const bigJanBill = (t) => spansYearEnd(t).replace('const monthTargets',
    `entries.push({ id: 900, desc: 'Roof', type: 'expense', amount: 9000000, category: 'Housing', repeats: false, recurUnit: 'month', recurEvery: 1, startDate: '${FIXTURE_YEAR + 1}-01-08', notes: '' }); const monthTargets`);
  const { ctx, page } = await ctxPage({ stub: bigJanBill });
  await page.clock.setFixedTime(new Date(`${FIXTURE_YEAR}-12-10T12:00:00`));
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  const banner = page.getByText(/forecast to dip to/).first();
  await banner.waitFor({ timeout: 6000 }).catch(() => {
    throw new Error('no low-balance warning for a dip on 8 January, 29 days away');
  });
  const text = (await banner.locator('xpath=..').textContent()) || '';
  // The bottom is a few days after the bill, once the next ones land too.
  if (!new RegExp(`Jan \\d+, ${FIXTURE_YEAR + 1}`).test(text)) throw new Error('the warning does not name a January date in the new year: ' + text.slice(0, 120));
  await ctx.close();
});

// Theme, forecast window, column orders, dashboard layout and the Entries
// filters are each member's own now (member_preferences). They used to ride in
// the household payload, so one person switching to dark mode switched
// everyone. This records every RPC the page makes, serves a stored preference
// back, and checks a change goes to the member's own row and never into the
// household's.
const recordRpc = (prefs) => (t) => t.replace(
  "rpc: (name) => name === 'load_household' ? resolved({ data: payload, receipts: [] }) : resolved(null),",
  `rpc: (name, args) => { (window.__rpc = window.__rpc || []).push({ name, args: JSON.parse(JSON.stringify(args || null)) });
     if (name === 'load_household') return resolved({ data: payload, receipts: [] });
     if (name === 'load_my_preferences') return resolved(${JSON.stringify(prefs)});
     return resolved(null); },`);
await test('preferences: each member\'s own — loaded from their row, saved to it, never to the household', async () => {
  // This device last had light; the member's row says dark and a 30-day window.
  const { ctx, page } = await ctxPage({ stub: recordRpc({ darkMode: true, forecastHorizon: 30 }) });
  await page.goto(BASE + '#/you/appearance', { waitUntil: 'load' });
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark', null, { timeout: 5000 })
    .catch(() => { throw new Error('the member\'s stored dark theme was not applied on load'); });
  const horizon = await page.evaluate(() => localStorage.getItem('cf_forecastHorizon'));
  if (horizon !== '30') throw new Error('the member\'s forecast window was not applied: ' + horizon);
  // Applying what the server sent is not an edit: nothing is saved back yet.
  await page.waitForTimeout(1500);
  const early = await page.evaluate(() => (window.__rpc || []).filter((c) => c.name === 'save_my_preferences').length);
  if (early) throw new Error('loading the member\'s preferences saved them straight back');

  await page.getByRole('switch', { name: 'Dark Mode' }).click();
  await page.waitForTimeout(1800);
  const calls = await page.evaluate(() => window.__rpc || []);
  const mine = calls.filter((c) => c.name === 'save_my_preferences');
  if (!mine.length) throw new Error('turning dark mode off saved nothing to the member\'s row');
  const last = mine[mine.length - 1].args.p;
  if (last.darkMode !== false || last.forecastHorizon !== 30) throw new Error('the saved preferences are wrong: ' + JSON.stringify(last));
  const leaked = calls.filter((c) => c.name === 'save_household')
    .filter((c) => ['darkMode', 'forecastHorizon', 'colOrder', 'regFilter'].some((k) => c.args && c.args.p_data && k in c.args.p_data));
  if (leaked.length) throw new Error('a member preference went into the household save: ' + Object.keys(leaked[0].args.p_data).join(', '));
  await ctx.close();
});

// A preference changed offline is waiting to be saved (cf_prefs_unsaved). The
// next launch must push it, not replace it with the server's older copy.
await test('preferences: a change made offline wins over the older copy on the next launch', async () => {
  const { ctx, page } = await ctxPage({ dark: true, stub: recordRpc({ darkMode: false }) });
  await page.addInitScript("try{localStorage.setItem('cf_prefs_unsaved', new Date().toISOString())}catch(e){}");
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  await page.waitForTimeout(1800);
  const theme = await page.evaluate(() => document.documentElement.dataset.theme);
  if (theme !== 'dark') throw new Error('the server\'s older light theme replaced the dark one chosen offline');
  const saves = await page.evaluate(() => (window.__rpc || []).filter((c) => c.name === 'save_my_preferences').map((c) => c.args.p.darkMode));
  if (!saves.includes(true)) throw new Error('the offline change was never pushed: ' + JSON.stringify(saves));
  if (await page.evaluate(() => localStorage.getItem('cf_prefs_unsaved'))) throw new Error('the unsaved marker survived a successful save');
  await ctx.close();
});

// An envelope used to call every expense dated in the month "spent", so on the
// 3rd a groceries envelope read as nearly empty with the month's shopping
// still ahead. Pinned to 3 September: rent (1st) and one fuel fill (1st) have
// gone; the month's groceries have not.
await test('envelopes: what has gone out is spent, what is still to come is scheduled', async () => {
  const { ctx, page } = await ctxPage();
  await page.clock.setFixedTime(new Date(`${FIXTURE_YEAR}-09-03T12:00:00`));
  await page.goto(BASE + '#/envelopes', { waitUntil: 'load' });
  await page.locator('.bva-row').first().waitFor(V);
  const rows = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.bva-row')].map((r) => [
    (r.querySelector('.cat-chip') || {}).textContent.trim(),
    { spent: (r.querySelector('.bva-actual-amt') || {}).textContent.trim(),
      scheduled: ((r.querySelector('.bva-scheduled-note') || {}).textContent || '').trim(),
      note: ((r.querySelector('.left-note,.over-note') || {}).textContent || '').trim() }])));
  const food = rows.Food, housing = rows.Housing;
  if (!food || food.spent !== '$0.00' || !/\$520\.00 scheduled/.test(food.scheduled)) {
    throw new Error('groceries still to come are not shown as scheduled: ' + JSON.stringify(food));
  }
  if (!housing || housing.spent !== '$1,650.00' || housing.scheduled || housing.note !== 'Fully spent') {
    throw new Error('rent paid on the 1st is not shown as spent: ' + JSON.stringify(housing));
  }
  // The bar draws the two parts differently.
  if (await page.locator('.bva-progress-fill--scheduled').count() === 0) throw new Error('no scheduled segment on any bar');
  await ctx.close();
});

// Adding an expense used to raise its category's target in every month of
// every year, silently — so the envelope compared the plan with a copy of the
// plan. Targets now move only when someone moves them.
await test('envelopes: adding an expense leaves the budget targets alone', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/flow/entries', { waitUntil: 'load' });
  await page.waitForTimeout(800);
  const targets = () => page.evaluate(() => localStorage.getItem('cf_budgtargets'));
  const before = await targets();
  await page.getByRole('button', { name: '+ Add Entry' }).first().click();
  await page.getByPlaceholder('e.g. Rent').fill('Target check');
  await page.getByPlaceholder('0.00').first().fill('77.00');
  await pickCategory(page, 'Housing');
  const nudge = page.getByRole('button', { name: 'Remind me later' });
  if (await nudge.count() > 0) await nudge.click().catch(() => {});
  await page.getByRole('button', { name: 'Save Entry' }).click();
  await page.waitForTimeout(600);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('cf_entries') || '[]').some((e) => e.desc === 'Target check'));
  if (!saved) throw new Error('setup: the entry was not added');
  if ((await targets()) !== before) throw new Error('adding an expense changed the budget targets');
  await ctx.close();
});

// The one-tap replacement: a month with spending and no targets offers to take
// its plan as targets — for every empty month of the year, leaving the months
// someone has set alone — and it can be undone.
await test('envelopes: "Use the plan as targets" fills the empty months only, and undoes', async () => {
  // Targets for January to August only; September onward has none.
  const { ctx, page } = await ctxPage({ stub: (t) => t.replace('for (let m = 0; m <= 11; m++) budgetTargets', 'for (let m = 0; m <= 7; m++) budgetTargets') });
  await page.goto(BASE + '#/envelopes', { waitUntil: 'load' });
  await pickMonth(page, 'Sep').catch(() => {});
  const btn = page.getByRole('button', { name: 'Use the plan as targets' });
  await btn.waitFor(V).catch(() => { throw new Error('a month with spending and no targets offers no way to set them'); });
  const read = () => page.evaluate((y) => {
    const t = JSON.parse(localStorage.getItem('cf_budgtargets') || '{}');
    return { jan: t[y + ':0'], sep: t[y + ':8'], dec: t[y + ':11'] };
  }, FIXTURE_YEAR);
  const before = await read();
  await btn.click();
  await page.waitForTimeout(500);
  const after = await read();
  if (!after.sep || !after.sep.Housing || !after.dec) throw new Error('the empty months were not filled: ' + JSON.stringify(after).slice(0, 160));
  if (JSON.stringify(after.jan) !== JSON.stringify(before.jan)) throw new Error('a month that already had targets was changed');
  if (after.sep.Housing !== 165000) throw new Error('September\'s housing target is not its plan: ' + after.sep.Housing);
  await page.getByRole('button', { name: /Undo/i }).first().click();
  await page.waitForTimeout(400);
  if ((await read()).sep) throw new Error('undo did not take the new targets back');
  await ctx.close();
});

// Receipt images used to ride inside cf_overrides in localStorage — every
// photo, in the one ~5 MB budget every field shares — and every load carried
// every one of them. Now the load carries a manifest (key + SHA-256), images
// are fetched once with get_receipt and kept in IndexedDB, and localStorage
// holds none.
if (sharedUnit()) { // these tests share one page: a shard runs them all or none
  const RPNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const RSIG = createHash('sha256').update(Buffer.from(RPNG, 'base64')).digest('hex');
  const OCC = `4-${FIXTURE_YEAR}-8-1`;
  const KEY = `override:${FIXTURE_YEAR}:${OCC}`;
  // The household has a September rent override; the server holds its receipt.
  const withManifest = (overrideJson) => (t) => t
    .replace('overridesByYr: {},', `overridesByYr: { ${FIXTURE_YEAR}: { '${OCC}': ${overrideJson} } },`)
    .replace("rpc: (name) => name === 'load_household' ? resolved({ data: payload, receipts: [] }) : resolved(null),",
      `rpc: (name, args) => { (window.__rpc = window.__rpc || []).push({ name, args: JSON.parse(JSON.stringify(args || null)) });
         if (name === 'load_household') return resolved({ data: payload, receipts: [{ ownerKey: '${KEY}', mime: 'image/png', sig: '${RSIG}' }] });
         if (name === 'get_receipt') return resolved({ ownerKey: '${KEY}', mime: 'image/png', sig: '${RSIG}', b64: '${RPNG}' });
         return resolved(null); },`);
  const calls = (page, name) => page.evaluate((n) => (window.__rpc || []).filter((c) => c.name === n).length, name);

  await test('receipts: fetched once, kept on the device, never in localStorage', async () => {
    const { ctx, page } = await ctxPage({ stub: withManifest('{ amount: 165000 }') });
    await page.clock.setFixedTime(new Date(`${FIXTURE_YEAR}-09-03T12:00:00`));
    await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
    await page.locator('.attach-indicator').first().waitFor(V)
      .catch(() => { throw new Error('a receipt listed in the manifest never reached the ledger'); });
    if (await calls(page, 'get_receipt') !== 1) throw new Error('expected one get_receipt, got ' + await calls(page, 'get_receipt'));
    const load = await page.evaluate(() => (window.__rpc || []).find((c) => c.name === 'load_household'));
    if (!load || !load.args || load.args.p_receipt_bodies !== false) throw new Error('the load still asks for every image inline: ' + JSON.stringify(load && load.args));
    await page.waitForTimeout(600);
    const stored = await page.evaluate(() => localStorage.getItem('cf_overrides') || '');
    if (/data:image/.test(stored)) throw new Error('a receipt image is in localStorage');
    // Same device, next launch: the image is already here with the same
    // fingerprint, so nothing is fetched.
    await page.reload({ waitUntil: 'load' });
    await page.locator('.attach-indicator').first().waitFor(V)
      .catch(() => { throw new Error('the receipt did not survive a reload'); });
    await page.waitForTimeout(800);
    if (await calls(page, 'get_receipt') !== 0) throw new Error('a receipt already on the device was fetched again');
    await ctx.close();
  });

  await test('receipts: images left in localStorage by the old build move to the device store', async () => {
    const { ctx, page } = await ctxPage({ stub: withManifest('{ amount: 165000 }') });
    await page.clock.setFixedTime(new Date(`${FIXTURE_YEAR}-09-03T12:00:00`));
    // What the previous build left behind: the image inside the stored overrides.
    await page.addInitScript(`try{ if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded','1');
      localStorage.setItem('cf_overrides', JSON.stringify({ ${FIXTURE_YEAR}: { '${OCC}': { amount: 165000, attachment: 'data:image/png;base64,${RPNG}' } } })); } }catch(e){}`);
    await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
    await page.locator('.attach-indicator').first().waitFor(V);
    await page.waitForTimeout(1200);
    const stored = await page.evaluate(() => localStorage.getItem('cf_overrides') || '');
    if (/data:image/.test(stored)) throw new Error('the old build\'s images are still in localStorage');
    const inIdb = await page.evaluate((k) => new Promise((res) => {
      const r = indexedDB.open('cf-receipts');
      r.onsuccess = () => { const g = r.result.transaction('receipts').objectStore('receipts').get(k); g.onsuccess = () => res(!!(g.result && g.result.dataUrl)); g.onerror = () => res(false); };
      r.onerror = () => res(false);
    }), KEY);
    if (!inIdb) throw new Error('the image did not arrive in the device store');
    // It was already on the device, so the manifest entry is not fetched.
    if (await calls(page, 'get_receipt') !== 0) throw new Error('a migrated receipt was fetched from the server anyway');
    await ctx.close();
  });

  // Removing a receipt has to reach the server as delete_receipt, not only
  // vanish from this device's state and store. The occurrence already carries
  // every field the editor writes, so the receipt is the only thing changed.
  await test('receipts: removing one reaches the server', async () => {
    const { ctx, page } = await ctxPage({ stub: withManifest("{ desc: 'Rent', amount: 165000, month: 8, day: 1, notes: '' }") });
    await page.clock.setFixedTime(new Date(`${FIXTURE_YEAR}-09-03T12:00:00`));
    await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
    await page.locator('.attach-indicator').first().waitFor(V);
    await page.locator('tr.budget-event-tr').filter({ hasText: 'Rent' }).first().click();
    await page.locator('.modal-card').waitFor(V);
    await page.locator('.modal-card').getByRole('button', { name: 'Remove', exact: true }).click();
    await page.locator('.modal-card').getByRole('button', { name: 'Save', exact: true }).click();
    await page.waitForTimeout(3500);
    const del = await page.evaluate(() => (window.__rpc || []).filter((c) => c.name === 'delete_receipt').map((c) => c.args.p_owner_key));
    await ctx.close();
    if (!del.includes(KEY)) throw new Error('removing the receipt never called delete_receipt for it: ' + JSON.stringify(del));
  });
  endShared();
}

// The dashboard's "My entries / All users" toggle filtered occurrences by
// ev.userId, which expandEntries never set — so "My entries" showed everyone's
// and the toggle did nothing. Two members; the summer vacation is the other
// member's. "All users" stays the default, which is what everyone saw.
await test('dashboard: "My entries" leaves out another member\'s entries, and "All users" is the default', async () => {
  const twoMembers = (t) => t
    .replace("const members = [{ user_id: 'u-demo', full_name: 'Demo User', disabled: false, role: 'owner', joined_at: '${Y}-01-01T00:00:00Z' }];".replace('${Y}', FIXTURE_YEAR),
      `const members = [{ user_id: 'u-demo', full_name: 'Demo User', disabled: false, role: 'owner', joined_at: '${FIXTURE_YEAR}-01-01T00:00:00Z' }, { user_id: 'u-other', full_name: 'Other Member', disabled: false, role: 'member', joined_at: '${FIXTURE_YEAR}-01-02T00:00:00Z' }];`)
    .replace('const monthTargets', "entries.forEach((e) => { if (e.desc === 'Summer vacation') e.userId = 'u-other'; }); const monthTargets");
  const { ctx, page } = await ctxPage({ stub: twoMembers });
  // Reports, where the year's totals show whose entries are counted. Today
  // leads with the account balance, which is the household's either way.
  await page.goto(BASE + '#/reports', { waitUntil: 'load' });
  const all = page.getByRole('button', { name: 'All users' }).or(page.getByRole('radio', { name: 'All users' })).first();
  await all.waitFor(V).catch(() => { throw new Error('a two-member household is not offered the toggle'); });
  const pressed = async (el) => (await el.getAttribute('aria-pressed')) === 'true' || (await el.getAttribute('aria-checked')) === 'true';
  if (!(await pressed(all))) throw new Error('"All users" is not the default');
  const text = () => page.locator('main').innerText();
  // Let the page finish arriving (the balance counts up to its figure) so the
  // snapshot is of the settled page, not of a frame of the animation.
  await page.waitForTimeout(1200);
  const before = await text();
  await page.getByRole('button', { name: 'My entries' }).or(page.getByRole('radio', { name: 'My entries' })).first().click();
  await page.waitForTimeout(500);
  const mine = await text();
  if (mine === before) throw new Error('"My entries" changed nothing — another member\'s $1,800 entry is still counted');
  await all.click();
  await page.waitForTimeout(900);
  const back = await text();
  if (back !== before) {
    const a = before.split('\n'), b = back.split('\n');
    const i = a.findIndex((l, k) => l !== b[k]);
    throw new Error('"All users" did not bring back the same picture: "' + a[i] + '" became "' + b[i] + '"');
  }
  await ctx.close();
});

// The built page carries a Content-Security-Policy that pins its four inline
// scripts by hash and names every host it talks to. Nothing the app does on
// any main screen may trip it — a violation is either a blocked feature or a
// policy that has drifted from the code.
await test('csp: the page declares a policy, and no screen violates it', async () => {
  const { ctx, page } = await ctxPage();
  await page.addInitScript(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  const meta = await page.evaluate(() => (document.querySelector('meta[http-equiv="Content-Security-Policy"]') || {}).content || '');
  if (!/script-src 'self'( 'sha256-[^']+'){4}/.test(meta)) throw new Error('no hash-pinned script-src in the page: ' + meta.slice(0, 120));
  if (/unsafe-eval/.test(meta) || /script-src[^;]*unsafe-inline/.test(meta)) throw new Error('the script policy allows unsafe-inline or unsafe-eval');
  for (const r of ['today', 'flow/list', 'flow/calendar', 'flow/curve', 'flow/entries', 'envelopes', 'plan/goals', 'plan/debt', 'plan/networth', 'plan/insights', 'alerts', 'help', 'you', 'you/backup']) {
    await page.goto(BASE + '#/' + r, { waitUntil: 'load' });
    await page.waitForTimeout(500);
  }
  const v = await page.evaluate(() => window.__csp);
  await ctx.close();
  if (v.length) throw new Error('CSP violations: ' + [...new Set(v)].slice(0, 4).join('; '));
});

// Members could be disabled but never removed, nobody could leave, and there
// was no way to delete an account. The rules are the database's
// (tests/member-lifecycle.sql); these check the controls reach it, and say the
// right thing before they do.
if (sharedUnit()) { // these tests share one page: a shard runs them all or none
  const household = (me, other) => (t) => t
    .replace(/const members = \[[^\n]*\];/, `const members = [{ user_id: 'u-demo', full_name: 'Demo User', disabled: false, role: '${me}', joined_at: '${FIXTURE_YEAR}-01-01T00:00:00Z' }${other ? `, { user_id: 'u-other', full_name: 'Sam', disabled: false, role: '${other}', joined_at: '${FIXTURE_YEAR}-01-02T00:00:00Z' }` : ''}];`)
    .replace("rpc: (name) => name === 'load_household' ? resolved({ data: payload, receipts: [] }) : resolved(null),",
      `rpc: (name, args) => { (window.__rpc = window.__rpc || []).push({ name, args: JSON.parse(JSON.stringify(args || null)) });
         return name === 'load_household' ? resolved({ data: payload, receipts: [] }) : resolved(null); },`);
  const rpcs = (page, name) => page.evaluate((n) => (window.__rpc || []).filter((c) => c.name === n).map((c) => c.args), name);

  await test('household: an owner can make another member an owner, or remove them, after confirming', async () => {
    const { ctx, page } = await ctxPage({ stub: household('owner', 'member') });
    await page.goto(BASE + '#/you/household', { waitUntil: 'load' });
    await page.getByRole('button', { name: 'Remove Sam from the household' }).click();
    await page.getByRole('button', { name: 'Remove', exact: true }).last().click();
    await page.waitForTimeout(400);
    const removed = await rpcs(page, 'remove_member');
    if (!removed.length || removed[0].p_user_id !== 'u-other') throw new Error('remove_member was not called for Sam: ' + JSON.stringify(removed));
    // Make owner: until now the interface could only toggle view-only, so an
    // owner could never hand over and therefore never leave.
    await page.getByRole('button', { name: 'Make Sam an owner' }).click();
    await page.getByRole('button', { name: 'Make owner', exact: true }).last().click();
    await page.waitForTimeout(400);
    await ctx.close();
  });

  await test('household: a member who is not an owner is not offered remove or make-owner', async () => {
    const { ctx, page } = await ctxPage({ stub: household('member', 'owner') });
    await page.goto(BASE + '#/you/household', { waitUntil: 'load' });
    await page.getByText('Leave this household').first().waitFor(V);
    if (await page.getByRole('button', { name: /Remove Sam|Make Sam an owner/ }).count()) throw new Error('a plain member is offered owner-only controls');
    await page.getByRole('button', { name: 'Leave household' }).click();
    await page.getByRole('button', { name: 'Leave', exact: true }).click();
    await page.waitForTimeout(400);
    if (!(await rpcs(page, 'leave_household')).length) throw new Error('leaving never called leave_household');
    await ctx.close();
  });

  await test('household: the only owner is told to hand over before leaving', async () => {
    const { ctx, page } = await ctxPage({ stub: household('owner', 'member') });
    await page.goto(BASE + '#/you/household', { waitUntil: 'load' });
    await page.getByText(/only owner\. Make another member an owner first/).waitFor(V)
      .catch(() => { throw new Error('the only owner is not told why leaving would fail'); });
    await ctx.close();
  });

  await test('danger zone: deleting your account asks first, then signs you out', async () => {
    const { ctx, page } = await ctxPage({ stub: household('owner') });
    await page.goto(BASE + '#/you/danger', { waitUntil: 'load' });
    await page.getByRole('button', { name: 'Delete my account' }).click();
    await page.getByText(/only member, so the household and everything in it is deleted/).waitFor(V)
      .catch(() => { throw new Error('the only member is not told the household goes too'); });
    await page.getByRole('button', { name: 'Delete my account' }).last().click();
    await page.getByText('Sign in to your account').waitFor(V)
      .catch(() => { throw new Error('after deleting the account the app is still signed in'); });
    if (!(await rpcs(page, 'delete_my_account')).length) throw new Error('delete_my_account was never called');
    await ctx.close();
  });
  endShared();
}

export { DARK_INK_PROBE, recordRpc };
