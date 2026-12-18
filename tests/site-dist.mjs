// dist/ is what a host like Cloudflare Pages or Netlify publishes
// (scripts/build-site.mjs). Two ways it can go wrong quietly: a file the app
// loads is left out (a missing font or icon only shows on the new host), or
// something private-looking gets published. And hosting/_headers must parse,
// or the host drops the security headers the move was for.
import { readFileSync, readdirSync, existsSync, mkdtempSync, statSync } from 'fs';
import { join, dirname } from 'path';
import { tmpdir } from 'os';
import { fileURLToPath } from 'url';
import { buildSite, SITE_FILES } from '../scripts/build-site.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const check = (ok, msg) => { if (ok) pass++; else { fail++; console.log('FAIL ' + msg); } };

const out = buildSite(mkdtempSync(join(tmpdir(), 'cf-dist-')));
const has = (p) => existsSync(join(out, p));

// Everything the app asks for by relative path.
const html = readFileSync(join(out, 'index.html'), 'utf8');
const css = readFileSync(join(ROOT, 'src', 'styles.css'), 'utf8');
const manifest = JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8'));
const wanted = new Set();
for (const m of html.matchAll(/(?:href|src)="([^"#:?]+\.(?:png|json|html|js|woff2|svg|ico))"/g)) wanted.add(m[1]);
for (const m of css.matchAll(/url\('([^']+)'\)/g)) if (!m[1].startsWith('data:')) wanted.add(m[1]);
for (const i of [...(manifest.icons || []), ...(manifest.shortcuts || []).flatMap((s) => s.icons || [])]) wanted.add(i.src);
wanted.add('sw.js');
for (const f of wanted) check(has(f.replace(/^\.\//, '')), `dist/ lacks ${f}, which the app loads`);
check(wanted.size >= 8, `expected to find at least 8 referenced files, found ${wanted.size}`);
// Help's screenshots are loaded by name at runtime.
const help = readFileSync(join(ROOT, 'src', 'components', 'help.tsx'), 'utf8');
check(/images\/help\//.test(help) && readdirSync(join(out, 'images', 'help')).length > 0, 'dist/images/help is missing the Help screenshots');

// Nothing beyond the site.
const top = readdirSync(out).sort();
const allowed = new Set([...SITE_FILES, '_headers']);
check(top.every((f) => allowed.has(f)), `dist/ has unexpected entries: ${top.filter((f) => !allowed.has(f)).join(', ')}`);
for (const f of ['src', 'tests', 'supabase', 'node_modules', 'package.json', 'README.md', '.git']) check(!has(f), `dist/ publishes ${f}`);

// _headers: path lines, then indented "Name: value" lines.
const rules = {};
let cur = null, bad = [];
for (const line of readFileSync(join(out, '_headers'), 'utf8').split('\n')) {
  if (!line.trim() || line.trim().startsWith('#')) continue;
  if (/^\S/.test(line)) { cur = line.trim(); if (!cur.startsWith('/')) bad.push(line); rules[cur] = {}; continue; }
  const m = /^\s+([A-Za-z-]+):\s*(.+)$/.exec(line);
  if (!m || !cur) { bad.push(line); continue; }
  rules[cur][m[1].toLowerCase()] = m[2];
}
check(bad.length === 0, `_headers has lines it cannot parse: ${bad.join(' | ')}`);
const all = rules['/*'] || {};
check(/frame-ancestors 'none'/.test(all['content-security-policy'] || ''), "every page must send frame-ancestors 'none'");
check(all['x-frame-options'] === 'DENY', 'every page must send X-Frame-Options: DENY');
check(/max-age=\d{7,}/.test(all['strict-transport-security'] || ''), 'every page must send HSTS with a max-age of at least ~4 months');
check(all['x-content-type-options'] === 'nosniff', 'every page must send nosniff');
check(!!all['permissions-policy'] && !!all['referrer-policy'], 'every page must send Permissions-Policy and Referrer-Policy');
// The header CSP must not restate the page's own policy: two copies drift,
// and the stricter one silently wins.
check(!/script-src|default-src/.test(all['content-security-policy'] || ''), 'the header CSP restates script-src/default-src; that belongs to the page\'s <meta>');
for (const p of ['/sw.js', '/index.html', '/']) check(/no-cache/.test((rules[p] || {})['cache-control'] || ''), `${p} must be served no-cache, or installed apps stick on an old build`);

console.log(`${pass}/${pass + fail} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
