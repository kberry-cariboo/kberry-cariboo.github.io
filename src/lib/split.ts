// Split and shared expenses (review §4.10): who paid, who owes. A shared item is
// an amount one person paid and split between people; a settlement is money
// one person handed another to square up. Balances fall out of both, and
// simplifyDebts turns them into the fewest payments that settle everyone.
//
// People are names, not member ids: a couple sharing one login, a roommate who
// isn't in the app, a child with an allowance all need to be someone here.
// Household members' names are offered first.

import { MONEY_MAX_CENTS, checkDate } from "./validate.js";

export interface SharedShare { person: string; amount: number }
export interface SharedItem {
  id: string;
  kind: "expense" | "settle";
  date: string;
  desc: string;
  /** Cents, the whole amount paid. */
  amount: number;
  paidBy: string;
  /** For an expense, each person's part (summing to `amount`); for a
   *  settlement, the one person who received it. */
  shares: SharedShare[];
  /** The budget occurrence this came from, when it did. */
  occurrenceId?: string;
  note?: string;
}

const norm = (s: unknown) => String(s || "").trim();
const key = (s: unknown) => norm(s).toLowerCase();

// `amount` split as evenly as cents allow. The odd cents go to the first
// people listed, so the parts always add back up to the whole.
export function equalShares(amount: number, people: string[]): SharedShare[] {
  const list = [...new Set((people || []).map(norm).filter(Boolean))];
  const total = Math.round(Number(amount) || 0);
  if (!list.length || total <= 0) return [];
  const base = Math.floor(total / list.length);
  let rest = total - base * list.length;
  return list.map((person) => ({ person, amount: base + (rest-- > 0 ? 1 : 0) }));
}
// Parts by percentage (whole or decimal), rounded to cents and corrected so
// they add up to the whole.
export function percentShares(amount: number, pcts: Record<string, number>): SharedShare[] {
  const total = Math.round(Number(amount) || 0);
  const entries = Object.entries(pcts || {}).map(([p, v]) => [norm(p), Math.max(0, Number(v) || 0)] as [string, number]).filter(([p, v]) => p && v > 0);
  const sum = entries.reduce((s, [, v]) => s + v, 0);
  if (!entries.length || total <= 0 || sum <= 0) return [];
  const out = entries.map(([person, v]) => ({ person, amount: Math.floor((total * v) / sum) }));
  let rest = total - out.reduce((s, x) => s + x.amount, 0);
  for (let i = 0; rest > 0; i = (i + 1) % out.length, rest--) out[i].amount += 1;
  return out;
}

// What's wrong with an item, or "" when it's fine.
export function validateItem(item: Partial<SharedItem>) {
  if (!item) return "Nothing to save.";
  const amount = Math.round(Number(item.amount) || 0);
  if (!(amount > 0)) return "Enter an amount.";
  if (amount > MONEY_MAX_CENTS) return "That amount is too large.";
  if (!norm(item.paidBy)) return item.kind === "settle" ? "Say who paid." : "Say who paid for it.";
  const shares = Array.isArray(item.shares) ? item.shares.filter((s) => s && norm(s.person)) : [];
  if (!shares.length) return item.kind === "settle" ? "Say who it was paid to." : "Split it between at least one person.";
  if (item.kind === "settle") {
    if (shares.length !== 1) return "A settlement goes to one person.";
    if (key(shares[0].person) === key(item.paidBy)) return "Someone can't settle up with themselves.";
    return "";
  }
  if (shares.some((s) => !(Number(s.amount) >= 0))) return "A share can't be negative.";
  const sum = shares.reduce((s, x) => s + Math.round(Number(x.amount) || 0), 0);
  if (sum !== amount) return `The shares add up to ${(sum / 100).toFixed(2)}, not ${(amount / 100).toFixed(2)}.`;
  if (!checkDate(item.date, { required: true }).ok) return "Enter a real date.";
  return "";
}

// Each person's position: positive is owed money, negative owes it. Names are
// matched without regard to case or surrounding spaces, and reported as first
// written.
export function balances(items: SharedItem[]) {
  const map = new Map<string, { person: string; net: number; paid: number; share: number }>();
  const at = (p: string) => {
    const k = key(p);
    let row = map.get(k);
    if (!row) { row = { person: norm(p), net: 0, paid: 0, share: 0 }; map.set(k, row); }
    return row;
  };
  (Array.isArray(items) ? items : []).forEach((it) => {
    if (!it || validateItem(it.kind === "settle" ? { ...it } : it)) return;
    const amount = Math.round(Number(it.amount));
    const payer = at(it.paidBy);
    if (it.kind === "settle") {
      // Paying someone back raises your position and lowers theirs.
      payer.net += amount;
      at(it.shares[0].person).net -= amount;
      return;
    }
    payer.net += amount;
    payer.paid += amount;
    it.shares.forEach((s) => {
      const p = at(s.person);
      p.net -= Math.round(Number(s.amount) || 0);
      p.share += Math.round(Number(s.amount) || 0);
    });
  });
  return [...map.values()].sort((a, b) => b.net - a.net || a.person.localeCompare(b.person));
}

// The fewest payments that settle everyone, largest first: the person owed the
// most is paid by the person owing the most, and so on. Not always the global
// minimum (that is NP-hard), but at most n − 1 payments and never a cycle.
export function simplifyDebts(bal: { person: string; net: number }[]) {
  const owed = bal.filter((b) => b.net > 0).map((b) => ({ ...b }));
  const owing = bal.filter((b) => b.net < 0).map((b) => ({ ...b, net: -b.net }));
  const out: { from: string; to: string; amount: number }[] = [];
  owed.sort((a, b) => b.net - a.net);
  owing.sort((a, b) => b.net - a.net);
  let i = 0, j = 0;
  while (i < owed.length && j < owing.length) {
    const amt = Math.min(owed[i].net, owing[j].net);
    if (amt > 0) out.push({ from: owing[j].person, to: owed[i].person, amount: amt });
    owed[i].net -= amt;
    owing[j].net -= amt;
    if (owed[i].net === 0) i++;
    if (owing[j].net === 0) j++;
  }
  return out;
}

// Everyone who appears anywhere, in first-seen order, after the names given.
export function peopleOf(items: SharedItem[], seed: string[] = []) {
  const seen = new Map<string, string>();
  const add = (p: string) => { const n = norm(p); if (n && !seen.has(key(n))) seen.set(key(n), n); };
  (seed || []).forEach(add);
  (Array.isArray(items) ? items : []).forEach((it) => {
    if (!it) return;
    add(it.paidBy);
    (it.shares || []).forEach((s) => add(s && s.person));
  });
  return [...seen.values()];
}

// A settlement that squares `from` with `to` for `amount`.
export function settlement(id: string, from: string, to: string, amount: number, date: string): SharedItem {
  return { id, kind: "settle", date, desc: `${norm(from)} paid ${norm(to)}`, amount: Math.round(amount), paidBy: norm(from), shares: [{ person: norm(to), amount: Math.round(amount) }] };
}
