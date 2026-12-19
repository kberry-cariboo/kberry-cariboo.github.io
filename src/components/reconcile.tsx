// Reconciling the balance with the bank.
import { useState } from "../lib/runtime.js";
import { humanShortDate, parseDate, todayStr } from "../lib/dates.js";
import { fmt } from "../lib/format.js";
import { MONEY_INPUT_MAX, MONEY_INPUT_MIN, checkMoney } from "../lib/validate.js";
import { FieldError, SheetHandle } from "./primitives.js";
  export interface ReconcileModalProps {
    projected: any;
    categories?: string[];
    lastReconciled?: any;
    onCancel: (...args: any[]) => any;
    onConfirm: (...args: any[]) => any;
  }
  // "The app says $2,140. What does the bank actually say?"
  //
  // Every balance in the app is projected from one figure — the year's opening
  // balance — plus the entries. Nothing measures it against reality, and the
  // Help page is explicit that marking an occurrence paid is a tick-off, not a
  // reconciliation. So the projection drifts: cash spent, a rounding, a
  // purchase nobody entered. Until now the only correction was to edit
  // January's opening balance, which rewrites every balance in the year
  // including the months you had already checked.
  //
  // The adjustment is posted as a dated one-time **transfer** rather than an
  // income or expense entry. That is exactly the meaning transfers already
  // carry (see getMonthSummaries): it moves the running balance without
  // pretending to be earnings or spending, so it doesn't land in Budget vs
  // Actual, distort a category, or turn up in the AI's spending analysis. It
  // is visible in the ledger on the day it was made, and can be deleted like
  // any other entry if it was a mistake.
  export function ReconcileModal({ projected, categories = [], lastReconciled = null, onCancel, onConfirm }: ReconcileModalProps) {
    const [actual, setActual] = useState("");
    const [err, setErr] = useState("");
    // How long the projection has been running unchecked. The adjustment about
    // to be recorded *is* the drift accumulated over that stretch, which is the
    // only reading of the number that says anything: $40 out after three days
    // is a missed transaction, $40 out after five months is the app being
    // essentially right.
    const sinceDays = (() => {
      const from = parseDate(lastReconciled);
      if (!from) return null;
      const days = Math.round(((new Date(todayStr())).getTime() - from.getTime()) / 864e5);
      return Number.isFinite(days) && days >= 0 ? days : null;
    })();
    const check = checkMoney(actual, { label: "The balance", allowNegative: true, allowZero: true });
    const valid = check.ok && check.value !== null;
    const actualCents = valid ? check.value : null;
    const diff = actualCents !== null ? actualCents - projected : null;
    // What the adjustment says about the projection, rather than just its size.
    // Only worth saying when there is a stretch of time to divide by — the
    // first reconciliation has nothing to compare against.
    const driftLine = (() => {
      if (!valid || !diff || !sinceDays) return "";
      const perMonth = Math.round(Math.abs(diff) / sinceDays * 30);
      const direction = diff > 0 ? "under" : "over";
      return `The forecast has drifted ${fmt(Math.abs(diff))} in ${sinceDays} day${sinceDays === 1 ? "" : "s"} \u2014 about ${fmt(perMonth)} a month, ${direction}-counting what you actually have.`;
    })();
    const submit = () => {
      if (!valid) {
        setErr(check.ok ? "Enter the balance your bank shows today." : check.error);
        return;
      }
      if (diff === 0) {
        setErr("");
        onCancel();
        return;
      }
      onConfirm({ actualCents, diff });
    };
    return <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="Reconcile to bank">
      <div className="modal-card oem-card">
        <SheetHandle onDismiss={onCancel} />
        <div className="modal-title-lg">Reconcile to your bank</div>
        <div className="oem-hint">
          Enter what your account actually shows today. Anything left over is recorded as a dated adjustment, so today's balance matches reality without rewriting the year behind it.
        </div>
        {lastReconciled && <div className="oem-editedby">
          {"Last reconciled "}
          {humanShortDate(lastReconciled)}
          {sinceDays !== null && ` \u00b7 ${sinceDays} day${sinceDays === 1 ? "" : "s"} ago`}
        </div>}
        <div className="reconcile-row">
          <span className="txm">This app projects</span>
          <span className="cf-text-mono-13 reconcile-figure">{fmt(projected)}</span>
        </div>
        <label className="field-label" htmlFor="rec-actual">Your bank shows</label>
        <input
          id="rec-actual"
          type="number"
          inputMode="decimal"
          step="0.01"
          min={MONEY_INPUT_MIN}
          max={MONEY_INPUT_MAX}
          aria-invalid={!!err || undefined}
          autoFocus={true}
          className={"field-input field-input--mono" + (err ? " field-error" : "")}
          placeholder="0.00"
          value={actual}
          onChange={(e) => {
          setActual(e.target.value);
          if (err) setErr("");
        }}
          onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            submit();
          }
        }}
        />
        {err && <FieldError msg={err} />}
        {diff !== null && <div className="reconcile-diff">
          {diff === 0 ? "Already matches \u2014 nothing to adjust." : <>
            {"Adjustment of "}
            <strong style={{ color: diff > 0 ? "var(--greenDk)" : "var(--red)" }}>{fmt(diff, true)}</strong>
            {` will be added today under "${reconcileCategory(categories)}". It moves the balance without counting as income or spending.`}
            {driftLine && <div className="reconcile-drift">{driftLine}</div>}
          </>}
        </div>}
        <div className="oem-footer-row">
          <button onClick={onCancel} className="cf-btn cf-btn--secondary">Cancel</button>
          <button onClick={submit} disabled={!valid || diff === 0} className="cf-btn cf-btn--primary">
            Record adjustment
          </button>
        </div>
      </div>
    </div>;
  }
  // Where a reconciliation adjustment is filed. "Other" is the default
  // category list's catch-all and the natural home; a household that renamed
  // or removed it gets the last category instead, which is where the defaults
  // put the catch-all anyway.
  export function reconcileCategory(categories: unknown): string {
    if (!Array.isArray(categories) || !categories.length) return "Other";
    return categories.includes("Other") ? "Other" : String(categories[categories.length - 1]);
  }
  // The marker that makes an adjustment recognisable later, for the "last
  // reconciled" line. Deliberately the visible description rather than a
  // hidden field: it needs no new column, it reads correctly in the ledger and
  // in a CSV export, and if someone renames one the only consequence is that
  // this stops counting it.
  export const RECONCILE_DESC = "Balance adjustment";
  export function lastReconciledDate(entries: unknown): string | null {
    if (!Array.isArray(entries)) return null;
    let latest: string | null = null;
    entries.forEach((e: { desc?: string; startDate?: string } | null) => {
      if (e && e.desc === RECONCILE_DESC && e.startDate && (!latest || e.startDate > latest)) latest = e.startDate;
    });
    return latest;
  }
