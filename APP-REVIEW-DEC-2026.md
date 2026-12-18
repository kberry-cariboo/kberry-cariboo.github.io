# App Review — December 2026

Against build `v195` (`c3b0e5a`), on 17 December 2026. This review follows
`FULL-APP-AUDIT.md` (September, `v190`) and the three UI audits. It doesn't
repeat what they fixed. Where an item from them is still open, it says so.

**How it was done.**
- Drove the built app in Chromium 160 at 1440 px and 393 px, in light and dark
  mode, against the regression fixture household. The clock was pinned to
  3 September and to today (17 December), because the year-end view behaves
  differently.
- Read the schedule engine, CSV import, entry form, delete/undo path, year
  roll-forward and the test suites.
- Ran the schedule engine against ten cross-year recurrence cases.
- Ran the full end-to-end pass locally, and confirmed it in CI:
  - build, typecheck (TypeScript 7), lint;
  - all 18 browser-free suites;
  - every SQL suite on Postgres 17 (in CI);
  - all five browser suites on Playwright 1.66: regression 219/219, cloud
    sync 34/34, layout sweep 217 screens, focus ring, settings sweep.

Each bug below was reproduced before it was listed. Severity uses the same scale
as the full audit:
- **S1**: broken, or data loss.
- **S2**: wrong data or output.
- **S3**: a papercut.

---

## 0. The ten things to do first

| # | What | Why | Size |
|---|---|---|---|
| 1 | ~~Fix the test fixture year before 1 January (§1.1)~~ ✅ | Every browser suite refuses to run in 2027, so CI goes red on every push | S |
| 2 | ~~Fix CSV day/month dates (§1.2)~~ ✅ | A Canadian bank export can file March transactions in January **2028** | S |
| 3 | ~~Make Today honest at year end (§1.3)~~ ✅ | In December the 90-day view claims "above threshold the whole way" over months it has no data for | S–M |
| 4 | ~~Add a data-invariant check on load and save (§5.3)~~ ✅ | It would have caught §1.2, and it guards every future import path | S |
| 5 | ~~Measure test coverage and set a floor (§5.1)~~ ✅ | Today nobody can say what is and isn't covered | S |
| 6 | ~~Unit-test the budget actions, CSV parsers and money formatting (§5.2)~~ ✅ | They write user data and have no tests of their own | M |
| 7 | ~~Design-system pass: type, numbers, colour, elevation (§2.1)~~ ✅ | The biggest visual lift for the effort | M |
| 8 | ~~Today as a real home screen, with **safe-to-spend** (§2.2, §4)~~ ✅ | The number people open a budget app for | M |
| 9 | ~~Desktop sidebar plus a ⌘K command palette (§2.6)~~ ✅ | Uses the empty width, makes everything one keystroke away | M |
| 10 | ~~Entry form v2: segmented type, category combobox, schedule chips (§2.5)~~ ✅ | The most-used form in the app | M |

All ten are done as of `v197`. What each delivered, and what was left out, is
noted under its section below.

---

## 1. Bugs

All of §1 is fixed in `v196`. Crossed-out titles are done; each says what
changed.

### 1.1 ~~S1 (for development): the browser suites stop running on 1 January~~ ✅

**Done (v196):** every browser suite now pins its page clock to 3 September of
the fixture year, and `CF_FAKE_TODAY` overrides it for sweeps. No suite reads
the machine's date, so the fixture no longer rolls forward. (The CI check for
bare `new Date()` in tests is not added.)

`tests/household-fixture.mjs` fixes `FIXTURE_YEAR = 2026`. The regression,
cloud-sync and settings suites read the real clock. Their guard (`regression.mjs`
line 90) exits with an error when today's year isn't the fixture year. From
1 January 2027, CI fails on every push, before a single test runs, and stays red
until someone edits the constant. The same thing happens again every year.

This is also why the last two CI runs failed. Two tests had real-clock
assumptions:
- the receipts test needed today to be in September;
- the Upcoming test needed 26 days of room before Dec 31.

Both now pin their own clock (commit `c3b0e5a`). The whole-suite guard is the
same problem at a larger scale.

**Fix:** pin every suite's page clock to a fixed day in the fixture year, the
way the layout sweep already does (`2026-09-03`). Let `CF_FAKE_TODAY` override
it for the date sweep. Never read the machine's date. Then the fixture doesn't
need rolling forward at all. A one-line CI check that fails when any test calls
`new Date()` without arguments would stop the problem coming back.

### 1.2 ~~S2: CSV import misreads day/month/year dates and can corrupt them~~ ✅

**Done (v196):** the date order is detected per file. When every date is
ambiguous, the mapping step shows a "Dates are written" toggle with a warning.
Impossible dates are rejected and show as "Couldn't parse this row". There are
33 new parser checks in `tests/csv-import.mjs`. (Remembering the answer per bank was added in v198, §3.)

`parseCsvDate` (`src/components/csv-import.tsx:52`) treats every `nn/nn/yyyy` as
month/day/year, and never checks that the month and day are in range:

| CSV value | Parsed as | What the app then does with it |
|---|---|---|
| `05/03/2026` (5 March, dd/mm) | `2026-05-03` | Files it on **3 May** without a word |
| `25/03/2026` (25 March, dd/mm) | `2026-25-03` | `parseDate` overflows month 25 to **3 January 2028** |
| `2026/13/40` | `2026-13-40` | **9 February 2027** |

Many Canadian banks export day-first dates. An out-of-range month lands the
transaction in a budget year you may not even have, so it doesn't show in the
preview's context. The code comment says a wrong guess is recoverable in the
preview. That holds for a plausible wrong date, not an impossible one.

**Fix:**
- Decide the order per file, not per row. If any value's first part is above 12,
  the file is day-first. If any second part is above 12, it's month-first. If
  every value is ambiguous, ask with a "Dates are: Day/Month · Month/Day" toggle
  in the column-mapping step, and remember the answer per bank.
- Reject anything that doesn't round-trip through `new Date(y, m-1, d)`.
- Show rejected rows in the preview as errors, not as dates.

Add unit tests for the parser (§5.2).

### 1.3 ~~S2: Today overstates what it knows at year end~~ ✅

**Done (v196), option 1:**
- The 90-day strip, Upcoming and the low point now project the next year from
  your repeating entries.
- A note says the next year isn't set up yet, with an **Add 2027** button.
- The low point only shows when it's below today's balance. Otherwise the tile
  reads "No dip".

Today has a 2026 household and no 2027 year configured. Then:
- **Next 90 days** runs to 17 March and says *"Above your $500.00 threshold the
  whole way"*, but there's no data after 31 December. The strip goes flat, and
  the sentence promises something the app can't see.
- **Upcoming** stops at Dec 31. In the test fixture it shows 2 items where 9
  exist.
- **Next low point** reads $56,025 while **Balance today** is $52,865. A "low
  point" above today's balance is confusing. It's the lowest balance *after
  today*, and the label doesn't say so.

**Fix (pick one):**
1. **Recommended:** project the next year automatically. Recurring entries
   already "carry forward automatically" (the roll-forward toast says so), so
   expand them into the next year for forecasting even before the year is
   formally added. Label that part of the strip *Projected*.
2. Or clip the claim: "Above your threshold through Dec 31. Add 2027 to see
   further", with an **Add 2027** button. The month strip already has one
   (`addNextYearInline`) from October; Today has none.

For the low point, show it only when it's below today's balance, or rename it
*Lowest ahead*.

### 1.4 ~~S3: "Settings → General" points to a page that doesn't exist~~ ✅

**Done (v196):** every mention now says **Settings → AI key**, and the
Insights button opens `#/you/ai`.

Five places tell you to add an API key in **Settings → General**. The page is
**Settings → AI** (`#/you/ai`):
- `forecast-plan.tsx:991` and `:1232` (the second is a button that opens
  Settings, not the AI page);
- `forms.tsx:256`, `csv-import.tsx:512`, `misc-ui.tsx:1081`, `dashboard.tsx:132`.

Point the link at `you/ai` and fix the wording.

### 1.5 ~~S3: AI "Describe it" can create a schedule the engine ignores~~ ✅

**Done (v196):** the AI fill keeps one weekday on a schedule that repeats
every 2+ weeks, and says so. It also rejects impossible dates.

The form locks the weekday picker when a weekly schedule repeats every 2+ weeks
(`forms.tsx:440`, `:507`). The natural-language fill (`forms.tsx:134`) doesn't
apply that rule. "Every 2 weeks on Monday and Thursday" saves with both days,
and `expandEntries` only honours several weekdays when the interval is 1
(`dates.ts:294`). The result is Mondays only, with no warning.

Either support several weekdays for any interval (the loop needs only a small
change), or normalise the AI result the way the form does and say so.

### 1.6 ~~S3: visual defects found on the way~~ ✅

- ~~**Dashboard cards clip their last row.**~~ ✅ The cards fade at the bottom
  only while more is below. *Top expense categories* and *Budget
  vs Actual* cut a row in half at the bottom edge (desktop, December). Use a
  fade-out with "Show all", or let the card grow.
- ~~**The Plan search placeholder is cut off:**~~ ✅ Now "Search Plan". "Search goals and de…". Shorten
  it to "Search Plan".
- ~~**The mobile month strip still clips "May"**~~ Not a bug: on a second
  look this is the strip's intended edge fade, and it scrolls the selected
  month to the centre. at the left edge, and doesn't
  centre the selected month (open since the full audit §3.4).
- ~~**The 90-day strip is a flat grey block**~~ ✅ Its heights now run from
  the horizon's low point to its high. in both themes. Its y-axis starts
  at $0 while the balance moves between $40k and $56k (open since §3.2).

### 1.7 Fixed in this round (for the record)

- **Deleting a repeating entry wiped every year it had run in.** Fixed: an
  entry that has already run now ends the day before the delete, and keeps its
  history. Entries with no past dates are still removed (commit `ebe3bae`).
- **Two date-dependent browser tests**, which caused the last two red CI runs
  (`c3b0e5a`).
- **Dependencies:**
  - React 19.3.1, Supabase client 2.120.1;
  - TypeScript 7 for the typecheck;
  - Playwright 1.66, Node 26 LTS;
  - web-push 4 (that import would have crashed the notifications function when
    deployed);
  - a critical `cross-spawn` advisory.
- **Accepting a drift suggestion left the bill on the list** when its next due
  date was still ahead this month: the old half of the split ended after today
  with nothing left to charge. It now counts as finished (`v196`), found while
  pinning the test clocks.
- **Found by the new tests in `v197`:**
  - an unknown locale lost its currency symbol (`tests/format.mjs`);
  - the activity log named the wrong entry when an entry id contained a dash
    (`tests/budget-actions.mjs`);
  - the Help screenshot generator wrote `help-shots.js` beside the real
    `help-shots.ts`, and the build would bundle the stale file. Help then
    crashed on its first screenshot. `tests/help-shots.mjs` now refuses the
    stray file.

---

## 2. UX and visual design

The foundations are strong: tokens, focus rings, reduced motion, 44 px targets,
landmarks, routes for every screen, and a clean dark theme. What's missing is
hierarchy and colour. Every screen has the same visual weight, and the data
itself is grey. Since no change is too big, the proposals below go further than
the September audit.

### 2.1 ~~Design system (foundation for everything else)~~ ✅

> **Done (v197).** Numbers use the sans face; mono is kept for the build tag
> only. Money shows a true minus (U+2212). Envelope category names are now
> the stronger text. The type scale collapses to 12 / 14 / 16 / 20 / 24 /
> 32 px. Balance charts are brand green with gradient fills and a fitted
> y-axis. There is one `--shadowCard` token, cards use 16 px corners, and
> the Today balance tweens over 150 ms (off under reduced motion).
> **Changed from the proposal:** tabular figures were tried and taken out.
> In Schibsted Grotesk they widen commas and points too, so `$40,685.00`
> read as `$40 , 685 . 00`. Columns are right-aligned, so proportional
> digits still line up well enough. Expense and threshold colours were left
> as they were.

- **Numbers in the sans face with tabular figures**, not monospace. The
  ledger, Upcoming and Envelopes read like a terminal. Use the sans face with
  `font-variant-numeric: tabular-nums` for column alignment. Keep mono for the
  build tag only.
- **A true minus sign** (`−$55.00`, U+2212) and consistent signs. The Flow list
  shows expenses unsigned in an Expense column, while Today and Entries show
  `-$55.00` with a hyphen.
- **Hierarchy: the thing first, the number second.** In Envelopes the category
  name is 10 px grey and the amount is 16 px bold. Scanning for "Food" is the
  task, so the name should be the stronger of the two. The same goes for
  category chips in Flow (11 px).
- **A type scale:** 12 / 14 / 16 / 20, plus a 32 px display size for balances.
  Today has eight sizes in one screen.
- **Colour in data:**
  - brand-green gradient fills under balance lines;
  - coral only below the threshold;
  - income green, expenses a muted coral, everywhere.
  The Running balance, Projected balance and 90-day charts are all grey.
- **Elevation:** one soft shadow token and a 14–16 px radius, with fewer 1 px
  borders. Cards on Today are border-only and blend into each other.
- **Motion:** a 150 ms number tween when a balance changes (mark paid, undo).
  It tells you something happened. `prefers-reduced-motion` is already wired.

### 2.2 ~~Today~~ ✅

> **Done (v197).** Today leads with the balance at 32 px and the month's
> delta, followed by **Safe to spend** until the next payday (§4.1), the next
> low point, what is still due this month, and the 90-day strip.
> Upcoming is left-aligned, and a "Mark paid" label appears on hover with a
> mouse. The charts moved to a new **Reports** page (sidebar, bottom of
> Today, key `5`), and Customize works per page.
> **Done (v198):** the two-column desktop layout — from 1200 px, Upcoming
> sits beside an *Alerts and insights* column (ending soon, drift, what
> changed, net worth). Swipe right to mark paid already works on Upcoming,
> which uses the same swipeable ledger row as Flow.

Today is three stat tiles, a list and then a full analytics dashboard. Make it
answer *"am I OK until payday?"* at a glance, and move the analytics to its own
place.

- **Hero:**
  - *Balance today* at 32 px;
  - beneath it, **Safe to spend until payday** (§4.1) and a delta ("+$3,090
    this month");
  - then a real sparkline: auto-scaled y-axis, a shaded band below the
    threshold, dots on paydays and big bills.
- **Upcoming:** left-aligned; on desktop, two columns (*Upcoming* beside
  *Alerts & insights*). Today it sits centred in a full-width card with
  ~180 px of empty gutter.
- **Mark paid:** swipe right on mobile (the `design/` redesign sketches it). On
  desktop, a visible "Mark paid" on hover. Empty circles alone don't say what
  they do.
- **Move the charts** (Running balance, Surplus/Shortfall, Income vs Expenses,
  Top categories, Income sources, Budget vs Actual, Monthly summary) to a
  **Reports** tab, or behind "Year at a glance ›". Today is 2,900 px tall in
  December.

### 2.3 ~~Flow~~ ✅

> **Done (v198).** The month is a header, `‹ September 2026 ▾ ›`; pressing
> the name opens a grid of the twelve months, which keeps the closing
> balance on each, the months under the threshold and the months a search
> matches. Swiping the ledger still changes month. The month summary reads
> *surplus · in · out · closes* on one line and sticks under the header on
> desktop. Categories in the list are a dot plus text at the description's
> size. The calendar shows each day's net in the corner (balance on hover)
> and tints spending days by how heavy they are. The curve was already
> auto-scaled and coloured.
> **Done (v206):** below 1200px the list shows one signed Amount column
> where Income and Expense were — in the place of whichever came first in the
> member's own order, which is left untouched (`mergeAmountCols`). Dragging
> across the curve (or two date pickers under it, for the keyboard) shades the
> range and sums it: both balances, money in and out, the low point and the
> biggest payment (`src/lib/curve-compare.ts`).

- **Merge the month strip into the header** as `‹ September 2026 ›` with swipe,
  and drop the 12-pill row. It costs 50 px, clips on mobile, and never shows
  the year.
- **Make the surplus bar the month summary:** income, expenses, surplus and
  closing balance in one compact sticky row.
- **List:** show category as a coloured left edge or a small dot plus text in
  the same size as the description. Collapse the separate Income/Expense
  columns into one signed Amount column on narrow desktops.
- **Calendar:** good already. Add a heat tint for heavy days, and the day's net
  in place of the repeated balance on every cell (the balance belongs on hover).
- **Curve:** auto-scale the y-axis, colour it, and drag across two dates to
  compare.

### 2.4 ~~Envelopes~~ ✅

> **Done (v198).** Each row is the name and bar, the figure (`$0.00 /
> $560.00 ›`), and one quiet line under it: "$520.00 scheduled · $40.00
> free", or in coral "$60.00 over plan". Bars are green when the plan lands
> exactly on the target, amber inside the last 10%, coral when over. A
> chevron says the row opens. **Move money…** (row menu) lowers one target
> and raises another by the same amount, with undo. Tests:
> `tests/money-tools.mjs` and a browser test.

- **Simplify the right column.** It currently reads `$0.00 / $560.00 +$520.00
  scheduled $40.00 unplanned`: four numbers in two sizes. Proposal: name and a
  bar on one line; under it, "$520 scheduled · $40 free of $560". When there's
  an overspend, one coral line: "$60 over plan".
- **Colour states:** a full green bar for "fully spent as planned" (Housing is
  currently grey), amber when close, coral when over.
- **Make "tap to see payments" visible** with a chevron (done, v198).
- **Move money between envelopes** (done, v198).

### 2.5 ~~Entry form~~ ✅

> **Done (v197).** The type is an *Expense · Income · Transfer* switch. The
> amount comes first, large, with the currency symbol inside the field. The
> category is a searchable combobox with colour dots and the three most
> recent at the top, and it remembers the last category per description.
> Schedule chips (*Once · Weekly · Every 2 weeks · Monthly · Yearly ·
> Custom…*) replace the Repeats toggle, with a live sentence such as "Every
> second Thursday · next Sep 3 · ends never". *Save as template* moved into a
> ⋯ menu. Tests: `tests/entry-form.mjs`.
> **Done (v198):** the amount takes a sum — `120+45`, `3*12.50` — shows
> "= $165.00" under the field, and keeps the answer when you leave it.
> **Done (v206):** on a touch screen the amount field shows a keypad with
> `+ − × ÷` (`keypad.tsx`) instead of the system's decimal pad, with a
> *Keyboard* key to switch back that is remembered per device. Every date field
> is now `DateField`: text in the household's number locale (2026-09-03,
> 03.09.2026, 03/09/2026), accepting ISO or eight bare digits too, with the
> browser's calendar behind a button.

The form is a stack of native controls. This is the screen to make delightful.

- **Type:** a segmented control *Expense · Income · Transfer*, not a `<select>`.
- **Category:** a searchable combobox with colour dots and the three most
  recent at the top. Remember the last category per description (Hydro →
  Utilities).
- **Amount:** large, first, with the currency symbol inside the field. On
  mobile, a calculator-style keypad with `+`/`−` for splitting a bill.
- **Schedule:** chips — *Once · Weekly · Every 2 weeks · Monthly · Yearly ·
  Custom…* — and a live sentence ("Every second Tuesday · next Sep 8 · ends
  never"), replacing the Repeats toggle that opens more fields.
- **Date:** follows the locale (en-CA shows `yyyy-mm-dd`). Today it's
  `mm/dd/yyyy`.
- **"Describe it" first:** one prominent field with a sparkle button, which
  fills the structured fields below.
- **Footer:** *Save* as the primary action and *Cancel* secondary. Move
  *Save as Template* into a ⋯ menu.

### 2.6 ~~Navigation and shell~~ ✅

> **Done (v197).** A desktop sidebar appears at **1400 px**, not 1280: the
> layout's breakpoint ladder allows only 1000 / 1200 / 1400. It holds Today,
> Flow, Envelopes, Plan and Reports, then Alerts, Settings and Help. The
> **⌘K / Ctrl K** palette jumps to any screen or Settings section, finds an
> entry, adds one, switches year and exports a backup. Number keys 1–5 open
> the main pages.
> **Done (v198), with your changes to the shell:** the sidebar starts at
> 1200 px and folds to an icon rail (the arrow at its foot, or `[`), remembered per
> device. The logo and year sit at the far left of the header; Alerts is a
> bell beside the avatar; content and footer use the full width. A sync chip
> beside the bell appears while a save is in flight ("Syncing") or after one
> failed ("Not saved"); the offline chip covers offline. The avatar menu
> shows the household's name.
> **Not done:** year and account switchers in the sidebar — the year stays
> beside the logo, where you asked for it.

- **Desktop sidebar** at ≥1280 px: Today, Flow, Envelopes, Plan, Reports,
  Alerts, Settings, with the year and account switchers at the bottom. At
  1440 px the 1120 px content column leaves 320 px empty.
- **⌘K command palette:** jump to any screen, find an entry, "Add expense…",
  "Switch to 2027", "Export backup". The route table and shortcut system
  already exist.
- **A persistent sync indicator** beside the avatar (✓ Saved · ↻ Syncing ·
  ⚠ Offline).
- **The avatar menu:** show the member's name and household on desktop.

### 2.7 ~~Smaller polish~~ ✅

> **Done (v198).** Entries: no Type column; schedules read "Weekly", "Every
> 2 weeks", "Every 3 months"; active filters show as removable chips with
> *Clear all*; column grips appear only on hover. Goals' empty state offers
> an example sized to the household (three months of its spending) and
> *Suggest a goal*. The Insights notice gives the two set-up options one
> line each, linking to Settings → AI key. The footer's build tag opens
> **What's new** (kept by hand in `src/lib/whats-new.ts`, checked against
> the build number, rather than generated from commit titles). `theme-color`
> is set for both schemes, and the manifest has *Add entry*, *Today* and
> *Envelopes* shortcuts.

- **Entries:**
  - drop the Type column (colour and sign already carry it);
  - "Every 1wk" → "Weekly", "Every 2wk" → "Every 2 weeks";
  - six filter controls → a filter bar with removable chips;
  - show column drag handles on hover only.
- **Empty states:** Plan → Goals could show an example ("Emergency fund —
  $6,000 by June") and *Suggest a goal*.
- **Insights:** the "not set up" notice should link straight to Settings → AI
  (§1.4) and explain the two options in one line each.
- **"What's new":** link the build tag to a sheet generated from commit titles.
- **`theme-color` for both schemes**, and manifest `shortcuts` (Add entry,
  Today, Envelopes).

---

## 3. ~~Usability~~ ✅

> **Done (v198).** All six:
> - Deleting a repeating entry that has run offers **End it today**, **End
>   it on…** and **Delete everywhere, including past years** (type
>   "delete").
> - Editing one asks **Apply changes from**: this month, a month you pick, or
>   all time.
> - From 1 December, Today shows **Set up 2027** with a three-step sheet:
>   opening balance, one-offs to copy (untick any), targets.
> - CSV import remembers each bank's columns, sign and date order (keyed on
>   the header row), and the preview counts *new · likely duplicates ·
>   already scheduled*.
> - Undo now covers marking paid (one or many), skipping a date and adding a
>   year.
> - A ⌘K entry result opens its editor; on Entries, Enter in a search with
>   one match does the same.

- **Deleting repeating entries (after this round's fix).** Delete now *ends* a
  repeating entry that has run. To remove one completely you have to delete it
  twice: once to end it, then again, since an ended entry is removed. Make the
  dialog explicit with three choices:
  - **End it today** (default);
  - **End it on…** (date picker);
  - **Delete everywhere, including past years** (danger, typed confirmation).
- **Editing repeating entries** already splits at the current month. Offer the
  same "From when?" choice there (this month · a date · all time). It's the
  mental model people have for calendars.
- **Year rollover:** from 1 December, show one card on Today: "Set up 2027 —
  your recurring entries carry over; review one-offs and targets". It's a
  three-step sheet: confirm the opening balance, review copied one-offs,
  review targets.
- **CSV import:** remember the column mapping and date order per bank (the
  file name or header row is a good key). Show a running count of "new ·
  likely duplicates · already scheduled".
- **Undo everywhere:** deletes, bulk recategorise and category removal have
  undo. Mark paid, skip occurrence and year roll-forward should too.
- **Search results** should open the entry's editor directly, not just filter
  the list.

---

## 4. New features

Ranked by value for effort, given what the app already computes.

> **Done (v199):**
> - **Auto-projected next year:** Today already projected it (v196); now the
>   low-balance banner and push notifications read the same forecast, so a
>   dip in early January is caught before the year is added.
> - **Subscriptions audit:** Reports → Subscriptions (`src/lib/subscriptions.ts`).
>   Repeating expenses with a subscription-like name, or ≤ $100 charged monthly
>   or less often, with the next twelve months' cost, a total, and price rises
>   (an edit "from this month on" to a higher amount, or recorded payments above
>   the entry). Edit opens the entry.
> - **Bills calendar:** Settings → Notifications → *Download calendar (.ics)*
>   (`src/lib/ics.ts`): one all-day event per unpaid bill in the next twelve
>   months, projected years included, optional income, stable UIDs so a newer
>   file updates rather than duplicates. A subscribable feed URL needs a server
>   endpoint and is still open.
> - **OFX/QFX import** (`src/lib/ofx.ts`): SGML 1.x and XML 2.x, read into the
>   same preview as CSV (duplicates, categories, AI suggestions), no mapping.
> - **Goals v2 (v200)** (`src/lib/goals.ts`): milestone ticks at 25/50/75%
>   and the next milestone under each bar, a toast when funds pass one, each
>   goal's projected funding day marked on the Curve, and *Move <month>
>   surplus…*, which splits last month's surplus across goals (behind their
>   date first, each up to what it needs) and can record it as entries
>   leaving the balance. Offered once a month per device. Not automatic: a
>   rule that moves money on its own needs a server job and a per-goal
>   setting, which can follow.
> - **Canadian tax helpers (v201)** (`src/lib/tax.ts`, Plan → Tax): RRSP, TFSA
>   and FHSA room per person and year, counted against what the budget schedules
>   in a linked category, with a warning (and the 1%-a-month cost) before a
>   contribution goes over; estimators for each from year of birth, last year's
>   income or past FHSA contributions; RRSP contributions in the first 60 days
>   of the next year. Categories take a tax tag (donations, medical, child
>   care, …) and the Tax summary totals the year by return line, printable and
>   as CSV. New `tax_rooms` table and `categories.tax_tag` column —
>   **run `supabase/schema.sql`**.
> - **Ask your budget (v202)** (`src/lib/ask.ts`, top of Plan → Insights, and
>   *Ask your budget…* in Jump to): the question goes to Claude with a compact
>   summary (balance, twelve months, categories, entries, goals). A
>   hypothetical comes back as structured changes, which the app runs through
>   the same forecast as everything else (`evaluateWhatIf`) — the verdict box
>   is the engine's, not the model's. Follow-ups carry the last three turns.
> - **Split / shared expenses (v203)** (`src/lib/split.ts`, Plan → Shared): a
>   cost one person paid, split equally, by amount or by percent between any
>   names (not only members), optionally started from a budget payment.
>   Balances are simplified to the fewest payments; *Settle up* records one.
>   New `shared_items` and `shared_shares` tables — **run `supabase/schema.sql`**.
> - **Receipt inbox (v204)** (`src/lib/receipt-inbox.ts`): the installed app is
>   an Android share target (`manifest.json` `share_target`); the service
>   worker catches the POST, parks the images in a `cf-share-inbox` cache and
>   redirects to `?receipts=1`, where the page moves them into an on-device
>   inbox (IndexedDB). *Add photos* covers iOS and desktop. Each receipt is read
>   by AI or typed in, matched to unpaid bills (±10% / ten days, a shared word
>   in the name breaks ties), then filed onto one — attachment, actual amount,
>   paid — or added as a one-time expense. Email-in is not done: it needs an
>   inbound-mail provider (Postmark, SendGrid or Mailgun) wired to an Edge
>   Function, and receipts in Supabase Storage first.
> - **Entry history with restore** (`src/lib/entry-history.ts`): entry lines in
>   Activity carry the entry's id and, for an edit, end or delete, the version
>   before; *Open* and *Restore* sit on the line. Stored server-side in a new
>   `entry_versions` table — **run `supabase/schema.sql` to add it**; until
>   then, saved versions last until the next reload from the server.

| # | Feature | Why | Size |
|---|---|---|---|
| 1 | ~~**Safe to spend until payday**~~ ✅ | Balance − bills before the next income − threshold. All inputs exist. The headline number for Today | S |
| 2 | ~~**Auto-projected next year**~~ ✅ (§1.3) | Forecasts, alerts and Upcoming work across New Year without any setup | S–M |
| 3 | ~~**Subscriptions audit**~~ ✅ | Find recurring small debits, show the annual cost, flag price rises. The drift detector already does the maths | S |
| 4 | ~~**Bill calendar feed (ICS)**~~ ✅ (download, and a live link to subscribe to — v205) | Bills in the calendar you already use; notifications reach one device only | S |
| 5 | ~~**OFX/QFX import**~~ ✅ beside CSV; open banking (Flinks or Plaid) still to come | Reconciling actuals by hand is the biggest chore. OFX has unambiguous dates (§1.2) | M / L |
| 6 | ~~**Reports tab**~~ ✅ (the charts; new reports still to come) | The analytics now on Today, plus year-over-year, category trends and a printable year-end summary | M |
| 7 | ~~**Goals v2**~~ ✅ | Auto-fund from surplus, a projected completion date on the curve, milestones | M |
| 8 | ~~**Canadian tax helpers**~~ ✅ | RRSP/TFSA/FHSA room tracker, tax-deductible tags, a year-end PDF | M |
| 9 | ~~**Ask your budget**~~ ✅ | Chat over the household's data through `ai-proxy`, answered with the what-if engine ("Can we afford $2k in March?") | M |
| 10 | ~~**Split / shared expenses**~~ ✅ | "Who paid, who owes" between household members | M |
| 11 | ~~**Receipt inbox**~~ ✅ | Android share target and email-in, read by AI into a draft occurrence | M |
| 12 | ~~**Entry history with restore**~~ ✅ | The activity log and override history already exist; link a log line to the entry and offer "Restore this version" | S |

---

## 5. Bugs and data safety: tests

The suites are large: over 600 checks across 38 files (353 browser-free, 219 regression, 34 cloud-sync, plus the SQL suites), plus a 217-screen layout
sweep. They're also disciplined (pinned versions, vendor hashes, contrast and
motion checks). The gaps are measurement, and some modules that write data
without tests of their own.

### 5.1 ~~Measure coverage, then hold a floor~~ ✅ (unit suites)

> **Done (v197).** `npm run coverage` runs the fast suites under `c8` and
> reports per file. CI fails if function or branch coverage for `src/lib` or
> `src` drops below `tests/coverage-floor.json` (1-point tolerance;
> `--update` raises the floor).
>
> **Done (v207): browser coverage.** `npm run coverage:browser` runs the
> regression suite with Chromium's V8 coverage on (`CF_BROWSER_COVERAGE`,
> `tests/browser-coverage.mjs` folds each page into one running total per
> shard), re-bundles the app with a sourcemap using `build.js`'s own esbuild
> options, maps the counts back to `src/`, and merges them with the unit
> report into `.coverage/combined/report`. It is a weekly report
> (`.github/workflows/coverage.yml`, HTML kept as an artifact), not a gate:
> under coverage the browser run is the slowest thing CI would do.
> First full run (v207), functions / branches / lines: browser suite alone
> `src/components` 53.9% / 76% / 85.4%; both kinds together `src/lib`
> 90.4% / 83.8% / 95.1% and `src` 64.6% / 79.8% / 91.8%. Least reached by
> the browser suite: the quarantine panel, Plan, the Curve page, Tax and
> Shared.

Nothing reports coverage today, so "full coverage" can't be checked.

- **Unit suites:** `tests/load-src.mjs` bundles with esbuild. Emit an inline
  sourcemap there and run the fast group under `c8`. That gives per-file line
  and branch coverage for `src/lib`.
- **Browser suites:** collect Chromium's V8 coverage
  (`page.coverage.startJSCoverage()`) in `regression.mjs`, map it through a
  sourcemap built by `build.js --coverage`, and merge it with the unit report.
- **Gate in CI:** start at the measured figure and ratchet it up. Aim for 90%+
  branches on `src/lib` (the logic that touches money and dates) and 70%+
  overall. Chasing 100% on UI components isn't worth it; covering every
  data-writing path is.

### 5.2 ~~Add unit tests where data is written~~ ✅

> **Done (v197):** `tests/budget-actions.mjs` (47 checks; it found a bug in
> override log names for ids with dashes), `tests/csv-import.mjs` (33), and
> `tests/format.mjs` (44; it found an unknown locale losing its currency
> symbol).
>
> **Done (v207):** `tests/sync-backup-ai.mjs` (49 checks): the backup file
> (every backed-up field, reading back unchanged, an old dollars file read as
> cents once), what restore and sync accept per field, the receipt-image
> strip / collect / re-attach round trip, debt figures, the receipt store and
> the sync base on `fake-indexeddb` (and with IndexedDB refused), and Claude's
> replies: refusals, cut-off and non-JSON replies, API and proxy errors (a
> proxy error is never quietly retried on the person's own key), and
> "Describe it", now `src/lib/ai-entry.ts`, turning a reply into form fields.

| Module | What it does | Tested today | Add |
|---|---|---|---|
| `app/use-budget-actions.ts` | Add, edit (split), delete/end, undo, mark paid, roll-forward | Browser only | Extract the pure parts (as `expireDateForDelete` now is) and unit-test delete/end/undo, split-and-remap, roll-forward |
| `components/csv-import.tsx` | `parseCsv`, `parseCsvDate`, `parseCsvAmount`, duplicate detection | Browser only | Table tests: quoted fields, CRLF, BOM, `(42.50)`, `1,234.56`, dd/mm and mm/dd files, invalid dates (§1.2) |
| `lib/format.tsx` | Money and date display across locales | None | en-CA / en-US / fr-CA, negatives, zero, large values, the U+2212 change (§2.1) |
| `lib/household-sync.ts` (1,554 lines) | Load, save, field versions, realtime | Browser + SQL | Unit-test the payload builders and conflict resolution with a fake Supabase |
| `lib/ai.ts` | Parses model replies into entries | None | Malformed JSON, missing fields, out-of-range values, the §1.5 weekday case |
| `lib/receipt-store.ts` | IndexedDB receipts | None | `fake-indexeddb`: put/get/delete, quota errors |

### 5.3 ~~Defend the data itself~~ ✅

> **Done (v197):** `src/lib/invariants.ts` runs on every change to the
> entries list. Small slips (fractional cents) are repaired in place.
> Broken records (unreal dates, an end before the start, duplicate ids,
> non-numeric amounts) are taken out of the budget, logged to the activity
> feed and kept under Settings → Backup to download or discard; they are
> never saved back. Override keys that name a missing entry are reported
> but not removed. Tests: `tests/invariants.mjs`, plus a cloud-sync case.
>
> **Done (v207):**
> - **Property-based tests** (`tests/properties.mjs`, fast-check, 200 cases a
>   property locally and 2,000 in CI): expansion stays inside each entry's
>   dates and year, with unique ids, and a list expands to the union of its
>   entries; an edit "from this month" never changes a date before the split,
>   and every date after it is the edited one; ending a repeating entry keeps
>   every day before today and nothing after; copying a year forward twice
>   does nothing the second time and never touches the source year or an
>   envelope already set; the sync merge keeps the same rows whichever device
>   merges first, and keeps every change when nothing clashed. Each property
>   was checked by breaking the code it guards. **It found a bug:** copying a
>   year forward for an entry that repeats more than monthly, with a date
>   edited in the source year, flip-flopped that date's amount on every run
>   (the date-for-date copy and the month-profile mirror disagreed, and only
>   the first run kept them apart). Fixed in `src/lib/year-copy.ts`, with an
>   example test in `tests/year-copy.mjs`.
> - **Server-side validation** (`cf_payload_problems`, `tests/payload-validation.sql`,
>   30 checks): every live save is checked against the same rules the app
>   holds its own data to (real ISO dates, whole cents, an end not before the
>   start, schedules and weekdays that exist, unique ids, override months
>   and days in range). A failing save is refused whole, with the reasons,
>   before anything is written. Until now the save coerced: an unreadable
>   start date silently became today.
> - **Nightly server backups** (`household_backups`, `tests/server-backups.sql`):
>   pg_cron copies each household that changed since its last copy at
>   09:17 UTC, keeping thirty. Settings → Backup lists them, with *Back up
>   now* and a *Restore* on each that goes through the usual confirm-and-undo.
>   Receipt photos are not copied (they are not touched by a bad save).
>   **Run `supabase/schema.sql`, with pg_cron enabled** (Database →
>   Extensions) for the nightly job; without it, only *Back up now* takes them.

- **An invariant check on load and before every save:**
  - dates are real `YYYY-MM-DD`;
  - amounts are integer cents;
  - ids are unique;
  - `recurEnd ≥ startDate`;
  - every override key names an entry that exists.

  In development, fail loudly. In production, log to the activity feed and
  quarantine the bad record rather than saving it. This turns a whole class of
  bugs (§1.2 included) from silent corruption into a visible error.
- **Property-based tests** (`fast-check`) for the engine's laws:
  - expanding year by year equals expanding the whole range;
  - `splitEntryEditFromCurrentMonth` never changes a past occurrence;
  - roll-forward is idempotent;
  - the sync merge gives the same result in either order.

  Ten hand-written cross-year cases passed in this review; generated cases
  would cover thousands.
- **Server-side validation** of nested fields (still open from the full audit
  §2.5): the schema should reject what the client's types reject.
- **Automatic versioned backups:** a nightly server-side snapshot per
  household, keeping 30, with "Restore from 3 days ago" in Settings → Backup.
  Today the only backup is a manual export.
- **From the full audit:**
  - ~~TypeScript `strict` mode (§2.1)~~ ✅ (v207) — `strict` is on except
    `strictNullChecks` and `noImplicitAny`, which report about 2,350 errors in
    older code. `tests/strict-ratchet.mjs` holds each file to its count in
    `tests/strict-baseline.json` in CI: no file may get worse, a new file must
    be clean, and eight small files were brought to zero to start.
  - receipts in Supabase Storage rather than `bytea` (§1.7) — **not done,
    deliberately.** It needs a Storage bucket and its policies set up on the
    project, which no test here can stand in for, and the reason to move —
    re-downloading images — is already answered by the SHA-256 manifest
    (`load_household` sends fingerprints, devices fetch only what they lack).
    Worth doing with email-in receipts (§4.11), which need it anyway.
  - IndexedDB as the working copy (§2.3) — not started.

---

## 6. Suggested order

1. **Before 1 January:** §1.1 (fixture clock). Ship §1.2 (CSV dates) and §1.4
   (Settings link) as a small patch.
2. **Next:** §1.3 / §4.2 (projected next year) and §4.1 (safe to spend). Then
   §5.1–5.3 (coverage, unit tests, invariants), so the redesign has a safety
   net.
3. **Design program:** §2.1 design system → §2.2 Today plus the Reports tab →
   §2.5 entry form → §2.6 sidebar and command palette → §2.3–2.4 Flow and
   Envelopes.
4. **Features:** subscriptions audit and ICS feed (small wins), then OFX import,
   Goals v2, tax helpers and Ask your budget.
