// TypeScript strict mode, a file at a time (review §5.3, full audit §2.1).
//
// tsconfig.json has `strict` on except for strictNullChecks and noImplicitAny,
// which together report ~2,900 errors across the app. Turning them on in one
// go is not a change anyone can review, so this holds a ratchet instead: it
// type-checks with both on, counts errors per file, and fails if any file has
// more than tests/strict-baseline.json allows. A file that is not in the
// baseline — every new file — must have none. `--update` lowers the baseline
// to today's counts (it never raises one), so fixing a file locks it in.
//
//   node tests/strict-ratchet.mjs           # check
//   node tests/strict-ratchet.mjs --update  # record improvements
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = join(ROOT, 'tests', 'strict-baseline.json');
let out = '';
try {
  out = execFileSync(process.execPath, [join(ROOT, 'node_modules/typescript7/bin/tsc'), '-p', ROOT, '--strictNullChecks', '--noImplicitAny'],
    { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 << 20 });
} catch (e) {
  out = String(e.stdout || '') + String(e.stderr || '');
}
const counts = {};
for (const line of out.split('\n')) {
  const m = /^([^\s(]+)\(\d+,\d+\): error TS\d+/.exec(line);
  if (m) counts[m[1]] = (counts[m[1]] || 0) + 1;
}
const total = Object.values(counts).reduce((a, b) => a + b, 0);
let base = {};
try { base = JSON.parse(readFileSync(BASE, 'utf8')); } catch (e) { /* first run */ }

if (process.argv.includes('--update')) {
  const next = {};
  const files = new Set([...Object.keys(base), ...Object.keys(counts)]);
  for (const f of [...files].sort()) {
    const now = counts[f] || 0;
    const was = base[f];
    const keep = was === undefined ? now : Math.min(was, now);
    if (keep > 0) next[f] = keep;
  }
  writeFileSync(BASE, JSON.stringify(next, null, 2) + '\n');
  const strictFiles = Object.keys(next).length;
  console.log(`strict-ratchet: baseline written — ${total} errors in ${strictFiles} files still to fix`);
  process.exit(0);
}

const worse = [];
for (const [f, n] of Object.entries(counts)) {
  const allowed = base[f] || 0;
  if (n > allowed) worse.push(`${f}: ${n} (allowed ${allowed})`);
}
const better = Object.entries(base).filter(([f, n]) => (counts[f] || 0) < n).map(([f, n]) => `${f}: ${counts[f] || 0} (was ${n})`);
if (worse.length) {
  console.log('FAIL strict-ratchet: these files have more strict-mode errors than allowed:\n  ' + worse.join('\n  '));
  console.log('Fix them (`node node_modules/typescript7/bin/tsc -p . --strictNullChecks --noImplicitAny`), or for a file that is new, write it strict from the start.');
  process.exit(1);
}
const allowedTotal = Object.values(base).reduce((a, b) => a + b, 0);
console.log(`PASS strict-ratchet: ${total} strict-mode errors (allowed ${allowedTotal}), none in a file that was clean`
  + (better.length ? `\n  improved — run with --update to lock in: ${better.join(', ')}` : ''));
