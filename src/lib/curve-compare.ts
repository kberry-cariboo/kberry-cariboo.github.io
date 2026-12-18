// Drag-to-compare on the curve (review §2.3): what happens to the balance
// between two days of the forecast. `curve` is the day-by-day series the chart
// draws ({ date, balance } per day, balance being that day's close); `events`
// are the occurrences behind it.

const dayKey = (d: Date) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x.getTime(); };

export interface RangeSummary {
  from: Date; to: Date; days: number;
  start: number; end: number; change: number;
  moneyIn: number; moneyOut: number; count: number;
  low: number; lowDate: Date;
  biggest: { desc: string; amount: number; date: Date } | null;
}

export function compareRange(curve: { date: Date; balance: number }[], events: any[], a: number, b: number): RangeSummary | null {
  if (!Array.isArray(curve) || curve.length < 2) return null;
  let lo = Math.max(0, Math.min(a, b));
  let hi = Math.min(curve.length - 1, Math.max(a, b));
  if (!(hi > lo)) return null;
  const from = curve[lo].date, to = curve[hi].date;
  const k0 = dayKey(from), k1 = dayKey(to);
  // The change is from the close of the first day to the close of the last,
  // so the money counted is what lands after the first day, up to the last.
  let moneyIn = 0, moneyOut = 0, count = 0;
  let biggest: RangeSummary["biggest"] = null;
  for (const ev of events || []) {
    if (!ev) continue;
    const k = dayKey(ev.date);
    if (k <= k0 || k > k1) continue;
    const inflow = ev.type === "income" || (ev.type === "transfer" && ev.transferDirection === "in");
    if (inflow) moneyIn += ev.amount; else moneyOut += ev.amount;
    count++;
    if (!inflow && (!biggest || ev.amount > biggest.amount)) biggest = { desc: ev.desc, amount: ev.amount, date: ev.date };
  }
  let low = Infinity, lowDate = from;
  for (let i = lo; i <= hi; i++) if (curve[i].balance < low) { low = curve[i].balance; lowDate = curve[i].date; }
  const start = curve[lo].balance, end = curve[hi].balance;
  return { from, to, days: hi - lo, start, end, change: end - start, moneyIn, moneyOut, count, low, lowDate, biggest };
}
