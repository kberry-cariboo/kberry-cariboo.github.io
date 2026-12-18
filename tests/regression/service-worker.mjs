import { readFileSync } from 'fs';
import { createServer } from 'http';
import { join } from 'path';
import { ROOT, PORT, requestLog, serverOverride, BASE, mkStub, browser, newContextRealClock, test } from './harness.mjs';

// ── Service worker ───────────────────────────────────────────────────────────
// Navigations used to be network-first with `cache: 'no-store'`, which made the
// cache an offline fallback and nothing else: every launch re-downloaded the
// whole app — 1.5 MB uncompressed, 387 KB gzipped — before anything could
// start. Serving the cached shell first is only safe because a deploy still
// reaches the user, so both halves are asserted here: the fast path, and the
// update path that keeps it honest.
await test('service worker: a repeat launch is served from cache, and a deploy still lands', async () => {
  const ctx = await newContextRealClock({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await page.addInitScript(mkStub(false, true));
  await page.goto(BASE, { waitUntil: 'load' });
  // Wait for install + activate; the worker precaches the shell on install.
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 15000 });
  await page.waitForTimeout(1200);

  // A repeat launch: the document comes out of the cache, not the network.
  await page.goto('about:blank');
  await page.goto(BASE, { waitUntil: 'load' });
  await page.waitForTimeout(800);
  const transferred = await page.evaluate(() => performance.getEntriesByType('navigation')[0].transferSize);
  if (transferred !== 0) throw new Error(`a repeat launch still pulled ${transferred} bytes over the network`);

  // ...but the worker still asks, every time, or a deploy would go unnoticed.
  const before = requestLog.length;
  await page.goto('about:blank');
  await page.goto(BASE, { waitUntil: 'load' });
  await page.waitForTimeout(1200);
  const asked = requestLog.slice(before).filter((p) => p === '/' || p === '/index.html');
  if (!asked.length) throw new Error('the worker served from cache without revalidating — a deploy would never be noticed');

  // Now deploy: a different page, behind a worker with a different cache name.
  // The real build derives that name from a hash of the page, so any change to
  // the app changes the worker too; this mimics that by hand.
  const realSw = readFileSync(join(ROOT, 'sw.js'), 'utf8');
  const realHtml = readFileSync(join(ROOT, 'index.html'), 'utf8');
  // The marker is the build tag, not the <title>: the app rewrites the title
  // from the route on every render, so a title marker is erased by the very
  // build you are trying to detect.
  serverOverride.set('/sw.js', realSw.replace(/const CACHE = '[^']+'/, "const CACHE = 'cf-deploy-test'"));
  // The stamp changes the app script, so its pinned hash in the page's CSP
  // no longer matches and the browser would (rightly) refuse to run it. A real
  // build writes a policy for its own scripts; this hand-made one drops it.
  const nextHtml = realHtml.replace(/const CF_VERSION='[^']+'/, "const CF_VERSION='v-deploy-test'")
    .replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, '');
  if (nextHtml === realHtml) throw new Error('could not stamp a new build tag into the page');
  serverOverride.set('/', nextHtml);
  serverOverride.set('/index.html', nextHtml);
  try {
    await page.goto('about:blank');
    await page.goto(BASE, { waitUntil: 'load' });
    // The launch may well start on the cached build — that is the whole point.
    // What has to happen is that it does not stay there: the new worker
    // installs, activates, and the controllerchange handler in
    // bootstrap-head.js reloads the app onto the new bundle.
    await page.waitForFunction(() => typeof CF_VERSION !== 'undefined' && CF_VERSION === 'v-deploy-test', null, { timeout: 40000 })
      .catch(() => { throw new Error('the app never picked up the new build — a deploy would strand every installed client on the old one'); });
  } finally {
    serverOverride.clear();
  }
  await ctx.close();
});


// The worker is for the app's own files. It used to answer every GET
// cache-first, cross-origin ones included — so each Supabase REST read came
// back as the response to the read before it. Every other test replaces
// window.supabase with a stub, so no request of that shape ever reached the
// worker and nothing noticed. This one sends real cross-origin reads through a
// controlled page and counts what the server actually answered.
await test('service worker: cross-origin reads (the Supabase API) always reach the network', async () => {
  let hits = 0;
  const api = createServer((req, res) => {
    hits++;
    res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
    res.end(JSON.stringify({ call: hits }));
  });
  await new Promise((r) => api.listen(PORT - 1, '127.0.0.1', r));
  // The page's CSP allows the real Supabase host, not this stand-in for it.
  // What is under test is the worker, so the policy is set aside here.
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, bypassCSP: true });
  try {
    const page = await ctx.newPage();
    await page.addInitScript(mkStub(false, true));
    await page.goto(BASE, { waitUntil: 'load' });
    await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 15000 });
    // "localhost" against a page on 127.0.0.1: a different origin, as the
    // Supabase project is.
    const url = `http://localhost:${PORT - 1}/rest/v1/household_members?user_id=eq.x`;
    const seen = [];
    for (let i = 0; i < 3; i++) seen.push(await page.evaluate((u) => fetch(u).then((r) => r.json()).then((j) => j.call), url));
    if (seen.join() !== '1,2,3') {
      throw new Error(`three reads came back as calls ${seen.join(', ')} — the worker answered from its cache instead of the network`);
    }
    const cached = await page.evaluate(async () => {
      const out = [];
      for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) out.push(r.url);
      return out.filter((u) => new URL(u).origin !== location.origin);
    });
    if (cached.length) throw new Error('cross-origin responses are in the cache: ' + cached.join(', '));
  } finally {
    await ctx.close();
    await new Promise((r) => api.close(r));
  }
});
