// Coverage of src/ by the browser suites, and by both kinds of suite together.
//
//   node scripts/browser-coverage.mjs           run the regression suite under coverage, then report
//   node scripts/browser-coverage.mjs --report  report on the last run's files without running again
//   node scripts/browser-coverage.mjs --jobs=4  shard the run (default: up to 4 processes)
//
// Needs Chromium (CHROMIUM_PATH, as for the browser suites) and a build that
// matches src/ (`node build.js`). It reads the coverage that
// tests/regression.mjs writes under CF_BROWSER_COVERAGE (see
// tests/browser-coverage.mjs), re-bundles the app with a sourcemap — the same
// esbuild options as build.js, so the code is byte for byte what the page ran
// — and maps the counts back to the TypeScript.
//
// Writes .coverage/browser/report (HTML, and coverage-summary.json). If
// scripts/coverage.mjs has run first, its .coverage/report/coverage-final.json
// is merged in too, for one figure per file across both kinds of suite in
// .coverage/combined/report.
//
// It is a report, not a gate: the browser run is the slow one, and CI runs it
// weekly (.github/workflows/coverage.yml) rather than on every push.
import { spawnSync } from 'child_process';
import { createRequire } from 'module';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'fs';
import { availableParallelism } from 'os';
import { dirname, join, relative } from 'path';
import { fileURLToPath } from 'url';

const require = createRequire(import.meta.url);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, '.coverage', 'browser');
const RAW = join(OUT, 'raw');
const args = process.argv.slice(2);
const reportOnly = args.includes('--report');
const jobsArg = args.find((a) => a.startsWith('--jobs='));
const JOBS = Math.max(1, jobsArg ? +jobsArg.slice(7) : Math.min(4, availableParallelism()));

// ── 1. Run ──────────────────────────────────────────────────────────────────
if (!reportOnly) {
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(RAW, { recursive: true });
  const env = { ...process.env, CF_BROWSER_COVERAGE: RAW };
  const runs = Array.from({ length: JOBS }, (_, i) => new Promise((resolve) => {
    const { spawn } = require('child_process');
    const p = spawn(process.execPath, [join(ROOT, 'tests', 'regression.mjs')], {
      cwd: ROOT, env: JOBS > 1 ? { ...env, CF_SHARD: `${i + 1}/${JOBS}` } : env, stdio: ['ignore', 'pipe', 'inherit'],
    });
    let tail = '';
    p.stdout.on('data', (d) => { tail = (tail + d).slice(-4000); });
    p.on('close', (code) => {
      const line = tail.split('\n').find((l) => / passed, \d+ failed/.test(l)) || `exited ${code}`;
      console.log(`regression ${JOBS > 1 ? `${i + 1}/${JOBS}` : ''}: ${line.trim()}`);
      resolve(code);
    });
  }));
  const codes = await Promise.all(runs);
  // Coverage of a failing run is still coverage; say so and carry on.
  if (codes.some((c) => c)) console.log('Some tests failed; the figures below include what ran before they did.');
}

// ── 2. Merge the shards ─────────────────────────────────────────────────────
const files = existsSync(RAW) ? readdirSync(RAW).filter((f) => f.endsWith('.json')) : [];
if (!files.length) {
  console.error('No browser coverage found in .coverage/browser/raw. Run without --report first.');
  process.exit(1);
}
const { mergeProcessCovs } = require('@bcoe/v8-coverage');
let source = null;
const covs = [];
for (const f of files) {
  const d = JSON.parse(readFileSync(join(RAW, f), 'utf8'));
  if (source && d.source !== source) {
    console.error(`${f} was taken against a different build; re-run without --report.`);
    process.exit(1);
  }
  source = d.source;
  covs.push(d.coverage);
}
const merged = mergeProcessCovs(covs).result[0];

// ── 3. Map back to src/ ─────────────────────────────────────────────────────
const esbuild = require('esbuild');
const { JSX_OPTIONS } = require('../build.js');
const OUTFILE = join(ROOT, 'cf-app.js');
const built = esbuild.buildSync({
  ...JSX_OPTIONS,
  entryPoints: [join(ROOT, 'src/main.ts')],
  bundle: true, format: 'iife', target: 'es2020', charset: 'utf8', legalComments: 'none',
  write: false, logLevel: 'silent', sourcemap: 'external', outfile: OUTFILE,
});
const js = built.outputFiles.find((o) => o.path.endsWith('.js')).text;
const map = JSON.parse(built.outputFiles.find((o) => o.path.endsWith('.map')).text);
const at = source.indexOf(js);
if (at < 0) {
  console.error('The page that was measured is not this source: run `node build.js`, then this again.');
  process.exit(1);
}
// The inline script is bootstrap-head + bundle + bootstrap-tail; keep the
// bundle's part of each range, shifted to start at 0.
const end = at + js.length;
const functions = merged.functions
  .map((fn) => ({
    ...fn,
    ranges: fn.ranges
      .filter((r) => r.endOffset > at && r.startOffset < end)
      .map((r) => ({ ...r, startOffset: Math.max(r.startOffset, at) - at, endOffset: Math.min(r.endOffset, end) - at })),
  }))
  .filter((fn) => fn.ranges.length);

const v8toIstanbul = require('v8-to-istanbul');
const conv = v8toIstanbul(OUTFILE, 0, { source: js, sourceMap: { sourcemap: map } });
await conv.load();
conv.applyCoverage(functions);
const libCoverage = require('istanbul-lib-coverage');
const browserMap = libCoverage.createCoverageMap({});
const raw = conv.toIstanbul();
for (const [file, data] of Object.entries(raw)) {
  const rel = relative(ROOT, file).split('\\').join('/');
  if (rel.startsWith('src/') && !rel.startsWith('src/vendor/')) browserMap.addFileCoverage(data);
}

// ── 4. Report ───────────────────────────────────────────────────────────────
const libReport = require('istanbul-lib-report');
const reports = require('istanbul-reports');
const writeReport = (coverageMap, dir) => {
  const context = libReport.createContext({ dir, coverageMap, defaultSummarizer: 'nested' });
  reports.create('html').execute(context);
  reports.create('json-summary').execute(context);
};
const pct = (c) => (c.total ? Math.floor((c.covered / c.total) * 1000) / 10 : 100);
const areaOf = (f) => (f.startsWith('src/components/') ? 'src/components' : f.startsWith('src/lib/') ? 'src/lib' : f.startsWith('src/app/') ? 'src/app' : 'src (other)');
function summarise(coverageMap, title) {
  const rows = coverageMap.files().map((f) => [relative(ROOT, f).split('\\').join('/'), coverageMap.fileCoverageFor(f).toSummary()]);
  const areas = {};
  for (const [f, s] of rows) {
    const a = (areas[areaOf(f)] = areas[areaOf(f)] || libCoverage.createCoverageSummary());
    a.merge(s);
  }
  const all = libCoverage.createCoverageSummary();
  rows.forEach(([, s]) => all.merge(s));
  const pad = (s, n) => String(s).padEnd(n);
  console.log(`\n${title}\n`);
  console.log(pad('', 20) + pad('functions', 12) + pad('branches', 12) + 'lines');
  for (const [a, s] of Object.entries(areas).sort(([x], [y]) => x.localeCompare(y))) {
    console.log(pad(a, 20) + pad(pct(s.functions) + '%', 12) + pad(pct(s.branches) + '%', 12) + pct(s.lines) + '%');
  }
  console.log(pad('src', 20) + pad(pct(all.functions) + '%', 12) + pad(pct(all.branches) + '%', 12) + pct(all.lines) + '%');
  return rows;
}

writeReport(browserMap, join(OUT, 'report'));
const rows = summarise(browserMap, 'Coverage by the browser regression suite:');
const least = rows.filter(([f]) => f.startsWith('src/components/'))
  .sort(([, a], [, b]) => pct(a.functions) - pct(b.functions)).slice(0, 8);
console.log('\nComponents the browser suite reaches least (functions):');
for (const [f, s] of least) console.log(`  ${f.padEnd(40)} ${pct(s.functions)}%`);
console.log('\nHTML report: .coverage/browser/report/index.html');

const nodeFinal = join(ROOT, '.coverage', 'report', 'coverage-final.json');
if (existsSync(nodeFinal)) {
  const combined = libCoverage.createCoverageMap({});
  combined.merge(browserMap);
  const nodeMap = libCoverage.createCoverageMap(JSON.parse(readFileSync(nodeFinal, 'utf8')));
  for (const f of nodeMap.files()) {
    const rel = relative(ROOT, f).split('\\').join('/');
    if (rel.startsWith('src/') && !rel.startsWith('src/vendor/')) combined.addFileCoverage(nodeMap.fileCoverageFor(f));
  }
  writeReport(combined, join(ROOT, '.coverage', 'combined', 'report'));
  summarise(combined, 'Coverage by both kinds of suite together:');
  console.log('\nHTML report: .coverage/combined/report/index.html');
} else {
  console.log('\n(Run `node scripts/coverage.mjs` first to see both kinds of suite together.)');
}
