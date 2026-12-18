// Packages the public site into dist/ for a host that deploys a folder
// (Cloudflare Pages, Netlify), with hosting/_headers for the security headers
// GitHub Pages cannot send.
//
//   node scripts/build-site.mjs [outDir]
//
// It copies, it does not build: index.html and sw.js are committed and CI
// holds them equal to src/, so the host needs no npm install and serves the
// same bytes GitHub Pages does. Only what the app loads is published (not
// src/, tests/, supabase/ or the docs); tests/site-dist.mjs checks the list
// against what index.html, the stylesheet, the manifest and Help ask for.
import { cpSync, mkdirSync, rmSync, existsSync } from 'fs';
import { dirname, join, resolve } from 'path';
import { fileURLToPath } from 'url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export const SITE_FILES = [
  'index.html', 'sw.js', 'manifest.json', 'privacy.html', 'terms.html',
  'apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png',
  'fonts', 'images',
];

export function buildSite(out) {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  for (const f of SITE_FILES) {
    if (!existsSync(join(ROOT, f))) throw new Error(`build-site: ${f} is missing — run node build.js first`);
    cpSync(join(ROOT, f), join(out, f), { recursive: true });
  }
  cpSync(join(ROOT, 'hosting', '_headers'), join(out, '_headers'));
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = resolve(process.argv[2] || join(ROOT, 'dist'));
  buildSite(out);
  console.log(`build-site: wrote ${SITE_FILES.length} entries and _headers to ${out}`);
}
