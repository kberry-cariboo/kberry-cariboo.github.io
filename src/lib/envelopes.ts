// Moving money between envelopes (review §2.4). A month's targets live in
// budgetTargets["<year>:<monthIdx>"] as integer cents per category; moving
// money lowers one target and raises another by the same amount, so the
// month's total plan is unchanged. Everything else in budgetTargets — other
// months, the `_rollover` flags — is passed through untouched.

export type MoveResult = { ok: boolean; next?: Record<string, any>; reason?: string };

export function moveTarget(budgetTargets: Record<string, any>, monthKey: string, from: string, to: string, cents: number): MoveResult {
  if (!from || !to) return { ok: false, reason: "Pick both envelopes." };
  if (from === to) return { ok: false, reason: "Pick a different envelope to move it to." };
  if (!Number.isInteger(cents) || cents <= 0) return { ok: false, reason: "Enter an amount above zero." };
  const month = (budgetTargets && budgetTargets[monthKey]) || {};
  const have = Number(month[from]) || 0;
  if (cents > have) return { ok: false, reason: "That's more than the envelope holds." };
  const nextMonth = { ...month, [from]: have - cents, [to]: (Number(month[to]) || 0) + cents };
  return { ok: true, next: { ...budgetTargets, [monthKey]: nextMonth } };
}
