import { BASE, entries, mkStub, spansYearEnd, browser, ctxPage, sharedUnit, endShared, test, V } from './harness.mjs';

// ── Mobile ───────────────────────────────────────────────────────────────
if (sharedUnit()) { // these tests share one page: a shard runs them all or none
  const { ctx, page } = await ctxPage({ touch: true });
  await page.goto(BASE + '#/reports', { waitUntil: 'load' });
  await page.waitForTimeout(1500);

  await test('mobile: the bottom nav switches tabs', async () => {
    await page.locator('.cf-bottomnav').getByRole('button', { name: 'Flow' }).tap();
    await page.waitForTimeout(600);
    await page.getByText('Opening Balance', { exact: false }).first().waitFor(V);
    const cur = await page.locator('.cf-bottomnav button[aria-current="page"]').getAttribute('aria-label');
    if (cur !== 'Flow') throw new Error('aria-current on ' + cur);
  });

  await test('mobile: ledger cards show signed amounts', async () => {
    await page.getByText('\u2212$1,650.00', { exact: false }).first().waitFor(V);
  });

  await test('mobile: the swipe tip dismisses with "Got it"', async () => {
    const btn = page.getByRole('button', { name: 'Got it' });
    if (await btn.count() === 0) return; // already dismissed — fine
    await btn.tap();
    await page.waitForTimeout(300);
    if (await btn.count() > 0) throw new Error('tip still visible');
  });

  await test('mobile: the top-right Add button opens the entry form', async () => {
    await page.locator('.cf-bottomnav').getByRole('button', { name: 'Flow' }).tap({ force: true });
    await page.waitForTimeout(400);
    await page.locator('button[title="Add Entry"]').first().tap({ force: true });
    await page.getByPlaceholder('e.g. Rent').waitFor(V);
    await page.getByRole('button', { name: 'Cancel' }).first().tap({ force: true });
    await page.waitForTimeout(300);
    if (await page.locator('.modal-overlay').count() > 0) throw new Error('add-entry modal did not close');
  });

  // The quick-add FAB was removed once every grid grew its own "+ Add" button
  // in the export toolbar — two ways to do the same thing, one of them parked
  // permanently over the balance column. This guards the removal: an add
  // affordance that floats over the content is a regression, not a feature.
  await test('mobile: nothing floats over the content offering to add an entry', async () => {
    for (const tab of ['dashboard', 'budget']) {
      await page.locator('.cf-bottomnav').getByRole('button', { name: tab === 'today' ? 'Today' : 'Flow' }).tap({ force: true });
      await page.waitForTimeout(500);
      if (await page.locator('.cf-fab').count() > 0) throw new Error('floating add button back on ' + tab);
    }
  });

  // Every phone width used to be draggable ~60px sideways onto blank page,
  // because two *closed* help bubbles in Settings still counted toward the
  // scroll container's overflow. Checked on every tab, since the same class of
  // bug (a grid track floored at min-content, a row that can't wrap) has now
  // produced it three times in three different places.
  await test('mobile: no tab scrolls sideways onto blank page', async () => {
    for (const [tab, label] of [['today', 'Today'], ['flow', 'Flow'], ['envelopes', 'Envelopes'], ['plan', 'Plan']]) {
      await page.locator('.cf-bottomnav').getByRole('button', { name: label }).tap({ force: true });
      await page.waitForTimeout(600);
      const slop = await page.evaluate(() => {
        const sc = document.querySelector('.app-scroll');
        const doc = document.documentElement;
        return Math.max(sc ? sc.scrollWidth - sc.clientWidth : 0, doc.scrollWidth - doc.clientWidth);
      });
      if (slop > 1) throw new Error(tab + ' overflows by ' + slop + 'px');
    }
  });

  // Marking paid and skipping are the two things people actually do to a row,
  // and both used to live behind a kebab. They are gestures now: right pays,
  // left skips. The grid's own change-month swipe excludes .ledger-row-wrap,
  // so a drag that starts on a row belongs to the row — that exclusion is what
  // this checks as much as the gesture itself.
  await test('mobile: swiping a ledger row right marks it paid', async () => {
    await page.locator('.cf-bottomnav').getByRole('button', { name: 'Flow' }).tap({ force: true });
    await page.waitForTimeout(800);
    await page.locator('.ledger-row-wrap .budget-card-row').first().waitFor(V);
    // Dispatched rather than driven through page.mouse: the handler ignores
    // pointerType 'mouse' on purpose, because a swipe is a touch gesture and
    // a mouse has the kebab. Playwright's mouse API cannot express the other.
    const r = await page.evaluate(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const wrap = [...document.querySelectorAll('.ledger-row-wrap')]
        .find((x) => x.querySelector('.budget-card-row [role=checkbox]').getAttribute('aria-checked') === 'false');
      if (!wrap) return { err: 'no unpaid row on screen' };
      const row = wrap.querySelector('.budget-card-row');
      const b = row.getBoundingClientRect();
      const y = b.y + b.height / 2, x0 = b.x + b.width / 2;
      const fire = (t, x) => row.dispatchEvent(new PointerEvent(t, { pointerId: 9, pointerType: 'touch',
        isPrimary: true, bubbles: true, cancelable: true, clientX: x, clientY: y }));
      // The panes live behind the row and are revealed by it moving. Without a
      // stacking context of its own the static row loses to its absolutely
      // positioned sibling, and every row wears a green "Paid" tab at rest.
      const buried = [...document.querySelectorAll('.ledger-row-wrap')].map((w) => {
        const q = w.getBoundingClientRect();
        const hit = document.elementFromPoint(q.x + 30, q.y + q.height / 2);
        return hit && hit.closest('.ledger-row-actions') ? (w.innerText || '').split('\n')[0] : null;
      }).filter(Boolean).join(', ');
      fire('pointerdown', x0);
      const moved = [];
      for (const dx of [14, 40, 80, 110]) { fire('pointermove', x0 + dx); await sleep(40);
        moved.push(getComputedStyle(row).transform); }
      fire('pointerup', x0 + 110);
      await sleep(600);
      return { moved, buried, checked: row.querySelector('[role=checkbox]').getAttribute('aria-checked'),
               sheet: !!document.querySelector('.modal-card') };
    });
    if (r.err) throw new Error(r.err);
    if (r.buried) throw new Error('the action panes are showing at rest: ' + r.buried);
    if (!r.moved.some((t) => t !== 'none')) throw new Error('the row never followed the finger');
    if (r.checked !== 'true') throw new Error('row not marked paid (aria-checked=' + r.checked + ')');
    // A finished swipe still fires a click. If that click reaches the row the
    // gesture also opens the edit sheet, on top of its own toast.
    if (r.sheet) throw new Error('the swipe also opened the edit sheet');
  });

  // Adding an entry is the app's most common act and it should not cost you
  // your place. It used to jump to Flow -> Entries, so composing from Today
  // meant navigating back to whatever you had been reading.
  await test('mobile: composing an entry does not leave the screen you are on', async () => {
    for (const [hash, label] of [['#/today', 'Today'], ['#/plan/goals', 'Plan']]) {
      await page.evaluate((h) => { location.hash = h; }, hash);
      await page.waitForTimeout(700);
      await page.evaluate(() => window.dispatchEvent(new CustomEvent('cf:quickadd')));
      await page.waitForTimeout(500);
      await page.getByPlaceholder('e.g. Rent').waitFor(V);
      const at = await page.evaluate(() => location.hash);
      if (at !== hash) throw new Error(label + ': compose navigated to ' + at);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(400);
      if (await page.locator('.modal-overlay').count() > 0) throw new Error(label + ': Escape did not close the form');
    }
  });

  // A help bubble is up to 272px wide and hangs off a 15px control, so on a
  // 393px screen neither edge alignment fits — it has to slide until both ends
  // are on screen. It used to run off the right edge, taking the last line of
  // the explanation with it.
  await test('mobile: an opened help tip stays inside the viewport', async () => {
    // Settings is behind the avatar now, not in the bottom nav, so this is
    // also the check that the only route into it works on a phone.
    await page.locator('.user-avatar-btn').tap({ force: true });
    await page.waitForTimeout(300);
    await page.locator('.user-menu-panel button', { hasText: 'Settings' }).first().tap({ force: true });
    await page.waitForTimeout(700);
    // Settings opens on a directory, and the help tips live on the pages it
    // lists — so this also checks a directory row gets you to one.
    if (await page.locator('.set-row').count() === 0) throw new Error('the avatar route did not reach the settings directory');
    await page.locator('.set-row', { hasText: 'Categories' }).first().tap({ force: true });
    await page.waitForTimeout(700);
    const tips = page.locator('.helptip-btn');
    const n = await tips.count();
    if (n === 0) throw new Error('no help tips on the Categories page');
    for (let i = 0; i < n; i++) {
      const btn = tips.nth(i);
      await btn.scrollIntoViewIfNeeded();
      await btn.evaluate((el) => el.click());
      await page.waitForTimeout(250);
      const box = await page.evaluate(() => {
        const b = document.querySelector('.helptip-bubble.is-open');
        if (!b) return null;
        const r = b.getBoundingClientRect();
        return { left: r.left, right: r.right, vw: document.documentElement.clientWidth };
      });
      if (!box) throw new Error('tip ' + i + ' did not open');
      if (box.left < -1 || box.right > box.vw + 1) throw new Error(`tip ${i} spans ${Math.round(box.left)}–${Math.round(box.right)} in a ${box.vw}px viewport`);
      await btn.evaluate((el) => el.click());
      await page.waitForTimeout(150);
    }
  });

  await test('mobile: settings hides biometric unlock on a device with no authenticator', async () => {
    await page.goto(BASE + '#/you/security', { waitUntil: 'load' });
    await page.waitForTimeout(900);
    await page.getByText('Auto-lock when in background', { exact: false }).waitFor(V);
    // headless chromium: no platform authenticator → toggle must be absent
    if (await page.getByText('Unlock with fingerprint / face').count() > 0) throw new Error('biometric toggle shown without authenticator');
  });

  await ctx.close();
  endShared();
}

// What a screen reader is handed, which is not the same question as whether
// the app is comprehensible through one — that still needs a person and a real
// device. This checks the tree: landmark structure, one h1 per view, no
// interactive node without an accessible name, nothing focusable that is
// hidden from assistive tech.
//
// Landmark navigation is one of the main ways a screen-reader user moves
// around a page, and the header and footer were plain divs, so it offered only
// nav and main.
await test('accessibility tree: landmarks, one h1, and every control named', async () => {
  const { ctx, page } = await ctxPage({ touch: true });
  const problems = [];
  // Read the tree over CDP rather than through page.accessibility, which was
  // removed upstream: CI installs the current Playwright while a local global
  // may be older, so the convenience API passing here proves nothing about
  // there. The session outlives each navigation.
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Accessibility.enable');
  for (const hash of ['#/today', '#/flow/list', '#/envelopes', '#/plan/debt', '#/you']) {
    await page.goto(BASE + hash, { waitUntil: 'load' });
    await page.waitForTimeout(1100);
    const dom = await page.evaluate(() => ({
      landmarks: [...document.querySelectorAll('header,nav,main,footer')]
        .filter((e) => e.getClientRects().length).map((e) => e.tagName.toLowerCase()),
      h1: [...document.querySelectorAll('h1')].map((e) => e.textContent.trim()),
      // A keyboard user can land on these; a screen reader cannot describe them.
      focusableHidden: [...document.querySelectorAll('button,a[href],input,select,textarea,[tabindex]')]
        .filter((e) => e.getClientRects().length && e.closest('[aria-hidden="true"]'))
        .map((e) => (e.getAttribute('aria-label') || e.textContent || e.tagName).trim().slice(0, 24)),
      // Live regions carry the notices; losing them makes the app silent about
      // things it is telling a sighted reader.
      live: document.querySelectorAll('[role=status],[role=alert],[aria-live]').length }));
    for (const want of ['header', 'nav', 'main', 'footer']) {
      if (!dom.landmarks.includes(want)) problems.push(hash + ': no <' + want + '> landmark');
    }
    if (dom.h1.length !== 1) problems.push(hash + ': ' + dom.h1.length + ' h1 elements');
    if (dom.focusableHidden.length) {
      problems.push(hash + ': focusable but hidden from AT — ' + dom.focusableHidden.slice(0, 2).join(', '));
    }
    if (!dom.live) problems.push(hash + ': no live region');

    // The AT tree itself: no button, link or field reaches it unnamed.
    const { nodes } = await cdp.send('Accessibility.getFullAXTree');
    const unnamed = nodes.filter((n) => {
      if (n.ignored) return false;
      const role = n.role && n.role.value;
      const name = ((n.name && n.name.value) || '').trim();
      return ['button', 'link', 'checkbox', 'textbox', 'combobox', 'tab', 'menuitem'].includes(role) && !name;
    }).map((n) => ({ role: n.role.value }));
    if (unnamed.length) {
      problems.push(hash + ': ' + unnamed.length + ' unnamed ' + unnamed[0].role + '(s) in the a11y tree');
    }
  }
  if (problems.length) throw new Error(problems.join(' | '));
  await ctx.close();
});

// WCAG 1.4.4 asks that text scale to 200% without losing content or function,
// and on a phone that is not a zoom control — it is the reader who has set a
// larger system font and gets this on every page. Nothing here covered it.
await test('text scaling: the layout holds at 200%', async () => {
  const { ctx, page } = await ctxPage({ touch: true });
  const problems = [];
  for (const hash of ['#/today', '#/flow/list', '#/envelopes', '#/plan/debt', '#/you']) {
    await page.goto(BASE + hash, { waitUntil: 'load' });
    await page.waitForTimeout(900);
    // A spread of real text at the ordinary root, to compare against. The
    // baseline is set explicitly because routing here is by hash: goto() does
    // not reload the document, so the 32px left by the previous route is
    // still in force and a growth check would be comparing 32px with 32px.
    const typeSample = () => page.evaluate(() => [...document.querySelectorAll('main *')]
      .filter((e) => !e.children.length && (e.textContent || '').trim().length > 2)
      .slice(0, 40).map((e) => parseFloat(getComputedStyle(e).fontSize)));
    await page.evaluate(() => { document.documentElement.style.fontSize = '16px'; });
    await page.waitForTimeout(250);
    const baseSizes = await typeSample();
    await page.evaluate(() => { document.documentElement.style.fontSize = '32px'; });
    await page.waitForTimeout(600);
    // The half of 1.4.4 that is easy to pass by accident. Every font-size in
    // this stylesheet used to be px, so the root below changed nothing and the
    // checks that follow reported "no damage" on a page that had ignored the
    // instruction entirely. Absence of overflow only means something once the
    // text has actually moved.
    const bigSizes = await typeSample();
    if (baseSizes.length && bigSizes.length) {
      const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
      const ratio = avg(bigSizes) / avg(baseSizes);
      if (ratio < 1.8) {
        problems.push(`${hash} ignores the root size (x${ratio.toFixed(2)} at 200%)`);
      }
    }
    const r = await page.evaluate(() => {
      const sc = document.querySelector('.app-scroll');
      const vw = sc.clientWidth;
      // Text outside the viewport only counts as lost if nothing between it
      // and the page can scroll to it — the month strip is a horizontal
      // scroller by design, and its off-window months are reachable.
      const lost = [...document.querySelectorAll('main *')].filter((e) => {
        if (e.children.length) return false;
        const t = (e.textContent || '').trim();
        if (!t) return false;
        const b = e.getBoundingClientRect();
        if (!b.width) return false;
        if (b.right <= vw + 1 && b.left >= -1) return false;
        let n = e;
        while (n && n !== document.body) {
          const c = getComputedStyle(n);
          if (/auto|scroll/.test(c.overflowX) && n.scrollWidth > n.clientWidth + 1) return false;
          n = n.parentElement;
        }
        return true;
      }).map((e) => e.textContent.trim().slice(0, 18)
        + ' [' + e.tagName.toLowerCase() + '.' + ((e.className || '').toString().split(' ')[0] || '?')
        + ' in .' + ((e.parentElement && (e.parentElement.className || '').toString().split(' ')[0]) || '?') + ']');
      const nav = document.querySelector('.cf-bottomnav');
      const nb = nav && getComputedStyle(nav).display !== 'none' ? nav.getBoundingClientRect() : null;
      return { slop: Math.max(sc.scrollWidth - sc.clientWidth,
                 document.documentElement.scrollWidth - document.documentElement.clientWidth),
        lost: [...new Set(lost)].slice(0, 3),
        // Nothing may be permanently parked under the fixed nav either.
        buried: nb ? (() => { sc.scrollTop = sc.scrollHeight;
          return [...document.querySelectorAll('main .cf-card, main button')]
            .filter((e) => { const b = e.getBoundingClientRect();
              return b.height > 0 && b.top > nb.top + 2; }).length; })() : 0 };
    });
    if (r.slop > 1) problems.push(hash + ' scrolls sideways ' + r.slop + 'px');
    if (r.lost.length) problems.push(hash + ' loses "' + r.lost.join('", "') + '"');
    if (r.buried) problems.push(hash + ' parks ' + r.buried + ' element(s) under the nav');
  }
  if (problems.length) throw new Error('at 200%: ' + problems.join(' | '));
  await ctx.close();
});

// The app animates a fair amount — sheets, swipes, the settling row, chart
// transitions — and someone who has asked their phone to stop that should get
// nothing moving at all.
await test('reduced motion: nothing animates when the reader has asked it not to', async () => {
  const ctx = await browser.newContext({ viewport: { width: 393, height: 852 },
    hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  await page.addInitScript(mkStub(false, true));
  await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
  await page.waitForTimeout(1400);
  const r = await page.evaluate(() => {
    const dur = (v) => Math.max(...String(v).split(',').map((x) => parseFloat(x) || 0));
    const moving = [...document.querySelectorAll('main *, .cf-bottomnav *')]
      .filter((e) => { const c = getComputedStyle(e);
        return dur(c.transitionDuration) > 0.05 || dur(c.animationDuration) > 0.05; })
      .map((e) => ((e.className || '') + '').split(' ')[0] || e.tagName);
    return { matches: matchMedia('(prefers-reduced-motion: reduce)').matches,
      moving: [...new Set(moving)].slice(0, 5), count: moving.length };
  });
  if (!r.matches) throw new Error('the preference did not reach the page');
  if (r.count) throw new Error(r.count + ' element(s) still animate: ' + r.moving.join(', '));
  await ctx.close();
});

// Help runs 22 phone screens across 39 headings, with a link index at the top
// and nothing after it: fifteen screens down, the way back was a long scroll.
//
// Settings had the same bar for the same reason and no longer needs it. It is
// a directory of pages now, not one 7.5-screen scroll, so the second half of
// this checks the opposite thing there — that neither the bar nor the index
// strip came back. An index is what a page grows when it is too long to read,
// and the answer to that was to stop it being one page.
await test('help keeps its section index, and settings no longer needs one', async () => {
  const { ctx, page } = await ctxPage({ touch: true });
  await page.goto(BASE + '#/help', { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  const top = await page.evaluate(() => {
    const n = document.querySelector('.section-nav');
    return { present: !!n, h: n ? Math.round(n.getBoundingClientRect().height) : 0,
      label: n ? n.innerText.replace(/\s+/g, ' ') : null,
      // Derived, not a literal: the bar's job is to count the sections that
      // are there, and hard-coding the number turns every new section into a
      // failing test about something else.
      sections: document.querySelectorAll('.cf-card[id^="help-"]').length,
      // The strip and the bar are the same index twice; on a phone only one
      // of them should be paying for space.
      strips: [...document.querySelectorAll('.settings-quicklinks')]
        .filter((e) => getComputedStyle(e).display !== 'none').length };
  });
  if (!top.present) throw new Error('#/help: no sticky section bar');
  if (top.h > 80) throw new Error('#/help: the bar is ' + top.h + 'px');
  if (top.strips) throw new Error('#/help: the index strip is still shown alongside the bar');
  if (!new RegExp(top.sections + ' sections').test(top.label)) {
    throw new Error('#/help: bar says "' + top.label + '", but the page has ' + top.sections + ' sections');
  }
  // It stays put, and it renames itself as you go.
  await page.evaluate(() => { const sc = document.querySelector('.app-scroll');
    sc.scrollTop = sc.scrollHeight * 0.6; });
  await page.waitForTimeout(700);
  const deep = await page.evaluate(() => {
    const n = document.querySelector('.section-nav');
    return { top: Math.round(n.getBoundingClientRect().top),
             label: n.innerText.replace(/\s+/g, ' ') };
  });
  if (deep.top > 2) throw new Error('#/help: the bar scrolled away (top ' + deep.top + ')');
  if (deep.label === top.label) throw new Error('#/help: the bar still says "' + deep.label + '" 60% down');

  // And it gets you anywhere in two taps.
  await page.locator('.section-nav-btn').tap({ force: true });
  await page.waitForTimeout(600);
  const sheet = await page.evaluate(() => ({
    items: document.querySelectorAll('.section-nav-item').length,
    sections: document.querySelectorAll('.cf-card[id^="help-"]').length,
    marked: document.querySelectorAll('.section-nav-item[aria-current]').length,
    minH: Math.min(...[...document.querySelectorAll('.section-nav-item')]
      .map((e) => Math.round(e.getBoundingClientRect().height))) }));
  if (sheet.items !== sheet.sections) throw new Error('the jump sheet lists ' + sheet.items + ' of the page\'s ' + sheet.sections + ' sections');
  if (sheet.marked !== 1) throw new Error(sheet.marked + ' sections marked as current');
  if (sheet.minH < 44) throw new Error('jump rows are ' + sheet.minH + 'px');
  const before = await page.evaluate(() => document.querySelector('.app-scroll').scrollTop);
  await page.evaluate(() => { const i = document.querySelectorAll('.section-nav-item');
    i[i.length - 1].click(); });
  await page.waitForTimeout(1100);
  const after = await page.evaluate(() => ({
    scrolled: document.querySelector('.app-scroll').scrollTop,
    closed: !document.querySelector('.modal-card') }));
  if (!after.closed) throw new Error('the jump sheet stayed open after choosing');
  if (after.scrolled === before) throw new Error('choosing a section did not move the page');

  // Settings: no bar, no strip, and short enough not to want either.
  await page.goto(BASE + '#/you', { waitUntil: 'load' });
  await page.waitForTimeout(1400);
  const you = await page.evaluate(() => {
    const sc = document.querySelector('.app-scroll');
    return { bar: document.querySelectorAll('.section-nav').length,
      strip: [...document.querySelectorAll('.settings-quicklinks')]
        .filter((e) => getComputedStyle(e).display !== 'none').length,
      screens: sc.scrollHeight / sc.clientHeight };
  });
  if (you.bar) throw new Error('Settings grew a section bar back');
  if (you.strip) throw new Error('Settings grew an index strip back');
  // It was 7.5 screens. The ceiling is what keeps it a directory: a page
  // added to the root rather than to a group would fail here.
  if (you.screens > 2.2) throw new Error('the settings directory is ' + you.screens.toFixed(1) + ' screens');
  await ctx.close();
});

// Export is something you do having read the month, not before it — and its
// "+ Add" is the bottom nav's compose button a second time.
await test('flow: the export bar sits under the ledger on a phone, over it on a desktop', async () => {
  const order = async (page) => page.evaluate(() => {
    const bar = document.querySelector('.budget-toolbar-row');
    const row = document.querySelector('main .budget-card-row, main .forecast-table tbody tr, main tbody tr');
    if (!bar || !row) return null;
    return { barAbove: bar.getBoundingClientRect().top < row.getBoundingClientRect().top,
      lens: getComputedStyle(document.querySelector('.budget-list-lens')).display };
  });
  const phone = await ctxPage({ touch: true });
  await phone.page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
  await phone.page.waitForTimeout(1300);
  const p = await order(phone.page);
  if (!p) throw new Error('no toolbar or no ledger row on the phone');
  if (p.barAbove) throw new Error('the export bar is still above the ledger on a phone');
  await phone.ctx.close();

  const desk = await ctxPage();
  await desk.page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
  await desk.page.waitForTimeout(1300);
  const d = await order(desk.page);
  if (!d) throw new Error('no toolbar or no ledger row on the desktop');
  // display:contents on desktop — the wrapper exists only for the phone rule.
  if (d.lens !== 'contents') throw new Error('the lens wrapper is ' + d.lens + ' on a desktop');
  if (!d.barAbove) throw new Error('the export bar moved on the desktop too');
  await desk.ctx.close();
});

// Contrast is a thing this app has already had to fix once at scale (295
// failing nodes), and it regressed twice since: the monthly-totals band kept
// the on-white green against its navy ground (2.08:1), and the dark theme's
// primary put white on #3E8C7C (4.00:1) under every primary button and active
// pill. Both were invisible to every other check here.
//
// Backgrounds are composited, not read flat — an 8%-opacity wash is the wash
// over what is behind it, and treating alpha as 1 invents failures that are
// not there. That mistake cost me four false findings before I caught it.
await test('contrast: every text node meets WCAG AA in both themes', async () => {
  const ROUTES = ['#/today', '#/flow/list', '#/plan/debt', '#/envelopes'];
  const problems = [];
  for (const dark of [false, true]) {
    const { ctx, page } = await ctxPage({ dark });
    for (const hash of ROUTES) {
      await page.goto(BASE + hash, { waitUntil: 'load' });
      await page.waitForTimeout(900);
      const found = await page.evaluate(() => {
        const parse = (c) => { const m = (c || '').match(/[\d.]+/g) || [];
          return { r: +m[0] || 0, g: +m[1] || 0, b: +m[2] || 0, a: m[3] === undefined ? 1 : +m[3] }; };
        const over = (f, b) => ({ r: f.r * f.a + b.r * (1 - f.a), g: f.g * f.a + b.g * (1 - f.a),
          b: f.b * f.a + b.b * (1 - f.a), a: 1 });
        const lum = (c) => { const [r, g, b] = [c.r, c.g, c.b].map((v) => { v /= 255;
          return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
          return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
        const out = [];
        document.querySelectorAll('main *').forEach((e) => {
          if (e.children.length) return;
          const t = (e.textContent || '').trim();
          if (!t || !e.getClientRects().length) return;
          const cs = getComputedStyle(e);
          if (cs.visibility === 'hidden' || +cs.opacity === 0) return;
          // WCAG 1.4.3 exempts an inactive user-interface component, and the
          // app dims disabled controls on purpose. Without this the month
          // navigator fails every December and every January, when one of its
          // two arrows has nowhere left to go.
          if (e.disabled || e.closest('[disabled],[aria-disabled="true"]')) return;
          const stack = []; let n = e;
          while (n) { const c = parse(getComputedStyle(n).backgroundColor); if (c.a > 0) stack.push(c);
            n = n.parentElement; }
          let bg = { r: 255, g: 255, b: 255, a: 1 };
          for (let i = stack.length - 1; i >= 0; i--) bg = over(stack[i], bg);
          const fg = over(parse(cs.color), bg);
          const l1 = lum(fg), l2 = lum(bg);
          const cr = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
          const size = parseFloat(cs.fontSize);
          const large = size >= 24 || (size >= 18.66 && +cs.fontWeight >= 700);
          const need = large ? 3 : 4.5;
          if (cr < need - 0.05) out.push(t.slice(0, 22) + ' ' + cr.toFixed(2) + ':1 (needs ' + need + ') '
            + cs.color + ' on rgb(' + [bg.r, bg.g, bg.b].map(Math.round).join(',') + ')');
        });
        return [...new Set(out)];
      });
      for (const f of found) problems.push((dark ? 'dark  ' : 'light ') + hash + '  ' + f);
    }
    await ctx.close();
  }
  if (problems.length) {
    // One line: the runner prints only the first line of a failure message.
    throw new Error(problems.length + ' text node(s) below AA \u2014 ' + problems.slice(0, 4).join(' | '));
  }
});

// The breakpoints were width-only, so rotating a phone crossed into the desktop
// layout: bottom nav gone, a 107px header taking 27% of a 390px-tall viewport,
// and Flow's first ledger row off screen at y=431.
// Splitting Settings into pages left the controls on those pages as they were,
// and they had drifted: ten distinct shapes across the seventeen, of which six
// were plain buttons that should have been two. Five classes restated a step
// of the button scale under their own name (.holiday-remove-btn,
// .year-active-btn, .copy-year-btn on dense, .reset-targets-btn on base) or
// hand-painted a state the pill vocabulary already had (.holiday-year-pill),
// and several buttons wore only a non-size modifier — --iconrow, --dangerwide
// — which names no step, so they fell to the no-modifier one and the same page
// action came out 13px on Accounts and 12px on Budget Years.
//
// The scale is the rule; this is the check that Settings still obeys it. It
// counts geometry, not class names, because the whole failure was classes that
// looked distinct and rendered identically — and the reverse.
await test('settings: its buttons resolve to the two steps of the scale', async () => {
  const { ctx, page } = await ctxPage({ touch: true });
  const PAGES = ['accounts', 'years', 'categories', 'money', 'holidays', 'reset', 'appearance',
    'threshold', 'notifications', 'household', 'backup', 'sync', 'templates', 'activity',
    'ai', 'security', 'danger'];
  const shapes = new Map();
  for (const id of PAGES) {
    await page.goto(BASE + '#/you/' + id, { waitUntil: 'load' });
    await page.waitForTimeout(700);
    const rows = await page.evaluate(() => [...document.querySelectorAll(
      // Buttons proper. The other affordances on these pages — the reorder
      // arrows, the row-as-button, the help tip, the switch, the year pill —
      // are deliberately not this shape and are not counted as it.
      '.set-detail .cf-btn, .set-detail .holiday-remove-btn, .set-detail .year-active-btn,'
      + ' .set-detail .copy-year-btn, .set-detail .reset-targets-btn')]
      .filter((e) => e.getClientRects().length)
      .map((e) => { const c = getComputedStyle(e);
        return { key: c.borderRadius + '|' + c.fontSize + '|' + c.fontWeight + '|' + c.padding,
          cls: e.className.toString().slice(0, 40),
          txt: (e.textContent || '').trim().slice(0, 14) }; }));
    for (const r of rows) {
      if (!shapes.has(r.key)) shapes.set(r.key, []);
      const ex = shapes.get(r.key);
      if (ex.length < 2) ex.push(id + ' "' + r.txt + '" (' + r.cls + ')');
    }
  }
  if (shapes.size === 0) throw new Error('no settings buttons found — the selector has drifted');
  if (shapes.size > 2) {
    throw new Error(shapes.size + ' button shapes across Settings: '
      + [...shapes].map(([k, v]) => k + ' — ' + v.join(', ')).join(' / '));
  }
  await ctx.close();
});

// Today's panels became full-bleed bands and every other screen kept its inset
// radius-10 cards, so a panel was one thing on one screen and another on the
// next — three padding shapes across the app (24 / 16 / 0). The band treatment
// is every view's now, and this is what holds it there.
await test('panels: every view draws them as full-bleed bands, one padding scale', async () => {
  const { ctx, page } = await ctxPage({ touch: true });
  const problems = [];
  const pads = new Set();
  for (const hash of ['#/today', '#/flow/list', '#/flow/calendar', '#/flow/curve', '#/flow/entries',
                      '#/envelopes', '#/plan/goals', '#/plan/debt', '#/plan/strategy', '#/help']) {
    await page.goto(BASE + hash, { waitUntil: 'load' });
    await page.waitForTimeout(900);
    const r = await page.evaluate(() => {
      const sc = document.querySelector('.app-scroll');
      const vw = sc.clientWidth;
      return { slop: sc.scrollWidth - vw, vw,
        cards: [...document.querySelectorAll('main .cf-page > .cf-card')]
          .filter((e) => e.getClientRects().length)
          .map((e) => { const b = e.getBoundingClientRect(); const c = getComputedStyle(e);
            return { cls: e.className.slice(0, 26), l: Math.round(b.left), r: Math.round(b.right),
              radius: c.borderRadius, pad: c.paddingLeft + '/' + c.paddingRight }; }) };
    });
    if (r.slop > 1) problems.push(hash + ': scrolls sideways by ' + r.slop + 'px');
    for (const c of r.cards) {
      if (c.l > 0.5 || c.r < r.vw - 0.5) problems.push(hash + ': ' + c.cls + ' is inset (' + c.l + '→' + c.r + ' of ' + r.vw + ')');
      if (parseFloat(c.radius) > 0.5) problems.push(hash + ': ' + c.cls + ' still has a ' + c.radius + ' radius');
      pads.add(c.pad);
    }
  }
  // 16px for a band, 0 for one wrapping a table or list that draws its own
  // edges. A third value means a panel has opted out again.
  const stray = [...pads].filter((p) => p !== '16px/16px' && p !== '0px/0px');
  if (stray.length) problems.push('panel paddings beyond the two: ' + stray.join(', '));
  if (problems.length) throw new Error(problems.slice(0, 5).join(' | '));
  await ctx.close();
});

// Nothing checked the manifest or the icons, which is how they sat on the
// pre-redesign palette (#1C2B3A navy, #F7F4EF ground) through the whole
// redesign, and how the same rounded-plate file came to be declared both "any"
// and "maskable" — two genuinely different images. Android crops a maskable
// icon to its own shape, so it must be opaque to the edges with everything
// important inside the 80%-diameter safe circle; the shipped one had
// transparent corners and an arrow tip at 83% of the half-width.
await test('app icons: the manifest matches the app, and the maskable icon is maskable', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  await page.waitForTimeout(1000);
  const problems = [];
  const manifest = await page.evaluate(() => fetch('/manifest.json').then((r) => r.json()));

  // The colour the app actually paints its header, read from the live token.
  const navy = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--navy').trim().toUpperCase());
  if ((manifest.theme_color || '').toUpperCase() !== navy) {
    problems.push('manifest theme_color is ' + manifest.theme_color + ', the app header is ' + navy);
  }
  const bg = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--bg').trim().toUpperCase());
  if ((manifest.background_color || '').toUpperCase() !== bg) {
    problems.push('manifest background_color is ' + manifest.background_color + ', the app ground is ' + bg);
  }
  // The boot splash and the status bar are the first thing an installed app
  // shows; they drifted off the header colour too.
  const meta = await page.evaluate(() =>
    (document.querySelector('meta[name=theme-color]') || {}).content || '');
  if (meta.toUpperCase() !== navy) problems.push('<meta theme-color> is ' + meta + ', the app header is ' + navy);

  // Review §2.7: long-press shortcuts on the installed icon.
  const sc = (manifest.shortcuts || []).map((x) => x.name + ' ' + x.url).join(' | ');
  if (!/Add entry .*\?add=1/.test(sc) || !/Today .*#\/today/.test(sc) || !/Envelopes .*#\/envelopes/.test(sc)) {
    problems.push('manifest shortcuts are ' + (sc || 'missing'));
  }
  const metas = await page.evaluate(() => [...document.querySelectorAll('meta[name=theme-color]')].map((m) => m.getAttribute('media') || ''));
  if (!metas.some((m) => /dark/.test(m)) || !metas.some((m) => /light/.test(m))) problems.push('theme-color is not given for both schemes: ' + JSON.stringify(metas));

  const maskables = (manifest.icons || []).filter((i) => /maskable/.test(i.purpose || ''));
  const anys = (manifest.icons || []).filter((i) => /(^|\s)any(\s|$)/.test(i.purpose || 'any'));
  if (!maskables.length) problems.push('no maskable icon declared');
  if (!anys.length) problems.push('no "any" icon declared');
  for (const m of maskables) {
    if (anys.some((a) => a.src === m.src)) {
      problems.push(m.src + ' is declared both any and maskable — those are different images');
    }
  }

  // Read each declared icon's pixels.
  const probe = async (src) => page.evaluate((s) => new Promise((res) => {
    const img = new Image();
    img.onerror = () => res({ missing: true });
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = img.naturalWidth; c.height = img.naturalHeight;
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(img, 0, 0);
      const W = c.width, H = c.height;
      const d = g.getImageData(0, 0, W, H).data;
      const at = (x, y) => { const i = (y * W + x) * 4; return [d[i], d[i+1], d[i+2], d[i+3]]; };
      const corners = [at(0,0), at(W-1,0), at(0,H-1), at(W-1,H-1)].map((p) => p[3]);
      // The plate is whatever the icon paints just inside its left edge, at
      // mid-height; the mark is anything far from it.
      const plate = at(Math.round(W * 0.06), Math.round(H / 2));
      const far = (p) => Math.abs(p[0]-plate[0]) + Math.abs(p[1]-plate[1]) + Math.abs(p[2]-plate[2]) > 90 && p[3] > 40;
      const cx = W/2, cy = H/2, R = W * 0.4;
      let outside = 0, furthest = 0;
      for (let x = 0; x < W; x += 2) for (let y = 0; y < H; y += 2) {
        if (!far(at(x,y))) continue;
        const r = Math.hypot(x-cx, y-cy);
        if (r > furthest) furthest = r;
        if (r > R) outside++;
      }
      res({ W, H, corners, plate: plate.slice(0,3), outside, furthest: furthest / (W/2) });
    };
    img.src = s;
  }), src);

  for (const ic of manifest.icons || []) {
    const r = await probe('/' + ic.src);
    if (r.missing) { problems.push(ic.src + ' does not load'); continue; }
    const [wantW, wantH] = (ic.sizes || '').split('x').map(Number);
    if (r.W !== wantW || r.H !== wantH) {
      problems.push(ic.src + ' is ' + r.W + 'x' + r.H + ' but declares ' + ic.sizes);
    }
    // Every plate is the app's navy, whatever the icon's purpose.
    const hex = '#' + r.plate.map((v) => v.toString(16).padStart(2,'0')).join('').toUpperCase();
    if (hex !== navy) problems.push(ic.src + ' plate is ' + hex + ', the app header is ' + navy);
    if (/maskable/.test(ic.purpose || '')) {
      if (r.corners.some((a) => a !== 255)) {
        problems.push(ic.src + ' is maskable but has transparent corners (' + r.corners.join(',') + ')');
      }
      if (r.outside) {
        problems.push(ic.src + ': ' + r.outside + ' mark pixels outside the 80% safe circle, furthest at '
          + Math.round(r.furthest * 100) + '%');
      }
    }
  }

  // iOS masks this itself and composites transparency onto black.
  const apple = await page.evaluate(() =>
    (document.querySelector('link[rel="apple-touch-icon"]') || {}).getAttribute?.('href') || '');
  if (!apple) problems.push('no apple-touch-icon');
  else {
    const r = await probe('/' + apple);
    if (r.missing) problems.push('apple-touch-icon ' + apple + ' does not load');
    else if (r.corners.some((a) => a !== 255)) {
      problems.push('apple-touch-icon ' + apple + ' has transparent corners — iOS composites those onto black');
    }
  }
  if (problems.length) throw new Error(problems.join(' | '));
  await ctx.close();
});

// The ledger's opening-balance row painted its checkbox and day cells
// --amberLt inline while the row itself is --stripe, so a 68px block of a
// different colour sat at its head in both themes. It was left over from a
// design where the whole row was amber; the totals row does the same thing
// with --navy on a navy row, which is why only this one showed a seam.
await test('ledger: the opening-balance row is one colour across its width', async () => {
  const { ctx, page } = await ctxPage();
  const problems = [];
  for (const dark of [false, true]) {
    const ctx2 = dark ? await browser.newContext({ colorScheme: 'dark' }) : null;
    const pg = dark ? await ctx2.newPage() : page;
    if (dark) await pg.addInitScript(mkStub(true, true));
    await pg.goto(BASE + '#/flow/list', { waitUntil: 'load' });
    await pg.waitForTimeout(1200);
    const r = await pg.evaluate(() => {
      const rows = { openbal: document.querySelector('.openbal-row'),
                     totals: document.querySelector('.budget-totals-row') };
      const out = {};
      for (const [k, tr] of Object.entries(rows)) {
        if (!tr) { out[k] = null; continue; }
        const rowBg = getComputedStyle(tr).backgroundColor;
        // A cell painting nothing shows the row through; one painting its own
        // colour has to paint the same colour.
        const odd = [...tr.children].map((td) => {
          const bg = getComputedStyle(td).backgroundColor;
          return /rgba\(0, 0, 0, 0\)|transparent/.test(bg) || bg === rowBg
            ? null : (td.className.split(' ')[0] || 'td') + ' ' + bg;
        }).filter(Boolean);
        out[k] = { rowBg, odd, cells: tr.children.length };
      }
      out.headCells = (document.querySelector('table thead tr') || { children: [] }).children.length;
      return out;
    });
    const tag = dark ? 'dark' : 'light';
    if (!r.openbal) { problems.push(tag + ': no opening-balance row'); }
    else {
      if (r.openbal.odd.length) problems.push(tag + ': opening-balance cells off the row colour — ' + r.openbal.odd.join(', '));
      // Cell counts have to match the header or the columns would not line up.
      if (r.headCells && r.openbal.cells !== r.headCells) {
        problems.push(tag + ': the row has ' + r.openbal.cells + ' cells for ' + r.headCells + ' headings');
      }
    }
    if (r.totals && r.totals.odd.length) problems.push(tag + ': totals cells off the row colour — ' + r.totals.odd.join(', '));
    if (ctx2) await ctx2.close();
  }
  if (problems.length) throw new Error(problems.join(' | '));
  await ctx.close();
});

// The gap between one panel and the next was 0, 4, 8, 10, 12, 14, 16 or 20px
// depending on which margin class the widget happened to carry — eight values
// across ten views, none of them a decision. Worst was the runway card, which
// carried none at all and sat flush against the panel below it. The stack owns
// the rhythm now; this is what stops a ninth value appearing.
await test('panels: one vertical rhythm, every view and every width', async () => {
  const { ctx, page } = await ctxPage({ touch: true });
  const problems = [];
  for (const [w, h] of [[390, 844], [820, 900], [1400, 900]]) {
    await page.setViewportSize({ width: w, height: h });
    for (const hash of ['#/today', '#/flow/list', '#/flow/curve', '#/flow/entries',
                        '#/envelopes', '#/plan/goals', '#/plan/debt', '#/help', '#/alerts', '#/you']) {
      await page.goto(BASE + hash, { waitUntil: 'load' });
      await page.waitForTimeout(800);
      const gaps = await page.evaluate(() => {
        const root = document.querySelector('main > .cf-page');
        if (!root) return [];
        // Sorted by position, not source order: Forecast's export bar is
        // moved below the ledger with `order`, and a rhythm is what the eye
        // sees down the page rather than what the markup happens to say.
        const kids = [...root.children].filter((e) => e.getClientRects().length)
          .map((e) => e.getBoundingClientRect())
          .sort((a, b) => a.top - b.top);
        const out = [];
        for (let i = 1; i < kids.length; i++) out.push(Math.round(kids[i].top - kids[i - 1].bottom));
        return out;
      });
      for (const g of new Set(gaps)) {
        if (g !== 16) problems.push(`${w}px ${hash}: a ${g}px gap between panels`);
      }
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  if (problems.length) throw new Error([...new Set(problems)].slice(0, 6).join(' | '));
  await ctx.close();
});

// Two screens each carried a bar restating something the alerts centre already
// says: Today's spending insight, and Forecast's "N events below your
// threshold" — which counted events, the thing the alerts page stopped doing.
// The centre is where they live; the screens that compute them do not also
// announce them.
await test('notices: the screens that compute a finding do not also announce it', async () => {
  const { ctx, page } = await ctxPage({ touch: true,
    stub: (t) => t.replace(/openingBalance: 1250000/g, 'openingBalance: -4200000') });
  const problems = [];
  for (const hash of ['#/today', '#/flow/curve', '#/plan/debt', '#/envelopes']) {
    await page.goto(BASE + hash, { waitUntil: 'load' });
    await page.waitForTimeout(1100);
    const found = await page.evaluate(() => {
      const stack = document.querySelector('.notice-stack');
      // The app-level stack is the one bar a view is allowed to carry, and it
      // is not the view's own.
      return [...document.querySelectorAll('main .notice')]
        .filter((e) => !stack || !stack.contains(e))
        .map((e) => (e.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 44));
    });
    for (const f of found) problems.push(hash + ': "' + f + '"');
  }
  if (problems.length) throw new Error('page-level notices outside the stack: ' + problems.join(' | '));
  // And the insight is still reachable — in the centre.
  await page.goto(BASE + '#/alerts', { waitUntil: 'load' });
  await page.waitForTimeout(1100);
  const inCentre = await page.evaluate(() => [...document.querySelectorAll('.alerts-finding')]
    .map((e) => (e.innerText || '').replace(/\s+/g, ' ')));
  if (!inCentre.some((f) => /spending/i.test(f))) {
    throw new Error('the spending insight left Today without arriving in the centre: ' + inCentre.join(' | '));
  }
  await ctx.close();
});

// The heading and the export toolbar sat on the page ground above a white
// table, so one widget read as a label floating over a card.
await test('monthly summary: its heading and toolbar are inside its card', async () => {
  const { ctx, page } = await ctxPage({ touch: true });
  await page.goto(BASE + '#/reports', { waitUntil: 'load' });
  await page.waitForTimeout(1400);
  const r = await page.evaluate(() => {
    const card = document.querySelector('.summary-card');
    if (!card) return { missing: true };
    const head = card.querySelector(':scope > .summary-head');
    const title = head && head.querySelector('.cf-section-title-text, .section-title');
    const bar = head && head.querySelector('.summary-toolbar-row');
    const cb = card.getBoundingClientRect();
    const tb = title && title.getBoundingClientRect();
    // The table itself is wider than the phone and scrolls inside .hscroll;
    // what has to reach the card's edges is that scroller, not the table.
    const scroller = card.querySelector('.hscroll') || card.querySelector('table');
    return { missing: false, head: !!head, title: !!title, bar: !!bar,
      inside: tb ? tb.top >= cb.top - 0.5 && tb.bottom <= cb.bottom + 0.5 : false,
      // A flat card wraps its table flush, so the rows still reach the edges.
      pad: getComputedStyle(card).paddingLeft,
      tableFull: scroller ? Math.round(scroller.getBoundingClientRect().width) === Math.round(cb.width) : null,
      // Nothing of the widget left outside it.
      strays: document.querySelectorAll('main .cf-page > .summary-toolbar-row').length };
  });
  if (r.missing) throw new Error('no .summary-card on Today');
  if (!r.head || !r.title || !r.bar) throw new Error('the card does not hold both the heading and the toolbar: ' + JSON.stringify(r));
  if (!r.inside) throw new Error('the heading renders outside its card');
  if (r.strays) throw new Error(r.strays + ' summary toolbar(s) still on the page ground');
  if (r.pad !== '0px') throw new Error('the flat card gained ' + r.pad + ' of padding, insetting its table');
  if (r.tableFull === false) throw new Error('the table\'s scroller no longer reaches the card edges');
  await ctx.close();
});

// The nav-clearance rule that keeps the footer out from under the bottom nav
// was written for the landscape fix and landed inside the (max-height:500px)
// block, so it only ever ran on a rotated phone. In portrait the scroller had
// no bottom padding at all and Privacy, Terms and the build stamp sat under
// the fixed nav on every route — a thing you could not see without scrolling
// to the very bottom and looking, which is why nothing caught it. This checks
// the orientation the app is actually held in as well as the other one.
await test('footer: Privacy, Terms and the build stamp clear the bottom nav', async () => {
  const { ctx, page } = await ctxPage({ touch: true });
  const problems = [];
  for (const [w, h] of [[390, 844], [320, 568], [844, 390]]) {
    await page.setViewportSize({ width: w, height: h });
    for (const hash of ['#/today', '#/flow/list', '#/you', '#/help']) {
      await page.goto(BASE + hash, { waitUntil: 'load' });
      await page.waitForTimeout(900);
      await page.evaluate(() => { const sc = document.querySelector('.app-scroll');
        sc.scrollTop = sc.scrollHeight; });
      await page.waitForTimeout(400);
      const r = await page.evaluate(() => {
        const nav = document.querySelector('.cf-bottomnav');
        if (!nav || !nav.getClientRects().length) return null;
        const navTop = nav.getBoundingClientRect().top;
        return [...document.querySelectorAll('.app-footer a, .app-footer .build-version-tag')]
          .filter((e) => e.getClientRects().length)
          .map((e) => ({ t: (e.textContent || '').trim().slice(0, 14),
                         over: Math.round(e.getBoundingClientRect().bottom - navTop) }))
          .filter((x) => x.over > 0);
      });
      if (r === null) continue;
      for (const x of r) problems.push(`${w}x${h} ${hash}: "${x.t}" is ${x.over}px under the nav`);
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  if (problems.length) throw new Error(problems.slice(0, 4).join(' | '));
  await ctx.close();
});

await test('landscape: a rotated phone is still treated as a phone', async () => {
  const ctx = await browser.newContext({ viewport: { width: 844, height: 390 },
    hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  await page.addInitScript(mkStub(false, true));
  await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
  await page.waitForTimeout(1400);
  const r = await page.evaluate(() => {
    const nav = document.querySelector('.cf-bottomnav');
    const hdr = document.querySelector('.tab-bar-outer');
    const row = document.querySelector('main .budget-card-row');
    return { navShown: !!nav && getComputedStyle(nav).display !== 'none',
      navH: nav ? Math.round(nav.getBoundingClientRect().height) : 0,
      hdrH: hdr ? Math.round(hdr.getBoundingClientRect().height) : 0,
      desktopTabs: !!document.querySelector('.tab-bar') &&
        getComputedStyle(document.querySelector('.tab-bar')).display !== 'none',
      firstRowTop: row ? Math.round(row.getBoundingClientRect().top) : null,
      vh: window.innerHeight };
  });
  if (!r.navShown) throw new Error('the bottom nav is hidden in landscape');
  if (r.desktopTabs) throw new Error('the desktop tab bar is showing on a rotated phone');
  // The header is the band that has to give when height is the scarce axis.
  if (r.hdrH > 56) throw new Error('the header is ' + r.hdrH + 'px of a ' + r.vh + 'px viewport');
  if ((r.navH + r.hdrH) / r.vh > 0.30) {
    throw new Error('nav + header take ' + Math.round((r.navH + r.hdrH) / r.vh * 100) + '% of the viewport');
  }
  await ctx.close();
});

// Sheets trapped focus but never took it, so one opened with the reader still
// standing outside it and a screen reader was never told it appeared.
await test('sheets: opening one moves focus into it', async () => {
  const { ctx, page } = await ctxPage({ touch: true });
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  await page.waitForTimeout(1200);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('cf:quickadd')));
  await page.waitForTimeout(600);
  const r = await page.evaluate(() => {
    const card = document.querySelector('.modal-card');
    return { open: !!card, inside: !!(card && card.contains(document.activeElement)),
      // The card takes it, not a text field — focusing an input opens the
      // phone keyboard over the sheet you have just been shown.
      onInput: document.activeElement && document.activeElement.tagName === 'INPUT' };
  });
  if (!r.open) throw new Error('the sheet did not open');
  if (!r.inside) throw new Error('focus stayed outside the open sheet');
  if (r.onInput) throw new Error('focus landed on a text field, which opens the keyboard');
  await ctx.close();
});

// MOBILE-UI-AUDIT called this out and it had got worse, not better: Flow spent
// 553px of an 844px phone screen before the first ledger row, and Forecast 751.
// The single biggest item was four KPI tiles in a 2x2 grid above the rows they
// summarise, and on Forecast two cards that each wrapped one control.
await test('flow: you can see the ledger without scrolling past a screen of chrome', async () => {
  // spansYearEnd: one of the three lenses below is the ninety-day forecast, so
  // in late December this needs a household that has somewhere to project into.
  const { ctx, page } = await ctxPage({ touch: true, stub: spansYearEnd });
  const topOfFirstRow = async () => page.evaluate(() => {
    const r = document.querySelector('main .budget-card-row, main .cal-cell, main .forecast-table tbody tr');
    return r ? Math.round(r.getBoundingClientRect().top) : null;
  });
  // Budgets: the numbers here are ceilings with room in them, not targets. They
  // exist so a band added above the rows later fails here rather than quietly
  // pushing them off the screen again.
  for (const [hash, budget] of [['#/flow/list', 470], ['#/flow/calendar', 360], ['#/flow/curve', 660]]) {
    await page.goto(BASE + hash, { waitUntil: 'load' });
    await page.waitForTimeout(1200);
    const top = await topOfFirstRow();
    if (top == null) throw new Error('no content row found on ' + hash);
    if (top > budget) throw new Error(hash + ': ' + top + 'px of chrome before the first row (budget ' + budget + ')');
  }

  // The month's four totals are one line until asked for, and the line states
  // the answer rather than just labelling the control.
  await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
  await page.waitForTimeout(1200);
  const shut = await page.evaluate(() => {
    const l = document.querySelector('.month-summary-line');
    return { text: l ? l.innerText.replace(/\s+/g, ' ') : null,
             expanded: l ? l.getAttribute('aria-expanded') : null,
             tiles: document.querySelectorAll('.month-summary .kpi-card').length,
             h: l ? Math.round(l.getBoundingClientRect().height) : null };
  });
  if (!shut.text) throw new Error('no month summary line');
  if (shut.tiles) throw new Error('the four tiles are open before anyone asked');
  if (!/surplus|shortfall/.test(shut.text)) throw new Error('the line does not say the answer: ' + shut.text);
  if (!/closes/.test(shut.text)) throw new Error('the line does not carry the closing balance: ' + shut.text);
  if (shut.h < 44) throw new Error('the summary line is ' + shut.h + 'px, under the touch floor');
  await page.locator('.month-summary-line').tap({ force: true });
  await page.waitForTimeout(500);
  const open = await page.evaluate(() => ({
    tiles: document.querySelectorAll('.month-summary .kpi-card').length,
    expanded: document.querySelector('.month-summary-line').getAttribute('aria-expanded'),
    // All four figures, not a subset: the collapse must not have quietly
    // dropped one. (The year-over-year sub-lines only exist when a previous
    // year is configured, which this fixture has not, so they are not the
    // thing to assert on here.)
    labels: [...document.querySelectorAll('.month-summary .kpi-card .kpi-label')]
      .map((e) => e.textContent.trim()) }));
  if (open.tiles !== 4 || open.expanded !== 'true') throw new Error('expanding gave ' + open.tiles + ' tiles');
  for (const want of ['Total Income', 'Total Expenses', 'Surplus/Shortfall', 'Closing Balance']) {
    if (!open.labels.includes(want)) throw new Error('the collapse dropped "' + want + '"');
  }

  // Forecast's two controls are plain rows on a phone, not two card shells.
  await page.goto(BASE + '#/flow/curve', { waitUntil: 'load' });
  await page.waitForTimeout(1200);
  const boxed = await page.evaluate(() => [...document.querySelectorAll('.forecast-setup')]
    .filter((e) => { const c = getComputedStyle(e);
      return c.borderTopWidth !== '0px' || parseFloat(c.paddingTop) > 0; }).length);
  if (boxed) throw new Error(boxed + ' forecast control block(s) still carry card chrome on a phone');
  await ctx.close();
});

// Envelopes gave its rows 320px of a 390px screen, because the list sat inside
// the card's side padding — and a category name plus two amounts on one line is
// exactly the row that cannot afford it.
await test('envelopes: the rows use the width the screen has', async () => {
  const { ctx, page } = await ctxPage({ touch: true });
  await page.goto(BASE + '#/envelopes', { waitUntil: 'load' });
  await page.waitForTimeout(1300);
  const r = await page.evaluate(() => {
    const sc = document.querySelector('.app-scroll');
    const rows = [...document.querySelectorAll('.bva-row')].filter((e) => e.getClientRects().length);
    return { n: rows.length, vw: sc.clientWidth,
      slop: sc.scrollWidth - sc.clientWidth,
      widest: rows.length ? Math.round(Math.max(...rows.map((e) => e.getBoundingClientRect().width))) : 0,
      // Not scrollWidth on the row: the kebab's 44px touch halo is an
      // absolutely-positioned pseudo-element that overshoots its own 24px box
      // by design, and every row would report 11px of "overflow" that is not
      // there. What matters is whether anything is actually pushed off screen.
      clipped: rows.flatMap((e) => [...e.querySelectorAll('*')])
        .filter((e) => { const b = e.getBoundingClientRect();
          return b.width > 0 && (b.right > sc.clientWidth + 1 || b.left < -1); }).length };
  });
  if (!r.n) throw new Error('no envelope rows rendered');
  if (r.slop > 1) throw new Error('envelopes scroll sideways by ' + r.slop + 'px');
  if (r.clipped) throw new Error(r.clipped + ' element(s) in the envelope rows are pushed off screen');
  if (r.widest < r.vw - 60) throw new Error('rows are ' + r.widest + 'px in a ' + r.vw + 'px viewport');
  await ctx.close();
});

// The AI report only exists once one has been generated, so nothing in this
// suite had ever rendered one — and it was scrolling sideways by 66px on a
// 390px phone, because .ai-report-grid used a bare 1fr. `1fr` is
// `minmax(auto,1fr)`, so the track floors at min-content, and a report section
// is full of long unbreakable tokens. That is the fourth time this exact bug
// has landed in this codebase; this test is here so it is the last.
const AI_REPORT_FIXTURE = (t) => t + `
try{localStorage.setItem('cf_ai_report_v2_2026', JSON.stringify({ ts: Date.now(), report: {
  score: 4,
  score_rationale: "Spending exceeds income and the balance goes negative in the autumn.",
  executive_summary: ["Expenses of **$233,304** outrun income of **$209,464**, a shortfall of **$23,841**.",
    "The balance falls below zero on **56 of the next 90 days**, low of **-$4,835**."],
  priority_actions: ["Move **$1,138/month** into the emergency fund.",
    "Redirect the **CC-Triangle MC** minimum once it clears."],
  cash_flow_risk: ["The Sep 17 Trailer Payment is the first negative date."],
  budget_performance: ["August spending is 10% below the six-month average."],
  spending_analysis: ["Housing and debt service are 71% of outgoings."],
  debt_management: ["Avalanche saves **$21,799** against Snowball."],
  income_analysis: ["Income is stable but concentrated in one employer."],
  savings_goals: ["Emergency fund is 39% funded."]
}}));}catch(e){}
`;

await test('plan: a generated AI report fits the phone it is read on', async () => {
  const { ctx, page } = await ctxPage({ touch: true, stub: AI_REPORT_FIXTURE });
  await page.goto(BASE + '#/plan/insights', { waitUntil: 'load' });
  await page.waitForTimeout(1800);
  const r = await page.evaluate(() => {
    const sc = document.querySelector('.app-scroll');
    const secs = [...document.querySelectorAll('.ai-section-card')];
    const ql = document.querySelector('.ai-quicklinks');
    return { slop: Math.max(sc.scrollWidth - sc.clientWidth,
                            document.documentElement.scrollWidth - document.documentElement.clientWidth),
      sections: secs.length,
      overWide: secs.filter((e) => e.getBoundingClientRect().width > sc.clientWidth + 1).length,
      qlH: ql ? Math.round(ql.getBoundingClientRect().height) : null,
      // The intro describes a report you do not have; once you do it is three
      // lines above the thing it describes.
      intro: !!document.querySelector('.ai-subtitle') };
  });
  if (r.sections < 8) throw new Error('only ' + r.sections + ' report sections rendered — the fixture did not land');
  if (r.slop > 1) throw new Error('the report scrolls sideways by ' + r.slop + 'px');
  if (r.overWide) throw new Error(r.overWide + ' section(s) wider than the viewport');
  if (r.intro) throw new Error('the empty-state intro is still shown over a finished report');
  // Eight jump links as a two-column grid cost 208px before the content.
  if (r.qlH > 80) throw new Error('the report quicklinks are ' + r.qlH + 'px tall');
  await ctx.close();
});

// Goals carried the same nesting the debts did, and the target date rode
// inside the name on a margin, so a long name shoved it along and it read as
// part of the title.
await test('plan: goals are flat rows and the name does not fight the date', async () => {
  const GOALS = (t) => t.replace('goals: [],', 'goals: ' + JSON.stringify([
    { id: 'g1', name: 'Emergency fund — 6 months expenses', target: 3000000, saved: 1180000,
      monthly: 50000, targetDate: '2027-12-01', createdAt: '2026-01-02T00:00:00.000Z' },
    { id: 'g2', name: 'New roof', target: 2500000, saved: 2500000, monthly: 25000,
      targetDate: '2026-11-01', createdAt: '2026-01-02T00:00:00.000Z' }
  ]) + ',');
  const { ctx, page } = await ctxPage({ touch: true, stub: GOALS });
  await page.goto(BASE + '#/plan/goals', { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  const r = await page.evaluate(() => {
    const sc = document.querySelector('.app-scroll');
    const rows = [...document.querySelectorAll('.goal-list > .goal-row-cursor')];
    return { n: rows.length, slop: sc.scrollWidth - sc.clientWidth,
      clipped: rows.filter((e) => { const n = e.querySelector('.goal-name');
        return n && n.scrollWidth > n.clientWidth + 1; }).length,
      // The date belongs on the meta line, not inside the title.
      dateInTitle: rows.filter((e) => {
        const n = e.querySelector('.goal-name');
        return n && n.querySelector('.goal-target-date'); }).length,
      dateInMeta: rows.filter((e) => e.querySelector('.goal-footer-row .goal-target-date')).length,
      // Rows are separated by a rule, not each boxed inside the card.
      boxed: rows.filter((e) => e.querySelector('.cf-card')).length };
  });
  if (r.n !== 2) throw new Error(r.n + ' goal rows rendered, expected 2');
  if (r.slop > 1) throw new Error('goals scroll sideways by ' + r.slop + 'px');
  if (r.clipped) throw new Error(r.clipped + ' goal name(s) do not fit their line');
  if (r.dateInTitle) throw new Error('the target date is still inside the goal title');
  if (r.dateInMeta !== 2) throw new Error('the target date is missing from the meta line');
  if (r.boxed) throw new Error('a goal row still nests a card inside itself');
  await ctx.close();
});

// Plan used to nest a card per debt inside a card inside the page gutter:
// 96px of a 390px screen spent on chrome before a figure, which is why a name
// like "CC-Scotia Line of Credit" wrapped to three lines and the balance was
// printed twice. And the strategy screen stacked Avalanche and Snowball as two
// cards, so the comparison it exists for never fit on screen at once.
const DEBT_FIXTURE = (() => {
  const names = [['Mortgage', 56189484, 5.34, 418332], ['Tractor Payment', 5216725, 0.03, 73475],
    ['CC-Scotia Infinite Visa', 3093431, 20.99, 60000], ['CC-Scotia Line of Credit', 2900097, 11.05, 30000],
    ['Truck Payment', 2744635, 4.08, 138004], ['CC-Amex', 4796691, 19.99, 90000],
    ['CC-Triangle MC', 812344, 19.99, 25000], ['Car Payment', 1899000, 6.49, 38500],
    ['Trailer Payment (Term 2)', 2210000, 7.99, 41000]];
  const d = {};
  names.forEach(([label, balance, rate, payment], i) => { d['manual_' + (i + 1)] = { label, balance, rate, payment }; });
  return (t) => t.replace('goals: [],', 'goals: [], debtData: ' + JSON.stringify(d) + ',');
})();

// The stat tiles are one component, KpiCard, in one kind of grid — and they
// were bands on Today and a raft of inset rounded boxes on Flow's month
// summary and Plan's debt tracker. The difference was only where the grid
// sits: Today's are direct children of the page, the other two are inside a
// panel, and the band rule reached the page but not the panel. A band reaches
// the edges of whatever holds it.
await test('stat tiles: one band, wherever the grid happens to sit', async () => {
  const { ctx, page } = await ctxPage({ touch: true, stub: DEBT_FIXTURE });
  const problems = [];
  const read = async (where) => page.evaluate(() => {
    const sc = document.querySelector('.app-scroll');
    const vw = sc.clientWidth;
    return [...document.querySelectorAll('main .glance-grid, main .kpi-grid, main .kpi-grid-4')]
      .filter((e) => e.getClientRects().length)
      .map((e) => {
        const b = e.getBoundingClientRect();
        const cell = [...e.children].filter((c) => c.getClientRects().length)[0];
        const cs = cell ? getComputedStyle(cell) : {};
        return { cls: e.className.trim().split(/\s+/)[0], vw,
          left: Math.round(b.left), right: Math.round(b.right),
          gap: getComputedStyle(e).gap,
          radius: parseFloat(cs.borderRadius || '0'),
          border: parseFloat(cs.borderTopWidth || '0') };
      });
  });
  const check = (where, grids) => {
    if (!grids.length) { problems.push(where + ': no tile grid found — the fixture or selector has drifted'); return; }
    for (const g of grids) {
      if (g.left > 0.5 || g.right < g.vw - 0.5) {
        problems.push(where + ' .' + g.cls + ' is inset (' + g.left + '→' + g.right + ' of ' + g.vw + ')');
      }
      // 1px gaps painted --border are what divides the cells; a larger gap
      // means they are floating as separate boxes again.
      if (!/^1px/.test(g.gap)) problems.push(where + ' .' + g.cls + ' has a ' + g.gap + ' gap between cells');
      if (g.radius > 0.5) problems.push(where + ' .' + g.cls + ' cells still have a ' + g.radius + 'px radius');
      if (g.border > 0.5) problems.push(where + ' .' + g.cls + ' cells still have their own border');
    }
  };

  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  await page.waitForTimeout(1200);
  check('#/today', await read());

  await page.goto(BASE + '#/plan/debt', { waitUntil: 'load' });
  await page.waitForTimeout(1200);
  check('#/plan/debt', await read());

  // The month summary keeps its tiles a tap below the one-line answer.
  await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
  await page.waitForTimeout(1200);
  await page.locator('.month-summary-line').first().click({ force: true });
  await page.waitForTimeout(700);
  check('#/flow/list', await read());

  if (problems.length) throw new Error(problems.slice(0, 6).join(' | '));
  await ctx.close();
});

await test('plan: debts are flat rows, and the strategies are one comparison', async () => {
  const { ctx, page } = await ctxPage({ touch: true, stub: DEBT_FIXTURE });
  await page.goto(BASE + '#/plan/debt', { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  const debt = await page.evaluate(() => {
    const items = [...document.querySelectorAll('.debt-item')];
    const sc = document.querySelector('.app-scroll');
    return { n: items.length, slop: sc.scrollWidth - sc.clientWidth,
      // The name must fit its line: the old layout wrapped long ones to three.
      clipped: items.filter((e) => { const n = e.querySelector('.debt-item-name');
        return n && n.scrollWidth > n.clientWidth + 1; }).length,
      tallest: Math.max(...items.map((e) => Math.round(e.getBoundingClientRect().height))),
      // Nothing may re-nest a bordered box inside the row.
      nested: items.filter((e) => e.querySelector('.cf-card')).length,
      // The balance is stated once per debt, not once beside the sparkline and
      // again in a stats grid below it.
      dupBal: items.filter((e) => (e.innerText.match(/\$561,894\.84/g) || []).length > 1).length };
  });
  if (debt.n < 9) throw new Error('only ' + debt.n + ' debt rows rendered — the fixture did not land');
  if (debt.slop > 1) throw new Error('the debt list scrolls sideways by ' + debt.slop + 'px');
  if (debt.clipped) throw new Error(debt.clipped + ' debt name(s) do not fit their line');
  if (debt.nested) throw new Error('a debt row still nests a card inside itself');
  if (debt.dupBal) throw new Error('a debt still prints its balance twice');
  if (debt.tallest > 130) throw new Error('tallest debt row is ' + debt.tallest + 'px');

  await page.goto(BASE + '#/plan/strategy', { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  const strat = await page.evaluate(() => {
    const t = document.querySelector('.strat-table');
    const inc = document.querySelector('.strat-include-row');
    return { table: !!t,
      cols: t ? [...t.querySelectorAll('thead th')].map((e) => e.textContent.trim()) : [],
      // Both answers to each question on one row is the whole point.
      rows: t ? [...t.querySelectorAll('tbody tr')].map((r) =>
        [...r.querySelectorAll('td')].length) : [],
      order: document.querySelectorAll('.strat-order-list li').length,
      incH: inc ? Math.round(inc.getBoundingClientRect().height) : null,
      incText: inc ? inc.innerText.replace(/\s+/g, ' ') : null,
      chips: document.querySelectorAll('.strat-debt-toggle').length,
      // "-1 months saved" is not a sentence; a negative saving reads as a cost.
      negSaved: (document.body.innerText.match(/-\d+ months? (less|saved)/g) || []).length };
  });
  if (!strat.table) throw new Error('no comparison table');
  if (!/Avalanche/.test(strat.cols.join(' ')) || !/Snowball/.test(strat.cols.join(' '))) {
    throw new Error('the table does not name both strategies: ' + strat.cols.join(' | '));
  }
  if (!strat.rows.every((n) => n === 2)) throw new Error('a table row does not carry both answers');
  if (strat.order < 9) throw new Error('payoff order lists ' + strat.order + ' of 9 debts');
  if (strat.negSaved) throw new Error('a negative saving is still phrased as a saving');
  // Nine checkbox chips cost ~500px to say "all of them".
  if (strat.chips) throw new Error(strat.chips + ' debt chips are back');
  if (strat.incH > 80) throw new Error('the include row is ' + strat.incH + 'px tall');
  if (!/All 9 debts included/.test(strat.incText || '')) throw new Error('include row says: ' + strat.incText);

  await page.locator('.strat-include-row button').tap({ force: true });
  await page.waitForTimeout(600);
  const picker = await page.evaluate(() => ({
    items: document.querySelectorAll('.strat-picker-item').length,
    // The sheet is where the full name finally fits.
    clipped: [...document.querySelectorAll('.strat-picker-name')]
      .filter((e) => e.scrollWidth > e.clientWidth + 1).length,
    minRow: Math.min(...[...document.querySelectorAll('.strat-picker-item')]
      .map((e) => Math.round(e.getBoundingClientRect().height))) }));
  if (picker.items !== 9) throw new Error('picker lists ' + picker.items + ' debts');
  if (picker.clipped) throw new Error(picker.clipped + ' name(s) truncated in the picker');
  if (picker.minRow < 44) throw new Error('picker rows are ' + picker.minRow + 'px');
  await ctx.close();
});

// Two screens answer "how much interest is ahead of you" about the same debts,
// and they answered it differently: the tracker's tile multiplied the payment
// by the term (`pmt * m - bal`), which charges a full final payment against a
// balance that is almost never a full payment by then. One debt of $4,000 at
// 19.9% paying $300 read $800 on the tracker and $558.33 on the payoff screen.
// The figure is the whole point of the screen, so the two have to agree.
await test('plan: the interest the tracker reports is the interest the payoff screen simulates', async () => {
  const debt = (t) => t.replace('goals: [],', 'goals: [], debtData: '
    + JSON.stringify({ manual_1: { label: 'Card A', balance: 400000, rate: 19.9, payment: 30000 } }) + ',');
  const { ctx, page } = await ctxPage({ stub: debt });
  await page.goto(BASE + '#/plan/debt', { waitUntil: 'load' });
  await page.waitForTimeout(1400);
  const nudge = page.getByRole('button', { name: 'Remind me later' });
  if (await nudge.count() > 0) await nudge.click().catch(() => {});
  const money = (s, label) => {
    const m = s.match(new RegExp(label + '[^$]*\\$([\\d,]+\\.\\d\\d)'));
    if (!m) throw new Error('no figure found for "' + label + '"');
    return Number(m[1].replace(/,/g, ''));
  };
  const tracker = money(await page.locator('main').innerText(), 'TOTAL INTEREST REMAINING');
  // Amortised by hand: $4,000 at 19.9% paying $300 clears in 16 months, the
  // last of them a $58.32 payment rather than a $300 one.
  if (Math.abs(tracker - 558.33) > 0.02) throw new Error('the tracker reports $' + tracker + ' of interest, not $558.33');

  await page.goto(BASE + '#/plan/strategy', { waitUntil: 'load' });
  await page.waitForTimeout(1600);
  const strat = await page.locator('main').innerText();
  // The strategy screen prints interest under an extra payment, and separately
  // how much less that is than paying the minimums. The two together are the
  // same minimums-only figure the tracker is reporting.
  const withExtra = money(strat, 'Total interest');
  const saved = money(strat, 'Interest vs minimums');
  if (Math.abs((withExtra + saved) - tracker) > 0.02) {
    throw new Error('the two screens disagree: tracker $' + tracker
      + ' vs payoff $' + (withExtra + saved) + ' at the same minimums');
  }
  await ctx.close();
});

// Every dismissible overlay in the app closes on Escape — except the four on
// Plan, which had no handler at all. The goal form, the funding form, the debt
// form and the debt picker all open over what you were reading, and the only
// way out was to find Cancel with a pointer. That is a keyboard user with no
// exit, and an external keyboard on a tablet with none either.
await test('plan: every dialog on the screen closes on Escape', async () => {
  const debt = (t) => t.replace('goals: [],', 'goals: '
    + JSON.stringify([{ id: 'g1', name: 'Emergency fund', target: 1000000, saved: 420000, monthly: 50000, targetDate: '2027-06-01' }])
    + ', debtData: ' + JSON.stringify({
      manual_1: { label: 'Card A', balance: 400000, rate: 19.9, payment: 30000 },
      manual_2: { label: 'Card B', balance: 150000, rate: 11.5, payment: 12000 },
    }) + ',');
  const stuck = [];
  const { ctx, page } = await ctxPage({ stub: debt });
  const escapes = async (route, open, label) => {
    await page.goto(BASE + route, { waitUntil: 'load' });
    await page.waitForTimeout(1400);
    const nudge = page.getByRole('button', { name: 'Remind me later' });
    if (await nudge.count() > 0) await nudge.click().catch(() => {});
    await open();
    await page.waitForTimeout(600);
    const opened = await page.locator('.modal-overlay').count();
    if (!opened) { stuck.push(label + ' never opened'); return; }
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
    if (await page.locator('.modal-overlay').count() >= opened) stuck.push(label + ' ignored Escape');
  };
  // "+ Add Goal" while the list is empty, "+ Add" in the populated list's
  // toolbar — and this fixture has a goal in it.
  await escapes('#/plan/goals', () => page.getByRole('button', { name: /^\+ Add( Goal)?$/ }).first().click(), 'the goal form');
  await escapes('#/plan/goals', async () => {
    // The row kebab, as it renders — the phone and desktop rows both put one
    // in the markup and CSS hides one of them, so take the visible one.
    await page.locator('main .row-menu-btn').locator('visible=true').first().click();
    await page.waitForTimeout(400);
    await page.locator('.ctx-menu-item', { hasText: 'Add funds' }).click();
  }, 'the funding form');
  await escapes('#/plan/debt', () => page.getByRole('button', { name: '+ Add', exact: true }).click(), 'the debt form');
  await escapes('#/plan/strategy', () => page.getByRole('button', { name: 'Change', exact: true }).first().click(), 'the debt picker');
  await ctx.close();
  if (stuck.length) throw new Error(stuck.join('; '));
});

// The balance alerts themselves had no test at all — which is how the page
// could list sixty rows for one dip without anything objecting, and how
// replacing the whole thing left the suite green. What it lists is now the
// thing under test.
//
// An alert is an episode: a contiguous stretch below the buffer. The fixture
// here goes $42k under and never recovers inside the horizon, so sixty-odd
// events fall below the threshold and all of them are one problem.
await test('alerts: a dip is one alert, however many events fall inside it', async () => {
  const { ctx, page } = await ctxPage({ touch: true,
    stub: (t) => t.replace(/openingBalance: 1250000/g, 'openingBalance: -4200000') });
  // The fixture is a 2026 household and the page projects ninety days from
  // today, so "today" walks off the end of its own data. Left to the real
  // clock this test reports correct behaviour as a failure twice: from about
  // 24 September the dip reaches the thin tail of the year and recovers on
  // Dec 18 instead of running open-ended, and from about 20 December the
  // horizon contains no fixture events at all and there is no episode to find.
  // Pinning the day is what lets the assertions below name exact strings.
  await page.clock.setFixedTime(new Date('2026-09-01T12:00:00'));
  await page.goto(BASE + '#/alerts', { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  const r = await page.evaluate(() => {
    const sc = document.querySelector('.app-scroll');
    const under = [...document.querySelectorAll('.episode')];
    return { eps: under.length, screens: sc.scrollHeight / sc.clientHeight,
      slop: sc.scrollWidth - sc.clientWidth,
      title: (document.querySelector('.alerts-title') || {}).textContent || '',
      card: under.length ? under[0].innerText.replace(/\s+/g, ' ') : '',
      tone: under.length ? under[0].dataset.tone : null,
      badge: (document.querySelector('.alert-bell-badge') || {}).textContent || '',
      // The banner is a summary of the page you are already on, and its
      // "View alerts" action would go nowhere.
      notices: document.querySelectorAll('.notice-stack .notice, .notice-stack .notice-summary').length,
      // The retired shape, so this cannot quietly come back.
      oldRows: document.querySelectorAll('.alert-row').length };
  });
  if (r.oldRows) throw new Error(r.oldRows + ' one-row-per-event alerts are back');
  if (r.eps !== 1) throw new Error('expected 1 episode for one continuous dip, got ' + r.eps);
  if (r.tone !== 'critical') throw new Error('a dip below zero is not marked critical: ' + r.tone);
  if (!/1 thing to watch/.test(r.title)) throw new Error('the page says "' + r.title + '"');
  if (r.badge !== '1') throw new Error('the bell badge says "' + r.badge + '" for one episode');
  if (r.notices) throw new Error('the low-balance banner is repeated on the alerts page itself');
  if (r.slop > 1) throw new Error('the page overflows sideways by ' + r.slop + 'px');
  // It used to be 6.9 screens for this household.
  if (r.screens > 2) throw new Error('the page is ' + r.screens.toFixed(1) + ' screens for a single dip');
  // The card has to answer: when, how deep, what it would take, what caused it.
  // On 1 September this household crosses on the 1st, on Rent and Fuel — the
  // two entries that land that day, not the sixty that fall inside the dip.
  for (const [what, re] of [['the crossing date', /Below zero from Sep 1/],
                            ['the low point', /lowest on Sep 10/],
                            ['the shortfall', /\$14,655\.00 more would clear it/],
                            ['that it never recovers', /Still below at the end/],
                            ['what takes it under', /Take it under: Rent .* Fuel /]]) {
    if (!re.test(r.card)) throw new Error('the card does not say ' + what + ': ' + r.card);
  }
  // Everything else that day is already under, and saying so is the whole
  // point of an episode. If the trigger ever becomes the full event list this
  // line is what catches it.
  const listed = entries.map((e) => e.desc).filter((d) => r.card.includes(d));
  if (listed.length > 2) {
    throw new Error(listed.length + ' entries take it under — that is the dip, not the crossing day');
  }
  // And the banner is still there on the pages that are not this one.
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  await page.waitForTimeout(1200);
  const onToday = await page.evaluate(() =>
    document.querySelectorAll('.notice-stack .notice, .notice-stack .notice-summary').length);
  if (!onToday) throw new Error('suppressing the banner on Alerts also removed it from Today');
  await ctx.close();
});

// Two separate dips are two alerts, and one that ends says when.
await test('alerts: separate dips are separate, and a recovery is dated', async () => {
  const { ctx, page } = await ctxPage({ touch: true,
    stub: (t) => t.replace(/alertThreshold: 50000/g, 'alertThreshold: 4500000') });
  // The fixture is a 2026 household. Pinned so this stays a test of how two dips are told apart,
  // rather than of whether today still falls inside the fixture's budget year.
  await page.clock.setFixedTime(new Date('2026-09-01T12:00:00'));
  await page.goto(BASE + '#/alerts', { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  const r = await page.evaluate(() => ({
    title: (document.querySelector('.alerts-title') || {}).textContent || '',
    badge: (document.querySelector('.alert-bell-badge') || {}).textContent || '',
    cards: [...document.querySelectorAll('.episode')]
      .map((e) => ({ tone: e.dataset.tone, t: e.innerText.replace(/\s+/g, ' ') })) }));
  if (r.cards.length !== 2) throw new Error('expected 2 episodes, got ' + r.cards.length);
  if (!/2 things to watch/.test(r.title)) throw new Error('the page says "' + r.title + '"');
  if (r.badge !== '2') throw new Error('the bell badge says "' + r.badge + '"');
  for (const c of r.cards) {
    // Above zero but under the buffer is a warning, not a crisis.
    if (c.tone !== 'warn') throw new Error('a dip that stays above zero is marked ' + c.tone);
    if (!/Back above on \w+ \d+/.test(c.t)) throw new Error('no dated recovery: ' + c.t);
    if (/Still below at the end/.test(c.t)) throw new Error('a recovering dip claims it never recovers: ' + c.t);
  }
  await ctx.close();
});

// "Centralised" has to mean the Alerts centre lists everything the app worked
// out, not only the balance warnings.
await test('alerts: the centre carries the findings, not just the balance warnings', async () => {
  const { ctx, page } = await ctxPage({ stub: (t) => DEBT_FIXTURE(t)
    .replace(/openingBalance: 1250000/g, 'openingBalance: -4200000') });
  await page.goto(BASE + '#/alerts', { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  const found = await page.evaluate(() => [...document.querySelectorAll('.alerts-finding')]
    .map((e) => (e.innerText || '').replace(/\s+/g, ' ')));
  if (!found.some((f) => /Avalanche saves you/.test(f))) {
    throw new Error('the payoff finding is not in the centre: ' + found.join(' | '));
  }
  if (!found.some((f) => /spending/i.test(f))) {
    throw new Error('the spending insight is not in the centre: ' + found.join(' | '));
  }
  // And it is a way in, not just a restatement.
  await page.locator('.alerts-finding', { hasText: 'Avalanche' }).first().click();
  await page.waitForTimeout(600);
  const at = await page.evaluate(() => location.hash);
  if (at !== '#/plan/strategy') throw new Error('the finding led to ' + at);
  await ctx.close();
});

// Ten shapes. Before this, every page-level bar in the app had its own
// geometry — radii of 6, 8 and 10px, and paddings of 6/10, 8/12, 9/14, 10/14,
// 12/14 and 12/16 — so bars sitting one above the other read as a family and
// then missed each other by a few pixels, which looks like a mistake rather
// than a choice. They all render through .notice now, in one of two sizes.
await test('every notice bar in the app resolves to one of two shapes', async () => {
  const { ctx, page } = await ctxPage({ stub: (t) => t
    .replace(/openingBalance: 1250000/g, 'openingBalance: -4200000')
    .replace(/alertThreshold: 50000/g, 'alertThreshold: 150000') });
  // The bespoke classes are gone from the stylesheet, not just unused: leaving
  // them behind is how a tenth shape comes back.
  const retired = await page.evaluate(() => {
    const want = ['insight-banner', 'forecast-danger-banner', 'ai-error-banner', 'ai-noapikey-banner',
      'budget-search-banner', 'entries-headersearch-banner', 'search-filter-banner',
      'strat-delta-banner', 'cf-error-banner', 'cf-info-banner', 'low-balance-banner',
      'alert-banner-wrap', 'sample-banner', 'backup-nudge'];
    const css = [...document.styleSheets].flatMap((sh) => {
      try { return [...sh.cssRules].map((r) => r.selectorText || ''); } catch (e) { return []; }
    }).join(' ');
    return want.filter((c) => css.includes('.' + c + '{') || css.includes('.' + c + ' ') ||
      new RegExp('\\.' + c + '\\b').test(css));
  });
  if (retired.length) throw new Error('retired banner rules still in the stylesheet: ' + retired.join(', '));

  const shapes = new Map();
  for (const hash of ['#/today', '#/flow/list', '#/flow/curve', '#/flow/entries', '#/envelopes',
                      '#/plan/goals', '#/plan/strategy', '#/plan/debt', '#/plan/insights', '#/you']) {
    await page.goto(BASE + hash, { waitUntil: 'load' });
    await page.waitForTimeout(900);
    const found = await page.evaluate(() => [...document.querySelectorAll('.notice')].map((e) => {
      const c = getComputedStyle(e);
      return { key: c.padding + '|' + c.borderRadius + '|' + c.borderLeftWidth + '|' + c.fontSize,
               tone: e.dataset.tone };
    }));
    for (const f of found) {
      if (!f.tone) throw new Error('a notice on ' + hash + ' carries no data-tone');
      if (!['critical', 'warn', 'info', 'good'].includes(f.tone)) {
        throw new Error('unknown tone "' + f.tone + '" on ' + hash);
      }
      if (!shapes.has(f.key)) shapes.set(f.key, hash);
    }
  }
  if (shapes.size === 0) throw new Error('no notices rendered at all — the sweep proves nothing');
  if (shapes.size > 2) {
    throw new Error(shapes.size + ' distinct notice shapes: ' +
      [...shapes].map(([k, v]) => k + ' (' + v + ')').join(' / '));
  }
  await ctx.close();
});

// Notices used to be scattered: a low-balance banner and a backup nudge at app
// level, an alert banner and a sample-data strip inside Today, four shapes and
// four spacing scales. On an overdrawn household two of them printed the same
// figure and the same date in two differently sized red boxes, 238px of banner
// before the first real content — and they only rarely appeared together
// because each had its own dismiss.
// Dismissing the low-balance banner used to mean "for today" — the stored
// value was a date, so the same warning about the same dip came back every
// morning. What is stored now is which warning was dismissed: the day the
// balance bottoms out, and whether that bottom is below zero or merely under
// the alert threshold.
//
// Both halves have to be tested against a reload. A banner that stays gone
// for the rest of the session and returns on the next visit is exactly the
// bug, and it looks fixed right up until you reload.
await test('notices: a dismissed low-balance warning stays dismissed, and a different one does not', async () => {
  const { ctx, page } = await ctxPage({ stub: (t) => t
    .replace(/openingBalance: 1250000/g, 'openingBalance: -4200000')
    .replace(/alertThreshold: 50000/g, 'alertThreshold: 150000') });
  try {
    await page.clock.setFixedTime(new Date('2026-09-01T12:00:00'));
    const banner = () => page.getByText('forecast to dip to', { exact: false });
    const open = async () => {
      // goto() to a URL that differs only in its hash is a same-document
      // navigation: React never remounts and useLS never re-reads storage.
      // An earlier version of this test used it and proved nothing — the
      // banner stayed gone because the component had not been rebuilt, which
      // is precisely the state the bug hides in. reload() is the only thing
      // here that asks the question.
      await page.goto(BASE + '#/today', { waitUntil: 'load' });
      await page.reload({ waitUntil: 'load' });
      await page.waitForTimeout(1200);
      // The stack collapses to a summary line when more than one notice is
      // up, and the banner's own words are only in the open state. Expand it
      // when it is closed so this test is about dismissal and not about which
      // other notices happened to be raised alongside it.
      const sum = page.locator('.notice-summary');
      if (await sum.count() > 0) await sum.first().click().catch(() => {});
      await page.waitForTimeout(300);
    };

    await open();
    if (await banner().count() === 0) throw new Error('the low-balance banner never appeared to be dismissed');
    await page.getByRole('button', { name: 'Dismiss this alert' }).first().click();
    await page.waitForTimeout(300);
    if (await banner().count() !== 0) throw new Error('Dismiss did not take the banner off the page');

    const stored = await page.evaluate(() => {
      try { return localStorage.getItem('cf_lowbal_dismissed'); } catch (e) { return null; }
    });
    // useLS stores JSON, so this is a quoted string. What is inside it has to
    // name the dip: the day it lands on and how bad it is. A date is the old
    // snooze; a bare number is the forecast figure, which moves by a few cents
    // on any edit and would resurface the same warning for no reason.
    if (!stored || /^"?\d{4}-\d{2}-\d{2}"?$/.test(stored)) {
      throw new Error(`what was remembered is ${stored} — a date is a snooze, not a dismissal`);
    }
    if (!/^"\d+-\d+:(below-zero|under-threshold)"$/.test(stored)) {
      throw new Error(`what was remembered is ${stored}, which does not identify which dip was dismissed`);
    }

    // The part that matters: it is still gone after a reload.
    await open();
    if (await banner().count() !== 0) {
      throw new Error('the dismissed warning came back on the next visit');
    }
    // And on the day after, which is what the old behaviour turned on. Moving
    // the clock a day forward also makes the app think it has been idle for a
    // day, so the idle lock takes the screen and every notice with it — the
    // last-active marker is in sessionStorage, and it moves with the clock.
    await page.clock.setFixedTime(new Date('2026-09-02T12:00:00'));
    await page.evaluate(() => {
      try { sessionStorage.setItem('cf_last_active_at', String(Date.now())); } catch (e) {}
    });
    await open();
    if (await banner().count() === 0 && await page.locator('.lockscreen-wrap').count() > 0) {
      throw new Error('the idle lock took the screen, so nothing about notices was tested');
    }
    if (await banner().count() !== 0) throw new Error('the dismissed warning came back the next day');

    // A different warning is news again. Pushing the threshold up moves the
    // dip from "below zero" to a shallower one the household still wants to
    // hear about — a different identity, so it speaks.
    await page.evaluate(() => {
      try {
        // Written the way useLS writes it. An unquoted string fails
        // JSON.parse, useLS falls back to its default, and the assertion below
        // then passes for the wrong reason — it did, until this line was JSON.
        localStorage.setItem('cf_lowbal_dismissed', JSON.stringify('99-99:below-zero'));
        sessionStorage.setItem('cf_last_active_at', String(Date.now()));
      } catch (e) {}
    });
    await open();
    if (await banner().count() === 0) {
      throw new Error('a warning about a different dip stayed hidden behind an old dismissal');
    }
  } finally { await ctx.close(); }
});

await test('every notice comes through one stack, collapsed when there is more than one', async () => {
  // Overdrawn, a backup overdue, and sample data: all three at once.
  const { ctx, page } = await ctxPage({ touch: true, stub: (t) => t
    .replace(/openingBalance: 1250000/g, 'openingBalance: -4200000')
    .replace(/alertThreshold: 50000/g, 'alertThreshold: 150000')
    .replace(/const payload = \{ entries,/, 'entries[0].sample = true;\n  const payload = { entries,') });
  // The fixture is a 2026 household. Pinned so this stays a test of how notices collapse,
  // rather than of whether today still falls inside the fixture's budget year.
  await page.clock.setFixedTime(new Date('2026-09-01T12:00:00'));
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  await page.waitForTimeout(6500); // the backup nudge fires five seconds in

  // The retired banners are gone, not merely restyled.
  for (const dead of ['.alert-banner-wrap', '.low-balance-banner', '.backup-nudge', '.sample-banner']) {
    if (await page.locator(dead).count() > 0) throw new Error(dead + ' is still rendered');
  }
  const stacks = await page.locator('.notice-stack').count();
  if (stacks !== 1) throw new Error(stacks + ' notice stacks, expected exactly 1');

  // Three notices collapse behind a count led by the worst one, so a bad month
  // cannot rebuild the wall.
  const sum = page.locator('.notice-summary');
  await sum.waitFor(V);
  const label = (await sum.innerText()).replace(/\s+/g, ' ');
  const said = /^(\d+) notices —/.exec(label);
  if (!said) throw new Error('summary does not lead with the count: ' + label);
  if (+said[1] !== 3) throw new Error('the household has three findings, the summary counts ' + said[1]);
  if (!/dips to/.test(label)) throw new Error('summary does not lead with the worst notice: ' + label);
  if (await page.locator('.notice-stack-body').count() > 0) throw new Error('the stack is open before anyone asked');
  const shutH = await page.locator('.notice-stack').evaluate((el) => el.getBoundingClientRect().height);
  if (shutH > 90) throw new Error('the collapsed stack is ' + Math.round(shutH) + 'px tall');

  await sum.tap({ force: true });
  await page.waitForTimeout(500);
  const rows = await page.locator('.notice-stack-body .notice').evaluateAll(
    (els) => els.map((e) => e.dataset.tone));
  if (rows.join(',') !== 'critical,warn,info') throw new Error('not sorted by severity: ' + rows.join(','));

  // One shape and one scale within the stack: that mismatch is what made them
  // read as a family and then look wrong. Scoped to the stack, not the page —
  // the inline .notice--sm scale (a search filter, a form error, the spending
  // insight panel) is the app's documented second shape, and the sweep above
  // is what holds the app to those two. This used to read the whole page and
  // pass only because Today's insight panel was hidden below the fold.
  const box = await page.locator('.notice-stack .notice').evaluateAll((els) => els.map((e) => {
    const c = getComputedStyle(e);
    return c.padding + '|' + c.borderRadius + '|' + c.borderLeftWidth;
  }));
  if (!box.length) throw new Error('no notices in the stack to compare');
  if (new Set(box).size !== 1) throw new Error('notices disagree on shape: ' + [...new Set(box)].join(' vs '));

  // And the dip is *announced* once outside the stack. The Next-low-point tile
  // keeps it — that is a figure you read, not a notice you dismiss — but the
  // two banners that both announced it are what this guards against.
  //
  // The Upcoming list is discounted, because a running balance that happens to
  // equal the low point is not a second announcement of it: the card shows the
  // balance after every row it lists, and one of those rows is the dip. That
  // began to matter when the card became the next seven outstanding rather
  // than a seven-day window — it now routinely reaches the dip. Counting raw
  // occurrences of the figure would make this test fail every time the card
  // reaches further ahead, which is not what it is protecting. The 90-day
  // strip's low-point label is discounted for the same reason: it labels a
  // chart, the way an axis does, rather than announcing anything.
  const outside = await page.evaluate(() => {
    const m = document.querySelector('main').cloneNode(true);
    m.querySelectorAll('.notice-stack,.upcoming-list,.runway-figs').forEach((n) => n.remove());
    return ((m.innerText || '').match(/[-\u2212]\$14,155\.00/g) || []).length;
  });
  if (outside !== 1) {
    throw new Error(outside === 0
      ? 'the dip is stated nowhere outside the stack — the Next-low-point tile has lost it'
      : 'the dip figure is announced ' + outside + ' times outside the notice stack');
  }
  await ctx.close();
});

// Four ids were still keyed to routes the IA change retired: the bell toggled
// to "dashboard", the session fallback restored "dashboard", and the desktop
// tab bar hung its alert and search dots on "dashboard"/"budget". None of them
// errored — they just silently did nothing, or landed on a tab that no longer
// exists.
await test('no control still points at a route the IA change retired', async () => {
  const { ctx, page } = await ctxPage({ stub: (t) => t
    .replace(/openingBalance: 1250000/g, 'openingBalance: -4200000') });
  // The fixture is a 2026 household. Pinned so this stays a test of where the bell goes,
  // rather than of whether today still falls inside the fixture's budget year.
  await page.clock.setFixedTime(new Date('2026-09-01T12:00:00'));
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  await page.waitForTimeout(1400);
  const bell = page.locator('.alert-bell-btn');
  await bell.waitFor(V);
  await bell.click();
  await page.waitForTimeout(500);
  if (await page.evaluate(() => location.hash) !== '#/alerts') throw new Error('the bell did not open Alerts');
  await bell.click();               // toggling off used to land on "dashboard"
  await page.waitForTimeout(500);
  const back = await page.evaluate(() => location.hash);
  if (back !== '#/today') throw new Error('toggling the bell off landed on ' + back);
  // The desktop tab bar's alert dot hung off the retired id, so it never drew.
  if (await page.locator('.tab-bar .tab-alert-dot').count() === 0) {
    throw new Error('no alert dot on the tab bar for an overdrawn household');
  }
  await ctx.close();
});

// Today led with eight panels and kept the other ten behind a "More on 2026"
// disclosure. That made a 1.6-screen page cost a tap to finish reading, and it
// made the panels the reader had chosen in Customize into panels the page had
// chosen for them. The disclosure is gone: Today is one page, and Customize —
// which takes a panel off for good — is the only thing that shortens it.
//
// The same change put the full-width panels on the phone's full width. They
// were inset cards: a 10px page gutter, a border, then 24px of card padding
// each side, so a 390px phone drew its charts into 320px. This checks both,
// because the second is the reason the first was affordable.
await test('today is one page, and its panels use the whole phone', async () => {
  const { ctx, page } = await ctxPage({ touch: true });
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  const r = await page.evaluate(() => {
    const sc = document.querySelector('.app-scroll');
    const page_ = document.querySelector('.dash-page');
    const vw = sc.clientWidth;
    // The panels that span the page. The tile grids are banded the same way;
    // the toolbar, the foot and the inline chips are deliberately inset.
    const wide = [...page_.querySelectorAll(':scope > .cf-card, :scope > .chart-grid, :scope > .glance-grid, :scope > .kpi-grid-4')];
    return {
      disclosure: !!document.querySelector('.dash-more-btn, .dash-more-body'),
      // The foot of the page — Reports and Customize — rendered without a
      // tap. (The monthly summary that used to be checked here is on Reports.)
      tail: !!document.querySelector('.dash-foot-reports'),
      slop: sc.scrollWidth - sc.clientWidth,
      vw,
      narrow: wide.filter((e) => {
        const b = e.getBoundingClientRect();
        return b.left > 0.5 || b.right < vw - 0.5;
      }).map((e) => e.className.slice(0, 28) + ' ' + Math.round(e.getBoundingClientRect().width)),
      wideCount: wide.length,
      // What a chart actually gets to draw in, inside the widest panel.
      inner: Math.max(...wide.map((e) => {
        const cs = getComputedStyle(e.classList.contains('chart-grid') ? (e.firstElementChild || e) : e);
        return e.getBoundingClientRect().width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      }))
    };
  });
  if (r.disclosure) throw new Error('Today still hides panels behind a disclosure');
  if (!r.tail) throw new Error('a panel that used to sit below the fold does not render on load');
  if (r.slop > 1) throw new Error('Today overflows sideways by ' + r.slop + 'px');
  if (!r.wideCount) throw new Error('no full-width panels found — the selector has drifted');
  if (r.narrow.length) throw new Error('inset panels on a phone: ' + r.narrow.join(', '));
  // 320px was the old content width at this viewport. The floor is what the
  // change bought, so restoring the gutter-and-24px-padding shape fails here.
  if (r.inner < 350) throw new Error('panel content is only ' + Math.round(r.inner) + 'px wide inside a ' + r.vw + 'px phone');

  // Customize is now the only way a panel leaves Today, so it has to work.
  const before = await page.evaluate(() => document.querySelectorAll('.dash-page > *').length);
  await page.locator('.dash-foot-customize').tap({ force: true });
  await page.waitForTimeout(600);
  const ticked = await page.evaluate(() => document.querySelectorAll('.customize-list input:checked').length);
  if (ticked < 2) throw new Error('Customize lists ' + ticked + ' shown panels');
  await page.locator('.customize-list input:checked').first().click({ force: true });
  await page.waitForTimeout(400);
  await page.locator('.customize-done-row button').click({ force: true });
  await page.waitForTimeout(700);
  const after = await page.evaluate(() => document.querySelectorAll('.dash-page > *').length);
  if (after >= before) throw new Error('unticking a panel left it on the page');
  await ctx.close();
});

// The month strip used to tell you only which month you were in. Finding the
// month your balance dips below your buffer meant opening all twelve. Now each
// pill carries its closing balance, and the ones that close under the
// threshold are underscored in the rail's own colour.
//
// The shipped fixture is a comfortable year, so the marking never fires
// against its $500 threshold. Raising the threshold rather than authoring a
// second fixture keeps the money identical: same household, fatter buffer.
await test('the month strip marks the months that close below the alert threshold', async () => {
  const { ctx, page } = await ctxPage({ stub: (x) => x.replace(/alertThreshold: 50000/g, 'alertThreshold: 3000000') });
  await page.goto(BASE + '#/flow/list', { waitUntil: 'load' });
  await page.waitForTimeout(1200);
  await page.locator('.month-current').first().click();
  await page.locator('.month-grid').waitFor(V);
  const pills = await page.evaluate(() => [...document.querySelectorAll('.month-pill')]
    .filter((b) => /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)$/.test(b.textContent.trim()))
    .map((b) => ({ m: b.textContent.trim(), title: b.getAttribute('title'),
                   marked: getComputedStyle(b).boxShadow !== 'none', active: b.dataset.active === 'true' })));
  if (pills.length !== 12) throw new Error(pills.length + ' month pills, expected 12');
  const untitled = pills.filter((p) => !p.title || !/Closing balance/.test(p.title));
  if (untitled.length) throw new Error('no closing balance on ' + untitled.map((p) => p.m).join(','));
  const cents = (p) => Math.round(parseFloat(p.title.replace(/\u2212/g, '-').replace(/[^0-9.-]/g, '')) * 100);
  // Marked exactly when it closes under the buffer. The active pill is drawn
  // by its own fill, so it is the one legitimate exception.
  for (const p of pills) {
    const low = cents(p) < 3000000;
    if (!p.active && low !== p.marked) throw new Error(p.m + ' closes ' + p.title + ' but marked=' + p.marked);
  }
  if (!pills.some((p) => p.marked)) throw new Error('no month marked at a $30,000 threshold');
  await ctx.close();
});

await test('mobile dark mode: the active nav item is highlighted, not dimmed', async () => {
  const { ctx, page } = await ctxPage({ touch: true, dark: true });
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  await page.waitForTimeout(1200);
  const activeColor = await page.locator('.cf-bottomnav button[aria-current="page"]').evaluate((el) => getComputedStyle(el).color);
  const inactiveColor = await page.locator('.cf-bottomnav button:not([aria-current])').first().evaluate((el) => getComputedStyle(el).color);
  const lum = (c) => { const m = c.match(/\d+/g); return 0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]; };
  if (lum(activeColor) <= lum(inactiveColor)) throw new Error(`active ${activeColor} darker than inactive ${inactiveColor}`);
  await ctx.close();
});

// Daily was cut from a phone because it restated the ledger one row per day.
// Calendar does not restate anything, so it renders at both widths.
await test('mobile: the Calendar lens renders on a phone, unlike the Daily view it replaced', async () => {
  const { ctx, page } = await ctxPage({ touch: true });
  await page.goto(BASE + '#/flow/calendar', { waitUntil: 'load' });
  await page.waitForTimeout(900);
  await page.getByRole('button', { name: 'Calendar' }).waitFor(V);
  if (await page.locator('.cal-grid').count() !== 1) throw new Error('no calendar grid at phone width');
  // The phone cell trades the event lines for a dot per event; both are the
  // same day, so the grid is the same 7 columns either way.
  const cols = await page.locator('.cal-row').first().evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length);
  if (cols !== 7) throw new Error(`calendar has ${cols} columns on a phone, not 7`);
  if (await page.locator('.cal-dots').first().isVisible() !== true) throw new Error('phone cells show no event dots');
  await ctx.close();
});

// A keyboard shortcut renders nothing, so a rename can retire the route it
// points at and leave no visible trace: the digit map still said "budget" and
// "settings" long after those tabs became Flow and You, and pressing 2 wrote a
// dead hash and dropped you on Today. Every shortcut is asserted to land on a
// route the router actually has.
await test('keyboard: every tab shortcut lands on a real destination', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  await page.waitForTimeout(900);
  const moves = [
    ['1', '#/today'], ['2', '#/flow/list'], ['3', '#/envelopes'], ['4', '#/plan/'],
    ['d', '#/today'], ['b', '#/flow/'], ['p', '#/plan/'], ['a', '#/plan/insights'],
    ['s', '#/you'], ['f', '#/flow/curve'], ['r', '#/flow/entries']
  ];
  const wrong = [];
  for (const [key, prefix] of moves) {
    await page.keyboard.press(key);
    await page.waitForTimeout(350);
    const hash = await page.evaluate(() => location.hash);
    if (!hash.startsWith(prefix)) wrong.push(`${key} -> ${hash}, expected ${prefix}*`);
  }
  await ctx.close();
  if (wrong.length) throw new Error(wrong.join('; '));
});

// Bookmarks, shared links and home-screen shortcuts outlive an information
// architecture. Every route the app has ever published is in LEGACY_ROUTES,
// and a link that quietly lands on the home screen is worse than one that
// errors, because nothing tells you it went wrong — so each mapping is
// asserted rather than assumed.
await test('every retired route still lands where its view moved to', async () => {
  const { ctx, page } = await ctxPage();
  const moves = [
    ['#/dashboard', '#/today'],
    ['#/budget', '#/flow/list'],
    ['#/budget/monthly', '#/flow/list'],
    ['#/budget/daily', '#/flow/list'],
    ['#/budget/calendar', '#/flow/calendar'],
    ['#/budget/forecast', '#/flow/curve'],
    ['#/budget/entries', '#/flow/entries'],
    ['#/budget/bva', '#/envelopes'],
    ['#/ai', '#/plan/insights'],
    ['#/settings', '#/you']
  ];
  const wrong = [];
  for (const [from, to] of moves) {
    await page.goto(BASE + from, { waitUntil: 'load' });
    await page.waitForTimeout(700);
    const hash = await page.evaluate(() => location.hash);
    if (hash !== to) wrong.push(`cold load ${from} -> ${hash}, expected ${to}`);
  }
  // Now the same list without reloading between them: an old link tapped while
  // the app is already open, which is the commoner case and the one that broke.
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  await page.waitForTimeout(700);
  for (const [from, to] of moves) {
    await page.evaluate((h) => { location.hash = h.slice(1); }, from);
    await page.waitForTimeout(400);
    const hash = await page.evaluate(() => location.hash);
    if (hash !== to) wrong.push(`in-app ${from} -> ${hash}, expected ${to}`);
  }
  await ctx.close();
  if (wrong.length) throw new Error(wrong.join('; '));
});

export { AI_REPORT_FIXTURE, DEBT_FIXTURE };
