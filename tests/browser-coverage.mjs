// V8 coverage of the app as the browser suites drive it (CF_BROWSER_COVERAGE).
//
// The browser-free suites are measured by scripts/coverage.mjs; this measures
// the other half — the components, which only a real page runs. With
// CF_BROWSER_COVERAGE=<dir>, tests/regression.mjs starts Chromium's precise
// coverage on each page it opens and, when the page's context closes, folds
// that page's counts for the app's inline script into one running total (so a
// 300-test run holds one coverage record in memory, not 300). Each process
// writes its total to <dir> on exit; scripts/browser-coverage.mjs merges the
// shards and maps them back to src/ through a sourcemap of the same bundle.
import { createRequire } from 'module';
import { mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';

const require = createRequire(import.meta.url);
export const COVERAGE_DIR = process.env.CF_BROWSER_COVERAGE || '';
let total = null;
let source = null;

// The app is the inline script carrying CF_VERSION (src/bootstrap-head.js).
const isApp = (e) => typeof e.source === 'string' ? e.source.includes('const CF_VERSION') : false;

export async function startPageCoverage(page) {
  if (!COVERAGE_DIR) return;
  await page.coverage.startJSCoverage({ resetOnNavigation: false, reportAnonymousScripts: false });
}

export async function stopPageCoverage(page) {
  if (!COVERAGE_DIR) return;
  let entries = [];
  try { entries = await page.coverage.stopJSCoverage(); } catch { return; }
  const app = entries.filter(isApp);
  if (!app.length) return;
  const { mergeProcessCovs } = require('@bcoe/v8-coverage');
  if (!source) source = app[0].source;
  const cur = { result: app.filter((e) => e.source === source).map((e) => ({ scriptId: '0', url: 'cf-app', functions: e.functions })) };
  if (!cur.result.length) return;
  total = total ? mergeProcessCovs([total, cur]) : mergeProcessCovs([cur]);
}

export function writeCoverage(tag) {
  if (!COVERAGE_DIR || !total) return;
  mkdirSync(COVERAGE_DIR, { recursive: true });
  writeFileSync(join(COVERAGE_DIR, `browser-${tag}-${process.pid}.json`), JSON.stringify({ source, coverage: total }));
}
