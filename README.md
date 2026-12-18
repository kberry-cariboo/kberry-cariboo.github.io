# CashFlow Budget

Personal cash flow and budget tracker, deployed as a single static `index.html` on GitHub Pages — no server, no external runtime dependencies.

## Source layout

`index.html` at the repo root is a **generated file** — don't hand-edit it. The actual source lives in:

```
index.template.html       HTML shell (head, manifest links, boot spinner) with
                           __REACT_BUNDLE__ / __MINI_RECHARTS__ / __APP_CODE__
                           placeholders
src/main.ts                The entry point: imports every module, in order
src/types.ts               The data model: entries, occurrences, overrides,
                            goals, the household payload and member prefs
src/globals.d.ts           Types for the page globals (React, ReactDOM,
                            Recharts, CF_VERSION, window.supabase)
src/vendor/                Minified React + ReactDOM bundle, a small hand-rolled
                            chart library (not the real Recharts package), and
                            the official @supabase/supabase-js UMD bundle
src/bootstrap-head.js      Service worker registration + error boundary setup
src/bootstrap-tail.js      Closes the bootstrap wrapper
src/sw.js                   Service worker source — caching + Web Push handlers
src/lib/                    Shared constants, formatting/date helpers, hooks,
                            Supabase config, notification/push helpers, the
                            household auth/sync hooks, `toast.ts` (the one way
                            any module raises a toast), and `ai.ts` — the single
                            call path every AI feature goes through. Nothing in
                            lib/ imports components/ or app/ (tests/layering.mjs)
src/components/            UI components, grouped by area (forms, register,
                            budget, plan/dashboard, settings, auth, etc.).
                            `help.tsx` is the user documentation — the app's
                            explanatory copy lives there, as data, rather
                            than inline beside the controls it describes
src/app/                    App's hooks, one concern each: routing, the idle
                            lock, flows, budget actions, notices, notifications,
                            keyboard shortcuts, undo, search, and so on
src/App.tsx                  The root App component, which composes those hooks
                            and renders, + the createRoot call
```

`build.js` produces **two** files at the repo root: `index.html` and `sw.js`.
The service worker can't be inlined — a worker has to be fetched from a real
same-origin URL — so it's built separately. Its cache name is
`cf-<CF_VERSION>-<hash>`, where the hash is of the built `index.html`: that's
what makes `sw.js` differ between builds, which is in turn the only signal a
browser has that there's an update to install. Deriving it from content means
you can't ship a change that installed apps never pick up. Both files are
generated; don't hand-edit either.

The worker serves navigations **cache-first with background revalidation**: a
launch paints the cached shell immediately and the network request goes out
behind it. Before, navigations were network-first with `cache: 'no-store'`,
which made the cache an offline fallback and nothing else — every launch
re-downloaded the whole app (387 KB gzipped then, about 510 KB now), not just the first.

That makes the background request the thing that delivers an update, so it
reports what it found: when the revalidated page carries a different
`CF_VERSION`, the worker caches it and then posts `{type:'CF_BUILD', version}`
to every open window, and `src/bootstrap-head.js` reloads onto it. The
comparison is what makes it loop-proof — it reloads only when the build on the
wire differs from the build in the document, so the reloaded page has nothing
left to react to.

**Deliberately not routed through `activate`/`controllerchange`.** A new worker
can install and then sit in `waiting` while the outgoing one finishes its
requests, and then `activate`, `clients.claim()` and `controllerchange` never
fire at all — observed intermittently, and the reason an earlier version of
this was flaky. The announcement comes from the *outgoing* worker, so it works
whatever the incoming one does. The `controllerchange` handler stays as a
second route.

Two related traps this depends on avoiding, both of which have bitten:

- The worker reads and writes through `caches.open(CACHE)`, never the global
  `caches.match()`. The global form searches *every* cache in the origin, so a
  new worker can serve a stale entry from a cache it has already deleted — an
  outgoing worker's revalidation can land its `put` after the sweep and quietly
  recreate the old cache.
- `install` precaches with `cache: 'reload'`. A plain `cache.add()` is an
  ordinary fetch and can be answered from the HTTP cache with the build being
  replaced, so the new worker would precache the old page. GitHub Pages sends
  `max-age=600` on HTML, which makes that a ten-minute window on every release.

`tests/regression.mjs` asserts both halves: that a repeat launch pulls zero
bytes, and that a simulated deploy reaches a client that already has one cached.

The built page carries a **Content-Security-Policy** `<meta>`, written by
`build.js`. It pins the four inline scripts by SHA-256 (no `unsafe-inline` or
`unsafe-eval` for scripts) and limits connections to this origin, the Supabase
project in `supabase-config.js`, Anthropic and the holiday feed. A new
external host has to be added there, and the regression suite's `csp:` test
fails on any violation on the main screens.

The app is **TypeScript** under `src/`: ES modules, components in `.tsx`, entered at `src/main.ts`. `build.js` bundles them with esbuild (pinned in `package.json` and `package-lock.json`) into a single inline script in `index.html`, between `src/bootstrap-head.js` and `src/bootstrap-tail.js`. The page is still one self-contained file with no runtime dependencies. esbuild only strips the types; `npm run typecheck` (tsc, also in CI) is what checks them. Two TypeScripts are installed on purpose: the typecheck runs TypeScript 7 (the native compiler, installed under the alias `typescript7`), while `typescript` stays on 6.0 because typescript-eslint parses with TypeScript's JavaScript API, which 7 doesn't have yet and typescript-eslint doesn't support past 6.0. When typescript-eslint supports 7, drop the alias, move `typescript` to 7 and point the typecheck script back at plain `tsc`. Imports keep `.js` specifiers, which both resolve to the `.ts` file.

Each file imports what it uses from the others. They used to be fragments of one shared scope, joined in a fixed order, and a cross-file reference was invisible until the concatenated whole ran. React, ReactDOM and Recharts stay as the vendored globals from `src/vendor/` (typed in `src/globals.d.ts`), and JSX compiles to `React.createElement` against that React global; there is no automatic JSX runtime to import.

`src/types.ts` is the data model: money is `Cents` (integer), an `Entry` is a scheduled item, a `FlowEvent` one occurrence of it and a `FlowRow` that occurrence with its running balance. `HouseholdData` is every synced field. `HOUSEHOLD_FIELDS` is checked against it at compile time, so a field declared in one and not the other fails the typecheck rather than quietly never syncing. Every component has a `Props` interface. The compiler runs with `strict` off for now; full strict mode is the next increment (see `FULL-APP-AUDIT.md` §2.1).

### Styling

All styling is in `src/styles.css`, on the tokens it declares at the top (`--space-*`, `--fs-*`, the colour tokens, mirrored for dark mode in `src/lib/app-data.ts`). It is split into cascade layers — `app`, `overrides`, `responsive`, `late`, `utilities`, `layout`, `print` — so a later layer wins whatever its specificity, and there is no `!important`. Single-value helpers (`.mb-12`, `.shrink-0`, `.c-textLt`, …) live in `@layer utilities`; anything that combines several values gets a component class. A `style` prop is for values that depend on data (a bar's width, a category's colour); `tests/inline-styles.mjs` fails on one made only of literals. `tests/visual-diff.mjs styles` / `compare-styles` proves a CSS refactor changes no computed value on any of 150 screens.

## Making a change

The short version, from `package.json`:

```bash
npm run build          # index.html + sw.js from src/
npm run typecheck      # tsc over src/, as CI runs it
npm run lint           # ESLint (typescript-eslint), as CI runs it
npm test               # every browser-free suite (seconds)
npm run test:browser   # the Playwright suites, in parallel (~6 min on 4 cores)
npm run test:changed   # build, fast suites, then only the browser tests for what you changed
npm run test:sql       # the SQL suites — CF_TEST_PG=1 and a scratch Postgres, below
npm run check          # build + typecheck + lint + fast tests: the minimum before a push
npm run coverage       # coverage of src/ by the fast tests, against tests/coverage-floor.json
npm run coverage:browser # coverage by the browser regression suite, and by both kinds together (slow)
```

`scripts/test.mjs` runs each group suite by suite, prints the output of anything
that fails and exits non-zero if any did. The groups mirror CI. Running
`npm ci` installs the locked esbuild, TypeScript, ESLint and Playwright. The build needs
esbuild, so run it once after cloning. The suites find the local Playwright
before a global one.

Or suite by suite:

```bash
# edit files under src/, then:
node build.js                 # rebuilds index.html + sw.js
npm run typecheck             # what CI runs
npm run lint                  # what CI runs
node tests/dates.mjs          # the schedule engine, browser-free
node tests/help-ia.mjs        # Help prose vs the real navigation, browser-free
node tests/drift.mjs          # drifted-bill detection, browser-free
node tests/csv-import.mjs     # CSV dates and amounts, browser-free
node tests/invariants.mjs     # the data rules checked on every entries change, browser-free
node tests/budget-actions.mjs # add / edit / delete / undo / roll-forward writes, browser-free
node tests/format.mjs         # money and dates in every offered locale, browser-free
node tests/money-tools.mjs    # envelope moves and "120+45" amounts, browser-free
node tests/subscriptions.mjs  # subscriptions audit: what counts, annual cost, price rises, browser-free
node tests/ics.mjs            # bills calendar file: which bills, valid iCalendar, browser-free
node tests/ofx.mjs            # OFX / QFX statements, both dialects, browser-free
node tests/entry-history.mjs  # Activity → Restore: saved versions and restore plans, browser-free
node tests/goals.mjs          # goal projections, milestones, moving a surplus into goals, browser-free
node tests/tax.mjs            # RRSP/TFSA/FHSA limits and room, the year's tax summary, browser-free
node tests/ask.mjs            # Ask your budget: the summary sent, the what-if check, browser-free
node tests/split.mjs          # Shared costs: splits, balances, fewest payments to settle, browser-free
node tests/receipt-inbox.mjs  # Receipt inbox: reading, matching to a bill, share-target wiring, browser-free
node tests/date-field.mjs     # dates in the household's format, the amount keypad, browser-free
node tests/flow-helpers.mjs   # the curve's compare summary, the signed Amount column, browser-free
node tests/push.mjs           # which bills and low-balance warnings get pushed, their wording, click targets, browser-free
node tests/afford.mjs         # "Can I afford it?" on Today: the low after a purchase, against the threshold
node tests/sw-push.mjs        # The service worker's bill reminders and their "Mark paid" button
node tests/chart-a11y.mjs     # The chart rule: every chart is given a written summary of its figures
node tests/backups-quarantine.mjs # server-backup helpers and the device-local quarantine store, browser-free
node tests/layering.mjs       # dependency direction: lib/ never imports components/ or app/
node tests/properties.mjs     # property-based: expansion, edits, deletes, year copy, sync merge hold for any entry
node tests/sync-backup-ai.mjs # backup file, sync helpers, IndexedDB stores, Claude replies and "Describe it", browser-free
node tests/strict-ratchet.mjs # strict null checks + no implicit any: no file may get worse (--update to lock in fixes)
node tests/command-palette.mjs # the ⌘K palette's matching and ranking, browser-free
node tests/entry-form.mjs     # entry form category picker, schedule chips, next date, browser-free
node tests/anomaly.mjs        # category anomaly detection, browser-free
node tests/sinking.mjs        # repeating goals rolling over, browser-free
node tests/networth.mjs       # net worth arithmetic, browser-free
node tests/cat-detail.mjs     # the category drill-down's grouping, browser-free
node tests/theme-tokens.mjs   # CSS palette vs its JS mirror, browser-free
node tests/breakpoints.mjs    # one ladder of media widths, browser-free
node tests/contrast.mjs       # WCAG contrast in both themes, browser-free
node --experimental-strip-types tests/ai-proxy.mjs  # who the AI proxy serves, browser-free
node --experimental-strip-types tests/send-notifications.mjs  # the notification functions: who, what, failures, Snooze
deno check --node-modules-dir=none supabase/functions/*/index.ts  # the functions' entry points, as Deno sees them
node --experimental-strip-types tests/ics-feed.mjs  # the live calendar link function, browser-free
node tests/regression.mjs     # the browser suite
node tests/layout-sweep.mjs   # every route at every width
```

### Coverage

`npm run coverage` runs the browser-free suites under [c8](https://github.com/bcoe/c8)
and prints per-file function, branch and line coverage of `src/`, plus the files
no browser-free suite loads at all (those are covered by the browser suites
only). The HTML report is in `.coverage/report/index.html`.

CI fails when functions or branches fall below `tests/coverage-floor.json`,
for `src/lib` (the money and date logic) and for `src` as a whole. The floor
moves only when someone runs `node scripts/coverage.mjs --update` and commits
it — after adding tests, or when a suite starts loading a new file and brings
that file's untaken branches into the total. Lines are reported but not gated: bundled code counts a
small function that was never called as run, so line figures read high.

`npm run coverage:browser` (scripts/browser-coverage.mjs) measures the other
half: it runs the regression suite with Chromium's V8 coverage on
(`CF_BROWSER_COVERAGE`, collected by `tests/browser-coverage.mjs`), re-bundles
the app with a sourcemap using build.js's own esbuild options, and maps the
counts back to `src/`. Its report is `.coverage/browser/report/index.html`; run
`npm run coverage` first and it also writes `.coverage/combined/report`, one
figure per file across both kinds of suite. It needs a current `node build.js`
and Chromium, takes about twice as long as the plain browser run, and is a
report rather than a gate: `.github/workflows/coverage.yml` runs it weekly and
keeps the HTML as a build artifact.

### TypeScript strict mode, a file at a time

`tsconfig.json` has `strict` on, except `strictNullChecks` and `noImplicitAny`:
those two report a couple of thousand errors in code written before them.
`tests/strict-ratchet.mjs` type-checks with both on and holds each file to its
count in `tests/strict-baseline.json`, so no file gets worse and every new file
is strict from its first line (it is not in the baseline, so it is allowed
none). After making a file better, `node tests/strict-ratchet.mjs --update`
lowers its count; the baseline never goes up. When it is empty, turn the two
flags on in tsconfig.json and delete the ratchet.

### Tests that quietly depend on what day it is

The browser fixture is a **2026** household — `FIXTURE_YEAR` in
`tests/household-fixture.mjs`, the only place the year is written down.

**No browser suite reads the machine's clock.** Every page the suites open is
pinned to **3 September** of the fixture year (`FAKE_TODAY` in
`tests/regression.mjs`; the layout, focus-ring, settings and cloud-sync suites
pin the same day). That used to be the real date, and it made the suite fail in
three ways:
- tests went red overnight on behaviour that was still correct (a payday
  marker deliberately not drawn on past occurrences, an alert card naming the
  crossing date it had computed);
- tests passed in some months and failed in others (a receipt the ledger only
  showed in September, an Upcoming list that ran off the end of the year in
  December);
- every suite refused to start on 1 January, once the fixture's year had
  passed.

Now the result is the same on any day, and the fixture never needs rolling
forward.

`CF_FAKE_TODAY` moves that day, so the suite can be walked across the year and
asked what breaks on other dates:

```bash
CF_FAKE_TODAY=2026-12-20 node tests/regression.mjs
```

Tests that assert fixed strings about a particular day pin their own clock and
override this, which is the point: they are not date-dependent and have nothing
to contribute to a sweep. Anything new that derives a date of its own should
read `FAKE_TODAY` rather than `new Date()`, or the sweep reports a mismatch it
created itself.

A sweep is only meaningful **inside the fixture's budget year**. Past it the
household has no entries left to project, so the suites refuse a
`CF_FAKE_TODAY` outside `FIXTURE_YEAR` rather than reporting that as nine
regressions.

The 90-day forecast is what runs out first, and it runs out before the year
does. The four tests that read those ninety days take a household with next
year in it as well (`spansYearEnd` in the fixture module — the app's forecast
reads every budget year, not just the active one, and a household in its second
year has both), which is what a real household looks like by December anyway.
The rest of the suite keeps the single-year fixture.

Changing `FIXTURE_YEAR` is still one constant, but there's no longer any need
to. If you do, check the suite still passes afterwards: several tests turn on
which *weekday* a date falls on (a payday landing on a Saturday, a statutory
holiday landing on a Monday). Those carry their own fixtures and pin their own
clocks, so they don't move with `FIXTURE_YEAR`, and the shared household's
paydays land differently in a different year.

### What the browser suite covers

`tests/regression.mjs` is the named suite: one test per behaviour, each saying
in its own name what it is protecting. When adding a feature, add a test that
drives it the way a person would — through the controls, not through the state
behind them.

The tests themselves live in `tests/regression/`, one file per area (`mobile`,
`sync`, `backup-restore`, `edge-cases` and so on), with what they share — the
server, the browser, the fixture household and `test()` — in
`tests/regression/harness.mjs`. `tests/regression.mjs` runs the area files in
a fixed order and prints the report. Add a test to the file for its area; a new
area file goes in the list in `regression.mjs`, at the end, because shards take
every n-th test counted across the whole run.

The list of what to cover is not a matter of taste: the Help page in
`src/components/help.tsx` *is* the app's statement of what it does, and a feature
described there with no test behind it is a gap. That is how ten of them were
found at once — templates, duplicating an entry, the schedule picker, "Ends on",
rollover, resetting an occurrence, the PDF button, "Reset Targets to Actuals",
receipts and renaming a category, none of which any test had ever driven. One of
the ten was broken.

A second sweep, from the other direction, catches what the Help page does not
name: enumerate every named, visible control on every route at both widths, drop
the ones whose names are built from the household's own data (a row's
description, a calendar day), and subtract every name any test mentions. Sixty
were left, most of them navigation the layout sweep already walks; six had
behaviour behind them — Customize, bulk select, the month arrows, the skip link,
the active-year switch and the phone's type pills — and none had a test. The two
sweeps disagree about what they find, which is the point of running both.

`node tests/regression.mjs <substring>` runs only the tests whose name contains
it (`a|b` for either). The whole suite is about two hundred and thirty browser
tests and fifteen minutes in one process, so a one-line fix should not cost a
full pass. No argument runs everything, and the count line says when a run was
filtered so a narrowed run cannot be read as a green one.

**Running less, and running it side by side.**

- `CF_SHARD=k/n node tests/regression.mjs` runs every n-th test from the k-th.
  Tests that drive one page in turn sit inside `if (sharedUnit()) { … endShared(); }`
  and travel as one unit; a new block like that needs the same wrapper, or its
  tests are dealt out to different shards and fail on a page they never opened.
- `npm run test:browser` runs four shards plus the other suites, four at a time
  (`--jobs=N` to change it, `--jobs=1` for one after another). Each shard has its
  own ports, so they don't collide.
- CI does the same across five machines: the four shards, and the sweeps with
  cloud sync on the fifth. Rebuilding `main` waits for all of them.
- `npm run test:changed` diffs against `origin/main` (or a base you name),
  maps each changed file to the test areas that drive it (`AREAS` in
  `scripts/test-changed.mjs`), and runs those regression tests plus any whose
  title the diff edits. A file it can't place — `App.tsx`, the stylesheet,
  shared components, sync — runs the whole browser group. It's a quick check,
  not a replacement for the full run; when you add a component, add its line
  to `AREAS`.

Four traps are worth knowing before writing a new test, because each has cost
an hour:

- `input[type=text]` matches nothing here. The attribute is absent and `text`
  is only the DOM default, so use the class (`input.settings-input`) or the
  role.
- A class like `.row-menu-btn` matches the phone *and* desktop copies of a row,
  one of which is `display:none` at any width. `.first()` therefore hits an
  element that cannot be clicked. Prefer the accessible name — the app labels
  these properly (`Edit Utilities budget target`) — or `.locator('visible=true')`.
- Blurring does not get you to the top of the page. Something on Today takes
  focus on desktop, and a blur leaves the sequential-focus starting point where
  that element was, so the first `Tab` resumes from the middle. Focus the body
  (`tabindex="-1"`, `.focus()`, remove the attribute) to move the starting point
  back.
- Nothing a household owns survives `page.reload()` in this suite. The stub
  answers every `load_household` with the same fixed payload, so a reload
  restores the fixture, not what the test just changed. Assert the write, and
  leave "it reaches Supabase" to `tests/payload-fields.mjs` and the cloud-sync
  suite.

### The layout sweep

`tests/regression.mjs` goes where a test author thought to send it.
`tests/layout-sweep.mjs` goes everywhere: all thirty-two routes — the seventeen
Settings pages included — at five widths plus two of them again in dark mode,
217 screens in under a minute and a half (the seven passes run side by side;
`CF_SWEEP_JOBS` sets how many). On each one it asserts only the
things that have to be true of *every* screen:

- the page does not scroll sideways, and nothing hangs off either edge
  (outside a container that scrolls on purpose)
- no text is clipped by its own box without an ellipsis
- on a touch viewport, every control clears 44px — measured through the
  padded-halo pattern, so a 15px button with a 15px `::after` counts as 45
- no two *visible* controls answer to the same accessible name, unless they
  sit in differently-named `role="group"`s
- nothing throws, and nothing reaches the console as an error

It found the Alerts centre shipping 32px tap targets: the touch-target test in
the named suite only ran at 393px, where the finding's sentence wraps onto a
second line and clears 44px by accident, and it had never been sent to
`#/alerts` at all. Nothing was wrong with that test. A sweep just doesn't
depend on anyone having thought of the case.

It shares the fixture household with the named suite —
`tests/household-fixture.mjs`, which is where the two of them would otherwise
have drifted apart.

That is not everything CI runs. Seven more suites go with it, and two of them
need a database:

```bash
for t in payload-fields payload-migration year-copy cloud-sync help-shots layout-sweep; do
  node "tests/$t.mjs"
done
```

`tests/payload-roundtrip.mjs` and `tests/sync-sql.mjs` drive the real SQL in
`supabase/schema.sql`. **Run them on the same Postgres major as production** —
this project's Supabase is on 17, and CI's service container matches it. A
local scratch database on another major still catches most things, but a
version-sensitive difference in the schema would slip through. Both suites now
**print the major they just ran against**, and say so plainly when it isn't the
one production runs — a green line that doesn't mention a version is a green
line that gets believed further than it should be. Both **exit 0 with a "skipped" line** when `CF_TEST_PG`
is unset, so a run that never touched them looks exactly like a run that passed
them — which is how a stale selector in `sync-sql.mjs` reached CI green-looking
from here. Point them at a throwaway Postgres before you believe a green local
run:

```bash
# initdb refuses to run as root; the CI job runs as an unprivileged user too
su postgres -s /bin/bash -c 'initdb -D /tmp/cfpg/data -U postgres'
su postgres -s /bin/bash -c "pg_ctl -D /tmp/cfpg/data -o '-p 5439 -k /tmp/cfpg' start"
export PGHOST=/tmp/cfpg PGPORT=5439 PGUSER=postgres PGDATABASE=cf_scratch
createdb cf_scratch
# schema.sql expects a Supabase project; the auth shim CI uses is quoted in
# .github/workflows/build.yml, above the "Load the schema" step
psql -v ON_ERROR_STOP=1 -f supabase/schema.sql
psql -v ON_ERROR_STOP=1 -f supabase/schema-test.sql
psql -v ON_ERROR_STOP=1 -f tests/rls-coverage.sql   # every public table has row level security
psql -v ON_ERROR_STOP=1 -f tests/notification-schedule.sql  # push schedule rows, read back as send-notifications reads them
CF_TEST_PG=1 node tests/payload-roundtrip.mjs
psql -v ON_ERROR_STOP=1 -f tests/viewer-role.sql   # view-only members
psql -v ON_ERROR_STOP=1 -f tests/invite-flow.sql  # inviting someone in
psql -v ON_ERROR_STOP=1 -f tests/payload-validation.sql  # a malformed save is refused whole, with reasons
psql -v ON_ERROR_STOP=1 -f tests/server-backups.sql  # nightly server backups: kept, listed, members only

# Where an extension lives is part of the test. The invite code used to come
# from pgcrypto's gen_random_bytes() under `set search_path = public`: fine on a
# database with pgcrypto in public, and broken on Supabase, which already has it
# in `extensions` where "create extension if not exists" will not move it. The
# schema loaded clean and inviting someone failed at the button press with
# "function gen_random_bytes(integer) does not exist". Nothing here uses or
# installs pgcrypto now — codes come from core gen_random_uuid() — so CI runs
# this file against three databases, and the third is the one that proves it:
#   1. pgcrypto in public  (the command above, after `create extension pgcrypto`)
#   2. pgcrypto in extensions, as Supabase ships it:
#        createdb cf_supabase_layout
#        psql -d cf_supabase_layout -c 'create schema extensions;
#          create extension pgcrypto with schema extensions;'
#   3. no pgcrypto installed at all:
#        createdb cf_no_pgcrypto
#   ...then the auth shim, schema.sql and invite-flow.sql against each.
# Putting gen_random_bytes back turns 2 and 3 red with the production error.
CF_TEST_PG=1 node tests/sync-sql.mjs
```

Playwright is resolved from a local install, `PLAYWRIGHT_LIB`, or the global
npm root. **CI pins the version** (`playwright@1.66.1` in
`.github/workflows/build.yml`); it used to install whatever npm had published
that morning, which is how a suite passing locally on 1.56.1 threw on the
runner when `page.accessibility` was removed upstream. Your global install can
still be a different version from the pin, so before bumping it — or when a
browser test fails in CI and not here — run the suite against the pinned one:

```bash
mkdir -p /tmp/pw && cd /tmp/pw && npm init -y >/dev/null
PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm i playwright@1.66.1
cd -   # back to the repo
PLAYWRIGHT_LIB=/tmp/pw/node_modules/playwright/index.mjs \
  CHROMIUM_PATH=/opt/pw-browsers/chromium node tests/regression.mjs
```

`CHROMIUM_PATH` points a Playwright build at a browser it did not download
itself; every browser suite honours it, and without it a pinned Playwright
looks for a chromium revision that isn't there.

`no-undef` and `no-unused-vars` run on every module directly, since each file
imports what it uses. They used to need a stitched copy of the whole app
(`scripts/lint-bundle.js`, now gone), because the files shared one scope.

Serve the repo root with any static file server to check your change before
committing. (Opening `index.html` from the filesystem still works for most of
the app, but the service worker — and therefore offline caching and
notifications — needs a real `http://` or `https://` origin.)

### Help screenshots

The Help page's screenshots live in `images/help/` and are committed, not built
— the build doesn't drive a browser, and a shot only changes when the UI in
it changes. They are captured from the shipped bundle driving the same fictional
household the regression suite uses, so nothing there is mocked-up artwork and
nothing carries real data.

```bash
node build.js && node scripts/gen-help-shots.mjs
```

That rewrites every PNG, sweeps any left behind by a rename, and regenerates
`src/lib/help-shots.ts` (the sizes the page reserves space with). Run it after
changing any screen a shot covers; `node tests/help-shots.mjs` fails if the Help
page names a file that isn't there, if a file is unused, or if the manifest has
drifted. Add or remove a shot by editing the `SHOTS` list at the top of the
script and the matching `{ shot: [...] }` block in `src/components/help.tsx`.

The images are ordinary same-origin files, fetched lazily when the Help page is
opened and then runtime-cached by the service worker like everything else — so
they work offline after one visit, and they cost nothing to anyone who never
opens Help.

### Updating the vendored libraries

`src/vendor/` is checked in rather than installed, so there's no manifest saying
where those files came from. What's in there now:

| file | package | version |
| --- | --- | --- |
| `react-bundle.js` | `react` + `react-dom` | 19.3.1 |
| `supabase-client.js` | `@supabase/supabase-js` | 2.120.1 |
| `mini-recharts.js` | — | hand-written, no upstream |

The two packaged bundles are pinned by SHA-256 in `src/vendor/SHA256SUMS`, and
`tests/vendor-hashes.mjs` fails CI if either changes. When you regenerate one
by the recipes below, update the sums in the same commit
(`cd src/vendor && sha256sum react-bundle.js supabase-client.js > SHA256SUMS`).
`mini-recharts.js` is ordinary source and isn't pinned.

Keep that table current when you regenerate one — a minified bundle is a poor
place to look up a version. Both packaged files are reproducible from npm with
the recipes below; afterwards run `node build.js` and `node tests/regression.mjs`.
Two cases there are what actually catch a bad bundle: the "self-test" case
renders real components against React, and the "vendor" case loads the Supabase
file on its own and checks the API surface the app calls (every other test
replaces `window.supabase` with a stub, so nothing else would notice).

```bash
# src/vendor/react-bundle.js — React + ReactDOM, minified into window.React /
# window.ReactDOM. The entry pulls react-dom/client (not react-dom): that's why
# ReactDOM.createRoot exists but ReactDOM.flushSync is absent, which the
# self-test harness in src/components/self-test.tsx feature-detects around.
npm install react@<version> react-dom@<version> esbuild
printf 'import React from "react";\nimport ReactDOM from "react-dom/client";\nwindow.React = React;\nwindow.ReactDOM = ReactDOM;\n' > entry.js
npx esbuild entry.js --bundle --minify --format=iife --legal-comments=eof \
  --define:process.env.NODE_ENV='"production"' --outfile=src/vendor/react-bundle.js

# src/vendor/supabase-client.js — a verbatim copy of the published UMD build.
npm pack @supabase/supabase-js@<version>
tar xzf supabase-supabase-js-<version>.tgz package/dist/umd/supabase.js
cp package/dist/umd/supabase.js src/vendor/supabase-client.js
```

`src/vendor/mini-recharts.js` is hand-written, not a copy of the Recharts
package — there's no upstream version to track.

A GitHub Actions workflow (`.github/workflows/build.yml`) rebuilds the generated files automatically:
- On pull requests, it **fails the check** if `index.html` or `sw.js` don't match what `node build.js` produces from `src/` — run the build locally and commit the result before merging.
- On pushes to `main`, it rebuilds and commits them back automatically if they're out of sync, so GitHub Pages (serving straight from the branch root) always reflects `src/`.

## Supabase setup

CashFlow requires a Supabase project for authentication and data storage. To run
your own instance:

1. Create a free project at [supabase.com](https://supabase.com).
2. Open the SQL Editor in your project and run the entire contents of
   `supabase/schema.sql` — it creates the household tables plus the normalized
   budget tables (`entries`, `entry_overrides`, `categories`, `year_configs`,
   `budget_targets`, `templates`, `completed_occurrences`, `goals`,
   `holidays`, `holiday_years`, `household_settings`, and `receipts`), the
   push-notification tables
   (`push_subscriptions`, `notification_schedule`, `notification_sends`), Row
   Level Security policies, and the RPC functions the app talks to
   (`load_household`/`save_household_fields`/`put_receipt`/`delete_receipt`,
   `save_push_subscription`/`delete_push_subscription`/
   `save_notification_schedule`, plus the household lifecycle RPCs).
3. In your project's API settings, copy the **Project URL** and **anon public key**.
4. Paste them into `src/lib/supabase-config.ts` (`SUPABASE_URL` / `SUPABASE_ANON_KEY`)
   and run `node build.js`. The anon key is safe to ship in client-side code — Row
   Level Security in `supabase/schema.sql` is the actual access boundary, not the key.
5. Sign up in the app with your email and password, then either **create a
   household** (you become its owner) or **join one** with an invite code from
   another member.

### Data model & migration from the old blob store

Budget data is stored in **normalized tables** — one row per entry, override,
category, budget target, goal, and so on — rather than the single JSONB blob the
app used before. Row ids for entries and goals are **client-generated opaque
text** (`crypto.randomUUID()`, or plain millisecond numbers in households
created before that): the columns are `text`, and `load_household` hands a
digits-only id back as a JSON number so ids stored elsewhere as numbers keep
matching. Receipt photos are stored as **binary blobs (`bytea`) in the
`receipts` table**, keyed to the specific dated occurrence they belong to — each
instance of a repeating entry has its own independent receipt — so they no
longer ride along inside every sync payload. Nor inside every load:
`load_household(false)` returns each receipt's key and the SHA-256 of its bytes
(`receipts.sig`, kept by a trigger), and the app fetches only the images it
doesn't already hold with `get_receipt(key)`. On the device, images live in
IndexedDB (`src/lib/receipt-store.ts`), not in `localStorage`, whose ~5 MB is
shared by every field. The stored `cf_overrides` is written without them, and
images left there by an older build are moved across on first run.
`load_household()` with no argument still returns images inline, for tabs opened
before the change. `tests/receipts.sql` covers the server side, and
`tests/sync-sql.mjs` checks the whole round trip against real SQL. (Legacy entry-level receipts are
re-keyed onto the entry's start-date occurrence by the migration.) All reads/writes go through the
`load_household`/`save_household` RPCs, which keep each save atomic.

What is *not* synced is a short and deliberate list: the browser-held AI key (a
personal credential, never in the household payload and never in a backup),
the per-device notification and app-lock settings, the AI report caches, and
where you happen to be looking — the month, the lens, the account filter, the
scenario sandbox, which payoff order is highlighted. Everything the household
*owns* is in `HOUSEHOLD_FIELDS`, and `tests/payload-fields.mjs` fails if that
table and `cf_payload_keys()` in the schema disagree.

Between the two sits what each **member** prefers: theme, forecast window, the
column order of both grids, which dashboard panels are hidden and in what order,
and the Entries filters. These follow a person to every device they sign in on,
and no further. They used to be household fields, so one member switching to
dark mode switched everyone. They are rows in `member_preferences` now, one per
member and readable only by that member, reached through `load_my_preferences()`
and `save_my_preferences()`. A view-only member can save them too, since they
aren't household data. The client declares them in `MEMBER_PREF_FIELDS`, beside
`HOUSEHOLD_FIELDS`. `tests/payload-fields.mjs` holds that table to
`cf_member_pref_keys()` and fails if a key appears in both lists. Their old
payload keys are in `cf_payload_retired_keys()`, so a tab opened before the
split keeps saving. Re-running `schema.sql` seeds each member's row from what
the household shared until then (`cf_seed_member_preferences()`, never
overwriting a row that exists). `tests/member-prefs.sql` covers all of it.

A synced field must have exactly one piece of state. `useLS` is per-hook
`useState` over a localStorage key, so a second `useLS` on a key that
`useHouseholdState` already owns is a second copy the payload never sees
change — which is what the Budget grid's column order and the payoff
simulator's extra payment were before they moved into the table.

**Nothing is stored as JSON.** Every value in the database is a column or a
row — including the ones that looked like documents. The activity log is
`activity_log`, one row per record. Each occurrence override's edit history is
`entry_override_history`, one row per previous value (which also ended a
quadratic-growth bug: every history element used to carry a spread of the whole
override *including its own history*, so each edit stored the last edit's log
inside itself). The three `{ id: true }` maps — hidden dashboard panels,
deleted-copy tombstones, per-category rollover flags — are `text[]` columns
beside the `col_order` and `reg_filter_*` arrays that were always shaped that
way. The bills itemised inside a digest notification are
`notification_schedule_items`.

The old columns are kept through one deploy as the pre-migration backup, and
nothing reads or writes them. **`supabase/drop-legacy-json.sql` removes them**,
and refuses to run if any household still has something in a blob with nothing
in its new home. It is a separate file on purpose: every statement in it is
irreversible, so it is yours to run once a deploy has proved the migration.

Debts are rows in `debts`, keyed by the client's own map key, with the balance,
the interest rate and the monthly payment as typed columns. They were the last
thing the household owns that was still a JSONB blob (`household_settings.debt_data`)
— untyped, unqueryable, and holding the figures as *strings* of cents beside
`numeric(14,2)` columns carrying the same unit everywhere else. Every column is
nullable on purpose: the tracker distinguishes "not filled in yet" from zero (a
debt with a payment and no balance is the state it renders as "payments found,
no balances yet"), and `load_household` strips nulls back out, so a record
round-trips as exactly the fields it was saved with. The old column is kept as
the pre-migration backup and is no longer written; a one-shot backfill guarded
by `household_settings.debts_migrated_at` unpacks it, and the marker rather
than "this household has no debt rows" is what stops a re-run of `schema.sql`
handing back a debt the user has since deleted.

Statutory holidays (which decide when payroll landing on a closed day is
actually deposited) are rows too: one per date in `holidays`, plus a
`holiday_years` row per year the household has taken over from the built-in
rules for its region (`holidayRegion`, any Canadian province or territory,
defaulting to British Columbia) — that second table is what distinguishes "this household
deleted every holiday in 2027" from "nobody has touched 2027". You →
Statutory Holidays is the UI over them, and `supabase/schema-test.sql` round-trips
the pair against a scratch database.

`tests/payload-fields.mjs` needs nothing at all and runs in CI. Two further
tests cover the database itself; both need a throwaway Postgres
(`CF_TEST_PG=1` plus `PG*` pointing at it) and skip cleanly without one:

- `tests/payload-roundtrip.mjs` saves a payload exercising every documented
  feature through the real SQL, loads it back, and diffs the two field by field.
- `tests/sync-sql.mjs` runs the real app in a browser against a real Postgres,
  with only Supabase auth stubbed, so the client's payload passes through
  `save_household` and comes back out of `load_household`.

On the client, a piece of household data is declared exactly once: a row in
`HOUSEHOLD_FIELDS` in `src/lib/household-sync.ts`. That row carries the
localStorage key and default it loads with, the guard that vets a value arriving
from the cloud or a backup file, whether editing it schedules a save, and
whether it belongs in an export — and `useHouseholdState()` builds the React
state from the table, so there is no second list to keep in step. Adding a field
used to mean editing ten hand-maintained lists, and missing any one of them
failed silently; holidays shipped missing two.

The schema declares the same set of top-level fields in `cf_payload_keys()`, and
`tests/payload-fields.mjs` fails if that list and `HOUSEHOLD_FIELDS` ever
disagree. It reads both files as text — no database, no browser — so it runs in
CI on every push, which is what makes the mismatch impossible to ship rather
than merely detectable. `cf_apply_household_payload` enforces the same list at
runtime: a payload carrying a key it has no column for is **refused**, not
quietly stripped, so a site updated ahead of its database fails the save (and
the edit stays on the device as unsaved work) instead of writing a copy with
half the fields missing. Keys the schema has deliberately retired are listed in
`cf_payload_retired_keys()` and stay tolerated, so an older browser tab keeps
saving.

That covers **top-level** fields. Fields *inside* an entry or an override —
`transferDirection`, `copiedFrom`, `recurNth`, `bankingDay`, `accountId`, `toAccountId`,
`skipped`, `actualAmount`, `month` — have no
equivalent declaration, so they are still only covered by the round-trip test:
**run it whenever you add a field to the sync payload, and add the field to its
fixture.** Before it existed, `cf_apply_household_payload` wrote the columns it
knew about and ignored the rest, so a field with no column behind it failed
silently: the save succeeded, the app looked right, and the next load replaced
the user's work with a copy that never had it. The regression suite cannot catch
this — its Supabase stub accepts any payload it is handed. Six features were
lost that way (transfers, skipped occurrences, reconciled actual amounts,
occurrences moved to another month, copy provenance, and the per-category
rollover flags).

**Re-run `supabase/schema.sql` before deploying a client that adds a field.**
An inner field has no runtime guard behind it — `cf_apply_household_payload`
refuses an unknown *top-level* key, but a field inside an entry that the
database has no column for is silently dropped, and the next load hands the
user back a copy that never had it. The two recurrence units added most
recently make this concrete: against an un-upgraded database, `recurUnit`
fails the old `check` and is coerced to `'month'`, so "the third Friday"
quietly becomes "the 16th" and `recurNth` vanishes. Run the SQL first and the
whole class of problem doesn't arise.

**If inviting someone fails with "function gen_random_bytes(integer) does not
exist"**, your database is running a `create_invite()` from before the fix.
Re-running `supabase/schema.sql` repairs it, and `supabase/fix-invite.sql` is
that one function on its own — paste it into the Supabase SQL editor if you
would rather not re-run the whole schema. It replaces a function and touches no
data. The cause is in the comment above `create_invite()`: the old version drew
its randomness from pgcrypto, which Supabase installs in the `extensions`
schema, and the function's `search_path` was `public`.

If you're upgrading an existing project, just re-run `supabase/schema.sql`: a
migration block at the end automatically copies each household's old
`household_data` blob into the new tables (extracting inline base64 receipt
images into `receipts`) the first time it runs. The legacy `household_data`
table is left untouched as a backup — verify your data in the app, then drop it
whenever you like. The earlier GitHub Gist sync/backup feature has been removed
entirely; use **You → Backup** for local JSON export/import.

### Leaving, removing, deleting

**You → Household** lets any member leave, and lets an owner make someone else
an owner or remove them. **You → Danger zone** deletes your own account. The
rules are in the database (`leave_household`, `remove_member`,
`delete_my_account`), not the interface:

- The last member to leave takes the household, and everything in it, with them.
- A household with other members is never left without an owner. Make someone
  else an owner first.
- Only an owner removes other people. Leaving is how you remove yourself.
- Deleting an account leaves the household under the same rules, clears the
  references to the user that don't cascade, then deletes the sign-in.

A departing member's own preferences and push subscriptions go with them, and
what they added stays with the household. `tests/member-lifecycle.sql` covers
the rules.

### Saving together: per-field versions, merging, Realtime

Every save stamps the fields it wrote in `household_field_versions`. The app
sends only the fields it changed (`save_household_fields`), each with the
version its copy was based on, and the server refuses a field someone else has
written since. When that happens the app loads their copy and merges it with
its own row by row (`src/lib/sync-merge.ts`): each entry, goal, occurrence
override and paid mark on its own. Two people editing different things, or one
editing while the other adds, both keep their work, and the merged result is
sent again. The only case left for a person is two different edits to the same
row. The dialog names those rows ("Entry “Rent”") and keeps everything else
from both sides whichever answer is chosen.

The copy both sides started from (the merge base) is kept in IndexedDB, so
edits made offline and carried across a reload merge the same way.

`household_field_versions` is in Supabase's `supabase_realtime` publication
(`schema.sql` adds it), so the app hears about another member's save as it
happens and merges it in within a second or two. Realtime delivers a row only
through its RLS policy, which lets members read their own household's rows and
nobody else's. Nothing to configure beyond re-running `schema.sql`. Without
Realtime, other members' changes still arrive on the next load or save.

A database without `save_household_fields` (schema not re-run yet) keeps
working: the app falls back to the whole-household `save_household`. That
older save also stamps versions, so a tab still running an old build is seen
by new ones. `tests/field-versions.sql`, `tests/sync-merge.mjs`,
`tests/sync-sql.mjs` and the `sync:` browser tests cover it.

## Deploying the Edge Functions

There are four, under `supabase/functions/`. Each is split for testing —
`index.ts` is the Deno wiring, `handler.ts` the logic the Node tests drive —
and two of them share `_shared/notify-token.ts`, the signed Snooze token.

| Function | JWT check | Sections below |
|---|---|---|
| `ai-proxy` | **on** (the default) | AI features |
| `send-notifications` | off | Notifications |
| `notification-snooze` | off | Notifications |
| `ics-feed` | off | Live calendar link |

**From the CLI** (`supabase functions deploy <name>`, with `--no-verify-jwt`
where the table says off): the CLI follows the imports and uploads
`handler.ts` and `_shared/` with the function. Run it from the repository root,
after `supabase link`.

**From the dashboard** (Edge Functions → the function → Code): the editor
cannot add a file outside the function's own folder, so it can never satisfy
`../_shared/notify-token.ts`, and a pasted `index.ts` on its own is missing its
`handler.ts`. Deploy the one-file version instead:

1. Open `supabase/deploy/<name>.ts` — the whole function, already bundled.
2. In the editor, replace all of `index.ts` with it, and delete any other files
   the function has there (an old `handler.ts`, say).
3. Set *Verify JWT* to match the table, then deploy.

The bundles are generated: edit the sources and run
`node scripts/bundle-functions.mjs`. `tests/functions-bundle.mjs` (in the fast
suite and CI) fails when a bundle no longer matches its source.

## AI features

Five places in the app call Claude:

| Where | What it does |
| --- | --- |
| **Plan → Insights** | Full assessment of the year: cash flow, budget performance, debt, goals, and a 1–10 health score. |
| **Today → What changed this month** | Compares this month with last and says which movements matter. |
| **Flow → Entries → Import CSV → Suggest categories** | Classifies the description column against your own category list, per row. |
| **Occurrence editor → Read receipt** | Reads an attached receipt photo for merchant, date and total. |
| **Add → Describe it** | Turns "hydro $180 every second Tuesday" into a filled-in entry form. |

Nothing is ever written on the model's say-so: every feature fills in fields
you then confirm, and the assessment is a report. All five go through
`callClaude` in `src/lib/ai.ts`, which has two transports.

### Transport 1: the `ai-proxy` Edge Function (recommended)

The key lives in Supabase secrets and never reaches the browser. One deployment
serves every device and household member, and the function is the single place
to add a quota or an audit log later.

```bash
supabase functions deploy ai-proxy
supabase secrets set ANTHROPIC_API_KEY=sk-ant-...
```

Deploy it **without** `--no-verify-jwt` (unlike `send-notifications`): the JWT
check is what stops the function being an open relay to your Anthropic account.
It only answers signed-in, active household members — sign-up is open, so a
login alone proves nothing, and before this was checked any account could spend
your key — rebuilds each request from an
allowlist — so a caller can't choose its own model or ask for a 128k-token
reply on your bill — and caps request size.

The app probes for it once per page load and prefers it automatically. When
it's deployed, no one needs to enter a key at all.

Two optional secrets tune it:

```bash
supabase secrets set AI_DAILY_LIMIT=100                         # calls per member per UTC day (default 100)
supabase secrets set ALLOWED_ORIGINS=https://you.github.io      # sites allowed to call it from a browser
```

The allowance is counted in `ai_usage` by `ai_take_quota()`, only for requests
that are about to reach Anthropic, and nobody can read or reset it directly
(`tests/ai-quota.sql`). A member over the limit gets a 429 until midnight UTC.
If the database predates the counter, the proxy logs that and lets the call
through, rather than switching AI off until `schema.sql` is re-run.
`ALLOWED_ORIGINS` unset means any origin. CORS isn't what keeps the proxy
private (membership is), but naming your site stops other pages from driving
a signed-in member's browser at it.

### Transport 2: a browser-held key (fallback)

Paste a key into **You → General**. It is stored in that device's
`localStorage` and sent straight from the browser to Anthropic. It is
deliberately **not** synced to Supabase — `household_settings` is readable by
every member, so syncing it would hand your key (and your bill) to everyone you
share a budget with. Enter it per device.

This transport necessarily exposes the key to anything that can run script on
the page, which is why the proxy exists. It stays supported so the AI features
work without a Supabase deployment, and without a household account at all.

If neither is configured, the AI features disable themselves and say why.

## Notifications

Two independent layers:

**Foreground** works out of the box, no setup. While the app is open it raises
a single alert per day listing every bill due that day, plus a warning when the
forecast balance is heading below your threshold. Turn it on in
**You → Notifications**.

**Background (Web Push)** is what reaches your phone with the app and browser
both closed — Android renders these as ordinary system notifications. It needs
a one-time setup, because a push has to be *sent* by something, and a static
site can't send anything:

1. **Generate a VAPID key pair** (no dependencies, nothing leaves your machine):

   ```bash
   node scripts/gen-vapid-keys.js
   ```

2. **Publish the public half** — paste it into `src/lib/supabase-config.ts` as
   `VAPID_PUBLIC_KEY` and run `node build.js`. It ships to every browser by
   design; it is not a secret. Leaving it empty is a supported configuration:
   background push simply stays off and Settings says so.

3. **Deploy the sender**:

   ```bash
   supabase functions deploy send-notifications --no-verify-jwt
   supabase secrets set VAPID_PUBLIC_KEY=<public>
   supabase secrets set VAPID_PRIVATE_KEY=<private>     # never commit this
   supabase secrets set VAPID_SUBJECT=mailto:you@example.com
   supabase secrets set CRON_SECRET=$(openssl rand -hex 32)
   ```

   `--no-verify-jwt` lets pg_cron call it without a user session; `CRON_SECRET`
   is what actually keeps it private.

   **Optional: "Remind me later" on bill reminders.** Deploy the snooze
   function and give both functions one shared signing secret:

   ```bash
   supabase functions deploy notification-snooze --no-verify-jwt
   supabase secrets set NOTIFY_ACTION_SECRET=$(openssl rand -hex 32)
   ```

   The service worker has no session, so each reminder carries a token the
   sender signed for that one device and reminder (valid 36 hours); the snooze
   function accepts nothing else. Without `NOTIFY_ACTION_SECRET` reminders
   simply have no Snooze button. Reminders come back about three hours later,
   on the next hourly run after that.

4. **Schedule it** — store the same `CRON_SECRET` in Supabase Vault, then run
   `supabase/push-cron.sql` in the SQL editor:

   ```sql
   select vault.create_secret('<your CRON_SECRET>', 'cf_cron_secret');
   ```

   The secret is deliberately *not* written into `push-cron.sql` — this
   repository is public, so the cron job reads it from Vault at call time
   instead. The script refuses to schedule anything if the Vault secret is
   missing. It then runs hourly (every hour is somebody's 8am — delivery time
   is per-device).

5. **Install the app to your home screen** on the phone and enable notifications
   in Settings. Android delivers to installed PWAs far more reliably than to a
   browser tab.

### How the scheduling works

The app owns all the money math. Whenever your budget changes it publishes a
rolling 90-day list of "on this date, say this" rows to `notification_schedule`
— one row per day that has bills due, with that day's bills itemised in the
row's `items`, so a busy day is one notification rather than eight;
the Edge Function only looks up today's rows for each device's timezone and
sends them. That avoids a second, drifting copy of the recurrence/override
logic in Deno — see the comment on `buildNotificationSchedule` in
`src/lib/push.ts`.

The consequence worth knowing: **the schedule only extends 90 days from the last
time you opened the app.** Open it once a quarter and you'll never notice; leave
it untouched for longer and background alerts stop until you next open it. The
one thing that isn't precomputed is whether a bill has since been marked paid —
the function re-checks `completed_occurrences` at send time, drops those bills
from the day's list, and re-words the message around what's left (skipping the
notification entirely if everything due that day is settled).

## Live calendar link

Settings → Notifications → *Live calendar link* gives the household a URL that
Google Calendar, Apple Calendar or Outlook can subscribe to. The app publishes
the calendar text (`save_calendar_feed`) whenever someone who can edit opens it
and the bills have changed; the `ics-feed` Edge Function serves it by the
random token in the URL. To enable it:

```bash
supabase functions deploy ics-feed --no-verify-jwt
```

`--no-verify-jwt` because a calendar app cannot sign in: the token is the
credential, and *New link* or *Turn off* revokes it. The `calendar_feeds` table
and its RPCs are in `supabase/schema.sql`.

## Hosting

GitHub Pages serves the repository root and cannot send response headers,
so the app has no clickjacking protection, HSTS or Permissions-Policy there.
Cloudflare Pages and Netlify can. The repository is ready for either; moving
is a decision for whoever owns the domain, and GitHub Pages keeps working
until then.

**What is published.** `node scripts/build-site.mjs` copies the site into
`dist/`: `index.html`, `sw.js`, the manifest, icons, `fonts/`, `images/`,
the privacy and terms pages, and `hosting/_headers`. It copies rather than
builds (the committed `index.html` is already checked against `src/` in CI),
so the host needs no `npm install`. `tests/site-dist.mjs` checks that every
file the app loads is in `dist/` and nothing else is, and a regression test
(`hosting:`) serves `dist/` with its headers applied, loads the app, starts
the service worker and checks another site cannot frame it.

**The headers** (`hosting/_headers`): `frame-ancestors 'none'` and
`X-Frame-Options: DENY`, HSTS, `nosniff`, a Referrer-Policy, COOP, a
Permissions-Policy that turns off camera, microphone, location and the like,
and `no-cache` on the page, the worker and the manifest. The page's main
Content-Security-Policy stays the `<meta>` that `build.js` writes; the header
adds only `frame-ancestors`, which a `<meta>` cannot carry.

**Cloudflare Pages:** Workers & Pages → Create → Pages → connect this
repository. Framework preset *None*, build command
`node scripts/build-site.mjs`, build output directory `dist`, production
branch `main`.

**Netlify:** Add new site → import this repository. `netlify.toml` already
sets the build command and the `dist` publish directory.

**After the first deploy, on the new address:**

1. Supabase → Authentication → URL Configuration: set *Site URL* to the new
   address and add it to *Redirect URLs*, or sign-up and password-reset
   emails will link to the old one.
2. If you set `ALLOWED_ORIGINS` for `ai-proxy`, add the new address.
3. `privacy.html` and `terms.html` link to the GitHub Pages address; update
   them if that address is going away.
4. A browser treats a new address as a new app. Each person signs in again
   there; the household comes back from the cloud. Things kept only on the
   device do not move: the personal AI key, display preferences, and
   notification permission (turn reminders on again in Settings →
   Notifications). Before switching anyone over, make sure everyone's changes
   have synced; Settings → Backup is the belt and braces.
5. Keep GitHub Pages up until everyone has moved, then turn it off (or replace
   `index.html` there with a page that links to the new address).

## Fonts, icons, manifest

- `fonts/*.woff2` — self-hosted Schibsted Grotesk (UI) and Spline Sans Mono (figures), variable, latin and latin-ext subsets, so the installed PWA has real fonts offline.
- `icon-192.png` / `icon-512.png` — generated from the app's own logo mark on its navy brand color.
- `manifest.json` — real PWA manifest (not a data: URI).

If you change the logo, regenerate these deliberately — they aren't produced by `build.js`.
