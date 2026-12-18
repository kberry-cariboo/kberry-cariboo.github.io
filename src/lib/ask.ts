// "Ask your budget" (review §4.9): a question in plain words, answered from the
// household's own figures. Two halves, on purpose:
//
// 1. The model reads a compact summary of the budget (askContext) and answers
//    in words. When the question is a hypothetical — "can we afford $2k in
//    March?" — it also returns the change it is asking about, as data.
// 2. The app runs that change through the same forecast every other screen
//    uses (evaluateWhatIf) and reports the verdict itself. A model doing the
//    arithmetic on a running balance in its head is exactly the answer this
//    should never give; the engine is the source of truth, the model the
//    interpreter of the question.
import { buildYearFlows, signedAmount } from "./dates.js";

const dollars = (c) => Math.round(Number(c) || 0) / 100;
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const allEvents = (flowsByYear) => Object.keys(flowsByYear || {}).map(Number).sort((a, b) => a - b)
  .flatMap((y) => flowsByYear[y] || []);

// The balance at the end of `day`: the last event on or before it, or the
// opening of the first year before any event.
export function balanceOn(flowsByYear, day: Date, opening = 0) {
  let bal = null;
  for (const ev of allEvents(flowsByYear)) {
    if (ev.date > day) break;
    bal = ev.balance;
  }
  return bal === null ? opening : bal;
}

// The lowest point between two days, inclusive, and when it happens.
export function lowPoint(flowsByYear, from: Date, to: Date, opening = 0) {
  let bal = balanceOn(flowsByYear, from, opening);
  let low = { balance: bal, date: from };
  for (const ev of allEvents(flowsByYear)) {
    if (ev.date <= from || ev.date > to) continue;
    bal = ev.balance;
    if (bal < low.balance) low = { balance: bal, date: ev.date };
  }
  return low;
}

// ── The context ──────────────────────────────────────────────────────────────
// Dollars, not cents; dates as YYYY-MM-DD; one fact per line. Long enough to
// answer "where does the money go" and "when is it tight", short enough to be
// a few thousand tokens for a busy household.
export function askContext({ flowsByYear, entries = [], threshold = 0, goals = [], today = new Date(), months = 12, currency = "CAD" }) {
  const lines: string[] = [];
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const end = new Date(start.getFullYear(), start.getMonth() + months, start.getDate());
  lines.push(`Today: ${iso(start)}. Currency: ${currency}. Amounts in dollars.`);
  lines.push(`Balance today: ${dollars(balanceOn(flowsByYear, start))}.`);
  lines.push(`Low-balance threshold the household set: ${dollars(threshold)}.`);
  const low = lowPoint(flowsByYear, start, end);
  lines.push(`Lowest balance in the next ${months} months: ${dollars(low.balance)} on ${iso(low.date)}.`);

  lines.push("", "Month by month (income, spending, net, balance at month end):");
  for (let i = 0; i < months; i++) {
    const m0 = new Date(start.getFullYear(), start.getMonth() + i, 1);
    const evs = ((flowsByYear || {})[m0.getFullYear()] || []).filter((ev) => ev.month === m0.getMonth() && !ev._leg);
    if (!evs.length) continue;
    let inc = 0, out = 0;
    evs.forEach((ev) => { const a = signedAmount(ev); if (ev.type === "transfer") return; if (a > 0) inc += a; else out -= a; });
    const close = balanceOn(flowsByYear, new Date(m0.getFullYear(), m0.getMonth() + 1, 0));
    lines.push(`${iso(m0).slice(0, 7)}: in ${dollars(inc)}, out ${dollars(out)}, net ${dollars(inc - out)}, ends ${dollars(close)}`);
  }

  // Spending by category over the window, largest first.
  const byCat = new Map<string, number>();
  allEvents(flowsByYear).forEach((ev) => {
    if (ev.date < start || ev.date >= end || ev._leg || ev.type === "transfer") return;
    const a = signedAmount(ev);
    if (a < 0) byCat.set(ev.category || "Uncategorised", (byCat.get(ev.category || "Uncategorised") || 0) - a);
  });
  if (byCat.size) {
    lines.push("", `Spending by category over the next ${months} months:`);
    [...byCat.entries()].sort((a, b) => b[1] - a[1]).forEach(([c, v]) => lines.push(`${c}: ${dollars(v)}`));
  }

  // The schedule itself, so "what if we cancel the gym" has something to name.
  const live = (entries || []).filter((e) => e && (!e.recurEnd || e.recurEnd >= iso(start)) && (e.repeats || (e.startDate || "") >= iso(start)));
  if (live.length) {
    lines.push("", "Entries (description | type | amount | category | schedule):");
    live.slice(0, 120).forEach((e) => {
      const sched = e.repeats ? `every ${e.recurEvery || 1} ${e.recurUnit || "month"}${e.recurEnd ? ` until ${e.recurEnd}` : ""} from ${e.startDate}` : `once on ${e.startDate}`;
      lines.push(`${e.desc} | ${e.type} | ${dollars(e.amount)} | ${e.category || ""} | ${sched}`);
    });
  }
  const g = (goals || []).filter((x) => x && !x.archived);
  if (g.length) {
    lines.push("", "Savings goals (name | saved | target | monthly | target date):");
    g.forEach((x) => lines.push(`${x.name} | ${dollars(x.saved)} | ${dollars(x.target)} | ${dollars(x.monthly)} | ${x.targetDate || "none"}`));
  }
  return lines.join("\n");
}

export const ASK_SYSTEM = [
  "You answer questions about one household's budget, using only the figures provided.",
  "Be brief and concrete: two to five sentences, plain words, dollar amounts written like $1,234.",
  "If the figures don't answer the question, say what is missing rather than guessing.",
  "If the question asks about a change that hasn't happened — a purchase, a raise, cancelling something, a new bill — describe it in whatIf.changes so the app can run it through the forecast. The app reports the forecast's verdict itself, so do not work out future balances for a hypothetical in your answer; say what you assumed instead.",
  "Never give tax, legal or investment advice beyond describing the household's own numbers.",
].join(" ");

export const ASK_SCHEMA = {
  type: "object",
  properties: {
    answer: { type: "string", description: "The answer, in two to five plain sentences." },
    whatIf: {
      type: "object",
      description: "Hypothetical changes to test against the forecast. Empty list when the question is not a hypothetical.",
      properties: {
        changes: {
          type: "array",
          items: {
            type: "object",
            properties: {
              desc: { type: "string" },
              type: { type: "string", enum: ["expense", "income", "remove"], description: "remove = stop an existing entry from `date` on; name it exactly in desc." },
              amount: { type: "number", description: "Dollars, positive. 0 for remove." },
              date: { type: "string", description: "YYYY-MM-DD: the day it happens, or the first time for a repeating change." },
              repeat: { type: "string", enum: ["none", "week", "month", "year"] },
              every: { type: "integer", description: "Every N weeks/months/years; 1 if it doesn't repeat." },
              until: { type: "string", description: "YYYY-MM-DD last date of a repeating change, or empty for no end." },
            },
            required: ["desc", "type", "amount", "date", "repeat", "every", "until"],
            additionalProperties: false,
          },
        },
      },
      required: ["changes"],
      additionalProperties: false,
    },
    followUps: { type: "array", items: { type: "string" }, description: "Up to three short follow-up questions the household might ask next." },
  },
  required: ["answer", "whatIf", "followUps"],
  additionalProperties: false,
};

// ── The what-if ───────────────────────────────────────────────────────────────
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
// Turns the model's changes into entries the engine understands, dropping any
// it can't make sense of (and saying which). Removals end a matching entry the
// day before `date` rather than deleting it, as ending one does in the app.
export function whatIfEntries(entries, changes) {
  const out = (entries || []).slice();
  const used: any[] = [];
  const skipped: any[] = [];
  (Array.isArray(changes) ? changes : []).slice(0, 10).forEach((c, i) => {
    if (!c || !DATE_RE.test(String(c.date || ""))) { skipped.push({ change: c, why: "no date" }); return; }
    if (c.type === "remove") {
      const name = String(c.desc || "").trim().toLowerCase();
      const idx = out.findIndex((e) => e && String(e.desc || "").trim().toLowerCase() === name);
      const fuzzy = idx >= 0 ? idx : out.findIndex((e) => e && name && String(e.desc || "").toLowerCase().includes(name));
      if (fuzzy < 0) { skipped.push({ change: c, why: "no entry by that name" }); return; }
      const d = new Date(c.date + "T12:00:00");
      d.setDate(d.getDate() - 1);
      const e = out[fuzzy];
      if (!e.repeats) {
        if ((e.startDate || "") >= c.date) out.splice(fuzzy, 1);
      } else {
        out[fuzzy] = { ...e, recurEnd: iso(d) };
      }
      used.push({ ...c, desc: e.desc });
      return;
    }
    const amount = Math.round((Number(c.amount) || 0) * 100);
    if (!(amount > 0) || (c.type !== "expense" && c.type !== "income")) { skipped.push({ change: c, why: "no amount" }); return; }
    const repeats = c.repeat === "week" || c.repeat === "month" || c.repeat === "year";
    out.push({
      id: `ask-${i}`, desc: String(c.desc || "What-if").slice(0, 80), type: c.type, amount,
      category: "What-if", startDate: c.date, repeats,
      ...(repeats ? { recurUnit: c.repeat, recurEvery: Math.max(1, Math.round(Number(c.every) || 1)) } : {}),
      ...(repeats && DATE_RE.test(String(c.until || "")) ? { recurEnd: c.until } : {}),
      notes: "",
    });
    used.push(c);
  });
  return { entries: out, used, skipped };
}

// Runs the changes through the forecast and compares with the budget as it
// is: the lowest balance from today to well past the last change, and whether
// the household dips under its threshold or below zero.
export function evaluateWhatIf({ entries, yearConfigs, overridesByYr = {}, changes, threshold = 0, today = new Date(), buildFlows = buildYearFlows }) {
  const { entries: changed, used, skipped } = whatIfEntries(entries, changes);
  if (!used.length) return { used, skipped, verdict: null };
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const lastChange = used.reduce((m, c) => (c.date > m ? c.date : m), iso(start));
  const horizon = new Date(lastChange + "T12:00:00");
  horizon.setDate(horizon.getDate() + 90);
  const minEnd = new Date(start.getFullYear() + 1, start.getMonth(), start.getDate());
  const end = horizon > minEnd ? horizon : minEnd;
  // Years up to the horizon, projected past the last configured one the way
  // Today's forecast is.
  const sorted = [...(yearConfigs || [])].sort((a, b) => a.year - b.year);
  const configs = sorted.slice();
  const last = sorted.length ? sorted[sorted.length - 1].year : start.getFullYear() - 1;
  for (let y = last + 1; y <= end.getFullYear(); y++) configs.push({ year: y, openingBalance: 0 });
  const before = buildFlows(entries, configs, overridesByYr);
  const after = buildFlows(changed, configs, overridesByYr);
  const lowBefore = lowPoint(before, start, end);
  const lowAfter = lowPoint(after, start, end);
  const endBefore = balanceOn(before, end);
  const endAfter = balanceOn(after, end);
  const firstUnder = (flows, line) => {
    for (const ev of allEvents(flows)) {
      if (ev.date < start || ev.date > end) continue;
      if (ev.balance < line) return ev.date;
    }
    return null;
  };
  const underAfter = firstUnder(after, threshold);
  const negAfter = firstUnder(after, 0);
  const verdict: "short" | "tight" | "fine" = negAfter ? "short" : underAfter ? "tight" : "fine";
  return {
    used, skipped, verdict, end,
    lowBefore, lowAfter, endBefore, endAfter,
    firstUnder: underAfter, firstNegative: negAfter,
    // Whether the budget already dipped before the change: then it isn't the
    // change's doing, and the wording should say so.
    alreadyUnder: !!firstUnder(before, threshold),
  };
}
