# UX, Design and Engineering Review — December 2026 (second pass)

Against build `v208`, on 18 December 2026. This follows `APP-REVIEW-DEC-2026.md`
and doesn't repeat what it fixed.

**How it was done.**
- Drove the built app in Chromium at 1440 px, 820 px and 393 px, in light and
  dark mode, over 30 routes plus the add-entry, edit-occurrence, command
  palette, alerts and sign-in flows, against the regression fixture household.
- Read the source for structure, layering, inline styles and CSS.
- Audited the Supabase schema (RLS, `SECURITY DEFINER` functions), the three
  Edge Functions, the service worker and the CSP.
- Ran every suite: build, typecheck, lint, 44 browser-free suites, 15 SQL suites
  on Postgres 17.12 (the production version), and the browser suites
  (regression, cloud sync, layout sweep, focus ring, settings sweep), plus a
  computed-style diff of all screens.

Severity: **S1** broken or data loss · **S2** wrong or misleading · **S3**
papercut. Size: **S** under an hour · **M** a day · **L** several days.

---

## Part A — What this pass fixed

### A.1 Security

| What | Severity |
|---|---|
| `notification_schedule_items` and `cf_migrations` had no row level security. With Supabase's default grants, any signed-in user could read every household's upcoming bill names and amounts through the REST API | S1 |
| `send-notifications` asked for an `items` column that doesn't exist, so every digest push failed | S1 |
| Notification URLs from the client went into the push payload unchecked. They are now limited to same-site `./…` paths in SQL, and the service worker only opens URLs inside its own scope | S2 |
| CSV export didn't neutralise formula cells (`=`, `+`, `-`, `@`). A description like `=HYPERLINK(…)` ran when the file was opened in Excel | S2 |
| CSV import kept the byte-order mark, so the first header of an Excel export didn't match | S3 |
| The cron secret was compared with `!==`, which leaks timing. It now uses a constant-time compare | S3 |
| The AI proxy turned an upstream 401/403 into a 401/403 for the user, which looked like a sign-in problem. It is now a 502 | S3 |

New guards: `tests/rls-coverage.sql` fails if any public table lacks RLS.
`tests/notification-schedule.sql` checks the schedule save and URL filter.

**Checked and fine:** all 44 `SECURITY DEFINER` functions set `search_path`. Every
function that acts on a household checks membership, except `load_household`
and `enforce_member_self_update`, which are safe as written. The CSP pins
every inline script by hash. `npm audit` reports no vulnerabilities.

**Known limits, not changed:**
- ✅ **The browser-held Anthropic key.** When the AI proxy isn't deployed, the key
  sits in `localStorage`. The CSP limits where it can be sent, but the
  proxy is the right default. Consider hiding the direct-key option behind
  "Advanced".
- ◐ **No clickjacking header.** GitHub Pages can't send `frame-ancestors`, and a
  meta tag can't set it. Moving hosting to Cloudflare Pages or Netlify would
  allow real headers (`frame-ancestors`, HSTS, `Permissions-Policy`). **Decided
  against:** hosting stays on GitHub Pages, which is free. Mitigated in the
  page instead: framed by another site, the app renders nothing but a notice
  with a link to open it in its own tab (see Part G).
- ✅ **Unvalidated AI objects.** The AI proxy passes the `thinking` and
  `output_config` objects through as sent. Allow-list their keys.
- ✅ **Untested Deno code.** `send-notifications` has no unit test of its own. Its
  item mapping is covered only through the SQL test.

### A.2 Dependencies and models

- Playwright is now 1.66.1, TypeScript 7 is 7.1.2, and `upload-artifact` is v7.
  TypeScript 6 stays at 6.0.3 because `typescript-eslint` requires < 6.1.
- AI calls now use `claude-opus-5-5`, with adaptive thinking and an explicit
  effort level. Refusals fall back on the server (`fallbacks: "default"`).
  The proxy still accepts `claude-opus-5` for installed older clients.

### A.3 Structure and CSS

- **Static inline styles.** All 53 are now classes, and
  `tests/inline-styles.mjs` stops new ones. Inline styles that remain are
  computed values only.
- **One utility layer.** It is grouped by Display, Flex, Sizing, Spacing, Type
  and Colour, under one naming scheme (`c-<token>`, `fs-<step>`, `mb-<step>`).
- **Layering is enforced.** `tests/layering.mjs` keeps `lib/` from importing
  components or the app shell.
- **Modules moved to match the layering:**
  - `toast` → `lib/toast.ts`
  - `ExportBar` → `components/export-bar.tsx`
  - quarantine storage → `lib/quarantine.ts`
- **Contrast.** The red alert dot in dark mode was white on red at 3.0:1. It now
  uses `--inkOnDanger`.
- **Strict typing.** Errors are down from 2348 to 2320, and `format.ts` is now
  fully strict.

### A.4 Tests

- **New suites:** push schedule (19 checks), backups and quarantine (11),
  layering, inline styles, RLS coverage, notification schedule. Each runs as
  its own CI step.
- **Coverage floor.** It was re-based now that `push.ts` is measured: lib
  functions 66.3 %, branches 85.9 %.

---

## Part B — UX and design opportunities

### B.0 The ten to do first

All ten are done (see Part D). The rest of Part B is done too, including the larger items in §B.6 and Snooze (Part F). Part E says what each became; ✅ marks done, ➖ marks a change that was reconsidered.

| # | What | Why | Size |
|---|---|---|---|
| 1 | ~~Show money dates the way people read them (§B.1.1)~~ ✅ | `2026-09-22` and `yyyy-mm-dd` placeholders are the least friendly thing in the app | S |
| 2 | ~~One description field in Add Entry (§B.2.1)~~ ✅ | "Describe it" and "Description" sit three rows apart and read as the same thing | S |
| 3 | ~~Rebuild the occurrence editor footer and date (§B.2.2)~~ ✅ | Four buttons wrap, Save lands alone on a second row, and the date is split into Month + Day | S–M |
| 4 | ~~Make the 90-day chart readable (§B.3.1)~~ ✅ | A flat grey band with no threshold, low point or today marker answers nothing | M |
| 5 | ~~Replace developer language in user-facing copy (§B.4.1)~~ ✅ | "Deploy the ai-proxy Edge Function", "your own Supabase project" | S |
| 6 | ~~Label the mark-paid control and make it the same on every screen (§B.2.3)~~ ✅ | Circles on desktop, squares on phone, no label | S |
| 7 | ~~Give Envelopes and Reports different icons (§B.5.1)~~ ✅ | They share one bar-chart glyph in the sidebar | S |
| 8 | ~~Fix envelope colour meaning (§B.3.3)~~ ✅ | Green currently means "fully spent", the opposite of what green says in finance | S |
| 9 | ~~Calendar: drop the per-item amount when a day has one item (§B.3.4)~~ ✅ | It duplicates the day total and truncates the name | S |
| 10 | ~~Scroll affordance on phone sub-tabs (§B.5.2)~~ ✅ | The Insights strip cuts "Snapshots" to "ots" with no hint it scrolls | S |

### B.1 Words and numbers

1. ✅ **Dates (S2, S).**
   - **The problem.** Forms, filters and tables show ISO dates (`2026-09-22`),
     and the empty date filters show `yyyy-mm-dd`. Elsewhere the app already
     says "Thu Sep 24".
   - **The fix.** Show a short local date everywhere a person reads one
     ("Tue, Sep 22, 2026"), and keep ISO only on the wire. For the filters,
     replace From/To with a range chip ("Any date ▾") that opens presets:
     This month, Last 30 days, This year, Custom.
2. ✅ **"ongoing" looks like a link (S3, S).** In the Entries table the Until
   column shows "ongoing" in green. Show "—" or "No end" in the muted text
   colour, and keep colour for an end date that is near.
3. ✅ **Eyebrow labels (S3, S).** Letter-spaced uppercase labels (EMAIL ADDRESS,
   WORTH KNOWING, NEXT 7 DAYS) are everywhere, so none stands out. Keep them
   for section headings and use sentence-case field labels in forms.
4. ✅ **"Target budget reset" (S3, S).** It isn't clear what this resets or when.
   Rename it to "Start each budget month on" and add a one-line example.
5. ✅ **"1–40 of 59 events" beside "Show 20" (S3, S).** On the Curve table the
   batch size and the range disagree. Say "Showing 40 of 59 · Load 20 more".

### B.2 Forms and editing

1. ✅ **Add Entry: two description fields (S2, S).**
   - **The problem.** "Describe it (optional)" with "Fill in" is a
     natural-language parser. "Description *" is the entry name. People type
     the name into the first field and then can't save.
   - **The fix.** Make the first field a single "Quick add" line with a sparkle
     icon, collapsed into a chip ("✦ Type it instead") once the user starts on
     the structured fields. Rename "Description" to "Name" with the
     placeholder "e.g. Rent".
2. ✅ **Occurrence editor (S2, S–M).**
   - **The footer.** Delete…, Skip this date, Cancel and Save wrap onto two
     rows on a phone, so Save stands alone. Put Save and Cancel on the bottom
     row, and move Delete and Skip into a "More" menu or a row above.
   - **The date.** Month is a select and Day is a number box. Use the same
     date picker as Add Entry, limited to the entry's year.
   - **The amounts.** "Amount $" sits next to "Actual Amount Paid". Name them
     "Scheduled" and "Paid". Collapse Paid behind a "Paid a different amount?"
     link unless it has a value.
3. ✅ **Mark-paid control (S3, S).** The Today list uses circles on desktop and
   squares on phone, with no label. Use one control everywhere and give it the
   accessible name "Mark Rent paid". On hover or focus, show a "Paid" tooltip.
   After it is ticked, strike through the row and show an undo toast. The toast
   system exists already.
4. ✅ **Unlabelled "…" in the Add Entry footer (S3, S).** Give it a visible label
   ("More options") or an icon with a tooltip.
5. ✅ **Drag handles in the Flow list day column (S3, S).** The grip dots beside
   the day number look like part of the date. Show them only on row hover or
   focus, or move them to the row's left edge.

### B.3 Charts and money views

1. ✅ **Today's 90-day chart (S2, M).**
   - **What's missing.** It is a sparkline with no reference points.
   - **What to add.**
     - A dashed line at the user's buffer threshold, labelled with its amount.
     - A dot and label at the lowest point ("Low $2,140 · Oct 3").
     - A "Today" tick, and an end-of-range value.
     - A red fill below the threshold, so a dip is visible at a glance.
   - **On the Curve tab.** Add the same threshold line and today marker to the
     full chart.
2. ✅ **Reports and Customize look unfinished (S3, S).** The "Reports — charts
   and tables at a glance" bar at the foot of Today reads as a placeholder.
   Either show two small live tiles (this month vs last, top category), or
   remove it and rely on the sidebar.
3. ✅ **Envelope colour semantics (S2, S).** A fully spent envelope turns green.
   Use neutral for on track, amber near the limit and red over it. Save green
   for money left over at month end. On desktop, close the large gap between
   the name and the amounts by right-aligning amounts in a fixed column next
   to the bar.
4. ✅ **Calendar cells (S3, S).** When a day has one item, its amount repeats the
   day total and squeezes the name ("Gym memb…", "Salary …"). Show the name
   alone, and keep per-item amounts for days with two or more items.
5. ➖ **Vs-target legend (S3, S).** The Curve legend is dense. Move it under the
   chart as toggle chips that hide and show each series.

### B.4 Copy and first run

1. ✅ **Developer language (S2, S).**
   - **The AI setup notice.** It tells the user to "deploy the ai-proxy Edge
     Function". Say: "AI insights are off. Ask whoever set up CashFlow to turn
     them on, or add your own Anthropic key." Put the deploy steps in Help.
     Style "Add an API key" as a button.
   - **The sign-in footer.** It says "Your data is stored in your own
     Supabase project". Say: "Your data is private to your household."
2. ✅ **Sign-in (S3, S).** The sign-in and create-account tabs are small and look
   like plain text. Use a full-width segmented control. "Remember my email"
   can default to on for an installed PWA.
3. ✅ **First run after sign-in.** A household with no entries should land on a
   three-step checklist: starting balance, first paycheque, first three bills.
   The current empty states are good, but they are scattered across tabs.

### B.5 Navigation

1. ✅ **Sidebar icons (S3, S).** Envelopes and Reports share an icon. Use a
   stacked-envelope or wallet glyph for Envelopes.
2. ✅ **Scrollable sub-tab strips on phone (S3, S).** Add an edge fade and scroll
   the active tab into view. The Insights strip cuts "Snapshots" to "ots".
3. ✅ **Command palette (good).** ⌘K finds entries quickly. Next steps:
   - Add actions ("Add expense", "Go to Settings › Notifications", "Export
     CSV").
   - Add a Recent section when the query is empty.
4. ✅ **Header search placeholder (S3, S).** On the dark header it is below
   4.5:1 contrast. Raise it to `--textOnDarkMuted`, or show the search as a
   button labelled "Search".
5. ➖ **Scrollbar gutter (S3, S).** On desktop a pale strip shows at the right
   edge of the header and footer. Give the gutter the header colour, or set
   `scrollbar-gutter: stable` on the scroll container only.

### B.6 Bigger opportunities (worth doing, larger)

- ✅ **"Can I afford it?"** Add one input on Today, an amount and a date, that
  shows the effect on the lowest balance in the next 90 days. Every piece of
  the math exists already.
- ✅ **Bank-feed-style reconciliation.** After a CSV import, show a matching
  screen: "These 12 look like your scheduled bills — mark them paid?"
- ✅ **Bill reminders with actions.** Push notifications could carry
  "Mark paid" and "Snooze" actions. The service worker supports
  `notificationclick` actions.
- ✅ **Accessibility pass on charts.** Every chart should have a table alternative
  and a text summary ("Lowest point $2,140 on Oct 3"). Several do today. Make
  it a rule and check it in tests.

---

## Part C — Engineering follow-ups

| What | Why | Size |
|---|---|---|
| ✅ Split the four very large views (Dashboard ~2,475 lines, Settings ~1,770, Budget ~1,750, Plan ~1,500) into sections with their own files. Each view is now a `use…Model` hook (its state and derived figures) plus section files that take the model: `dashboard-today`/`dashboard-reports`, `settings-money`/`-display`/`-sharing`/`-advanced`, `budget-list`/`budget-envelopes`, `plan-goals`/`plan-debts` | Review, testing and render cost all scale with file size | L |
| ✅ Break up `auth-misc.tsx` (MoneyInput, LoginView, LockScreen, SelfTestView, sub-tabs) and `misc-ui.tsx` (Icon, modals, nav). Now eleven files, one job each: `auth`, `money-input`, `toasts`, `self-test`, `sub-tabs`, `icon`, `nav`, `notices`, `modals`, `reconcile`, `occurrence-editor` | Grab-bag files hide ownership and resist the layering test | M |
| ✅ Split `tests/regression.mjs` (8,900 lines) by feature, with shared fixtures. 22 area files under `tests/regression/` plus `harness.mjs`; `regression.mjs` runs them in a fixed order, so shards and the name filter work as before | Faster failure triage and parallel runs | M |
| Keep ratcheting strict-mode errors (2,182 left; the splits fixed the small files outright) | The ratchet only stops growth. Pick one file a week | ongoing |
| ✅ Unit-test `send-notifications` with Deno's test runner in CI | The bug fixed in §A.1 would have been caught | S |
| ✕ Move hosting off GitHub Pages. Decided against: GitHub Pages is free, so the missing headers are an accepted risk | Real security headers (see §A.1) | M |
| ✅ Date formatting in the Edge Function uses a hard-coded `en-CA` locale | Use the household's locale setting | S |

---

## Part D — What the top ten became

| # | Change |
|---|---|
| 1 | **Date fields** show "Tue, Sep 22, 2026" until focused, then the household's numeric form for typing. The readable form is drawn over the input rather than swapped into it, so a paste or autofill on focus can't append to the old text. **Entries filters** read "Earliest"/"Latest" when empty. **Until** shows "No end" in muted text instead of a green "ongoing" |
| 2 | **Add Entry** now has a "Quick add — type it in words, optional" line, and the entry's own field is **Name** ("e.g. Rent"). Its error reads "Give it a name." |
| 3 | **Occurrence editor**: one date picker limited to the occurrence's year replaces the Month select and Day box. Skip, Reset and Delete sit in their own row, so the footer is just Cancel and Save. The amounts are "Amount scheduled" and "Amount paid" |
| 4 | **The 90-day strip** is taller (56 px). It shows the low point and the end balance as figures, a dot at the low point, and a dashed threshold line when the threshold is inside the range drawn |
| 5 | **AI, push and sync copy** no longer mentions Edge Functions, VAPID or Supabase. "Add an API key" is a button |
| 6 | **The Today mark-paid control** on desktop is the same square checkbox as every ledger row. Its "Mark paid" tooltip and accessible name stay |
| 7 | **Envelopes** has an envelope icon in the sidebar and bottom bar |
| 8 | **An envelope used to its last dollar** is solid primary, not green. Amber is near the limit, red is over |
| 9 | **Calendar cells** with one event show its name only, since the day total is the amount |
| 10 | **Sideways-scrolling sub-tab strips** fade whichever end has more tabs behind it |

---

## Part E — What the rest of Part B became

| Item | Change |
|---|---|
| §B.1.1 date filters | Entries has a start-date menu in the filter row: Any start date, Starts this month, Started in the last 30 days, Starts this year, Custom range…. The From/To pickers (and their ✕) appear only for Custom. The filter chip repeats the choice ("Starts this year") or shows readable dates. The choice is kept between visits; a preset is stored by name, so "this month" moves with the calendar |
| §B.1.3 eyebrow labels | Sign-in field labels are sentence case. Uppercase stays on section headings |
| §B.1.4 "Target budget reset" | This was misread in the review: the button doesn't set a month start, it sets every envelope target to what the plan schedules for the year. It is now **"Envelope targets from your plan — 2026"**, with a line that says what it does, a **"Set targets to what's planned"** button and undo |
| §B.1.5 batch size vs range | Paged tables say **"Showing 40 of 59 events"** (or "All 59 events") with a **"Load 20 more"** button, and the size menu reads "At a time" when rows accumulate |
| §B.2.1 quick add chip | Collapsing the quick-add line into a chip was tried and dropped: it moved the form under the cursor mid-typing. The labels from Part D stay |
| §B.2.2 paid amount | "Amount paid" is behind a **"Paid a different amount?"** link unless it already has a value |
| §B.2.4 "…" in Add Entry | Replaced with a labelled **Save as template** button. On narrow phones it reads "Template", with the same accessible name |
| §B.2.5 drag handles | The grip dots are hidden until the row is hovered or focused |
| §B.3.1 Curve tab | The first tick says **Today**. When the whole curve sits above the alert threshold, so the threshold line is off the chart, a caption says "Lowest point: $X, $Y above your $T alert threshold". On a phone it shares the "Compare" line instead, so the ledger doesn't move down |
| §B.3.2 Reports bar | It now carries live figures: "2026: $X in · $Y out · most on Housing". Customize reads "Customize Today" |
| §B.3.3 envelope gap | The name column on desktop is 232 px (was 280), so amounts sit next to the bar |
| §B.3.5 vs-target legend | ➖ Reconsidered: it is a key for the vs-target column in the table, not for chart series, so there is nothing to toggle |
| §B.4.2 sign-in | Sign in / Create account (and Create / Join a household) are a full-width segmented control. "Remember my email" is on by default in the installed app |
| §B.4.3 first run | A first-run checklist existed already. Its "Add income" and "Add bills" buttons now open Add Entry with the type chosen |
| §B.5.3 command palette | An empty query shows your last five commands under **Recent**. New actions: "Add income…" and "Add a transfer…" |
| §B.5.4 header search | The placeholder and icon use a new `--on-dark-70` token: 5.4:1 on the header (60% would have been 4.4:1) |
| §B.5.5 scrollbar gutter | ➖ Left as is: the gutter takes the page background, and no single colour suits both the dark header and the light content. `scrollbar-gutter` on an inner container would mean moving page scrolling off the document, which costs more than the strip |
| §B.6 Can I afford it? | The 90-day card on Today has a **"Can I afford something?"** link. Enter an amount and a day and it answers *Yes* (with the lowest balance and the room left above the threshold), *Tight* (under the threshold, not overdrawn) or *Not by then* (overdrawn by how much, and when). The math is `src/lib/afford.ts`, with 12 unit checks in `tests/afford.mjs` |

### The larger items (§B.6)

| Item | Change |
|---|---|
| Reconciliation after an import | Statement rows that match a scheduled bill (same amount, within three days) are tagged **Scheduled bill** and not added again. A box above the preview offers **"Mark 2 scheduled bills paid"** and names them, and the button reads "Import 1 entry · mark 2 paid". Each bill matches at most one row; an unpaid bill and the nearest date win. Ticking a row back on imports it and leaves its bill alone. Marking comes with an undo |
| Bill reminders with actions | A bill reminder has a **Mark paid** button (**Mark all paid** when it lists several). The service worker has no session to write with, so it hands the bills' ids to the app: by message when the app is open, as `?paid=<ids>` when it isn't. The app accepts only ids shaped like an occurrence id (30 at most), marks only real, unpaid ones, and says "Rent marked paid". `tests/sw-push.mjs` runs the built worker against a stand-in; a regression test covers both routes into the app |
| Snooze | Done server-side in the next batch — see Part F |
| The chart rule | Every chart is given a sentence that states its figures (they all had one; two pie summaries now say where the full list is). `tests/chart-a11y.mjs` fails the build if a chart or a `role="img"` picture has no label, and a regression test checks four views in a browser: every drawn chart is labelled or hidden, every label states a dollar figure, and a label that points to "the table below" has a table there |

### Deploy notes for this batch

- `send-notifications` now puts the outstanding bills' ids in the push payload, so **redeploy it** for the Mark paid button to appear. Older payloads still show as before, without the button.
- No database change.

---

## Part F — Server follow-ups and Snooze

| Item | Change |
|---|---|
| Settings padding | Detail pages had a rule that stripped every card's padding, border and background, so forms sat flush against the content edge (all desktop pages, some phone ones). They use ordinary cards now; a regression test checks padding and surface at both widths |
| Snooze | Bill reminders have **Remind me later**. The service worker has no session, so each reminder carries a token the sender signs (HMAC-SHA256) for that device and reminder, valid 36 hours. The new `notification-snooze` function accepts nothing else and records a row in `notification_snoozes`; the hourly sender re-sends it about three hours later, unless the bills have been paid or the day has passed. Without `NOTIFY_ACTION_SECRET` there is no button and the function refuses everything |
| Household locale in reminders | The sender reads the household's currency and number format and words reminders with them. A test holds the server's money format equal to the app's `fmt` across every format and currency the app offers |
| Testing the functions | `send-notifications` is split like `ai-proxy`: logic in `handler.ts`, wiring in `index.ts`. `tests/send-notifications.mjs` (43 checks) drives both notification functions with a fake database and push service. CI also runs `deno check` on every function's entry point, which catches what only Deno sees. The review asked for Deno's own test runner; driving the handlers from Node fits the suite the other functions already use, and the type check covers the Deno side |

### Deploy notes for this batch

- **Database:** re-run `supabase/schema.sql` (adds `notification_snoozes`, with RLS and no client policy).
- **Functions:** deploy `send-notifications` and the new `notification-snooze` (both `--no-verify-jwt`), and set `NOTIFY_ACTION_SECRET` (see the README's push section).

---

## Part G — Known limits closed, and sticky table headings

| Item | What changed |
|---|---|
| Browser-held key | Settings → AI key now leads with whether shared AI (the household's server) is on. Your own key is under **Advanced: use your own Anthropic key on this device**, open on arrival only if a key is already saved |
| AI request objects | The proxy rebuilds `thinking` and `output_config` key by key: `thinking` must be adaptive (with an optional `display`), `effort` must be a known level, and `format` must be a JSON schema. Unknown keys are dropped; bad values are refused with a 400 before anything is sent. Six new checks in `tests/ai-proxy.mjs`, one of them holding the app's own request unchanged |
| Deploying from the dashboard | Each function also comes as one self-contained file in `supabase/deploy/`, for the dashboard's editor, which cannot add `../_shared/`. A test fails if a bundle falls behind its source |
| Floating widgets over grids | From 1200px wide the app header stays pinned. Table headings pinned at the very top of the window, underneath it, and the month summary on Flow → List floated over the ledger. The month summary now scrolls with the page, and the headings of the ledger, Curve table and Entries stop just under the header (`--sticky-top`). Below 1200px the header scrolls away and the headings pin at the top, as before. A regression test checks all three grids at 1440px and 1000px, and fails on the old CSS |
| Clickjacking on GitHub Pages | Hosting stays on GitHub Pages, which can't send `frame-ancestors`. The startup script now checks whether it is the top window; if not, it never renders the app (no sign-in form, no buttons to lay a decoy over) and shows a short notice with a link that opens CashFlow in its own tab. A regression test frames a signed-in session from another origin, in a plain and a sandboxed frame, and fails if any app control renders; it fails with the guard removed. HSTS and `Permissions-Policy` still can't be set from GitHub Pages |
| Strict typing | The small hooks and helpers are now fully strict, along with the alerts episode type: 2,256 errors down to 2,182 |

**Decided against:** moving hosting off GitHub Pages; it stays where it is, because it's free. Framing is guarded from inside the page instead.

**Still open:** continuing the strict-mode ratchet (see Part H for the current count).

## Part H — Desktop and phone pass, and validation standards

A fresh pass over every route at 1440px (desktop) and 393px (phone), with fixes:

| Item | What changed |
|---|---|
| Ledger export | The command palette (⌘K) has **Export {year} ledger (CSV)**: every dated event with its account, income or expense, and running balance. Projected rows are left out |
| Entries could not be opened by tap | On the Entries list, the name is a real button (with a 44px touch halo on phones) and the whole phone card opens the entry |
| Backup reminder everywhere | The "back up" nudge shows on Today and Settings only, not on top of every grid |
| Squeezed icons | Icons no longer shrink in a tight row (the Debts notice icon was 6px wide) |
| Ask placeholder | Shortened to "Ask about your budget…" so it isn't cut off on a phone |
| AI Advanced row | Has a chevron that turns when it opens, so it reads as something to expand |
| Accounts in Settings | Each field has a visible label (Name, Type, Opening balance); the first account reads "The rest — $X" |
| Help said "You →" | Every path now uses the current names ("Settings → Backup & restore", and so on) |
| Mark-paid checkbox | Its border has its own token (`--controlBorder`) at 3:1 or better against every row background, in both themes; `tests/contrast.mjs` checks it |
| Occurrence editor | "Description" became "Name", like the entry form; amounts open as 1650.00, not 1650 |

**Validation standards.** One module, `src/lib/validate.ts`, now sets the rules every form uses, with 44 unit checks (`tests/validate.mjs`):

- **Money**: at most two decimals, no exponents, `$`, spaces and grouping commas allowed, nothing above $999,999,999.99. Negatives only where they make sense (opening balances, reconcile).
- **Dates**: a real calendar date (no 30 February), between 1900 and 2200, plus each field's own range (an asset's value date can't be in the future; an end date must follow the start). A date typed wrong now shows its message under the field and lets go of the old date, so the form can't save something other than what's on screen.
- **Numbers**: percentages 0–100 with up to three decimals; "every N" 1–99.
- **Text**: names up to 120 characters, notes up to 2,000, and control characters folded to spaces.

Applied in the entry form, occurrence editor, Move money, envelope targets, first-run and onboarding balances, debts, assets, goals, shared costs, reconcile, the alert threshold and the opening balances. The money field (`MoneyInput`) refuses anything past the ceiling as you type. A new static test, `tests/field-limits.mjs`, fails if any number field lacks `min` and `max`, or any text field lacks `maxLength` (56 fields today). New regression tests cover an impossible typed date, three decimals and an amount above the ceiling, and a 500% debt rate.

**Strict typing:** 2,182 → 2,159.

**Noticed but left as they are:**
- The opening balance in Budget years shows `12500` rather than `12,500.00`. It has to accept negatives, which the formatted money field doesn't.
- The money field groups digits the en-CA way whatever the household's number format. Switching it means parsing `1.234,56` as you type, which needs its own change and tests.
- On the phone Today screen, the cards don't all share one style. That's a design choice, not a defect.

