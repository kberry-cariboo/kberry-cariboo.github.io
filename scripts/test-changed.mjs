#!/usr/bin/env node
// Runs the tests that cover what you changed, for the edit-and-check loop:
//
//   npm run test:changed            changes since origin/main, committed or not
//   npm run test:changed -- HEAD~3  changes since another base
//   npm run test:changed -- --dry   say what it would run, run nothing
//
// Always: build, then the fast suites. Then the regression tests whose titles
// start with an area the changed files belong to (AREAS below), plus any test
// whose title the diff adds or edits in tests/regression.mjs. A changed file
// that no entry covers — App.tsx, the stylesheet, shared primitives, sync,
// formatting — means "could be anything", and runs the whole browser group.
//
// It narrows; it does not replace the full run. CI runs everything on every
// push, and that is the run that decides.
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const DRY = args.includes('--dry');
const base = args.find((a) => !a.startsWith('--')) || 'origin/main';

// File → the title prefixes (the part before the colon) of the regression
// tests that drive it. Keep the prefixes as they are written in the tests.
export const AREAS = {
  'src/components/plan.tsx': ['plan', 'goals', 'plan goals', 'net worth', 'insights', 'ai insights'],
  'src/components/plan-model.tsx': ['plan', 'goals', 'plan goals', 'net worth'],
  'src/components/plan-goals.tsx': ['goals', 'plan goals'],
  'src/components/plan-debts.tsx': ['plan', 'debts', 'payoff'],
  'src/components/dashboard.tsx': ['dashboard', 'today', 'reports', 'stat tiles', 'monthly summary', 'budget vs actual'],
  'src/components/dashboard-model.tsx': ['dashboard', 'today', 'reports', 'stat tiles', 'monthly summary'],
  'src/components/dashboard-today.tsx': ['dashboard', 'today'],
  'src/components/dashboard-reports.tsx': ['dashboard', 'reports', 'monthly summary', 'budget vs actual'],
  'src/components/monthly-brief.tsx': ['today', 'dashboard'],
  'src/components/budget.tsx': ['budget', 'budget monthly', 'flow', 'ledger', 'calendar', 'envelopes', 'mobile', 'reconcile', 'deposit dates'],
  'src/components/budget-model.tsx': ['budget', 'budget monthly', 'flow', 'ledger', 'calendar', 'mobile', 'reconcile'],
  'src/components/budget-list.tsx': ['budget', 'ledger', 'flow'],
  'src/components/budget-envelopes.tsx': ['envelopes', 'budget vs actual'],
  'src/components/today-line.tsx': ['budget', 'ledger'],
  'src/components/entries.tsx': ['entries', 'entries on a phone', 'search', 'templates', 'transfers', 'undo'],
  'src/components/forms.tsx': ['entry form', 'entries', 'transfers', 'templates'],
  'src/components/entry-form-parts.tsx': ['entry form', 'entries'],
  'src/components/csv-import.tsx': ['import', 'csv import'],
  'src/components/settings.tsx': ['settings', 'preferences', 'accounts', 'household', 'backup', 'backups', 'danger zone', 'activity', 'notices', 'holidays', 'payroll'],
  'src/components/settings-model.tsx': ['settings', 'preferences', 'accounts', 'household', 'backup', 'activity'],
  'src/components/settings-money.tsx': ['settings', 'accounts', 'holidays', 'years'],
  'src/components/settings-display.tsx': ['settings', 'preferences', 'notifications'],
  'src/components/settings-sharing.tsx': ['settings', 'household', 'backup', 'backups', 'activity', 'templates'],
  'src/components/settings-advanced.tsx': ['settings', 'danger zone'],
  'src/components/holiday-settings.tsx': ['holidays', 'settings'],
  'src/components/alerts-panel.tsx': ['alerts', 'notices'],
  'src/components/server-backups.tsx': ['backups'],
  'src/lib/server-backups.ts': ['backups'],
  'src/lib/ai-entry.ts': ['entries', 'entry form'],
  'src/components/forecast-plan.tsx': ['forecast', 'what-if', 'budget forecast', 'flow', 'carry-through'],
  'src/components/help.tsx': ['help', 'help tips'],
  'src/components/command-palette.tsx': ['search', 'keyboard', 'sidebar'],
  'src/components/year-rollover.tsx': ['year rollover', 'years', 'year copy'],
  'src/components/quarantine-panel.tsx': ['invariant', 'backup'],
  'src/lib/goals.ts': ['goals', 'plan goals'],
  'src/components/tax.tsx': ['tax'],
  'src/lib/tax.ts': ['tax'],
  'src/components/ask.tsx': ['ask'],
  'src/lib/ask.ts': ['ask'],
  'src/components/shared.tsx': ['shared'],
  'src/lib/split.ts': ['shared'],
  'src/components/receipt-inbox.tsx': ['receipts'],
  'src/lib/receipt-inbox.ts': ['receipts'],
  'src/lib/date-field.ts': ['dates'],
  'src/components/date-field.tsx': ['dates', 'entries', 'goals', 'shared', 'receipts'],
  'src/components/keypad.tsx': ['keypad'],
  'src/lib/curve-compare.ts': ['curve'],
  'src/vendor/mini-recharts.js': ['curve', 'dashboard', 'reports'],
  'src/lib/ics.ts': ['settings', 'calendar'],
  'src/lib/calendar-feed.ts': ['calendar'],
  'src/app/use-calendar-feed.ts': ['calendar'],
  'src/lib/ofx.ts': ['import'],
  'src/lib/subscriptions.ts': ['reports'],
  'src/lib/entry-history.ts': ['activity'],
  'src/lib/networth.ts': ['net worth'],
  'src/lib/envelopes.ts': ['envelopes'],
  'src/lib/sinking.ts': ['envelopes', 'plan'],
  'src/lib/holidays.ts': ['holidays', 'payroll'],
  'src/lib/receipt-store.ts': ['receipts'],
  'src/lib/ai.ts': ['insights', 'ai insights'],
  'src/lib/year-copy.ts': ['year copy', 'years', 'year rollover'],
  'src/lib/anomaly.ts': ['alerts'],
  'src/lib/drift.ts': ['alerts', 'reports'],
  'src/lib/cat-detail.ts': ['dashboard', 'envelopes'],
  'src/lib/whats-new.ts': ['help'],
  'src/lib/help-shots.ts': ['help'],
  'src/app/use-low-balance.ts': ['alerts', 'today'],
  'src/app/use-notifications.ts': ['alerts'],
  'src/app/use-backup-nudge.ts': ['backup nudge', 'backup'],
  'src/app/use-goal-rollovers.ts': ['goals', 'plan goals'],
  'src/app/use-global-search.ts': ['search'],
  'src/app/use-keyboard-shortcuts.ts': ['keyboard'],
  'src/app/use-undo-stack.ts': ['undo', 'entries'],
};
// Changes that cannot reach the browser suites at all.
const INERT = [/^tests\/(?!regression\.mjs$)/, /\.md$/, /^supabase\//, /^scripts\/test(-changed)?\.mjs$/, /^\.github\//, /^design\//, /^README/];

const sh = (cmd, a) => spawnSync(cmd, a, { cwd: ROOT, encoding: 'utf8' });
const mergeBase = sh('git', ['merge-base', base, 'HEAD']).stdout.trim() || base;
const files = new Set([
  ...sh('git', ['diff', '--name-only', mergeBase]).stdout.split('\n'),
  ...sh('git', ['ls-files', '--others', '--exclude-standard']).stdout.split('\n'),
].filter(Boolean).filter((f) => f !== 'index.html' && f !== 'sw.js'));

const areas = new Set();
const titles = new Set();
const unmapped = [];
for (const f of files) {
  if (AREAS[f]) { AREAS[f].forEach((a) => areas.add(a)); continue; }
  if (f === 'tests/regression.mjs' || /^tests\/regression\/[^/]+\.mjs$/.test(f)) {
    const diff = sh('git', ['diff', '-U0', mergeBase, '--', f]).stdout;
    for (const m of diff.matchAll(/^\+.*\btest\((['"`])((?:\\.|(?!\1).)+)\1/gm)) titles.add(m[2].replace(/\\'/g, "'").replace(/\$\{[^}]*\}/g, ''));
    continue;
  }
  if (INERT.some((re) => re.test(f))) continue;
  unmapped.push(f);
}

console.log(`changed since ${base}: ${files.size} file(s)`);
const run = (label, cmd, a, env = {}) => {
  console.log(`\n▸ ${label}`);
  if (DRY) return true;
  const r = spawnSync(cmd, a, { cwd: ROOT, stdio: 'inherit', env: { ...process.env, ...env } });
  return r.status === 0;
};

let ok = run('build', process.execPath, ['build.js']) && run('fast suites', process.execPath, ['scripts/test.mjs', 'fast']);
if (ok) {
  if (unmapped.length) {
    console.log(`\nNot tied to one area, so everything runs: ${unmapped.join(', ')}`);
    ok = run('all browser suites', process.execPath, ['scripts/test.mjs', 'browser']);
  } else if (areas.size || titles.size) {
    // Prefixes are matched as "area:" so 'plan' doesn't also pick 'plan goals'
    // twice over or 'budget' everything starting with "budget …".
    const filter = [...[...areas].map((a) => a + ':'), ...titles].join('|');
    console.log(`\nAreas: ${[...areas].join(', ') || '—'}${titles.size ? `\nEdited tests: ${titles.size}` : ''}`);
    ok = run('regression, those areas', process.execPath, ['tests/regression.mjs', filter]);
    if (ok && areas.has('settings')) ok = run('settings sweep', process.execPath, ['tests/settings-sweep.mjs']);
  } else {
    console.log('\nNothing that reaches the browser suites changed.');
  }
}
console.log(ok ? '\ntest:changed — passed' : '\ntest:changed — FAILED');
process.exit(ok ? 0 : 1);
