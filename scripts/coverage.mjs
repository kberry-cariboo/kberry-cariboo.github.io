// Coverage of src/ by the browser-free suites, with a floor that only rises.
//
//   node scripts/coverage.mjs            report, and fail under the floor
//   node scripts/coverage.mjs --update   also raise the floor to today's figures
//
// The suites load source through tests/load-src.mjs, which bundles it with
// esbuild; CF_COVERAGE makes it write each bundle to disk with a sourcemap so
// c8 can map V8's coverage back to src/*.ts. An HTML report is written to
// .coverage/report/index.html.
//
// What is gated, and why not lines: a bundle's module scope runs on load, and
// V8 counts the lines of a function that was defined but never called as run
// when the function is small enough to be compiled lazily as one range — so
// line figures for bundled code read high. Functions and branches are honest
// (a function is called or it is not; a branch is taken or it is not), so
// those are the gate. Lines are reported for interest.
//
// The floor only moves when someone runs --update and commits it. It is per
// area: src/lib is the logic that touches money and dates
// and is held to its own figure; src overall includes the components, which
// the browser suites cover and these do not.
import { spawnSync } from 'child_process';
import { readFileSync, writeFileSync, rmSync, existsSync, readdirSync } from 'fs';
import { dirname, join, relative } from 'path';
import { fileURLToPath } from 'url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, '.coverage');
const FLOOR_FILE = join(ROOT, 'tests', 'coverage-floor.json');
const update = process.argv.includes('--update');

rmSync(OUT, { recursive: true, force: true });
const c8 = join(ROOT, 'node_modules', 'c8', 'bin', 'c8.js');
const r = spawnSync(process.execPath, [c8,
  '--temp-directory', join(OUT, 'v8'), '--report-dir', join(OUT, 'report'),
  '--reporter=json-summary', '--reporter=json', '--reporter=html',
  process.execPath, join(ROOT, 'scripts', 'test.mjs'), 'fast',
], { cwd: ROOT, stdio: 'inherit', env: { ...process.env, CF_COVERAGE: '1' } });
if (r.status !== 0) {
  console.error('\nThe fast suites failed under coverage; fix them first.');
  process.exit(r.status || 1);
}

const summary = JSON.parse(readFileSync(join(OUT, 'report', 'coverage-summary.json'), 'utf8'));
const files = Object.entries(summary)
  .filter(([f]) => f !== 'total')
  .map(([f, s]) => [relative(ROOT, f).split('\\').join('/'), s])
  .filter(([f]) => f.startsWith('src/'));

const sum = (rows) => {
  const t = { lines: [0, 0], functions: [0, 0], branches: [0, 0] };
  for (const [, s] of rows) for (const k of Object.keys(t)) { t[k][0] += s[k].covered; t[k][1] += s[k].total; }
  const pct = (k) => (t[k][1] ? Math.floor((t[k][0] / t[k][1]) * 1000) / 10 : 100);
  return { lines: pct('lines'), functions: pct('functions'), branches: pct('branches') };
};
const areas = {
  'src/lib': sum(files.filter(([f]) => f.startsWith('src/lib/'))),
  src: sum(files),
};

const pad = (s, n) => String(s).padEnd(n);
console.log('\nCoverage by the browser-free suites (functions and branches are gated):\n');
console.log(pad('file', 34) + pad('functions', 12) + pad('branches', 12) + 'lines');
for (const [f, s] of files.sort(([a], [b]) => a.localeCompare(b))) {
  console.log(pad(f, 34) + pad(s.functions.pct + '%', 12) + pad(s.branches.pct + '%', 12) + s.lines.pct + '%');
}
// Files no browser-free suite loads at all. They are not in the figures
// above (there is nothing to measure), so they are named here instead: each
// is either covered by the browser suites only, or a candidate for a test.
const walk = (d) => readdirSync(join(ROOT, d), { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? walk(d + '/' + e.name) : /\.tsx?$/.test(e.name) && !e.name.endsWith('.d.ts') ? [d + '/' + e.name] : []);
const loaded = new Set(files.map(([f]) => f));
const unloaded = walk('src').filter((f) => !loaded.has(f)).sort();
console.log(`\nNot loaded by any browser-free suite (${unloaded.length}): browser suites only.`);
console.log('  ' + unloaded.join('\n  '));
console.log('');
for (const [a, s] of Object.entries(areas)) console.log(pad(a, 34) + pad(s.functions + '%', 12) + pad(s.branches + '%', 12) + s.lines + '%');

const floor = existsSync(FLOOR_FILE) ? JSON.parse(readFileSync(FLOOR_FILE, 'utf8')) : {};
// V8 versions count a few ranges differently (CI runs a newer Node than some
// machines), so the gate allows one percentage point of play: it is there to
// catch a real drop, not a rounding difference between engines.
const TOLERANCE = 1;
const short = [];
for (const [a, s] of Object.entries(areas)) {
  for (const k of ['functions', 'branches']) {
    const min = floor[a]?.[k] ?? 0;
    if (s[k] < min - TOLERANCE) short.push(`${a} ${k}: ${s[k]}% is under the floor of ${min}%`);
  }
}
if (update) {
  const next = {};
  for (const [a, s] of Object.entries(areas)) {
    next[a] = {};
    // Set to what was measured, not the higher of the two: a suite that
    // starts loading a new file brings that file's untaken branches into the
    // total, so a percentage can dip while coverage grew. --update is the
    // deliberate step that accepts that; CI never runs it.
    for (const k of ['functions', 'branches']) next[a][k] = s[k];
  }
  writeFileSync(FLOOR_FILE, JSON.stringify(next, null, 2) + '\n');
  console.log('\nFloor set to today\'s figures in tests/coverage-floor.json.');
}
console.log('\nHTML report: .coverage/report/index.html');
if (short.length && !update) {
  console.error('\nBelow the coverage floor:\n  ' + short.join('\n  ') + '\nAdd tests for what changed, or (if code was deleted) re-run with --update.');
  process.exit(1);
}
