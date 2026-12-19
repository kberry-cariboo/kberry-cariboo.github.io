import { HELP_SHOTS } from "../lib/help-shots.js";
import { prefersReducedMotion } from "../lib/app-data.js";
import { Card, SectionTitle } from "./primitives.js";
import { SectionNav } from "./nav.js";
  // The app's user documentation. It replaces the explanatory paragraphs that
  // used to sit inside the UI — a control's label says what it is, this page
  // says how the feature works — and it is where the keyboard shortcuts live
  // now that they aren't a modal.
  //
  // The prose is data, not markup: a section is a list of blocks, and the
  // renderer below turns each block into an element. Editing the docs then
  // means editing English in one place instead of threading text through
  // createElement calls.
  export const HELP_SECTIONS = [
    {
      id: "help-start",
      title: "Getting started",
      blocks: [
        { p: "CashFlow is a forward-looking budget. You describe your income and bills once — including how often each one repeats — and the app projects every occurrence across the year, carrying a running balance forward so you can see what your account looks like on any future date." },
        { p: "Three things get you a useful forecast:" },
        { steps: [
          ["Set your opening balance", "Settings → Budget Years holds the starting balance for your first budget year. Every later year carries forward from the one before it, so it is only entered once."],
          ["Add your recurring entries", "Pay, rent or mortgage, loan payments, utilities, subscriptions. Recurring entries fill the whole year from one definition."],
          ["Set an alert threshold", "Settings → Alert Threshold. Balances below it are flagged amber on Today, in the Curve and in the Flow grid; below zero is red."]
        ] },
        { shot: ["settings-years", "Settings \u2192 Budget years. The opening balance sits on the first year in the list; later years say what they carry forward from."] },
        { p: "Everything is stored on your device first. If the app is configured with a Supabase project, your household's data also syncs to the cloud and to other devices signed in to the same household." }
      ]
    },
    {
      id: "help-walkthroughs",
      title: "Step by step",
      blocks: [
        { p: "The seven things people actually do, in order, with the screen each step happens on. The sections after this one are the reference: what every view and setting does." },

        { sub: "1. Set up your first budget" },
        { steps: [
          ["Open Settings \u2192 Budget years", "The avatar at the top right opens the menu; Settings is in it. That is where it lives at every width — the phone's bottom bar carries the four destinations and the + Add button, not Settings."],
          ["Type your opening balance", "What is in the account today. It goes on the first year in the list \u2014 every later year carries forward from the one before it, so you enter this once and never again."],
          ["Add your income", "Flow \u2192 Entries \u2192 + Add Entry. Start with pay: choose Income, enter the amount of one paycheque, and set how often it repeats."],
          ["Add the bills you already know", "Rent or mortgage, loans, utilities, subscriptions. One entry each, with its own schedule \u2014 a monthly bill entered once fills the whole year."],
          ["Set an alert threshold", "Settings \u2192 Alert threshold. Any projected balance below it is flagged amber; below zero is red. Pick the number that would actually worry you."]
        ] },
        { p: "That is enough for a working forecast. Today will now show a balance for any date in the year." },

        { sub: "2. Add a recurring bill" },
        { steps: [
          ["Open the entry form", "+ Add on any budget view, or + Add Entry on the Entries list. Both open the same form."],
          ["Describe it and enter the amount", "Always a positive number \u2014 choosing Expense is what makes it subtract."],
          ["Choose a category", "Type a few letters to narrow the list; the three you used last sit at the top. A description you have used before brings its category with it \u2014 Hydro goes back to Utilities without asking."],
          ["Pick the schedule", "Monthly on the 12th, every second Friday, the 1st and the 15th, every Monday and Thursday: all of these are one entry, not twelve."],
          ["Set Ends on if it finishes", "A car loan with nine payments left stops generating occurrences after the last one, and Today flags it as ending soon."],
          ["Save", "The bill appears on every date it falls on, for the whole year, with the running balance adjusted after each one."]
        ] },
        { shot: ["entry-form", "The entry form. Describe it in words at the top fills the rest in for you when AI access is configured."] },

        { sub: "3. Record what a bill actually cost" },
        { p: "Marking a row paid is a tick-off; it does not change any amount. Recording a different figure is a separate step, and it deliberately does not touch next month's plan." },
        { steps: [
          ["Open the occurrence", "Click the row in the List grid \u2014 or right-click it (long-press on a phone, or the \u22EE button) and choose Edit this occurrence."],
          ["Paid a different amount?", "Leave it blank and the occurrence counts as paid exactly as scheduled. Fill it in and your running balance and Envelopes use the real figure."],
          ["Save", "Only that date changes. The entry still says what you expect to pay, so next month is unaffected."]
        ] },
        { p: "Settings \u2192 Activity \u2192 Edited dates lists the twenty most recent overrides, each with a one-click revert, if you want to check or undo what has been changed. In a household with more than one member each one names who made it, and the occurrence editor says so too \u2014 so \u201cwho moved the rent to the 3rd?\u201d has an answer. Entries carry their author the same way; open one and the form says who added it. Changes made before this existed have no author recorded and simply show nothing." },

        { sub: "4. Change or skip a single date" },
        { p: "Right-click a row in the budget grid \u2014 long-press on touch, or use the \u22EE button at the end of the row \u2014 to open the row menu. Every option on it affects one date except Edit recurring entry and Delete entry, which affect all of them." },
        { shot: ["row-menu", "The row menu. Everything above the divider is about this one date."] },
        { steps: [
          ["A one-off different amount", "Edit this occurrence."],
          ["A month you didn't pay", "Skip this occurrence. Skipped dates are listed above that month's grid, each with a Restore button, so nothing disappears silently."],
          ["Undo a change", "Reset occurrence puts the originally scheduled amount back."],
          ["Move it to another date", "Drag the row, or set a new day in Edit this occurrence. A payday you move is re-checked for weekends and holidays from wherever you put it."]
        ] },

        { sub: "5. Set a budget target and watch it" },
        { steps: [
          ["Open Envelopes", "Every category you use is listed with what has already gone out of it this month, and \u201c+ $X scheduled\u201d for what is still to come. The bar shows the two: solid for spent, hatched for scheduled."],
          ["Or take this year\u2019s plan as your targets", "A month with spending and no targets offers \u201cUse the plan as targets\u201d. It fills every month of the year that has none from what that month schedules, leaves months you have set alone, and can be undone. Adding an entry never changes a target by itself."],
          ["Set a target from the row menu", "The bar fills as spending approaches it, and turns red once the month\u2019s plan goes past it \u2014 \u201cover plan\u201d while some of it is still to come, so you can change course before it happens. \u201cUnplanned\u201d is room in the target nothing is scheduled against yet."],
          ["Turn on rollover for categories that vary", "Anything you didn't spend earlier in the year is added to this month's target \u2014 envelope-style, so a quiet month funds a heavy one instead of being lost."]
        ] },
        { shot: ["bva", "Envelopes. The Total row at the bottom carries the same over-or-under note as each category."] },
        { p: "Targets are what the Curve's “vs Target” column judges each row against, so setting a few makes the forecast more useful as well." },

        { sub: "6. Roll into next year" },
        { p: "Recurring entries without an end date flow into a new year on their own. What needs carrying over is everything else \u2014 and one button does all of it." },
        { steps: [
          ["Add the year", "Settings \u2192 Budget years \u2192 + Add <year>, or the + Add <year> pill at the end of the month strip once you are in November or December. Both do exactly the same work."],
          ["Check what it says it did", "It reports the budget targets copied, the one-time entries brought forward, the modified occurrences carried over, and the occurrences it mirrored last year's amount pattern onto."],
          ["Fill in the gaps and re-run it if you like", "Copy \u2192 <year> on the earlier year syncs anything you have added since. It is safe to press repeatedly: it only ever adds what is missing, and never touches anything you have already edited in the new year."]
        ] },
        { p: "One-time entries are copied onto the same month and day, with any edit you made to them in the old year baked in. A copy you delete on purpose is remembered and is not brought back on the next run." },

        { sub: "7. Back up, and restore" },
        { p: "Export a backup before anything you are unsure about. The app reminds you every 30 days." },
        { steps: [
          ["Settings \u2192 Backup & restore \u2192 Export Backup", "Saves a dated CashFlow_Backup_YYYY-MM-DD.json holding everything the app stores for your household \u2014 entries, per-date edits, targets, goals, debts, assets, categories, holidays and receipt photos."],
          ["Keep it somewhere that isn't this device", "That is the point of it."],
          ["To restore, choose Import Backup", "Pick the file, read what the confirmation says, and confirm."]
        ] },
        { shot: ["settings-backup", "Settings \u2192 Backup & restore."] },
        { p: "Restoring replaces everything with what is in the file, and anything the file doesn't carry goes back to its default \u2014 which is why it asks first. The toast that follows offers one undo, for the few seconds it is up; after that the only way back is another backup." },
        { p: "Signed in, the server keeps backups of its own as well: a copy of the household every night it has changed, the last 30 of them, under Server backups on the same page. Restore on any of them works the same way as a file \u2014 it asks first, and offers the one undo. Back up now takes a copy straight away, before something you are unsure about. Receipt photos are kept separately and are not part of these copies." }
      ]
    },
    {
      id: "help-entries",
      title: "Entries and schedules",
      blocks: [
        { p: "An entry is a definition, not a single transaction. A monthly rent entry is one row in Entries and twelve rows in the budget." },
        { sub: "Entry types" },
        { defs: [
          ["Income", "Adds to the balance and to income totals."],
          ["Expense", "Subtracts from the balance and adds to expense totals."],
          ["Transfer", "Moves money without counting as income or expense — it changes the running balance and appears in the In or Out column of every grid, but stays out of the income and expense totals and out of Envelopes. When a year has any transfers, Today's monthly summary grows a Transfers column so each row still adds up: income, less expenses, plus transfers, is the surplus — and the surplus is always the movement in the closing balance beside it."]
        ] },
        { sub: "How often it repeats" },
        { p: "The Repeats chips cover the usual schedules in one tap — Once, Weekly, Every 2 weeks, Monthly, Yearly — and the line under them says what you picked in words, with the next date it lands on. Custom… opens every other schedule below." },
        { defs: [
          ["One-time", "A single date."],
          ["Daily / weekly / monthly / yearly", "Every N days, weeks, months or years. Weekly repeats can name specific weekdays, so “every second Friday” and “every Monday and Thursday” are both one entry."],
          ["Semi-monthly", "The 1st-and-15th pattern, for pay that lands twice a month."],
          ["Monthly — last day", "The final day of every month, whatever its length: 28 February, 31 March, 30 April. Not the same as a monthly entry that happens to start on the last day — that one keeps the start date's day number, so one created in February stays on the 28th all year."],
          ["Monthly — nth weekday", "“The third Friday”, “the last Tuesday”. Pick which one and which weekday; both default to whatever your start date already is. “Last” and “fourth” are the same day in most months and different in the long ones, which is why they are separate choices. A month with only four of the chosen weekday has no fifth one, so a “fifth” entry simply doesn't occur in those months."],
          ["Ends on", "Optional. A loan that finishes in September stops generating occurrences after it, and Today flags it as ending soon."]
        ] },
        { p: "Amounts are always entered as positive numbers — the type decides the sign. An amount of $0.00 is allowed but needs a note explaining it." },
        { sub: "Paydays that land on a closed day" },
        { p: "Direct deposit doesn't arrive on a Saturday, a Sunday or a statutory holiday — it lands on the last banking day before. Any repeating income entry with “payroll” in its description is checked against that by default, so “Ken - Payroll (15th)” on Saturday 15 August is marked ↤ in the budget grid, on Today and in the Curve; hover, tap or tab to the marker and it tells you the money is in the account on Friday the 14th, and why." },
        { p: "A guess from a description is only ever a guess, so any repeating income entry can say for itself. Its “Deposit date” setting offers “Paid the last banking day before” for a deposit the description doesn’t give away — a salary, a pension — and “Paid on the date shown” for money that arrives whatever the banks are doing. Left alone it keeps reading the description, which is what every entry did before the setting existed." },
        { p: "The occurrence itself does not move, on purpose. It stays on the payday, in the month you budgeted it, and every total, running balance and Envelopes figure is worked out from that date. A 1st-of-month payday paid on the 31st of the month before would otherwise move income between two months' totals to fix what is really a display question — the marker answers it without touching your budget." },
        { p: "Which province's or territory's holidays apply is set in Settings → Statutory Holidays, and defaults to British Columbia. The built-in list is computed from that region's usual rules and includes the days it commonly treats as optional; each one is listed on the day it is observed and only there. Rules change and one-off days get proclaimed, so the built-in list is a baseline — the Fetch button replaces a year with what canada-holidays.ca publishes for your region, and any date can be added, edited or removed by hand. Outside Canada, add the days that matter to you by hand and the deposit rule works the same way." },
        { sub: "Changing one occurrence without changing the plan" },
        { p: "Clicking a row in the budget grid opens that occurrence for editing. For the rest, right-click the row (long-press on touch, or use the ⋮ button) to open the row menu:" },
        { defs: [
          ["Edit this occurrence", "Overrides the amount, notes or actual amount paid for that date only — the entry itself is untouched. It is also where a receipt photo is attached. Settings → Audit lists your twenty most recent overrides with a one-click revert."],
          ["Edit recurring entry", "Changes the entry, and so every occurrence of it."],
          ["Skip this occurrence", "Drops a single date — a month you didn't pay, a bill that was waived. Skipped dates are listed above the grid for that month, each with a Restore button."],
          ["Reset occurrence", "Removes an override and puts the originally scheduled amount back."],
          ["Delete entry", "Removes the entry and all of its scheduled occurrences. A repeating entry that has already been used is ended yesterday instead, so earlier dates — past budget years included — keep it and nothing is scheduled from today on. The toast that follows offers an undo."],
          ["Undo, generally", "Removing a category or a budget year, resetting a year of targets, removing a budget target and restoring a backup all raise the same undo toast. Ctrl+Z (Cmd+Z on a Mac) does the same thing as its button. Marking an occurrence paid has no toast \u2014 the tick is its own undo."]
        ] },
        { sub: "Marking things paid" },
        { p: "The circle beside a row marks that occurrence paid. Paid rows dim and strike through, and Today's next-seven-days list drops them. Marking paid does not change any amount — it is a tick-off, not a reconciliation." },
        { sub: "Reconciling to your bank" },
        { p: "Every balance in the app is projected: the year's opening balance, plus everything scheduled since. Reality drifts from that — cash spent, a rounding, a purchase nobody entered — so Today's “Balance today” tile has a Reconcile link. Enter what your account actually shows and the difference is recorded as a dated adjustment on today." },
        { p: "The adjustment is a transfer, not an expense, so it moves the balance without counting as spending: it stays out of your income and expense totals, out of Envelopes and out of the category charts. It sits in the ledger on the day you made it and can be deleted like any other entry. Reconciling this way is why you never have to go back and edit January's opening balance, which would rewrite every month behind it." },
        { p: "To record that a bill actually cost something different, open Edit this occurrence, choose Paid a different amount? and fill in Amount paid. Leaving it blank means “paid as scheduled”. An actual updates your running balance and Envelopes totals without editing the plan, so next month still shows the amount you expect to pay." },
        { sub: "Getting entries in faster" },
        { defs: [
          ["Templates", "Save a filled-in entry form as a template from the form's ⋯ menu, then reuse it. Settings → Templates lists what you have saved."],
          ["Duplicate", "Copies an existing entry from the Entries row menu."],
          ["CSV and OFX import", "Entries → Import CSV / OFX takes a bank export. A CSV has its columns mapped to fields; an OFX or QFX file (the \"Quicken\" or \"Money\" download most banks offer) needs no mapping — its dates, amounts and transaction ids are unambiguous. Either way the rows are added as one-time entries. You review everything — and can drop likely duplicates — before anything is added. Rows that match a bill you already scheduled (same amount, within three days) aren't added again: the import offers to mark those bills paid instead, with an undo."],
          ["Describe it in words", "With AI access configured, type “rent 1650 on the 1st of every month” and the entry form fills itself in for you to check."],
          ["Sums in the amount", "The amount takes a sum \u2014 120+45, 84/3 \u2014 and shows the answer under it. On a phone or tablet a keypad with + \u2212 \u00d7 \u00f7 appears in place of the phone's own number pad; Keyboard switches back to yours, and the choice is remembered on that device."],
          ["Dates", "Dates are written the way your numbers are (Settings \u2192 Currency & Format): 2026-09-03, 03.09.2026 or 03/09/2026. Type one, eight digits with no separators, or press the calendar button to pick it."],
          ["Scan a receipt", "Edit this occurrence takes a receipt photo. With AI access configured, Read receipt fills the merchant, date and total in from the image for you to check — nothing is saved until you save the occurrence."],
          ["Receipt inbox", "For receipts you want to deal with later. On Android, with CashFlow installed, share a photo to CashFlow from the camera or gallery and it lands in the inbox; anywhere, open Receipt inbox\u2026 from Jump to and use Add photos. Read receipt (with AI access) or type the amount and date, and the inbox offers the unpaid bills it could be for \u2014 within about 10% and ten days. File & mark paid attaches the photo to that bill and marks it paid at the receipt\u2019s amount; Add as new expense records a one-time expense on the receipt\u2019s date instead. Waiting receipts stay on this device, and Today shows how many there are."]
        ] }
      ]
    },
    {
      id: "help-budget",
      title: "The Flow tab",
      blocks: [
        { p: "Four lenses on the same timeline. Switching lens keeps the month, the account, the filters and the search you already had \u2014 which is what makes them lenses rather than tabs. The month strip switches months; the year pills beside the logo switch budget years." },
        { shot: ["budget-grid", "Flow \u2192 List. The month splits at the 15th, today is marked, and the balance after every row is on the right."] },
        { shot: ["budget-toolbar", "Every grid carries the same toolbar: CSV and PDF export the view you are looking at, + Add opens the entry form."] },
        { defs: [
          ["List", "The month as a ledger: opening balance, every occurrence in date order split into 1–14 and 15–31, a marker on today, and the balance after each row. The totals bar stays pinned at the bottom. Select rows with the checkboxes for bulk actions, and export the month to CSV or PDF. On a narrower screen, Income and Expense become one Amount column, signed + for money in and \u2212 for money out."],
          ["Calendar", "The same month laid out as a month: bills on the day they fall, the balance carried to the end of each day, and any day that drops below your alert threshold tinted — which is what makes the week where four bills land together visible at a glance. Pick a day to open what is on it. On a phone each day shows a dot per event and the same tint, and the day you pick opens below the grid."],
          ["Curve", "A rolling 30, 60 or 90 days from today, across year boundaries. The chart at the top draws the balance day by day, with the low point and your alert threshold marked; the list below it is every event behind that line. Turn on \u201cWhat if\u2026\u201d to drop a recurring entry or put a different amount on it and see the second curve that would result \u2014 nothing there changes your budget, and it stays on the device you try it on. Drag across the chart (or pick two dates under it) to compare them: the balance at each end, what came in and went out between, the lowest point and the biggest payment."],
          ["Entries", "The master list of entry definitions. Filter by type, category, schedule, status or date range, sort any column, and search descriptions, notes, categories and amounts. Tick rows to move several to another category at once, or delete them together — both offer a single undo for the whole selection."]
        ] },
        { sub: "Accounts" },
        { p: "A household\u2019s money lives in more than one place, so every entry belongs to an account \u2014 chequing, savings, a credit card, cash. Add and name them under Settings \u2192 Accounts. A credit card is an ordinary account here whose balance simply runs below zero; there is no separate arithmetic for it." },
        { p: "Every view adds all of them together unless you narrow it with the Account picker above the budget, which appears once you have more than one. Narrowing recomputes the running balance from that account\u2019s own share of the year\u2019s opening balance, over only its own events." },
        { p: "There is one opening balance, set per budget year under Settings \u2192 Budget years. Each account after the first says how much of it is sitting there, and the first account takes the remainder \u2014 so the shares always add up to the one figure you set, and saying \u201cmy savings opened with $10,000\u201d moves $10,000 of the household\u2019s opening balance into savings rather than conjuring it." },
        { p: "A transfer can now name a second account, which makes it one entry and two movements: out of the first, into the second. Each account\u2019s balance changes and the household\u2019s total does not, which is what a transfer between your own accounts actually does. A transfer with no destination keeps its old meaning \u2014 money leaving or arriving from outside the accounts you track." },
        { p: "Removing an account never removes money: the entries filed under it move back to your first account, unchanged." },
        { sub: "Searching" },
        { p: "There is one search, in the header on a desktop and above the list on a phone — the same box either way, and its placeholder names what it will search. On Entries and on Plan it filters the list you are looking at. Anywhere else it jumps to the Flow month that matches, so typing a payee finds the month it falls in." },
        { sub: "Dates and amounts" },
        { p: "Dates are written the same way everywhere, in the format your Currency & Format setting chooses. The ledgers — List, Calendar and Curve — are scoped to one year, so a date inside that year reads “Aug 28” and only a date outside it carries the year. The Entries list holds definitions rather than a year's events, so it always shows the year." },
        { p: "Amounts follow one rule: a column that names the direction (the In and Out columns of the grids) shows a plain figure, and a single amount that has to carry both directions — the Entries list, and every card layout on a phone — is signed. Money in is green, money out is the ordinary text colour, and a transfer is blue wherever it appears." },
        { sub: "What differs on a phone" },
        { p: "The same four destinations in the same order, named the same way, and the same four Flow lenses — nothing is hidden at phone width. What changes is how much each view can afford to say: the grids become cards, and a Calendar day shows a dot per event rather than a line per event, with the day you pick opening below the grid." },
        { sub: "The Curve “vs Target” column" },
        { p: "It reads the whole month, not the single row: for each occurrence it adds up everything spent in that category that month up to and including this one, then compares the running figure against the month's target. So the second grocery run of the month is judged on where it leaves the month, not on whether $260 sits under the $560 target on its own." },
        { defs: [
          ["✓", "The category is still inside its target for the month at this point."],
          ["A percentage", "The category is over its monthly target here, and by how much: +7% means the month\u2019s spending in that category has passed the target by seven per cent. Amber to +20%, red beyond it."],
          ["—", "Money coming in, or no target set for that category — nothing to compare against."]
        ] },
        { p: "This is about your own budget targets, not about whether the bill will arrive. An unbudgeted category is not a problem — it just means the forecast can't check that row for you." }
      ]
    },
    {
      id: "help-envelopes",
      title: "Envelopes",
      blocks: [
        { p: "What you planned against what is scheduled, per category. Set a target from the row menu; the bar fills as spending approaches it, and the bar and the amounts turn red once it goes past. The Total row at the bottom carries the same over-or-under note as each category." },
        { p: "It is a destination of its own rather than a Flow lens because it is not a view of the timeline. Flow answers what happens on which date; Envelopes answers whether a category is still inside the figure you set for the month. The month strip and the year pills work the same way here." },
        { sub: "Rollover targets" },
        { p: "A category target can roll over. With rollover on, anything you didn't spend against that category earlier in the year is added to this month's target — envelope-style budgeting, so a quiet month funds a heavy one instead of being lost." }
      ]
    },
    {
      id: "help-dashboard",
      title: "Today and Reports",
      blocks: [
        { p: "Today answers “am I all right until payday?” at a glance, and every number on it is drawn from the same projection as the Flow tab. The charts and tables that look back over the year are on Reports — the link at the foot of Today, or the Reports tab on a wide screen." },
        { shot: ["dashboard-upcoming", "Upcoming \u2014 next 7. The circle beside each row ticks it off; a ticked row drops out and the next one moves up."] },
        { shot: ["dashboard-kpis", "The year as four numbers, each with a sparkline of its shape across the months."] },
        { defs: [
          ["Balance today", "Where you are now, in large type, with what this month nets on the plan beneath it and a Reconcile link."],
          ["Safe to spend", "How much could go out today without your balance dipping under your alert threshold before your next income arrives. It is the lowest projected balance between now and payday, less the threshold — so a big bill later in the week counts even though it is not due yet. With no income in the next 60 days, the 60 days are the window. When it reads $0 the tile says how far short you are."],
          ["Next low point · Due rest of month", "The lowest balance coming up and how far away it is, and what is still to be paid this month."],
          ["Upcoming — next 7", "The next seven things still outstanding, each with the balance it leaves behind, and a circle to tick it off. Seven things rather than seven days: a quiet week would otherwise leave the card nearly empty, and a busy one would hide the tail of it behind a footnote. Ticking one off drops it and brings the next one up, and the heading says how far ahead the seven reach. It reads every budget year, so a run that crosses into January still shows the January half."],
          ["Annual income, expenses, surplus and lowest balance", "On Reports: the year as four numbers, each with a sparkline of its shape across the months."],
          ["What changed", "A written comparison of this month against last, generated on demand when AI access is configured."],
          ["Bills that have drifted", "A recurring entry says what you expect to pay; the actuals you record against it say what it really cost. When the recent ones keep landing somewhere else \u2014 far enough out, for long enough, and leaning the same way \u2014 the bill is listed here with the figure it has settled at, and one button updates the entry to it. Updating applies from this month forward, so the months already behind you keep what they actually cost. A bill that simply varies, swinging either side of its planned amount, is not drift and is not listed."],
          ["Charts", "On Reports: running balance, surplus or shortfall by month, income against expenses, top expense categories, income sources, and budget against actual for the year."],
          ["What a category is made of", "On Top Expense Categories, a bar or a pie slice opens the payments behind the total. Each line is one thing you pay for \u2014 a year of groceries is one line saying how many payments, not twenty-six lines \u2014 largest first, and the lines add up to the figure you pressed. A \u25b8 opens the dates inside a line, and a date is tagged Edited where the amount recorded for it differs from the amount the entry plans. A payment that happened once shows its date instead of a count."],
          ["Subscriptions", "On Reports: every repeating charge that looks like a subscription or membership \u2014 a name like Netflix, gym or software, or any repeating expense of $100 or less charged monthly or less often \u2014 with what the next twelve months of it will cost, the total, and a flag on the ones whose price went up. A rise is spotted when you edited the amount upward from a month on, or when the payments you have recorded keep coming in above what the entry says. Edit opens the entry."],
          ["Monthly summary and year-over-year", "The twelve-month table, exportable to CSV or PDF, and a comparison against your other budget years once you have more than one."],
          ["What drove a year-over-year change", "In the Annual Comparison table, the figure in the vs Prior Year column opens. It breaks the change in net surplus into the two sides it came from \u2014 income and expenses \u2014 and then into the biggest movers, largest effect first, with the rest gathered into one \u201cAll other movements\u201d line so the figures still add up to the change exactly; Show all lists every one. A \u25b8 beside a category opens the entries inside it."]
        ] },
        { p: "Customize, at the foot of Today and of Reports, shows, hides and reorders that page's panels. Your layout is part of your data, so it syncs across your devices." },
        { p: "When a projected balance drops below your alert threshold, a banner appears at the top of the Today and Flow tabs; View alerts opens the full list, and Dismiss hides the banner until tomorrow." },
        { p: "The alerts list also carries what changed in your spending: how the month compares with your recent average, and any category spending unlike its own recent self. A category has to be outside the range it has actually occupied over those months before it is mentioned \u2014 a bill that lands twice in some months and three times in others is not news, and neither is an ordinary month that only looks low because one holiday sits in the average behind it. None of this needs AI access." }
      ]
    },
    {
      id: "help-plan",
      title: "The Plan tab",
      blocks: [
        { sub: "Debt payoff" },
        { p: "Debts you already budget for are detected from your entries: an expense whose description or category reads like debt — loan, credit, mortgage, a card name, a vehicle payment — is picked up automatically with its monthly payment. Add a balance and an interest rate and the tracker works out the interest still to pay and the date it clears. Debts you don't pay from this budget can be added manually, and anything detected wrongly can be hidden." },
        { sub: "Payoff strategy" },
        { defs: [
          ["Avalanche", "Highest interest rate first. Costs the least in total interest."],
          ["Snowball", "Smallest balance first. Clears individual debts sooner, which some people find easier to stick to."]
        ] },
        { p: "Both simulations assume you keep paying the same total every month: when one debt clears, its payment rolls into the next one. Extra $/month adds to that total, and the chips above the chart include or exclude individual debts, so you can see what one of them is costing you. Only debts with both a balance and a payment can be simulated." },
        { sub: "Net worth" },
        { p: "What you own, plus what is in your accounts today, less what you owe. The debts are the ones already on this tab and the cash is the same projected balance Today shows, so the only thing to enter is what you own \u2014 the house, the car, an investment account, anything you would count if you were adding up what you are worth." },
        { p: "Nothing is estimated. A value is whatever you last typed in, and the date beside it records when you confirmed it; anything left untouched for more than a year is flagged as such rather than quietly counted as current. There is no growth rate and no history, because a figure grown forward by an assumed rate looks like a measurement and is a guess." },
        { sub: "Tax" },
        { p: "Contribution room for each person's RRSP, TFSA and FHSA, by year. Type in the room CRA reports \u2014 in My Account, or on the Notice of Assessment for an RRSP \u2014 and anything already put in outside the budget. Link the room to the category you budget contributions under, and every scheduled payment there counts against it: the bar fills as the year goes, and you are warned before a contribution takes you over, with what CRA would charge a month on the excess (an RRSP gets a $2,000 allowance; a TFSA or FHSA none). For an RRSP, payments in the first 60 days of the next year are shown too, since they can count toward this year." },
        { p: "Not sure of the figure? The form estimates it: TFSA room from your year of birth if you have never contributed, RRSP room from last year's earned income, FHSA room from what you have put in before. CRA's number is the one that counts." },
        { p: "Tag categories with what they are for tax purposes \u2014 donations, medical, child care, union dues, business expenses \u2014 and the Tax summary adds up the year's spending in each, with the line of the return it belongs on, the categories behind it and every payment. Print it or download it as CSV at tax time. Refunds booked back into a tagged category are listed apart rather than netted. It is a record for your taxes, not advice." },
        { sub: "Shared" },
        { p: "Costs one person paid and split with others \u2014 groceries for the house, a weekend away with friends, the internet bill with a roommate. Add one with who paid, the amount and who shares it: equally, by amount, or by percent. Start from a budget payment to fill in what, how much and when. Anyone can be in a split, not just members of the household; type a name under Add someone." },
        { p: "Who owes whom adds up every cost and payment and reduces it to the fewest payments that would square everyone: if Sam owes Dev and Dev owes Alex, Sam pays Alex directly. Settle up records a payment between two people, and when nothing is left owing the card says everyone\u2019s square. Shared costs are a record between people; they don\u2019t change your budget or balance." },
        { sub: "Savings goals" },
        { shot: ["plan-goals", "A savings goal: progress, the date it is reached at the current monthly figure, and whether that clears a target date you set."] },
        { p: "A goal is a target amount, what you have saved so far, and what you put aside each month. The app works out the date you reach it, says whether you are on track for a target date you set, and tells you the monthly figure that would get you there if you aren't. A goal can also add its payout to the budget as a one-time expense on the target date, so a planned purchase shows up in the forecast." },
        { p: "A goal can repeat, which is what makes it a sinking fund rather than a one-off: insurance every August, the vehicle inspection every two years, something quarterly. When the target date arrives the money is spent and the goal starts again for the next one \u2014 the date moves on, the monthly contribution carries on rather than stopping dead, and a payout is written into the forecast for the new date. Anything saved over the target carries into the next cycle, because it is your money. An app left unopened for two years catches up every missed cycle at once and lands on a date that is still ahead." },
        { p: "Each bar has ticks at 25, 50 and 75%, with the next milestone and what is left to reach it written under it, and adding funds says when you pass one. On the Curve, a dotted line marks the day each goal is projected to be funded inside the window you are looking at. When last month ended ahead, Goals offers Move <month> surplus\u2026: it splits the surplus across your goals \u2014 those behind their target date first, each up to what it still needs \u2014 and you can change every amount. Tick Record it as money leaving your balance to add one entry per goal dated today, so your running balance matches what you moved to savings." },
      ]
    },
    {
      id: "help-ai",
      title: "Plan \u2192 Insights",
      blocks: [
        { p: "The AI features are optional and off until you configure access. They cover the yearly financial assessment, the monthly “what changed” summary, receipt scanning, CSV categorisation and natural-language entry capture." },
        { sub: "Ask your budget" },
        { p: "Type a question at the top of Insights \u2014 \u201cCan we afford $2,000 in March?\u201d, \u201cWhere does most of our money go?\u201d, \u201cWhat if we cancel the gym?\u201d \u2014 or pick Ask your budget\u2026 from Jump to. Claude answers from a summary of your budget: today\u2019s balance, the next twelve months, spending by category, your entries and goals." },
        { p: "When the question is about a change that hasn\u2019t happened, the change is run through your real forecast and the coloured box under the answer is that check, not Claude\u2019s arithmetic: whether you stay above your low-balance threshold, the lowest point, and where the balance ends up with and without it. Nothing is added to your budget. Follow-up questions remember the last few answers; Start over clears them." },
        { sub: "Two ways to give the app access" },
        { defs: [
          ["An API key on this device", "Shared AI needs no key: the household's server holds it. Settings → AI key → Advanced can hold your own Anthropic API key instead. It is stored on this device only and is deliberately never synced or shared with household members, because it bills your account — so enter it again on each device you use. Anyone who can run script on the page could read it, as with any browser-side key."],
          ["The ai-proxy Edge Function", "Deploying the proxy that ships with the project (see the README) keeps the key on the server, shares it across the whole household, and means no key is held in a browser at all. The app prefers the proxy automatically whenever it is available."]
        ] },
        { p: "Running an AI feature sends the relevant budget data to Anthropic — through your proxy if you have one, straight from your browser if you are using a local key. Nothing is sent until you press the button that does it." },
        { p: "The assessment is generated by a language model. It is a second opinion on your own numbers, not professional financial advice." }
      ]
    },
    {
      id: "help-settings",
      title: "Settings reference",
      blocks: [
        { sub: "General" },
        { defs: [
          ["Alert Threshold", "The balance you want to be warned about. Used for the alerts on Today, the warnings on the Curve lens and the amber balances in the ledger."],
          ["Currency & Format", "The currency symbol, and where the thousands and decimal separators go. It changes how amounts are written, not what they are worth — nothing is converted. Only two-decimal currencies are listed, because amounts are stored as whole cents throughout the app. Shared with the household, so everyone sees the same figures the same way."],
          ["Appearance", "Light or dark theme. The choice is per device."],
          ["Notifications", "One notification a day at the hour you choose, listing every bill due that day with its amount, plus a warning when your forecast balance is heading below your threshold. With background delivery configured these arrive as ordinary system notifications whether or not the app is open; without it they only appear while the app is open. A bill reminder has a Mark paid button (Mark all paid when it lists several): it opens the app and ticks those bills off, with an undo. Remind me later brings the reminder back in about three hours, unless the bills have been paid by then."],
          ["Bills in your calendar", "Under Notifications, Download calendar (.ics) saves a file with one all-day event for every unpaid bill in the next twelve months (and your income, if you ask), including a year you have not added yet. Open it to add the bills to Google Calendar, Apple Calendar or Outlook. It is a snapshot \u2014 download it again after changes; each bill keeps its id, so the newer file updates the events rather than doubling them."],
          ["Live calendar link", "Below the download, Turn on live link gives your household a link to subscribe to instead, so the calendar keeps itself up to date: CashFlow refreshes it whenever someone who can edit opens the app, and calendar apps check it every few hours. Subscribe opens Apple Calendar or Outlook; for Google Calendar, Copy the link and add it under Other calendars \u2192 From URL. Anyone with the link can see your bills \u2014 New link replaces it (the old one stops working) and Turn off removes it."],
          ["Activity", "Every change anyone in the household made, newest first. A change to an entry has Open, which takes you to the entry, and \u2014 after an edit, an end or a delete \u2014 Restore, which puts back the version from before. Restoring an edit applies from this month on, so the months behind you keep what they were; restoring a delete or an end can be undone."],
          ["Budget Years", "Years are added in sequence — the next one only. The first year holds your opening balance; later years carry forward automatically. Switch the active year with the pills beside the logo."],
          ["Data Backup & Restore", "Exports everything to a JSON file, and restores one. Restoring replaces the data you have now, so export first if you are unsure."],
          ["Supabase — Auto Sync", "Shows whether cloud sync is connected and when it last saved. Save Now and Reload from Cloud force the transfer in either direction."],
          ["Manage Categories", "Add, rename, recolour, reorder and remove categories. Renaming applies to new entries; existing entries keep the category name they were saved with."],
          ["Statutory Holidays", "The dates behind the payroll deposit marker, one budget year at a time. A year starts from British Columbia's rules — marked “built-in” — and switches to a list of your own the moment you add, edit or remove a date. “Fetch from canada-holidays.ca” pulls that year's published dates on demand, keeping anything you added by hand and replacing the rest; “Reset to built-in” throws the stored list away and goes back to the rules. The list is part of your household data, so it syncs and is included in a backup."],
          ["Security", "Auto-lock hides the app behind a lock screen after 5, 15 or 30 minutes in the background. On a phone that supports it you can unlock with your fingerprint or face instead of your password; the registration is per device."],
          ["Envelope targets from your plan", "Sets every category's monthly target to the expenses already scheduled for that month. It overwrites all existing targets for the year — a starting point to fine-tune. Undo is offered straight after."],
          ["Danger Zone", "Clears this device's local cache. Data in Supabase is not affected and the app reloads from the cloud straight after; on a device with no cloud sync this is not recoverable."]
        ] },
        { sub: "Household" },
        { p: "Lists the people in your household and creates invite codes for new ones. A family member signs in, enters the code, and shares the same budget." },
        { p: "A member can be made view-only. They keep seeing the whole budget \u2014 every entry, every figure, every report \u2014 and stop being able to change any of it. The app says so at the top of the page, and the refusal is enforced by the database rather than by hiding buttons, so it holds however the app is reached. Only the household owner can set it, and the owner cannot be made view-only." },
        { sub: "Templates" },
        { p: "The entry templates you have saved, with a Remove button for each." },
        { sub: "Activity" },
        { p: "What anyone in the household has changed, newest first — entries added, edited and deleted, single dates moved or skipped, budget targets, goals, debts, accounts and budget years — each with who made the change and when. The last 200 changes are kept, and the list is household data, so everyone sharing the budget sees the same one." },
        { p: "Underneath it, every per-date override you have made this year, each with a Revert that restores the originally scheduled amount and notes." }
      ]
    },
    {
      id: "help-shortcuts",
      title: "Keyboard shortcuts",
      blocks: [
        { p: "Shortcuts work whenever you are not typing in a field — except ⌘K, which works anywhere." },
        { keys: [
          ["⌘K / Ctrl+K", "Command palette: go to any page or Settings page, add an entry, switch year, export the year's ledger as a spreadsheet (CSV) or a backup, or find an entry by name"],
          ["1–5", "Switch tabs, in order (5 is Reports)"],
          ["D / B / E / P / A / S", "Today · Flow · Envelopes · Plan · Insights · You"],
          ["F / R", "Flow → Curve · Entries"],
          ["N", "Quick add entry"],
          ["/", "Focus search"],
          ["←  →", "Previous / next month, in Flow and Envelopes"],
          ["Esc", "Clear search / close"],
          ["?", "Open this page"]
        ] },
        { p: "On a phone, swipe left or right across the ledger to change months, and pull down at the top of the page to sync." }
      ]
    },
    {
      id: "help-data",
      title: "Your data, offline and privacy",
      blocks: [
        { p: "The app is a single static page with no server of its own. Your budget lives in this browser's storage, and — when the app is configured with a Supabase project — in that project's database, which you control." },
        { defs: [
          ["Offline", "Everything except cloud sync and the AI features works with no connection. Changes made offline are kept on the device and sync when the connection is back."],
          ["Installing", "Install App in the account menu adds it to your home screen or desktop, where it runs in its own window."],
          ["Two devices at once", "If a device has unsynced changes and the cloud copy changed as well, the app stops and asks which to keep rather than guessing."],
          ["Backups", "Cloud sync is not a backup — it copies deletions too. The server keeps a nightly copy of the last 30 days that changed (Settings → Backup → Server backups), and a JSON file you export is one that lives off the server altogether; the app reminds you when it has been more than a month."]
        ] }
      ]
    }
  ];
  export function HelpView() {
    const renderBlock = (block, i) => {
      if (block.p) return <p key={i} className="help-p">{block.p}</p>;
      if (block.sub) return <h3 key={i} className="help-sub">{block.sub}</h3>;
      if (block.steps) return <ol key={i} className="help-steps">
        {block.steps.map(([term, desc]) => <li key={term} className="help-step">
          <span className="help-term">{term}</span>
          <span className="help-desc">{desc}</span>
        </li>)}
      </ol>;
      if (block.defs) return <dl key={i} className="help-defs">
        {block.defs.map(([term, desc]) => <React.Fragment key={term}>
          <dt className="help-term">{term}</dt>
          <dd className="help-desc">{desc}</dd>
        </React.Fragment>)}
      </dl>;
      if (block.keys) return <div key={i} className="help-keys">
        {block.keys.map(([key, desc]) => <div key={key} className="shortcut-row">
          <span className="txm">{desc}</span>
          <kbd className="cf-text-mono-13 shortcut-kbd">{key}</kbd>
        </div>)}
      </div>;
      if (block.shot) {
        const [name, caption] = block.shot;
        const size = HELP_SHOTS[name];
        // width/height are the real pixel size (see src/lib/help-shots.js) so
        // the box is reserved before a lazily-loaded image arrives — otherwise
        // every shot below the fold shoves the text you are reading down the
        // page as it loads. The caption is the accessible description too: a
        // screenshot of a screen the reader is looking at needs saying once,
        // not twice, so the img itself is decorative and the figcaption
        // carries the words.
        return <figure key={i} className="help-shot">
          <img
            src={`images/help/${name}.png`}
            alt=""
            loading="lazy"
            decoding="async"
            width={size ? size.w : void 0}
            height={size ? size.h : void 0}
            className="help-shot-img"
          />
          <figcaption className="help-shot-cap">{caption}</figcaption>
        </figure>;
      }
      return null;
    };
    return <div className="cf-page help-page">
      <SectionNav sections={HELP_SECTIONS.map((s) => ({ id: s.id, title: s.title }))} label="Help" />
      <div className="settings-quicklinks">
        {HELP_SECTIONS.map((s) => <a
          key={s.id}
          href={`#${s.id}`}
          onClick={(e) => {
          e.preventDefault();
          const el = document.getElementById(s.id);
          if (el) el.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
        }}
          className="quicklink-pill"
        >
          {s.title}
        </a>)}
      </div>
      {HELP_SECTIONS.map((s) => <Card key={s.id} id={s.id} className="mb-20">
        <SectionTitle>{s.title}</SectionTitle>
        {s.blocks.map(renderBlock)}
      </Card>)}
    </div>;
  }
