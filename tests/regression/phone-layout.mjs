import { BASE, entries, ctxPage, test } from './harness.mjs';

// ── The phone layout ────────────────────────────────────────────────────────
// Three properties the mobile pass fixed, each of which had drifted quietly
// because nothing measured it: a control small enough to miss with a thumb, a
// toolbar whose buttons came from two different type scales, and a section
// heading that had ended up right-aligned. All three are measured on what
// actually renders at 393px, across every view — the defects were spread
// thinly over many screens rather than concentrated in one.
await test('phone: every control is big enough to hit', async () => {
  const stub = (t) => t
    .replace('goals: [],', 'goals: ' + JSON.stringify([
      { id: 'g1', name: 'Emergency fund', target: 1000000, saved: 420000, monthly: 50000, targetDate: '2027-06-01' },
    ]) + ', accounts: ' + JSON.stringify([
      { id: 'acct-main', name: 'Chequing', kind: 'chequing' },
      { id: 'acct-sav', name: 'Savings', kind: 'savings', opening: 500000 },
    ]) + ',');
  const small = [];
  // Two touch viewports, not one. A phone is narrow enough that a control
  // carrying a sentence wraps onto a second line and clears 44px by accident —
  // which is how the Alerts centre shipped its findings at 32px and how the
  // collapsed notice stack shipped at 42px before them. Rotate the same phone,
  // or hand it to an iPad in portrait, and the sentence fits on one line and
  // the control is under the floor. The tablet width is where that shows.
  for (const [vpLabel, viewport] of [['phone', { width: 393, height: 852 }],
    ['tablet', { width: 768, height: 1024 }]]) {
    const { ctx, page } = await ctxPage({ touch: true, stub, viewport });
    for (const [route, label] of [['#/today', 'Today'], ['#/flow/list', 'Monthly'],
      ['#/envelopes', 'BvA'], ['#/flow/curve', 'Forecast'], ['#/flow/entries', 'Entries'],
      ['#/plan/debt', 'Debt'], ['#/plan/goals', 'Goals'], ['#/alerts', 'Alerts'],
      ['#/you', 'You']]) {
      await page.goto(BASE + route, { waitUntil: 'load' });
      await page.waitForTimeout(1200);
      const nudge = page.getByRole('button', { name: 'Remind me later' });
      if (await nudge.count() > 0) await nudge.click().catch(() => {});
      await page.waitForTimeout(250);
      const found = await page.evaluate(() => {
        // A tap target is the border box grown by any absolutely-positioned
        // pseudo-element hanging outside it — the padded-halo pattern the app
        // uses to keep a control visually small without shrinking its hit area.
        const halo = (el) => {
          let dx = 0, dy = 0;
          for (const pe of ['::after', '::before']) {
            const s = getComputedStyle(el, pe);
            if (s.content === 'none' || s.position !== 'absolute') continue;
            const px = (v) => (v.endsWith('px') ? -parseFloat(v) : 0);
            dx = Math.max(dx, px(s.left) + px(s.right));
            dy = Math.max(dy, px(s.top) + px(s.bottom));
          }
          return [Math.max(0, dx), Math.max(0, dy)];
        };
        const out = [];
        document.querySelectorAll('main button, main a[href], main select, .cf-bottomnav button').forEach((el) => {
          const cs = getComputedStyle(el);
          if (cs.display === 'none' || cs.visibility === 'hidden' || !el.getClientRects().length) return;
          // A link inside a sentence is exempt (WCAG 2.5.5) and a halo there
          // would cover the field under it — and worse, a 44px inline-block in a
          // paragraph stretches the leading of every line it touches.
          if (['link-primary', 'ai-settings-link', 'strat-suggest-btn']
            .some((c) => el.classList.contains(c))) return;
          const r = el.getBoundingClientRect();
          const [hx, hy] = halo(el);
          const w = Math.round(r.width + hx), h = Math.round(r.height + hy);
          if (w < 44 || h < 44) out.push((el.className || el.tagName) + ' ' + w + 'x' + h);
        });
        return out;
      });
      found.forEach((f) => small.push(vpLabel + ' ' + label + ': ' + f));
    }
    await ctx.close();
  }
  if (small.length) throw new Error(small.length + ' controls under 44px — ' + small.slice(0, 4).join('; '));
});

await test('phone: a toolbar\'s buttons are all the same size', async () => {
  const { ctx, page } = await ctxPage({ touch: true, stub: (t) => t.replace('goals: [],', 'goals: ' + JSON.stringify([
    { id: 'g1', name: 'Emergency fund', target: 1000000, saved: 420000, monthly: 50000, targetDate: '2027-06-01' },
  ]) + ',') });
  const off = [];
  let seen = 0;
  for (const [route, label] of [['#/today', 'Today'], ['#/flow/list', 'Monthly'],
    ['#/flow/calendar', 'Calendar'], ['#/flow/curve', 'Forecast'], ['#/plan/debt', 'Debt'], ['#/plan/goals', 'Goals']]) {
    await page.goto(BASE + route, { waitUntil: 'load' });
    await page.waitForTimeout(1200);
    const nudge = page.getByRole('button', { name: 'Remind me later' });
    if (await nudge.count() > 0) await nudge.click().catch(() => {});
    await page.waitForTimeout(250);
    // Found through the CSV button rather than through a class name, so the
    // test measures the toolbar as it renders and not the markup that
    // happens to describe it today.
    const boxes = await page.evaluate(() => {
      const bars = new Set([...document.querySelectorAll('main button')]
        .filter((b) => b.textContent.trim() === 'CSV').map((b) => b.parentElement));
      return [...bars].map((bar) => [...bar.querySelectorAll('button')].map((b) => {
        const s = getComputedStyle(b);
        return s.fontSize + ' / ' + s.paddingTop + ' ' + s.paddingLeft;
      }));
    });
    seen += boxes.length;
    boxes.forEach((sizes) => {
      if (new Set(sizes).size > 1) off.push(label + ': ' + [...new Set(sizes)].join(' vs '));
    });
  }
  await ctx.close();
  if (seen < 6) throw new Error(`only ${seen} export toolbars found across six views — the selector has gone stale`);
  if (off.length) throw new Error('mixed button sizes in one toolbar — ' + off.join('; '));
});

await test('phone: a section heading reads from the left, whatever else is in its row', async () => {
  const { ctx, page } = await ctxPage({ touch: true });
  await page.goto(BASE + '#/plan/debt', { waitUntil: 'load' });
  await page.waitForTimeout(1400);
  // The Debt Payoff header carries no controls, so its title used to be the
  // last child of the header row and inherited the row's right alignment.
  const gap = await page.evaluate(() => {
    const title = [...document.querySelectorAll('h2')].find((h) => /Debt Payoff Tracker/i.test(h.textContent));
    if (!title) return null;
    const card = title.closest('.cf-card');
    const cs = getComputedStyle(card);
    return Math.round(title.getBoundingClientRect().left - (card.getBoundingClientRect().left + parseFloat(cs.paddingLeft)));
  });
  await ctx.close();
  if (gap === null) throw new Error('no Debt Payoff heading rendered');
  if (gap > 2) throw new Error(`the heading starts ${gap}px in from the card's text edge, so it is not left-aligned`);
});


// The compose button's mark is 42px where every other icon slot is 24px. It
// used to buy that back out of the button's top padding, which pushed its
// label 13px below the other four and to within 4px of the viewport floor —
// before the safe-area inset a home indicator adds on top.
await test('phone: every bottom-nav label sits on one baseline', async () => {
  const { ctx, page } = await ctxPage({ touch: true });
  await page.goto(BASE + '#/today', { waitUntil: 'load' });
  await page.waitForTimeout(1400);
  const nav = await page.evaluate(() => {
    const bar = document.querySelector('.cf-bottomnav');
    if (!bar) return null;
    return { barBottom: Math.round(bar.getBoundingClientRect().bottom),
      labels: [...bar.querySelectorAll('.bottomnav-label')].map((l) => ({
        text: l.textContent.trim(),
        top: Math.round(l.getBoundingClientRect().top),
        bottom: Math.round(l.getBoundingClientRect().bottom) })) };
  });
  await ctx.close();
  if (!nav) throw new Error('no bottom nav on a phone');
  if (nav.labels.length !== 5) throw new Error(nav.labels.length + ' nav labels, expected 5');
  const tops = [...new Set(nav.labels.map((l) => l.top))];
  if (tops.length !== 1) {
    throw new Error('nav labels sit on ' + tops.length + ' baselines: '
      + nav.labels.map((l) => l.text + '@' + l.top).join(', '));
  }
  // And the row clears the bar's own floor, which is where the safe-area
  // inset gets added on a device that has one.
  const tight = nav.labels.filter((l) => nav.barBottom - l.bottom < 6);
  if (tight.length) throw new Error(tight[0].text + ' sits ' + (nav.barBottom - tight[0].bottom)
    + 'px off the bar floor, so a home indicator would cross it');
});

// A name on the left and its value on the right reads perfectly on a phone,
// where that is the whole width. Left to fill a 1440px page the pair came
// more than a thousand pixels apart — "Budget years" and "2026" at opposite
// ends of an empty bar — and stopped reading as a pair at all.
await test('wide screens: a name-and-value row keeps the two within reach', async () => {
  const { ctx, page } = await ctxPage();
  await page.setViewportSize({ width: 1440, height: 900 });
  const worst = [];
  for (const [hash, sel] of [['#/you', '.set-row'], ['#/today', '.upcoming-desktop-row']]) {
    await page.goto(BASE + hash, { waitUntil: 'load' });
    await page.waitForTimeout(1500);
    const w = await page.evaluate((s) => {
      const rows = [...document.querySelectorAll(s)].filter((r) => r.getClientRects().length);
      if (!rows.length) return null;
      return Math.max(...rows.map((r) => Math.round(r.getBoundingClientRect().width)));
    }, sel);
    // A household whose budget year has ended renders no rows at all. That is
    // a different subject; this test is about how wide a row runs when there
    // is one.
    if (w !== null) worst.push({ hash, sel, w });
  }
  await ctx.close();
  if (!worst.length) throw new Error('neither route rendered a row to measure');
  // The measure is 760px; anything near the 1120px content width means the
  // cap stopped applying.
  const over = worst.filter((r) => r.w > 860);
  if (over.length) {
    throw new Error(over.map((r) => r.sel + ' on ' + r.hash + ' runs ' + r.w + 'px').join('; ')
      + ' — the label and its value are back at opposite ends of the page');
  }
});


// Every January an untouched household empties out: the active year is last
// year, so the forecast projects ninety days containing nothing and the ledger
// opens on a month long gone. Nothing was wrong with those screens — there
// really is nothing scheduled — but nothing said why either, and the only clue
// was a year badge in the header.
await test('the year you are looking at says so when it is not this one', async () => {
  // A context per clock: setFixedTime pins the page it is called on, and
  // re-pinning a live one to an earlier date does not survive the reload.
  const noticeAt = async (when) => {
    const { ctx, page } = await ctxPage();
    await page.clock.setFixedTime(new Date(when));
    await page.goto(BASE + '#/flow/curve', { waitUntil: 'load' });
    await page.waitForTimeout(1600);
    const n = await page.evaluate(() =>
      [...document.querySelectorAll('.notice-stack .notice, .notice-stack .notice-summary')]
        .map((e) => e.innerText.replace(/\s+/g, ' ')));
    await ctx.close();
    return { all: n, stale: n.find((t) => /looking at/.test(t)) || null };
  };

  // A year that has ended, and no replacement set up.
  const gone = await noticeAt('2027-03-01T12:00:00');
  if (!gone.stale) throw new Error('a household stranded in last year is told nothing: ' + JSON.stringify(gone.all));
  for (const want of [/looking at 2026/, /today is in 2027/, /not been set up/, /Set up 2027/]) {
    if (!want.test(gone.stale)) throw new Error('the notice does not say ' + want + ': ' + gone.stale);
  }

  // And it stays quiet while the active year is the one you are living in.
  const now = await noticeAt('2026-09-01T12:00:00');
  if (now.stale) throw new Error('the notice fires on a household whose year is current: ' + now.stale);
});
