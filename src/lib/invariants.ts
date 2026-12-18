// The data's own rules, checked on the data rather than trusted to every path
// that writes it.
//
// A CSV import once wrote `2026-25-03` (month 25), which parseDate quietly
// rolled into January 2028: nothing was wrong enough to throw, so nothing
// noticed. Every write path has its own validation, and each is only as good
// as the last person who touched it. This is the backstop: whatever reached
// the entries list — a load, an import, a sync from another device, an edit —
// is read against the rules here before it can be saved again.
//
// What it does with a broken record:
// - A fault with one obvious meaning is repaired in place: an amount of
//   1234.5 cents is rounded to 1235, which is what any display already shows.
// - Anything else is *quarantined*: taken out of the list (so it cannot feed
//   a projection or be saved back) and kept whole, with the reasons, so it can
//   be downloaded and looked at. Nothing is ever just dropped.
//
// Pure functions over plain data; the hook that applies them is in
// app/use-data-guard.ts.
import type { Entry, Id, OverridesByYear } from "../types.js";

export const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
// A real calendar date in a sane range: `2026-02-30` and `2026-13-01` are
// shaped right and mean nothing.
export function isRealDate(s: unknown): boolean {
  if (typeof s !== "string") return false;
  const m = ISO_DATE.exec(s);
  if (!m) return false;
  const y = +m[1], mo = +m[2], d = +m[3];
  if (y < 1900 || y > 2200) return false;
  const dt = new Date(y, mo - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === mo - 1 && dt.getDate() === d;
}
const isCents = (v: unknown) => typeof v === "number" && Number.isFinite(v);

export interface EntryAudit {
  // Faults that make the record unusable: it is quarantined.
  problems: string[];
  // Faults with one meaning, already put right in `fixed`.
  repairs: string[];
  fixed: Entry;
}

export function auditEntry(e: Entry): EntryAudit {
  const problems: string[] = [];
  const repairs: string[] = [];
  if (!e || typeof e !== "object") return { problems: ["not a record"], repairs, fixed: e };
  let fixed = e;
  const patch = (k: string, v: unknown, why: string) => {
    fixed = { ...fixed, [k]: v };
    repairs.push(why);
  };
  // Ids are strings from genId, or numbers in data from the earliest builds.
  if (!(typeof e.id === "string" ? e.id : typeof e.id === "number" && Number.isFinite(e.id))) problems.push("it has no id");
  if (!isRealDate(e.startDate)) problems.push(`its date "${e.startDate}" is not a real date`);
  if (!isCents(e.amount)) problems.push(`its amount "${e.amount}" is not a number`);
  else if (!Number.isInteger(e.amount)) patch("amount", Math.round(e.amount), "amount rounded to the cent");
  if (e.recurEnd != null && e.recurEnd !== "") {
    if (!isRealDate(e.recurEnd)) problems.push(`its end date "${e.recurEnd}" is not a real date`);
    else if (isRealDate(e.startDate) && e.recurEnd < e.startDate) problems.push(`it ends (${e.recurEnd}) before it starts (${e.startDate})`);
  }
  if (e.monthlyAmounts != null) {
    const m = e.monthlyAmounts;
    // Stored as a twelve-slot array by the form, but older data and imports
    // keep it as an object keyed by month; the reader (dates.ts) takes either,
    // and a missing month falls back to the entry's amount. Only a value that
    // is not money at all is a problem.
    const isObj = typeof m === "object" && !Array.isArray(m);
    const vals: any[] | null = Array.isArray(m) ? m : isObj ? Object.values(m) : null;
    if (!vals || !vals.every((v) => v == null || isCents(v))) problems.push("its month-by-month amounts are not all numbers");
    else if (!vals.every((v) => v == null || Number.isInteger(v))) {
      const round = (v: any) => v == null ? v : Math.round(v);
      patch("monthlyAmounts", Array.isArray(m) ? m.map(round) : Object.fromEntries(Object.entries(m).map(([k, v]) => [k, round(v)])), "month-by-month amounts rounded to the cent");
    }
  }
  if (e.repeats && e.recurEvery != null && !(Number.isInteger(e.recurEvery) && e.recurEvery >= 1)) {
    problems.push(`it repeats every "${e.recurEvery}"`);
  }
  return { problems, repairs, fixed };
}

export interface Quarantined {
  entry: unknown;
  problems: string[];
}
export interface EntriesAudit {
  // The list to keep: good records, and repaired ones in their place.
  kept: Entry[];
  quarantined: Quarantined[];
  repaired: { id: Id; desc: string; repairs: string[] }[];
  // Whether `kept` differs from the input at all — callers only set state
  // when it does, so a clean list costs one pass and no render.
  changed: boolean;
}

export function auditEntries(list: Entry[]): EntriesAudit {
  const kept: Entry[] = [];
  const quarantined: Quarantined[] = [];
  const repaired: EntriesAudit["repaired"] = [];
  const seen = new Set<Id>();
  let changed = false;
  for (const e of Array.isArray(list) ? list : []) {
    const a = auditEntry(e);
    if (!a.problems.length && seen.has(e.id)) a.problems.push(`its id "${e.id}" is used by another entry`);
    if (a.problems.length) {
      quarantined.push({ entry: e, problems: a.problems });
      changed = true;
      continue;
    }
    seen.add(e.id);
    if (a.repairs.length) {
      repaired.push({ id: e.id, desc: e.desc, repairs: a.repairs });
      changed = true;
    }
    kept.push(a.fixed);
  }
  return { kept, quarantined, repaired, changed };
}

// Override keys are `${entryId}-${year}-${month}-${day}`. An override whose
// entry no longer exists is harmless (it is never read) and can be the
// legitimate remains of a delete, so these are reported, not removed.
const KEY_TAIL = /-(\d{4})-(\d{1,2})-(\d{1,2})$/;
export function orphanOverrideKeys(byYr: OverridesByYear, entries: Entry[]): string[] {
  const ids = new Set((entries || []).map((e) => String(e.id)));
  const out: string[] = [];
  Object.values(byYr || {}).forEach((ovs) => {
    Object.keys(ovs || {}).forEach((k) => {
      const m = KEY_TAIL.exec(k);
      if (!m || !ids.has(k.slice(0, m.index))) out.push(k);
    });
  });
  return out;
}

// One line for the activity log.
export function describeQuarantine(q: Quarantined): string {
  const e = q.entry as Partial<Entry> | null;
  const name = e && typeof e.desc === "string" && e.desc ? `"${e.desc}"` : "an entry";
  return `Set aside ${name}: ${q.problems.join("; ")}. Download it from Settings → Backup.`;
}
