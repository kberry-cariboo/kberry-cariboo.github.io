#!/usr/bin/env node
// Runs a group of test suites and exits non-zero if any
// failed — so "is everything green" is one command and one exit code rather
// than a list in the README to copy from. The groups mirror what
// .github/workflows/build.yml runs.
//
//   node scripts/test.mjs fast      browser-free, no database (seconds)
//   node scripts/test.mjs browser   the Playwright suites, side by side (~7 min
//                                   on 4 cores; --jobs=N to change, --jobs=1
//                                   for the old one-at-a-time run)
//   node scripts/test.mjs sql       needs CF_TEST_PG=1 and PG* pointing at a
//                                   throwaway Postgres with schema.sql loaded
//   node scripts/test.mjs all       all three
//
// The browser suites run in parallel: each is its own process with its own
// ports, and the regression suite is split into shards (CF_SHARD=k/n) so its
// fifteen minutes spread across the pool. The fast and sql groups stay one at
// a time — the first takes seconds, and the second shares one database.
//
// Each suite's own output is kept to its last lines unless it fails, when it
// is printed whole — a green run is a summary, a red one is the evidence.
import { spawn } from 'child_process';
import { availableParallelism } from 'os';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const node = (file, ...flags) => ({ name: file, cmd: process.execPath, args: [...flags, join('tests', file)] });
const shard = (file, k, n) => ({ ...node(file), name: `${file} ${k}/${n}`, env: { CF_SHARD: `${k}/${n}` } });

const jobsArg = process.argv.find((a) => a.startsWith('--jobs='));
const JOBS = Math.max(1, jobsArg ? +jobsArg.slice(7) : Math.min(4, availableParallelism()));
const SHARDS = JOBS > 1 ? JOBS : 1;
const psql = (file) => ({ name: file, cmd: 'psql', args: ['-v', 'ON_ERROR_STOP=1', '-q', '-f', file] });

const GROUPS = {
  fast: [
    node('payload-fields.mjs'), node('payload-migration.mjs'), node('year-copy.mjs'), node('dates.mjs'),
    node('theme-tokens.mjs'), node('breakpoints.mjs'), node('contrast.mjs'), node('motion.mjs'),
    node('networth.mjs'), node('cat-detail.mjs'), node('sinking.mjs'), node('anomaly.mjs'),
    node('drift.mjs'), node('help-ia.mjs'), node('help-shots.mjs'), node('csv-import.mjs'), node('invariants.mjs'), node('budget-actions.mjs'), node('format.mjs'), node('command-palette.mjs'), node('entry-form.mjs'), node('money-tools.mjs'), node('subscriptions.mjs'), node('ics.mjs'), node('ofx.mjs'), node('entry-history.mjs'), node('goals.mjs'), node('tax.mjs'), node('ask.mjs'), node('split.mjs'), node('receipt-inbox.mjs'), node('date-field.mjs'), node('flow-helpers.mjs'), node('push.mjs'), node('backups-quarantine.mjs'), node('afford.mjs'), node('sw-push.mjs'), node('chart-a11y.mjs'), node('functions-bundle.mjs'), node('validate.mjs'), node('field-limits.mjs'),
    node('ai-proxy.mjs', '--experimental-strip-types'), node('ics-feed.mjs', '--experimental-strip-types'), node('send-notifications.mjs', '--experimental-strip-types'), node('vendor-hashes.mjs'), node('layering.mjs'), node('inline-styles.mjs'), node('sync-merge.mjs'), node('strict-ratchet.mjs'), node('properties.mjs'), node('sync-backup-ai.mjs'),
  ],
  sql: [
    psql('supabase/schema-test.sql'), psql('tests/rls-coverage.sql'), psql('tests/notification-schedule.sql'), psql('tests/viewer-role.sql'), psql('tests/invite-flow.sql'),
    psql('tests/member-prefs.sql'), psql('tests/receipts.sql'), psql('tests/ai-quota.sql'), psql('tests/member-lifecycle.sql'), psql('tests/field-versions.sql'), psql('tests/calendar-feed.sql'), psql('tests/payload-validation.sql'), psql('tests/server-backups.sql'),
    node('payload-roundtrip.mjs'), node('sync-sql.mjs'),
  ],
  // Longest first, so the pool doesn't finish on a fifteen-minute straggler.
  browser: [
    ...(SHARDS > 1 ? Array.from({ length: SHARDS }, (_, i) => shard('regression.mjs', i + 1, SHARDS)) : [node('regression.mjs')]),
    node('layout-sweep.mjs'), node('settings-sweep.mjs'), node('cloud-sync.mjs'), node('focus-ring.mjs'),
  ],
};
GROUPS.all = [...GROUPS.fast, ...GROUPS.sql, ...GROUPS.browser];

const group = process.argv.slice(2).find((a) => !a.startsWith('--')) || 'fast';
if (!GROUPS[group]) {
  console.error(`unknown group "${group}" — one of: ${Object.keys(GROUPS).join(', ')}`);
  process.exit(2);
}
if ((group === 'sql' || group === 'all') && !process.env.CF_TEST_PG) {
  // The SQL suites skip themselves without it, and a skip reads as a pass.
  console.error('the sql group needs CF_TEST_PG=1 and PG* set; see README "Making a change"');
  process.exit(2);
}

const failed = [];
const t0 = Date.now();
const run = (s) => new Promise((resolve) => {
  const t = Date.now();
  const child = spawn(s.cmd, s.args, { cwd: ROOT, env: { ...process.env, ...(s.env || {}) } });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  child.on('error', (e) => { out += String(e); });
  child.on('close', (code) => {
    out = out.trim();
    const ok = code === 0;
    const secs = ((Date.now() - t) / 1000).toFixed(0).padStart(4);
    console.log(`${ok ? 'PASS' : 'FAIL'} ${secs}s  ${s.name}  ${ok ? out.split('\n').filter(Boolean).pop() || '' : ''}`.trimEnd());
    if (!ok) {
      failed.push(s.name);
      console.log(out.split('\n').map((l) => '       ' + l).join('\n'));
    }
    resolve();
  });
});
const pool = group === 'browser' ? JOBS : 1;
const queue = [...GROUPS[group]];
await Promise.all(Array.from({ length: Math.min(pool, queue.length) }, async () => {
  while (queue.length) await run(queue.shift());
}));
const mins = ((Date.now() - t0) / 60000).toFixed(1);
console.log(`\n${group}: ${GROUPS[group].length - failed.length}/${GROUPS[group].length} suites passed in ${mins} min`
  + (failed.length ? ` — failed: ${failed.join(', ')}` : ''));
process.exit(failed.length ? 1 : 0);
