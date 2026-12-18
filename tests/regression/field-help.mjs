import { BASE, entries, ctxPage, test, V } from './harness.mjs';

// ── Field-level help ────────────────────────────────────────────────────────
await test('help tips: a field explains itself on hover instead of in permanent body copy', async () => {
  const { ctx, page } = await ctxPage();
  await page.goto(BASE + '#/flow/entries', { waitUntil: 'load' });
  await page.waitForTimeout(1000);
  await page.getByRole('button', { name: '+ Add Entry' }).first().click();
  await page.getByPlaceholder('e.g. Rent').waitFor(V);
  await page.getByRole('radio', { name: 'Monthly', exact: true }).click();
  await page.waitForTimeout(300);

  const tip = page.getByRole('button', { name: 'Help: Until' });
  await tip.waitFor(V);
  const bubble = page.locator('#' + (await tip.getAttribute('aria-describedby')));
  if (await bubble.isVisible()) throw new Error('the help bubble is showing before anyone asked for it');
  // The copy it replaced must not also still be sitting under the field.
  const form = page.locator('.modal-card').first();
  if ((await form.innerText()).includes('Leave blank to recur indefinitely')) {
    throw new Error('the old inline hint is still rendered as body copy');
  }

  await tip.hover();
  await page.waitForTimeout(250);
  if (!(await bubble.isVisible())) throw new Error('hovering the help icon did not open the bubble');
  if (!/Leave blank to recur indefinitely/.test(await bubble.innerText())) {
    throw new Error('bubble does not carry the field help: ' + (await bubble.innerText()).slice(0, 80));
  }
  if (await tip.getAttribute('aria-expanded') !== 'true') throw new Error('aria-expanded stayed false while open');

  // Keyboard: focus opens it, Escape closes it — and Escape must not take the
  // form down with it.
  await page.mouse.move(0, 0);
  await page.waitForTimeout(250);
  await tip.focus();
  await page.waitForTimeout(200);
  if (!(await bubble.isVisible())) throw new Error('focusing the help icon did not open the bubble');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);
  if (await bubble.isVisible()) throw new Error('Escape did not close the bubble');
  if (await page.getByPlaceholder('e.g. Rent').count() === 0) {
    throw new Error('Escape closed the whole entry form, losing what was typed');
  }
  await page.getByRole('button', { name: 'Cancel' }).first().click();
  await ctx.close();
});
