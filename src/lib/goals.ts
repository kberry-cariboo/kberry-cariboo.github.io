import { signedAmount } from "./dates.js";

  // Goals v2 (review §4.7): when a goal will be funded, the milestones on the
  // way, and putting a month's surplus toward goals. Pure functions over plain
  // data; the caller passes the clock. Money is integer cents.

  export interface GoalProjection {
    status: "funded" | "noFunding" | "onTrack" | "behind";
    remaining: number;
    /** The month the goal is funded at its monthly amount (null when funded or unfunded). */
    completeDate: Date | null;
    monthsToGo: number | null;
    /** What a month it would take to make the target date, when behind. */
    neededMonthly: number | null;
  }

  export function goalProjection(g, now: Date = new Date()): GoalProjection {
    const target = Number(g && g.target) || 0;
    const saved = Number(g && g.saved) || 0;
    const monthly = Number(g && g.monthly) || 0;
    const remaining = Math.max(0, target - saved);
    if (remaining <= 0) return { status: "funded", remaining: 0, completeDate: null, monthsToGo: 0, neededMonthly: null };
    if (monthly <= 0) {
      return { status: "noFunding", remaining, completeDate: null, monthsToGo: null, neededMonthly: neededFor(g, remaining, now) };
    }
    const months = Math.ceil(remaining / monthly);
    const d = new Date(now.getFullYear(), now.getMonth() + months, Math.min(now.getDate(), 28));
    let status: GoalProjection["status"] = "onTrack";
    if (g.targetDate) {
      const t = new Date(g.targetDate + "T00:00:00");
      // Funded any time in the target's month counts as on time.
      if (!isNaN(t.getTime()) && d > new Date(t.getFullYear(), t.getMonth() + 1, 0)) status = "behind";
    }
    return { status, remaining, completeDate: d, monthsToGo: months, neededMonthly: status === "behind" ? neededFor(g, remaining, now) : null };
  }
  function neededFor(g, remaining, now) {
    if (!g || !g.targetDate) return null;
    const t = new Date(g.targetDate + "T00:00:00");
    if (isNaN(t.getTime())) return null;
    const monthsLeft = (t.getFullYear() - now.getFullYear()) * 12 + (t.getMonth() - now.getMonth());
    return monthsLeft > 0 ? Math.ceil(remaining / monthsLeft) : null;
  }

  // ── Milestones ─────────────────────────────────────────────────────────────
  export const GOAL_MILESTONES = [25, 50, 75, 100];
  const pctOf = (saved, target) => (target > 0 ? (saved / target) * 100 : 0);
  // The highest milestone a change from `before` to `after` crossed, or null.
  export function milestoneCrossed(before, after, target) {
    if (!(target > 0) || !(after > before)) return null;
    const a = pctOf(before, target), b = pctOf(after, target);
    let hit = null;
    GOAL_MILESTONES.forEach((m) => {
      if (a < m && b >= m) hit = m;
    });
    return hit;
  }
  // The next milestone still ahead and the amount saved that reaches it.
  export function nextMilestone(saved, target) {
    if (!(target > 0)) return null;
    const p = pctOf(saved, target);
    const m = GOAL_MILESTONES.find((x) => p < x);
    return m ? { pct: m, amount: Math.ceil((target * m) / 100) } : null;
  }
  export function milestoneMessage(m, name) {
    if (m === 100) return `${name} is fully funded.`;
    if (m === 50) return `Halfway to ${name}.`;
    return `${m}% of the way to ${name}.`;
  }

  // ── A month's surplus into goals ───────────────────────────────────────────
  // What a month left over: everything in minus everything out, transfers
  // included — the same figure the month's closing balance moved by.
  export function monthSurplus(flowsByYear, year, month) {
    const flow = (flowsByYear && flowsByYear[year]) || [];
    let sum = 0, any = false;
    flow.forEach((ev) => {
      if (ev.month !== month) return;
      any = true;
      sum += signedAmount(ev);
    });
    return any ? sum : null;
  }
  // The last whole month before `now`.
  export function lastMonth(now: Date = new Date()) {
    const d = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    return { year: d.getFullYear(), month: d.getMonth() };
  }

  // Splits `amount` across the goals that still need money: those behind their
  // date first, then the rest by nearest target date, then those with no date;
  // each up to what it still needs. Anything left over stays unallocated.
  export function planSurplusSweep(goals, amount, now: Date = new Date()) {
    const live = (goals || []).filter((g) => g && !g.archived && (Number(g.target) || 0) > (Number(g.saved) || 0));
    const rank = (g) => {
      const p = goalProjection(g, now);
      const behind = p.status === "behind" || (p.status === "noFunding" && g.targetDate) ? 0 : 1;
      const t = g.targetDate ? new Date(g.targetDate + "T00:00:00").getTime() : Infinity;
      return [behind, isNaN(t) ? Infinity : t];
    };
    const ordered = live.slice().sort((a, b) => {
      const ra = rank(a), rb = rank(b);
      return ra[0] - rb[0] || ra[1] - rb[1] || String(a.name || "").localeCompare(String(b.name || ""));
    });
    let left = Math.max(0, Math.floor(Number(amount) || 0));
    const out = ordered.map((g) => {
      const need = Math.max(0, g.target - g.saved);
      const give = Math.min(need, left);
      left -= give;
      return { goalId: g.id, amount: give };
    });
    return { allocations: out, unallocated: left };
  }
