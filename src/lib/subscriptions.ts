import { expandEntries, parseDate } from "./dates.js";
import { driftForEntry } from "./drift.js";

  // The subscriptions audit (review §4.3): the small repeating charges that
  // add up without anyone looking at them, each with what it costs a year,
  // and the ones whose price has gone up.
  //
  // Pure functions over plain data — entries and overrides in, a report out.
  // The caller passes `asOf` (YYYY-MM-DD) so nothing here reads the clock.
  // Money is integer cents.

  // Names that mark a charge as a subscription whatever its size or cadence.
  const SUB_WORDS = /subscri|stream|netflix|spotify|disney|prime|apple|icloud|google one|youtube|patreon|software|saas|\bapp\b|membership|gym|club|cloud|storage|vpn|news|magazine|music|video|tv\b|internet|phone|mobile|cell|wireless/i;
  // Day-to-day spending that repeats but isn't a subscription: a weekly grocery
  // budget is a plan for variable spending, not a charge to cancel.
  const NOT_SUB_WORDS = /grocer|food|dining|restaurant|fuel|gas\b|gasoline|petrol|transport|transit|parking|rent|mortgage|loan|tax|child ?care|daycare|tuition|allowance|savings|transfer/i;

  export const SUBSCRIPTION_DEFAULTS = {
    // A repeating expense at or under this, charged monthly or less often,
    // reads as a subscription even without a telling name.
    maxCents: 10000,
    // How far a later price has to be above the earlier one to call it a rise
    // (one percent, and at least a dime — rounding is not a price change).
    minRisePct: 0.01,
    minRiseCents: 10,
  };

  export interface SubscriptionRise {
    from: number;
    to: number;
    /** YYYY-MM-DD the new price started, when it is known. */
    since: string | null;
    pct: number;
    /** "edit": the entry was edited to a higher amount; "paid": recorded payments are higher. */
    kind: "edit" | "paid";
  }
  export interface SubscriptionItem {
    entryId: string | number;
    desc: string;
    category: string;
    amount: number;
    /** Charges in the coming twelve months. */
    perYear: number;
    annual: number;
    cadence: string;
    nextDate: string | null;
    rise: SubscriptionRise | null;
  }

  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const norm = (s) => String(s || "").trim().toLowerCase();

  export function cadenceLabel(e) {
    const every = Math.max(1, e.recurEvery || 1);
    const unit = e.recurUnit || "month";
    if (unit === "day") return every === 1 ? "Daily" : `Every ${every} days`;
    if (unit === "week") return every === 1 ? "Weekly" : every === 2 ? "Every 2 weeks" : `Every ${every} weeks`;
    if (unit === "year") return every === 1 ? "Yearly" : `Every ${every} years`;
    // "month", "monthweekday", "semimonth" and anything else month-shaped.
    if (unit === "semimonth") return "Twice a month";
    return every === 1 ? "Monthly" : every === 12 ? "Yearly" : `Every ${every} months`;
  }
  // At most once a month: the cadences a subscription is billed on.
  function monthlyOrSlower(e) {
    const every = Math.max(1, e.recurEvery || 1);
    const unit = e.recurUnit || "month";
    if (unit === "year") return true;
    if (unit === "month" || unit === "monthweekday") return every >= 1 && !(e.recurDays && e.recurDays.length > 1);
    if (unit === "week") return every >= 4;
    return false;
  }

  // The occurrences of one entry in the twelve months from `asOf`, at the
  // entry's own amounts (one-off overrides are past evidence, not the plan).
  function nextYearOf(entry, asOf) {
    const from = parseDate(asOf);
    const to = new Date(from);
    to.setFullYear(to.getFullYear() + 1);
    const evs = [];
    for (let y = from.getFullYear(); y <= to.getFullYear(); y++) {
      expandEntries([entry], y, {}).forEach((ev) => {
        if (ev.date >= from && ev.date < to) evs.push(ev);
      });
    }
    return evs.sort((a, b) => a.date - b.date);
  }

  export function isSubscriptionLike(entry, opts: Partial<typeof SUBSCRIPTION_DEFAULTS> = {}) {
    const o = { ...SUBSCRIPTION_DEFAULTS, ...opts };
    if (!entry || !entry.repeats || entry.type !== "expense") return false;
    if (!Number.isFinite(entry.amount) || entry.amount <= 0) return false;
    if (entry.goalId) return false;
    const text = `${entry.desc || ""} ${entry.category || ""}`;
    if (SUB_WORDS.test(text)) return monthlyOrSlower(entry) || /subscri/i.test(text);
    if (NOT_SUB_WORDS.test(text)) return false;
    return monthlyOrSlower(entry) && entry.amount <= o.maxCents;
  }

  // A price rise shows up one of two ways. Editing the amount "from this month
  // on" splits the entry: the old definition ends the day before the new one
  // starts, under the same name, at the old price. Or the entry still says the
  // old price while the payments recorded against it say more (the drift check
  // already reads those).
  function riseFor(entry, entries, overridesByYr, asOf, o) {
    const name = norm(entry.desc);
    const start = parseDate(entry.startDate);
    let prev = null;
    (entries || []).forEach((p) => {
      if (p === entry || p.id === entry.id || !p.repeats || !p.recurEnd) return;
      if (norm(p.desc) !== name || p.type !== entry.type) return;
      const end = parseDate(p.recurEnd);
      if (!end || !start || end >= start) return;
      // A predecessor ends within the schedule's own gap of the new start.
      const gapDays = (start.getTime() - end.getTime()) / 86400000;
      if (gapDays > 400) return;
      if (!prev || parseDate(prev.recurEnd) < end) prev = p;
    });
    if (prev && Number.isFinite(prev.amount) && prev.amount > 0) {
      const diff = entry.amount - prev.amount;
      if (diff >= o.minRiseCents && diff / prev.amount >= o.minRisePct) {
        return { from: prev.amount, to: entry.amount, since: entry.startDate, pct: diff / prev.amount, kind: "edit" as const };
      }
    }
    const drift = driftForEntry(entry, overridesByYr, { asOf, minAbsCents: 100, tolerance: 0.03 });
    if (drift && drift.direction === "up") {
      const s = drift.latest;
      const since = s ? `${s.year}-${String(s.month + 1).padStart(2, "0")}-${String(s.day).padStart(2, "0")}` : null;
      return { from: entry.amount, to: drift.suggested, since, pct: drift.pct, kind: "paid" as const };
    }
    return null;
  }

  export function auditSubscriptions(entries, overridesByYr, { asOf, ...opts }: Partial<typeof SUBSCRIPTION_DEFAULTS> & { asOf: string }) {
    const o = { ...SUBSCRIPTION_DEFAULTS, ...opts };
    const items: SubscriptionItem[] = [];
    (entries || []).forEach((e) => {
      if (!isSubscriptionLike(e, o)) return;
      const evs = nextYearOf(e, asOf);
      // Ended, or not charged at all in the coming year: nothing to audit.
      if (!evs.length) return;
      const annual = evs.reduce((s, ev) => s + (Number.isFinite(ev.amount) ? ev.amount : 0), 0);
      items.push({
        entryId: e.id,
        desc: e.desc,
        category: e.category,
        amount: e.amount,
        perYear: evs.length,
        annual,
        cadence: cadenceLabel(e),
        nextDate: ymd(evs[0].date),
        rise: riseFor(e, entries, overridesByYr, asOf, o),
      });
    });
    // Costliest first: the list is for deciding what to cancel.
    items.sort((a, b) => b.annual - a.annual || String(a.desc).localeCompare(String(b.desc)));
    const totalAnnual = items.reduce((s, i) => s + i.annual, 0);
    return {
      items,
      totalAnnual,
      monthlyAverage: Math.round(totalAnnual / 12),
      rises: items.filter((i) => i.rise),
    };
  }
