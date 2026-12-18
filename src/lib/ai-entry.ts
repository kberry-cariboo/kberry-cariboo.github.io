// What "Describe it" (the entry form's natural-language fill) does with
// Claude's reply. The reply is schema-constrained, but schema-valid is not the
// same as sensible: a date can match the pattern and not exist, a weekly
// schedule can name days the engine won't honour, an amount can be zero or
// negative. Each field is taken only when it is usable, and left for the
// person to fill in otherwise. Pure, so it is tested without a browser
// (tests/sync-backup-ai.mjs).
import { localDateStr, parseDate } from "./dates.js";

export const AI_RECUR_UNITS = ["day", "week", "month", "year", "semimonth", "monthend", "monthweekday"] as const;
const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const FILLED = "Filled the form in from your description \u2014 check it over before saving.";

export interface AiEntryReply {
  desc?: unknown; type?: unknown; amount?: unknown; category?: unknown;
  start_date?: unknown; repeats?: unknown; recur_every?: unknown; recur_unit?: unknown;
  recur_days?: unknown; recur_end?: unknown; notes?: unknown;
}
export interface AiEntryPatch {
  desc?: string; type?: "income" | "expense"; amount?: string; category?: string;
  startDate?: string; repeats: boolean; recurUnit?: string; recurEvery?: number;
  recurDays?: number[]; recurEnd?: string; notes?: string;
}

// A date the model wrote has to exist: "2026-02-30" matches the pattern and
// would roll over into March.
export function isRealIsoDate(v: unknown): v is string {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = parseDate(v);
  return !!d && localDateStr(d) === v;
}

const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

// `formStart` is the form's own start date, used to pick the weekday when the
// reply has none of its own.
export function entryPatchFromAi(data: AiEntryReply | null | undefined, { categories = [], formStart = "" }: { categories?: string[]; formStart?: string } = {}): { patch: AiEntryPatch; note: string } {
  const d: AiEntryReply = data && typeof data === "object" ? data : {};
  const patch: AiEntryPatch = { repeats: d.repeats === true };
  let note = FILLED;
  if (text(d.desc)) patch.desc = text(d.desc);
  if (d.type === "income" || d.type === "expense") patch.type = d.type;
  if (typeof d.amount === "number" && Number.isFinite(d.amount) && d.amount > 0) patch.amount = String(d.amount);
  if (typeof d.category === "string" && categories.includes(d.category)) patch.category = d.category;
  if (isRealIsoDate(d.start_date)) patch.startDate = d.start_date;
  if (patch.repeats) {
    const unit = (AI_RECUR_UNITS as readonly string[]).includes(d.recur_unit as string) ? (d.recur_unit as string) : "month";
    patch.recurUnit = unit;
    patch.recurEvery = Number.isInteger(d.recur_every) && (d.recur_every as number) > 0 ? (d.recur_every as number) : 1;
    // recurDays is only meaningful for weekly repeats, and the form's own
    // weekday toggles assume clean 0-6 values.
    const days = unit === "week" && Array.isArray(d.recur_days)
      ? [...new Set((d.recur_days as unknown[]).filter((x): x is number => Number.isInteger(x) && (x as number) >= 0 && (x as number) <= 6))]
      : [];
    patch.recurDays = days;
    // The same rule the weekday picker enforces: a schedule every two or more
    // weeks falls on its start date's weekday only, because the schedule
    // engine only honours several weekdays on a weekly repeat. Saving the
    // extra days would quietly drop them.
    if (unit === "week" && patch.recurEvery > 1 && days.length > 1) {
      const start = parseDate(patch.startDate || formStart);
      const wd = start ? start.getDay() : days[0];
      note = `Filled the form in from your description. A schedule every ${patch.recurEvery} weeks can only fall on one weekday, so it's set to ${DAY_NAMES[wd]} \u2014 add a second entry for the other day.`;
      patch.recurDays = [wd];
    }
    if (isRealIsoDate(d.recur_end) && (!patch.startDate || d.recur_end >= patch.startDate)) patch.recurEnd = d.recur_end;
  }
  if (text(d.notes)) patch.notes = text(d.notes);
  return { patch, note };
}
