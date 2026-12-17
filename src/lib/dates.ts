import { genId } from "./runtime.js";
import { DEFAULT_ACCOUNT_ID } from "./migrate.js";
import { holidayOn } from "./holidays.js";
import { fmtDate, roundMoney } from "./format.js";
import { MONTHS, MONTH_DAYS, WEEKDAYS } from "./app-data.js";
import type { Cents, Id, DateStr, Entry, FlowEvent, FlowRow, OverridesByYear, YearConfig, YearOverrides } from "../types.js";
  // Extracted from app-data.js (round-9 AR4 remainder) — pure code motion.
  export const isLeapYear = (y: number): boolean => y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
  export const daysInMonth = (m: number, y: number): number => MONTH_DAYS[m] + (m === 1 && isLeapYear(y) ? 1 : 0);
  export function parseDate(str: DateStr | null | undefined): Date | null {
    if (!str) return null;
    const [y, m, d] = str.split("-").map(Number);
    return new Date(y, m - 1, d);
  }
  // Kept as the name a dozen call sites already use; the presentation itself
  // lives in one place (fmtDate in format.js) so every date in the app reads
  // the same way and follows the household's locale.
  export function humanShortDate(str: DateStr, contextYear?: number): string {
    return fmtDate(str, contextYear === void 0 ? (new Date()).getFullYear() : contextYear);
  }
  export function todayStr(): DateStr {
    const t = new Date();
    return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
  }
  export function startOfToday(): Date {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d;
  }
  export function localDateStr(d: Date): DateStr {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }
  export function isArchived(e: Entry, year?: number): boolean {
    const yr = year || (new Date()).getFullYear();
    const yearStart = `${yr}-01-01`;
    const yearEnd = `${yr}-12-31`;
    if (!e.repeats) {
      return e.startDate < yearStart || e.startDate > yearEnd;
    }
    if (e.startDate > yearEnd) return true;
    if (!e.recurEnd) return false;
    return e.recurEnd < yearStart;
  }
  // Direct-deposit payroll doesn't land on a day the banks are shut: a payday
  // that falls on a weekend or a BC statutory holiday is deposited on the last
  // banking day before it, so pay dated Saturday 15 August is in the account on
  // Friday the 14th.
  //
  // The occurrence itself does not move. It stays on the payday in the budget —
  // same month, same running balance, same monthly totals — and carries the
  // deposit date alongside as metadata for the UI to mark. Moving it would drag
  // income across a month boundary whenever a 1st-of-month payday landed on a
  // Saturday (paid 31 July, budgeted in August), quietly rewriting the totals
  // and Budget vs Actual of two months to fix a display problem.
  //
  // Which entries this applies to is guessed from the description by default:
  // "Ken - Payroll (1st)", "Mel - Payroll" and "PAY ROLL — Ken" all read as
  // payroll to a person, and the alternative would be a checkbox that every
  // payroll entry has to have ticked by hand before it behaves correctly.
  export const PAYROLL_DESC_RE = /pay\s*-?\s*roll/i;
  // ...but a guess from a description is only ever a guess. `bankingDay` is the
  // per-entry answer, and it wins when it is set:
  //
  //   true   always shift to the prior banking day — a direct deposit the
  //          regex doesn't recognise ("Salary", "Acme Corp", "Pension")
  //   false  never shift — an e-transfer, a cash payment, or anything else
  //          that lands on the day it says regardless of what the banks do
  //   unset  fall back to the description heuristic above, which is what
  //          every entry written before this field existed does
  //
  // Repeating income only, in every case. A one-time entry's date was typed by
  // hand — it is already the date the money arrived — and expenses leave when
  // the biller pulls them, which is not this rule.
  export function isPayrollDeposit(e: Entry, desc?: string): boolean {
    if (!e.repeats || e.type !== "income") return false;
    if (e.bankingDay === true || e.bankingDay === false) return e.bankingDay;
    return PAYROLL_DESC_RE.test(String(desc || ""));
  }
  // The last banking day on or before `date`: steps back over Saturdays,
  // Sundays and BC holidays (see holidays.js, which includes the two BC lists
  // as optional — Easter Monday and Boxing Day). Returns the same object when
  // the date is already a banking day, so callers can compare by identity.
  //
  // The walk is bounded: a corrupt holiday list can't spin here, and ten days
  // is well past the longest real run of closures.
  export function priorBankingDay(date: Date): Date {
    let d = date;
    for (let i = 0; i < 10; i++) {
      const wd = d.getDay();
      const closed = wd === 0 || wd === 6 || !!holidayOn(localDateStr(d));
      if (!closed) return d;
      d = new Date(d);
      d.setDate(d.getDate() - 1);
    }
    return d;
  }
  // Why a row is marked. Names the holiday when there is one, because "Canada
  // Day" explains the early deposit in a way "a closed day" doesn't.
  export function depositShiftNote(ev: FlowEvent | null | undefined): string {
    if (!ev || !ev.depositShifted || !ev.depositDate) return "";
    const paid = ev.depositDate;
    const hol = holidayOn(localDateStr(ev.date));
    const why = hol ? `is ${hol.name}${hol.optional ? " (an optional holiday)" : ""}` : "falls on a weekend";
    return `Payday ${WEEKDAYS[ev.date.getDay()]} ${MONTHS[ev.month]} ${ev.day} ${why} — direct deposit lands ${WEEKDAYS[paid.getDay()]} ${MONTHS[paid.getMonth()]} ${paid.getDate()}. The budget keeps it on the payday.`;
  }
  // The nth named weekday of a month — nth 1..5 counting forward, or -1 for
  // the last one. Returns null when a month has no 5th such weekday, so a
  // "5th Friday" entry simply produces nothing in the months that lack one
  // rather than silently sliding into the next month.
  export function nthWeekdayInMonth(year: number, month: number, weekday: number, nth: number): Date | null {
    if (nth === -1) {
      const last = new Date(year, month, daysInMonth(month, year));
      last.setDate(last.getDate() - ((last.getDay() - weekday + 7) % 7));
      return last;
    }
    const first = new Date(year, month, 1);
    const day = 1 + ((weekday - first.getDay() + 7) % 7) + (nth - 1) * 7;
    return day > daysInMonth(month, year) ? null : new Date(year, month, day);
  }
  // The account an entry or event belongs to, with the default standing in for
  // anything written before accounts existed. Every reader goes through this
  // rather than reading `.accountId` directly, so "unset" has one meaning.
  export const accountIdOf = (x: { accountId?: string } | null | undefined): string => (x && x.accountId) || DEFAULT_ACCOUNT_ID;
  // A transfer that names a destination moves money between two accounts, and
  // shows up twice: out of one, into the other. Anything else — an old
  // transfer, or one with no destination — keeps its single-sided meaning.
  export const isInterAccountTransfer = (e: Entry | null | undefined): boolean => !!(e && e.type === "transfer" && e.toAccountId && e.toAccountId !== accountIdOf(e));
  // What a repeating entry costs (or brings in) in an ordinary month, from its
  // schedule rather than from a year's total. Dividing the year's occurrences
  // by twelve — which is what "Car loan ends — frees $X/mo" used to do — is
  // only right for an entry that runs all twelve months: a nine-month loan at
  // $385 read as freeing $288.75. Units mirror expandEntries below; a
  // multi-weekday weekly entry counts each of its days, as that loop does.
  export function monthlyEquivalent(e: Entry | null | undefined): Cents {
    if (!e || !e.repeats) return (e && e.amount) || 0;
    const every = Math.max(1, e.recurEvery || 1);
    const unit = e.recurUnit || "month";
    const wdays = (e.recurDays || []).length;
    const perMonth = unit === "day" ? 365 / 12 / every
      : unit === "week" ? (52 / 12) / every * (every === 1 && wdays > 1 ? wdays : 1)
      : unit === "semimonth" ? 2 / every
      : unit === "year" ? 1 / (12 * every)
      : 1 / every; // month, monthend, monthweekday
    return roundMoney((e.amount || 0) * perMonth);
  }
  export function expandEntries(entries: Entry[], year: number, overrides: YearOverrides = {}): FlowEvent[] {
    const events: FlowEvent[] = [];
    const yearStart = new Date(year, 0, 1);
    const yearEnd = new Date(year, 11, 31);
    entries.forEach((e) => {
      const startD = parseDate(e.startDate) || new Date(year, 0, 1);
      const endD = e.repeats ? e.recurEnd ? parseDate(e.recurEnd) : new Date(9999, 11, 31) : startD;
      const every = Math.max(1, e.recurEvery || 1);
      const unit = e.recurUnit || "month";
      const wdays = e.recurDays || [];
      if (startD > yearEnd || endD < yearStart) return;
      const amtForMonth = (m) => {
        return e.monthlyAmounts?.[m] !== void 0 ? e.monthlyAmounts[m] : e.amount;
      };
      const addEv = (date) => {
        if (date.getFullYear() !== year) return;
        if (date < startD || date > endD) return;
        const m = date.getMonth(), d = date.getDate();
        const eid = `${e.id}-${year}-${m}-${d}`;
        const ov = overrides[eid] || {};
        // A skipped occurrence never enters the event stream at all — every
        // balance/total/report computation downstream (computeFlow,
        // getMonthSummaries, BvA, debt tracking, AI insights, ...) already
        // just sums whatever's in the array, so this is the only place that
        // needs to know about skips; nothing else has to remember to exclude
        // them. The override itself (and its skipped:true flag) still exists
        // in overridesByYr for the "skipped occurrences" list to read back.
        if (ov.skipped) return;
        const effM = ov.month !== void 0 ? Math.min(Math.max(0, ov.month), 11) : m;
        const effD = Math.min(Math.max(1, ov.day !== void 0 ? ov.day : d), daysInMonth(effM, year));
        const effDate = effM !== m || effD !== d ? new Date(year, effM, effD) : date;
        const evDesc = ov.desc !== void 0 ? ov.desc : e.desc;
        // When the money actually arrives, for payroll landing on a day the
        // banks are shut. Derived from the effective date, so an occurrence the
        // user has moved by hand is measured from where they put it. Nothing
        // downstream sorts, groups or totals by this — it exists to be shown.
        // A deposit in the previous month, or the previous year, is fine here
        // precisely because the occurrence is staying where it is.
        const depositDate = isPayrollDeposit(e, evDesc) ? priorBankingDay(effDate) : effDate;
        const depositShifted = depositDate !== effDate;
        const planned = ov.amount !== void 0 ? ov.amount : amtForMonth(m);
        // actualAmount is a separate, optional override recorded after the
        // fact (reconciliation) — e.g. a variable bill that was budgeted at
        // $150 but actually came out to $162. It drives the running balance
        // and BvA "spent" totals, while `plannedAmount` keeps the original
        // scheduled figure around for comparison (shown as a tooltip in the
        // budget grid and as the editable "Amount" in OccurrenceEditModal).
        const actual = ov.actualAmount !== void 0 ? ov.actualAmount : planned;
        events.push({
          id: eid,
          entryId: e.id,
          desc: evDesc,
          type: e.type,
          // Only meaningful when type is "transfer" — money moving out of
          // this tracked account (default) vs into it. Income/expense
          // entries ignore this entirely.
          transferDirection: e.transferDirection || "out",
          // Which account this movement is in. Unset on anything written
          // before accounts existed, which accountIdOf reads as the default —
          // so a one-account household sees exactly what it always saw.
          accountId: accountIdOf(e),
          amount: actual,
          plannedAmount: planned,
          category: e.category,
          notes: ov.notes !== void 0 ? ov.notes : e.notes || "",
          attachment: ov.attachment !== void 0 ? ov.attachment : null,
          isOverride: Object.keys(ov).length > 0,
          // Who last edited this occurrence, and when — carried through for
          // display only, so the occurrence editor can attribute the change in
          // a shared household. Nothing totals or sorts by either.
          _by: ov._by,
          _savedAt: ov._savedAt,
          // Who added the entry. The dashboard's "My entries" filter reads
          // this, and until it was carried here it read undefined on every
          // occurrence — so "My entries" quietly showed everyone's.
          userId: e.userId,
          month: effM,
          day: effD,
          date: effDate,
          // The day the money reaches the account, when that isn't the payday
          // itself. Display-only: depositShifted is what the UI marks, and
          // depositDate is what it names. Every balance and total in the app
          // still runs off date/month/day above.
          depositDate,
          depositShifted,
          // Recurrence metadata — needed for monthly-equivalent calculations
          recurUnit: e.recurUnit || "month",
          recurEvery: e.recurEvery || 1,
          repeats: e.repeats || false
        });
        // A transfer between two accounts is one entry and two movements: out
        // of the account it names, into the account it points at. Emitted here
        // rather than derived later so every downstream consumer — the running
        // balance, the month summaries, the calendar, the forecast — sees a
        // complete picture without knowing accounts exist.
        //
        // The two legs are equal and opposite, so a combined balance across
        // every account is unchanged by an internal transfer. That is the
        // property that lets "combined" stay the default view and still be
        // right.
        if (isInterAccountTransfer(e)) {
          const first = events[events.length - 1];
          events.push({
            ...first,
            // Distinct id: an occurrence id keys overrides, completion ticks
            // and React lists, and two rows sharing one would collide in all
            // three.
            id: `${first.id}-in`,
            accountId: e.toAccountId,
            transferDirection: first.transferDirection === "out" ? "in" : "out",
            // The leg is a consequence of the entry, not an occurrence anyone
            // edits: the editable one is the first leg.
            _leg: true
          });
        }
      };
      if (!e.repeats) {
        addEv(new Date(startD));
        return;
      }
      if (unit === "semimonth") {
        const anchor = startD.getDate();
        const second = anchor <= 14 ? anchor + 14 : anchor - 14;
        for (let mi = 0; mi < 12; mi++) {
          const d1 = Math.min(anchor, daysInMonth(mi, year));
          const d2 = Math.min(second, daysInMonth(mi, year));
          addEv(new Date(year, mi, d1));
          addEv(new Date(year, mi, d2));
        }
      } else if (unit === "day") {
        let cur = new Date(startD);
        while (cur < yearStart) cur.setDate(cur.getDate() + every);
        cur.setDate(cur.getDate() - every);
        while (cur <= yearEnd) {
          if (cur >= yearStart) addEv(new Date(cur));
          cur.setDate(cur.getDate() + every);
        }
      } else if (unit === "week") {
        let cur = new Date(startD);
        while (cur < yearStart) cur.setDate(cur.getDate() + every * 7);
        cur.setDate(cur.getDate() - every * 7);
        while (cur <= yearEnd) {
          // Gate on each emitted date, not the anchor `cur` — the anchor's
          // week can start before yearStart while a weekday offset within
          // that same week (e.g. a Friday following a Monday anchor) still
          // falls inside the year. addEv() re-checks year/range anyway, but
          // skipping the whole offset loop here would drop that date before
          // addEv ever saw it.
          if (every === 1 && wdays.length > 1) {
            for (const wd of wdays) {
              const diff = (wd - cur.getDay() + 7) % 7;
              const c2 = new Date(cur);
              c2.setDate(c2.getDate() + diff);
              addEv(c2);
            }
          } else if (cur >= yearStart) {
            addEv(new Date(cur));
          }
          cur.setDate(cur.getDate() + every * 7);
        }
      } else if (unit === "month" || unit === "monthend" || unit === "monthweekday") {
        // All three step month by month from the start month; they differ only
        // in which day of the month they land on.
        //
        //   month         the same day number, clamped into short months
        //   monthend      the last day, whatever length the month is
        //   monthweekday  the nth (or last) named weekday
        //
        // "monthend" is not the same as a plain monthly entry anchored on the
        // 31st: that one lands on the 28th in February and the 31st in March,
        // but an entry *created* in February anchors on the 28th and then
        // stays on the 28th for the rest of the year. A bill genuinely due on
        // the last day needs the intent recorded, not inferred from whichever
        // month it was first entered in.
        const anchorDay = startD.getDate();
        const nth = Number.isFinite(e.recurNth) ? e.recurNth : 1;
        const weekday = Array.isArray(e.recurDays) && e.recurDays.length ? e.recurDays[0] : startD.getDay();
        for (let mi = 0; mi < 12; mi++) {
          const startMi = startD.getFullYear() < year ? 0 : startD.getFullYear() === year ? startD.getMonth() : 999;
          if (mi < startMi) continue;
          const totalMo = (year - startD.getFullYear()) * 12 + mi - startD.getMonth();
          if (totalMo < 0 || totalMo % every !== 0) continue;
          if (unit === "monthend") {
            addEv(new Date(year, mi, daysInMonth(mi, year)));
          } else if (unit === "monthweekday") {
            const d = nthWeekdayInMonth(year, mi, weekday, nth);
            if (d) addEv(d);
          } else {
            addEv(new Date(year, mi, Math.min(anchorDay, daysInMonth(mi, year))));
          }
        }
      } else if (unit === "year") {
        const sy = startD.getFullYear();
        if (year >= sy && (year - sy) % every === 0) {
          const mi = startD.getMonth();
          addEv(new Date(year, mi, Math.min(startD.getDate(), daysInMonth(mi, year))));
        }
      }
    });
    events.sort((a, b) => {
      const d = a.date.getTime() - b.date.getTime();
      if (d !== 0) return d;
      if (a.type === "income" && b.type !== "income") return -1;
      if (b.type === "income" && a.type !== "income") return 1;
      return 0;
    });
    return events;
  }
  // Editing a recurring entry must never rewrite history: occurrences before
  // the current month keep the values they were actually shown with. When an
  // edited recurring entry already has occurrences before the 1st of the
  // current month (and still runs into it or beyond), the edit is applied as
  // a split: the original entry keeps its old values and is ended the day
  // before the new segment starts, and a new entry carries the edited values
  // forward. The new segment's start date is the edited pattern's first
  // occurrence on/after the 1st of the current month, so recurrence chains
  // (e.g. biweekly paydays) continue unbroken. For month/semi-month/year
  // patterns anchored on the 29th–31st, months too short for the anchor are
  // covered by the old entry and the boundary lands on the next full
  // occurrence, so the anchor day isn't permanently clamped by the split.
  // Returns { entries, newId, splitDate } — newId is null when the edit was
  // applied in place (no history to protect, or nothing value-affecting
  // changed).
  // `from` is the edit dialog's "From when?" (review §3): omitted, the split
  // is at the start of this month; "all" applies the edit to every date, past
  // ones included; a date splits at the start of that date's month instead.
  export function splitEntryEditFromCurrentMonth(entries: Entry[], editedId: Id, data: Entry, now: Date = new Date(), from: string | null = null): { entries: Entry[]; newId: Id | null; splitDate: DateStr | null } {
    const old = entries.find((e) => e.id === editedId);
    const inPlace = () => ({ entries: entries.map((e) => e.id === editedId ? { ...data, id: editedId } : e), newId: null, splitDate: null });
    if (!old) return { entries, newId: null, splitDate: null };
    if (from === "all") return inPlace();
    const fromD = from ? parseDate(from) : null;
    const monthStart = fromD ? new Date(fromD.getFullYear(), fromD.getMonth(), 1) : new Date(now.getFullYear(), now.getMonth(), 1);
    const monthStartStr = localDateStr(monthStart);
    const oldStart = parseDate(old.startDate);
    if (!old.repeats || !oldStart || oldStart >= monthStart) return inPlace();
    // Already ended before this month: the user is deliberately editing a
    // historical record — apply exactly as asked.
    if (old.recurEnd && old.recurEnd < monthStartStr) return inPlace();
    const shape = (e) => JSON.stringify({
      desc: e.desc,
      type: e.type,
      amount: e.amount,
      category: e.category,
      notes: e.notes || "",
      repeats: !!e.repeats,
      recurEvery: e.recurEvery || 1,
      recurUnit: e.recurUnit || "month",
      recurDays: e.recurDays || [],
      // Part of the shape: changing only which weekday of the month a bill
      // falls on is a real change to the schedule, and without it here it
      // would read as "nothing changed" and be applied retroactively over
      // months already recorded.
      recurNth: Number.isFinite(e.recurNth) ? e.recurNth : null,
      // Same reasoning as recurNth: switching the banking-day rule on or off
      // changes which day the money is expected to land, so it is a change to
      // the schedule rather than a correction to be applied retroactively.
      bankingDay: e.bankingDay === true || e.bankingDay === false ? e.bankingDay : null,
      startDate: e.startDate,
      monthlyAmounts: e.monthlyAmounts || null
    });
    // Only recurEnd (or nothing) changed: an explicit end date is date-scoped
    // intent, not a retroactive value change — apply in place.
    if (shape(old) === shape(data)) return inPlace();
    let newStartD = null;
    if (data.repeats) {
      const probe = { ...data, id: 0 };
      const anchorD = parseDate(data.startDate);
      const anchorDay = anchorD ? anchorD.getDate() : 1;
      const unit = data.recurUnit || "month";
      const semiSecond = anchorDay <= 14 ? anchorDay + 14 : anchorDay - 14;
      const dayOk = (ev) => unit === "month" || unit === "year" ? ev.day === anchorDay : unit === "semimonth" ? ev.day === anchorDay || ev.day === semiSecond : true;
      for (let yr = monthStart.getFullYear(); yr <= monthStart.getFullYear() + 10 && !newStartD; yr++) {
        const hit = expandEntries([probe], yr, {}).find((ev) => ev.date >= monthStart && dayOk(ev));
        if (hit) newStartD = hit.date;
      }
      // The edited pattern has no occurrence from this month on (e.g. its end
      // date is in the past): nothing forward-looking exists to split for.
      if (!newStartD) return inPlace();
    }
    const boundary = data.repeats ? newStartD : monthStart;
    const endD = new Date(boundary);
    endD.setDate(endD.getDate() - 1);
    const newId = genId();
    const next = entries.map((e) => e.id === editedId ? { ...old, recurEnd: localDateStr(endD) } : e);
    next.push({ ...data, id: newId, startDate: data.repeats ? localDateStr(newStartD) : data.startDate });
    return { entries: next, newId, splitDate: localDateStr(boundary) };
  }
  // What deleting an entry should do to it. A repeating entry can run across
  // several budget years, so removing it outright also wipes every year it
  // has already been part of. Instead, an entry with an occurrence before
  // the delete is ended the day before: the months already behind you keep
  // it, and nothing is scheduled from the delete date on. Returns that end
  // date, or null when the entry should really be removed: a one-time entry,
  // a repeating one with no occurrence yet, or one that has already ended
  // (there is nothing left to stop, so the delete is a deliberate removal).
  export function expireDateForDelete(e: Entry, now: Date = new Date()): DateStr | null {
    if (!e || !e.repeats) return null;
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const todayS = localDateStr(today);
    const start = parseDate(e.startDate);
    if (!start || start >= today) return null;
    if (e.recurEnd && e.recurEnd < todayS) return null;
    // startDate before today isn't enough on its own: a weekly entry on
    // Fridays that started Wednesday has no occurrence yet.
    const probe = { ...e, recurEnd: "" };
    let hasPast = false;
    for (let yr = start.getFullYear(); yr <= today.getFullYear() && !hasPast; yr++) {
      hasPast = expandEntries([probe], yr, {}).some((ev) => ev.date < today);
    }
    if (!hasPast) return null;
    const end = new Date(today);
    end.setDate(end.getDate() - 1);
    return localDateStr(end);
  }
  // After a split, occurrence-keyed data (overrides, mark-paid flags) dated
  // on/after the split boundary belongs to the new segment; earlier keys stay
  // with the original. Remapped keys whose dates the new pattern doesn't
  // generate simply never match anything — inert, not harmful.
  export function remapOccurrenceKeys<T>(obj: Record<string, T> | null | undefined, oldId: Id, newId: Id, fromDateStr: DateStr): Record<string, T> {
    const out = {};
    const re = new RegExp(`^${oldId}-(\\d+)-(\\d+)-(\\d+)$`);
    Object.keys(obj || {}).forEach((k) => {
      const m = k.match(re);
      if (m) {
        const dStr = `${m[1]}-${String(+m[2] + 1).padStart(2, "0")}-${m[3].padStart(2, "0")}`;
        if (dStr >= fromDateStr) {
          out[`${newId}-${m[1]}-${m[2]}-${m[3]}`] = obj[k];
          return;
        }
      }
      out[k] = obj[k];
    });
    return out;
  }
  // Which side of the account an event falls on. Income and an "in"-direction
  // transfer bring money in; an expense and an "out"-direction transfer (the
  // default) take it out.
  //
  // This is *cash direction*, not category of activity, and the two are
  // deliberately different things here. A transfer is money the household
  // already had — moving $500 to savings is not spending it — so it stays out
  // of the income and expense totals and out of Budget vs Actual, which is
  // what the Help page promises and what the "a transfer nets into the
  // balance and stays out of income totals" regression case pins down. Cash
  // direction is what the *ledger* runs on: which column a row prints in, and
  // which way the running balance moves.
  export const isInflowEvent = (ev: Pick<FlowEvent, "type" | "transferDirection">): boolean => ev.type === "income" || ev.type === "transfer" && ev.transferDirection === "in";
  export const isOutflowEvent = (ev: Pick<FlowEvent, "type" | "transferDirection">): boolean => !isInflowEvent(ev);
  // Cents, signed by which side of the account the event falls on. Used
  // anywhere a running total needs a signed amount instead of computeFlow's
  // per-event balance.
  export function signedAmount(ev: Pick<FlowEvent, "type" | "transferDirection" | "amount">): Cents {
    return isInflowEvent(ev) ? ev.amount : -ev.amount;
  }
  // Every configured year's flow, each opening on the previous year's close
  // (the first on its own opening balance). The real budget and the what-if
  // scenario both go through this, so they cannot disagree about how a year
  // carries into the next; they used to be two copies of the same loop.
  export function buildYearFlows(entryList: Entry[], yearConfigs: YearConfig[], overridesByYr: OverridesByYear): Record<number, FlowRow[]> {
    const flows: Record<number, FlowRow[]> = {};
    let carry = null;
    [...yearConfigs].sort((a, b) => a.year - b.year).forEach((yc, i) => {
      const openBal = i === 0 ? yc.openingBalance : carry ?? yc.openingBalance;
      const flow = computeFlow(expandEntries(entryList, yc.year, overridesByYr[yc.year] || {}), openBal, { owned: true });
      flows[yc.year] = flow;
      carry = flow.length > 0 ? flow[flow.length - 1].balance : openBal;
    });
    return flows;
  }
  // `owned`: the caller hands over events nobody else holds — straight out of
  // expandEntries — so the running balance is written onto them rather than
  // onto a copy of each. Copying ~35 fields per occurrence was most of what a
  // recompute cost (a 300-entry household, three years: ~25k copies per
  // edit). Anything passing a view of events that live elsewhere — a filtered
  // flow — must leave it false, or it would rewrite balances under their owner.
  export function computeFlow(events: FlowEvent[], openBal: Cents, { owned = false }: { owned?: boolean } = {}): FlowRow[] {
    let bal = openBal;
    if (owned) {
      for (const ev of events) {
        bal += signedAmount(ev);
        (ev as FlowRow).balance = roundMoney(bal);
      }
      return events as FlowRow[];
    }
    return events.map((ev) => {
      bal += signedAmount(ev);
      return { ...ev, balance: roundMoney(bal) };
    });
  }
  // Per-month totals. `income` and `expense` are the two *activity* totals and
  // count only entries of that type, per the rule above.
  //
  // `surplus` is the change in the balance — close minus open — and not
  // `income - expense`, which is what it used to be. With no transfers in the
  // month the two are identical, which is nearly every month for nearly every
  // household. With transfers they are not, and the old subtraction produced a
  // figure that contradicted the Closing Balance printed in the very next
  // column: a month with one $500 transfer out reported "+$2,670" beside a
  // balance that had risen $2,170, and the year's "Annual Total" surplus
  // missed the transfers twelvefold. Deriving it from the balance means the
  // row always reconciles, whatever mix of types the month holds.
  //
  // `transfersIn`/`transfersOut` are what closes the gap for a reader: they
  // are the difference between the activity totals and the balance movement,
  // so a UI showing all of them can be checked with mental arithmetic. Both
  // are 0 for a month with no transfers, which is how callers know not to
  // spend a column on them.
  export interface MonthSummary {
    month: string;
    monthIdx: number;
    income: Cents;
    expense: Cents;
    transfersIn: Cents;
    transfersOut: Cents;
    surplus: Cents;
    open: Cents;
    close: Cents;
  }
  export function getMonthSummaries(flow: FlowRow[], openBal: Cents): MonthSummary[] {
    return MONTHS.map((m, i) => {
      const evs = flow.filter((ev) => ev.month === i);
      const prev = flow.filter((ev) => ev.month < i);
      const open = prev.length > 0 ? prev[prev.length - 1].balance : openBal;
      const income = evs.filter((e) => e.type === "income").reduce((s, e) => s + e.amount, 0);
      const expense = evs.filter((e) => e.type === "expense").reduce((s, e) => s + e.amount, 0);
      const transfers = evs.filter((e) => e.type === "transfer");
      const transfersIn = transfers.filter(isInflowEvent).reduce((s, e) => s + e.amount, 0);
      const transfersOut = transfers.filter(isOutflowEvent).reduce((s, e) => s + e.amount, 0);
      const close = evs.length > 0 ? evs[evs.length - 1].balance : open;
      return { month: m, monthIdx: i, income, expense, transfersIn, transfersOut, surplus: roundMoney(close - open), open, close };
    });
  }
  export function getCurrentBalance(flow: FlowRow[], openBal: Cents, year: number): Cents {
    const today = new Date();
    if (today.getFullYear() < year) return openBal;
    if (today.getFullYear() > year) {
      return flow.length > 0 ? flow[flow.length - 1].balance : openBal;
    }
    const past = flow.filter((ev) => ev.date <= today);
    return past.length > 0 ? past[past.length - 1].balance : openBal;
  }
