// "Can I afford it?" (UX review §B.6): one purchase, on one day, played
// against the projection Today already draws. The answer is the lowest the
// balance would reach afterwards, set against the alert threshold. That is the
// question behind "can I afford it": not whether the money is there today,
// but whether the bills after it still clear.

export interface AffordDay { balance: number; date: Date }

export type AffordStatus = "ok" | "tight" | "short" | "outside" | "none";

export interface AffordResult {
  status: AffordStatus;
  // The lowest balance from the purchase day to the end of the horizon, with
  // the purchase taken off, and the day it falls on.
  low?: number;
  lowDate?: Date;
  // How far above (positive) or below (negative) the threshold that low is.
  headroom?: number;
}

const dayKey = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

export function affordCheck(days: AffordDay[], amountCents: number, isoDate: string, threshold: number): AffordResult {
  if (!Array.isArray(days) || !days.length || !(amountCents > 0)) return { status: "none" };
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || ""));
  if (!m) return { status: "none" };
  const want = dayKey(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  const start = days.findIndex((d) => dayKey(d.date) === want);
  if (start < 0) return { status: "outside" };
  let low = Infinity;
  let lowDate = days[start].date;
  for (let i = start; i < days.length; i++) {
    const b = days[i].balance - amountCents;
    if (b < low) { low = b; lowDate = days[i].date; }
  }
  const status: AffordStatus = low < 0 ? "short" : low < threshold ? "tight" : "ok";
  return { status, low, lowDate, headroom: low - threshold };
}
