// CashFlow Budget — full UI regression suite.
//
// Usage:  node tests/regression.mjs
// Needs:  Playwright (with a chromium) resolvable from PLAYWRIGHT_LIB, a local
//         install, or the global npm root. Serves the repo's index.html itself.
//         Run `node build.js` first so index.html matches src/.
//
// The tests live in tests/regression/, one file per area, and run in the order
// listed here. The order is part of the contract: a shard takes every n-th
// test counted across the whole run, so moving a file moves tests between
// shards. tests/regression/harness.mjs holds what they share.
import { browser, server, results, pageErrors, ONLY, SHARD, writeCoverage } from './regression/harness.mjs';

const AREAS = [
  'self-test',
  'desktop-light',
  'desktop-dark',
  'mobile',
  'auth',
  'money-migration',
  'field-help',
  'weekend-payroll',
  'holidays',
  'vendored',
  'sync',
  'year-rollover',
  'backup-restore',
  'usability-layout',
  'printed-numbers',
  'service-worker',
  'worth-building',
  'accounts',
  'data-flows',
  'phone-layout',
  'unvisited-features',
  'edge-cases',
  'hosting'
];
// One at a time, in order: each file's tests are top-level awaits.
for (const area of AREAS) await import('./regression/' + area + '.mjs');

await browser.close();
server.close();

// ── Report ──────────────────────────────────────────────────────────────────
let pass = 0, fail = 0;
for (const r of results) {
  console.log((r.ok ? 'PASS ' : 'FAIL ') + r.name + (r.detail ? '  → ' + r.detail : ''));
  r.ok ? pass++ : fail++;
}
console.log(`\n${pass}/${results.length} passed, ${fail} failed` + (ONLY ? ` (filtered on "${ONLY}")` : '') + (SHARD ? ` (shard ${SHARD.k}/${SHARD.n})` : ''));
// Repeat the failures under the count: on a full run the PASS lines scroll the
// interesting ones off the top of a CI log, and "1 failed" on its own says
// nothing about what broke.
if (fail) {
  console.log('\nFailed:');
  for (const r of results.filter((x) => !x.ok)) console.log('  • ' + r.name + (r.detail ? '\n      ' + r.detail : ''));
}
if (pageErrors.length) console.log('total page errors seen: ' + pageErrors.length);
writeCoverage(SHARD ? `${SHARD.k}of${SHARD.n}` : 'all');
process.exit(fail ? 1 : 0);
