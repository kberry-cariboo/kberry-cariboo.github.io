import { createServer } from 'http';
import { readFileSync, mkdtempSync, existsSync, statSync } from 'fs';
import { join, extname } from 'path';
import { tmpdir } from 'os';
import { browser, mkStub, test, setLastPage, FAKE_TODAY } from './harness.mjs';
import { buildSite } from '../../scripts/build-site.mjs';

// ── Hosting with real headers ───────────────────────────────────────────────
// dist/ served the way Cloudflare Pages or Netlify would serve it: only the
// packaged files, with hosting/_headers applied. The headers are strict
// (frame-ancestors, COOP, Permissions-Policy, a second CSP); this proves the
// app still starts, signs in from the fixture, registers its worker and logs
// no policy violation under them, and that another site cannot frame it.

const parseHeaders = (text) => {
  const rules = []; let cur = null;
  for (const line of text.split('\n')) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (/^\S/.test(line)) { cur = { path: line.trim(), headers: {} }; rules.push(cur); continue; }
    const m = /^\s+([A-Za-z-]+):\s*(.+)$/.exec(line);
    if (m && cur) cur.headers[m[1]] = m[2];
  }
  return rules;
};
const matches = (pattern, path) => pattern === path || (pattern.endsWith('/*') && path.startsWith(pattern.slice(0, -1)));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.woff2': 'font/woff2' };

await test('hosting: the packaged site runs under its security headers, and cannot be framed', async () => {
  const dist = buildSite(mkdtempSync(join(tmpdir(), 'cf-host-')));
  const rules = parseHeaders(readFileSync(join(dist, '_headers'), 'utf8'));
  const site = createServer((req, res) => {
    const path = req.url.split('?')[0].split('#')[0];
    const file = join(dist, path === '/' ? 'index.html' : path.slice(1));
    if (!file.startsWith(dist) || !existsSync(file) || statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
    const headers = { 'content-type': TYPES[extname(file)] || 'application/octet-stream' };
    for (const r of rules) if (matches(r.path, path)) Object.assign(headers, r.headers);
    res.writeHead(200, headers); res.end(readFileSync(file));
  });
  // A second origin that tries to frame the app.
  const framer = createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end(''); });
  await new Promise((r) => site.listen(0, '127.0.0.1', r));
  await new Promise((r) => framer.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${site.address().port}/`;
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  try {
    const page = await ctx.newPage();
    setLastPage(page);
    await page.clock.setFixedTime(FAKE_TODAY);
    await page.addInitScript(mkStub(false, true));
    const problems = [];
    page.on('pageerror', (e) => problems.push('page error: ' + String(e).slice(0, 160)));
    page.on('console', (m) => { if (/Content Security Policy|Permissions policy|violat/i.test(m.text())) problems.push('console: ' + m.text().slice(0, 160)); });
    const resp = await page.goto(url + '#/today', { waitUntil: 'load' });
    const h = resp.headers();
    if (!/frame-ancestors 'none'/.test(h['content-security-policy'] || '')) throw new Error('the page was served without its headers: ' + JSON.stringify(h));
    await page.locator('.tab-bar-outer').waitFor({ timeout: 8000 });
    await page.getByText(/Balance today/i).first().waitFor({ timeout: 8000 });
    const sw = await page.evaluate(async () => {
      if (!('serviceWorker' in navigator)) return 'unsupported';
      const reg = await Promise.race([navigator.serviceWorker.ready, new Promise((r) => setTimeout(() => r(null), 8000))]);
      return reg && reg.active ? 'active' : 'none';
    });
    if (sw !== 'active') throw new Error('the service worker did not start under the headers (' + sw + ')');
    if (problems.length) throw new Error(problems[0]);

    const other = await ctx.newPage();
    await other.goto(`http://127.0.0.1:${framer.address().port}/`);
    await other.setContent(`<iframe id="f" src="${url}" width="400" height="300"></iframe>`);
    await other.waitForTimeout(1500);
    // A blocked frame becomes the browser's error page; an allowed one runs
    // the app, which mounts into #root.
    const inner = other.frames().find((f) => f !== other.mainFrame());
    const loaded = inner && inner.url().startsWith(url)
      ? await inner.evaluate(() => !!document.querySelector('#root')).catch(() => false)
      : false;
    if (loaded) throw new Error('another site framed the app');
  } finally {
    await ctx.close();
    site.close(); framer.close();
  }
});
