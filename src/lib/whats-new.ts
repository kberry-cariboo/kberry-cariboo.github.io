// "What's new" (review §2.7): what the build tag in the footer opens. Kept by
// hand, newest first, one entry per release — a sentence a member would care
// about, not a commit title. Add the new version's entry when CF_VERSION in
// src/bootstrap-head.js moves; tests/help-ia.mjs checks the two agree.
export const WHATS_NEW: { version: string; items: string[] }[] = [
  { version: "v209", items: [
    "Importing a bank statement now spots rows that match bills you already scheduled (same amount, within three days). They aren\u2019t added a second time, and the import offers to mark those bills paid, with an undo.",
    "Bill reminders have Mark paid and Snooze right on the notification, and their dates follow your household\u2019s format.",
    "Table headings stay in view while you scroll a long list. On a wide screen they stop just under the top bar.",
    "Forms in Settings have room around them again instead of touching the edge of their card.",
    "Settings \u2192 AI key now says whether shared AI is on. Using your own key has moved under Advanced.",
    "CashFlow won\u2019t run inside another website\u2019s page. If someone tries, it shows a link to open it in its own tab instead.",
    "The command palette (\u2318K) can export the whole year\u2019s ledger as a spreadsheet: every entry with its date, account and running balance.",
    "Every form now checks amounts, dates and numbers the same way: two decimals at most, real calendar dates, rates from 0 to 100%. A date typed wrong says so under the field.",
    "On the Entries list, tap or click an entry\u2019s name to open it. On a phone the whole card opens it.",
    "Accounts in Settings have labels on each field, and the backup reminder only shows on Today and Settings.",
  ] },
  { version: "v208", items: [
    "Live calendar link on Android: Subscribe now opens Google Calendar (or Outlook.com) in the browser to add it \u2014 Android has nothing that opens the old webcal link, so the button did nothing.",
    "Dragging across the Curve to compare two dates now works with a finger, not only a mouse.",
    "On a phone's number pad, the date field adds the separators as you type: 20261015 becomes 2026-10-15.",
    "Small fixes on phones: server backup dates no longer look spaced out, the forecast setup has room at the screen edges, and the Curve's axis labels no longer run into its hint.",
  ] },
  { version: "v207", items: [
    "The server now keeps its own backup of your household every night it changes \u2014 the last 30, under Settings \u2192 Backup, each with a Restore. Back up now takes one before anything risky.",
    "A save the app would never make \u2014 an impossible date, an end before the start \u2014 is refused by the server with the reason, instead of being written in a guessed form.",
    "Copying a year forward no longer changes an edited date's amount back and forth each time it runs.",
  ] },
  { version: "v206", items: [
    "Drag across the Curve to compare two dates: what came in, what went out, and the lowest point between them.",
    "On a phone, the amount field has a keypad with + \u2212 \u00d7 \u00f7 for splitting a bill.",
    "Dates are written the way your household writes numbers \u2014 03.09.2026 if you chose 1.234,56 \u2014 rather than the browser's way.",
    "On a narrower desktop, the Flow list shows one signed Amount column in place of Income and Expense.",
  ] },
  { version: "v205", items: [
    "A live calendar link: subscribe your calendar to your bills once (Settings \u2192 Notifications) and it keeps itself up to date \u2014 no more downloading the file again.",
  ] },
  { version: "v204", items: [
    "Receipt inbox: share a receipt photo to CashFlow on Android (or add one from Jump to), and it is matched to the bill it pays \u2014 file it and the bill is marked paid at the receipt\u2019s amount, or add it as a new expense.",
  ] },
  { version: "v203", items: [
    "Plan \u2192 Shared keeps track of costs one person paid for several \u2014 split equally, by amount or by percent \u2014 shows who owes whom in the fewest payments, and records settling up.",
  ] },
  { version: "v202", items: [
    "Ask your budget: type a question on Plan \u2192 Insights, like \u201cCan we afford $2,000 in March?\u201d \u2014 a purchase, a raise or a cancellation is checked against your real forecast.",
  ] },
  { version: "v201", items: [
    "Plan \u2192 Tax tracks RRSP, TFSA and FHSA room for each person, counts what your budget schedules into each account, and warns before you go over.",
    "Tag categories as donations, medical, child care and more, and the Tax summary adds up the year for each \u2014 printable at tax time.",
  ] },
  { version: "v200", items: [
    "Goals show milestones at 25, 50 and 75% and say how far the next one is; adding funds tells you when you pass one.",
    "The Curve marks the day each goal is projected to be funded.",
    "When last month ended ahead, Goals offers to move the surplus into them \u2014 goals behind their date first.",
  ] },
  { version: "v199", items: [
    "Reports \u2192 Subscriptions lists your repeating charges with what each costs a year, and flags the ones whose price went up.",
    "Settings \u2192 Notifications can download your bills as a calendar file for Google, Apple or Outlook.",
    "Import a bank statement as OFX or QFX as well as CSV \u2014 no columns to map.",
    "Settings \u2192 Activity can open the entry a change was about, and restore the version from before an edit, an end or a delete.",
    "The low-balance warning and notifications look past 31 December, into a year you haven\u2019t added yet.",
  ] },
  { version: "v198", items: [
    "The menu on the left folds down to icons (press [ or the arrow at its foot) and the page uses the full width of the screen.",
    "Alerts moved to the bell beside your picture, and a small chip there says when a change is still syncing.",
    "Flow and Envelopes show the month as \u2039 September 2026 \u203A; press the month name to jump to any other.",
    "The calendar shows each day's net and tints the heavy days; hover a day for its balance.",
    "Envelopes say \u201C$520 scheduled \u00B7 $40 free\u201D, turn green when spent exactly as planned and coral when over, and money can be moved between them.",
    "Type a sum in an amount \u2014 120+45 \u2014 and it is worked out for you.",
    "Delete a repeating entry and choose: end it today, end it on a date, or delete it everywhere.",
    "Undo now covers marking a bill paid and skipping a date.",
    "From 1 December, Today offers to set up next year.",
  ] },
  { version: "v197", items: [
    "Today leads with your balance and what is safe to spend; the charts moved to Reports.",
    "A sidebar on wide screens and a \u2318K palette to jump anywhere or add an entry.",
    "A new entry form: type as a segmented control, a searchable category, schedule chips and a sentence that reads back what you set.",
  ] },
  { version: "v196", items: [
    "Bank CSVs with day/month dates import correctly.",
    "Deleting a repeating entry ends it instead of erasing the years it already ran in.",
  ] },
];
