// Canadian tax helpers: contribution room for the three registered accounts
// (RRSP, TFSA, FHSA), and the deductions and credits a year's spending adds up
// to once categories are tagged with what they are for tax purposes.
//
// Nothing here works out anyone's room on its own: the figure that counts is
// the one on the Notice of Assessment or in CRA My Account, and that is what a
// household types in. The limits below are for the hints that make the number
// easier to check ("if you have never contributed, you have $102,000"), and for
// warning before a scheduled contribution goes over.
import { signedAmount } from "./dates.js";

// ── Registered accounts ────────────────────────────────────────────────────────
export type TaxAccountKind = "rrsp" | "tfsa" | "fhsa";
export const TAX_ACCOUNT_KINDS: { id: TaxAccountKind; label: string; long: string }[] = [
  { id: "rrsp", label: "RRSP", long: "Registered Retirement Savings Plan" },
  { id: "tfsa", label: "TFSA", long: "Tax-Free Savings Account" },
  { id: "fhsa", label: "FHSA", long: "First Home Savings Account" },
];
export const taxKindLabel = (k) => (TAX_ACCOUNT_KINDS.find((x) => x.id === k) || { label: String(k || "").toUpperCase() }).label;

// TFSA annual dollar limits, in cents, from the year the account began.
export const TFSA_LIMITS: Record<number, number> = {
  2009: 500000, 2010: 500000, 2011: 500000, 2012: 500000,
  2013: 550000, 2014: 550000, 2015: 1000000, 2016: 550000,
  2017: 550000, 2018: 550000, 2019: 600000, 2020: 600000,
  2021: 600000, 2022: 600000, 2023: 650000, 2024: 700000,
  2025: 700000, 2026: 700000,
};
// The RRSP dollar maximum for each year, in cents. A person's own limit is 18%
// of the previous year's earned income up to this, plus unused room.
export const RRSP_MAX: Record<number, number> = {
  2022: 2921000, 2023: 3078000, 2024: 3156000, 2025: 3249000, 2026: 3381000,
};
export const FHSA_ANNUAL = 800000;
export const FHSA_LIFETIME = 4000000;
export const FHSA_CARRY_MAX = 800000;
// An RRSP may run $2,000 over its limit before the 1% a month tax starts;
// a TFSA or FHSA may not run over at all.
export const RRSP_BUFFER = 200000;
export const OVER_TAX_RATE = 0.01;

const lastKnown = (table: Record<number, number>, year: number) => {
  const years = Object.keys(table).map(Number).sort((a, b) => a - b);
  if (year in table) return table[year];
  if (year > years[years.length - 1]) return table[years[years.length - 1]];
  return 0;
};
export const tfsaLimit = (year: number) => (year < 2009 ? 0 : lastKnown(TFSA_LIMITS, year));
export const rrspMax = (year: number) => lastKnown(RRSP_MAX, year);
/** Whether `year`'s figure is a known limit rather than the latest one carried forward. */
export const limitKnown = (kind: TaxAccountKind, year: number) =>
  kind === "tfsa" ? year in TFSA_LIMITS : kind === "rrsp" ? year in RRSP_MAX : true;

// TFSA room for someone who has never contributed: every year's limit from the
// year they turned 18 (or 2009) to `year`. Room accrues whether or not you open
// an account, which is the thing people most often don't know.
export function tfsaCumulativeRoom(birthYear: number, year: number) {
  if (!Number.isFinite(birthYear) || !Number.isFinite(year)) return 0;
  const from = Math.max(2009, birthYear + 18);
  let sum = 0;
  for (let y = from; y <= year; y++) sum += tfsaLimit(y);
  return sum;
}
// An RRSP deduction limit from earned income: 18% of last year's, capped.
export function rrspFromIncome(earnedIncomeLastYear: number, year: number) {
  const n = Math.max(0, Math.round(Number(earnedIncomeLastYear) || 0));
  return Math.min(Math.round(n * 0.18), rrspMax(year));
}
// FHSA room for `year`: $8,000, plus up to $8,000 unused from the year before,
// never past what is left of the $40,000 lifetime limit.
export function fhsaRoom(contributedBefore: number, unusedLastYear: number) {
  const lifetimeLeft = Math.max(0, FHSA_LIFETIME - Math.max(0, Number(contributedBefore) || 0));
  const carry = Math.min(FHSA_CARRY_MAX, Math.max(0, Number(unusedLastYear) || 0));
  return Math.min(FHSA_ANNUAL + carry, lifetimeLeft);
}

// ── What the budget puts in ────────────────────────────────────────────────────
// Money leaving the household into the account: an expense, or a transfer out,
// in the category this room is linked to. Income in the category (a TFSA
// withdrawal booked there, say) does not reduce contributions — a TFSA
// withdrawal only gives the room back the next year, which CRA tracks, and an
// RRSP withdrawal never gives it back.
const isOut = (ev) => signedAmount(ev) < 0;
export function scheduledContributions(flowsByYear, year: number, category: string, { months = null as null | number[] } = {}) {
  if (!category) return { total: 0, events: [] };
  const flow = (flowsByYear && flowsByYear[year]) || [];
  const events = flow.filter((ev) => ev && ev.category === category && isOut(ev) && !ev._leg
    && (!months || months.includes(ev.month)));
  return { total: events.reduce((s, ev) => s + Math.abs(signedAmount(ev)), 0), events };
}
// RRSP contributions in the first 60 days of the next year can be deducted
// for this one — the "RRSP deadline" in early March.
export function rrspFirst60Days(year: number) {
  const start = new Date(year + 1, 0, 1);
  const end = new Date(year + 1, 0, 1);
  end.setDate(end.getDate() + 59);
  return { start, end };
}
export function rrspDeadlineContributions(flowsByYear, year: number, category: string) {
  if (!category) return 0;
  const { start, end } = rrspFirst60Days(year);
  const flow = (flowsByYear && flowsByYear[year + 1]) || [];
  return flow.filter((ev) => ev && ev.category === category && isOut(ev) && !ev._leg
    && ev.date >= start && ev.date <= end)
    .reduce((s, ev) => s + Math.abs(signedAmount(ev)), 0);
}

export interface TaxRoom {
  id: string;
  owner: string;
  kind: TaxAccountKind;
  year: number;
  /** Room available for the year, in cents, as CRA reports it. */
  room: number;
  /** Already put in this year outside the budget, in cents. */
  contributed: number;
  /** The budget category whose spending counts as contributions. */
  category: string;
  note?: string;
}
// Where a room stands: what has gone in (typed and scheduled), what is left,
// and — when it goes over — how much, and what that costs a month.
export function roomStatus(r: TaxRoom, scheduled: number) {
  const room = Math.max(0, Number(r && r.room) || 0);
  const contributed = Math.max(0, Number(r && r.contributed) || 0);
  const used = contributed + Math.max(0, Number(scheduled) || 0);
  const remaining = room - used;
  const buffer = r && r.kind === "rrsp" ? RRSP_BUFFER : 0;
  const over = remaining < 0 ? -remaining : 0;
  const taxable = Math.max(0, over - buffer);
  const status: "over" | "buffer" | "full" | "near" | "ok" =
    taxable > 0 ? "over" : over > 0 ? "buffer" : remaining === 0 && room > 0 ? "full"
      : room > 0 && remaining < room * 0.1 ? "near" : "ok";
  return {
    room, contributed, scheduled: Math.max(0, Number(scheduled) || 0), used,
    remaining, over, taxable, penaltyMonthly: Math.round(taxable * OVER_TAX_RATE),
    pct: room > 0 ? Math.min(100, Math.round((used / room) * 100)) : used > 0 ? 100 : 0,
    status,
  };
}

// ── Deductions and credits ─────────────────────────────────────────────────────
// What a category can be tagged as, with the return line it lands on. The line
// is a pointer, not advice: the summary says what was spent, and the tax
// software or the accountant decides what of it counts.
export const TAX_TAGS = [
  { id: "charity", label: "Charitable donations", line: "Line 34900", credit: true },
  { id: "medical", label: "Medical expenses", line: "Line 33099", credit: true },
  { id: "childcare", label: "Child care", line: "Line 21400" },
  { id: "rrsp", label: "RRSP contributions", line: "Line 20800" },
  { id: "fhsa", label: "FHSA contributions", line: "Line 20805" },
  { id: "union", label: "Union and professional dues", line: "Line 21200" },
  { id: "support", label: "Support payments", line: "Line 22000" },
  { id: "interest", label: "Carrying charges and interest", line: "Line 22100" },
  { id: "moving", label: "Moving expenses", line: "Line 21900" },
  { id: "tuition", label: "Tuition", line: "Line 32300", credit: true },
  { id: "business", label: "Business expenses", line: "Form T2125" },
  { id: "homeoffice", label: "Home office", line: "Form T777" },
] as const;
export const taxTagOf = (id) => TAX_TAGS.find((t) => t.id === id) || null;

// The year's spending in tagged categories: one row per tag, its categories
// under it, and every payment behind them — what the year-end summary prints.
// Only money out counts; a refund booked as income in the category is listed
// separately so a net figure isn't silently passed off as the gross.
export function taxYearSummary(flowsByYear, year: number, tagsByCategory: Record<string, string>) {
  const flow = (flowsByYear && flowsByYear[year]) || [];
  const tags = new Map<string, { tag: any; total: number; refunds: number; categories: Map<string, { total: number; count: number }>; events: any[] }>();
  for (const ev of flow) {
    if (!ev || ev._leg) continue;
    const tagId = tagsByCategory && tagsByCategory[ev.category];
    const tag = taxTagOf(tagId);
    if (!tag) continue;
    if (!tags.has(tag.id)) tags.set(tag.id, { tag, total: 0, refunds: 0, categories: new Map(), events: [] });
    const t = tags.get(tag.id);
    const amt = signedAmount(ev);
    if (amt < 0) {
      t.total += -amt;
      const c = t.categories.get(ev.category) || { total: 0, count: 0 };
      c.total += -amt; c.count += 1;
      t.categories.set(ev.category, c);
      t.events.push(ev);
    } else {
      t.refunds += amt;
    }
  }
  const rows = TAX_TAGS.filter((t) => tags.has(t.id)).map((t) => {
    const x = tags.get(t.id);
    return {
      id: t.id, label: t.label, line: t.line, credit: !!(t as any).credit,
      total: x.total, refunds: x.refunds,
      categories: [...x.categories.entries()].map(([name, c]) => ({ name, ...c })).sort((a, b) => b.total - a.total),
      events: x.events.slice().sort((a, b) => a.date - b.date),
    };
  });
  return { year, rows, total: rows.reduce((s, r) => s + r.total, 0) };
}
// Medical expenses only count above the lesser of 3% of net income and a
// yearly floor ($2,834 for 2025); a hint, so it is phrased as one.
export const MEDICAL_FLOOR: Record<number, number> = { 2024: 275900, 2025: 283400 };
export const medicalThreshold = (netIncome: number, year: number) =>
  Math.min(Math.round(Math.max(0, Number(netIncome) || 0) * 0.03), lastKnown(MEDICAL_FLOOR, year));

// One row a year per person and account: adding a row for a year that already
// has one edits that one instead.
export function upsertRoom(rooms: TaxRoom[], next: TaxRoom) {
  const list = Array.isArray(rooms) ? rooms : [];
  const i = list.findIndex((r) => r.id === next.id);
  if (i >= 0) return list.map((r, j) => (j === i ? next : r));
  const same = list.findIndex((r) => r.kind === next.kind && r.year === next.year
    && String(r.owner || "").trim().toLowerCase() === String(next.owner || "").trim().toLowerCase());
  if (same >= 0) return list.map((r, j) => (j === same ? { ...next, id: r.id } : r));
  return [...list, next];
}
