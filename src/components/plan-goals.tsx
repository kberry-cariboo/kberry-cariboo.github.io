// Plan → Goals: savings goals, their projections and milestones.
import { NAME_MAX } from "../lib/validate.js";
import { centsToDollars, dollarsToCents } from "../lib/migrate.js";
import { isOutflowEvent } from "../lib/dates.js";
import { downloadCSV, fmt, printView } from "../lib/format.js";
import { ExportBar } from "./export-bar.js";
import { MONTHS, autoFocusOnDesktop } from "../lib/app-data.js";
import { Card, ConfirmDialog, EmptyState, HelpTip, SectionTitle, SheetHandle } from "./primitives.js";
import { ContextMenu } from "./forms.js";
import { Icon } from "./icon.js";
import { MoneyInput } from "./money-input.js";
import { goalProjection, nextMilestone } from "../lib/goals.js";
import { DateField } from "./date-field.js";
import type { PlanModel } from "./plan-model.js";

  export function renderGoalsSection(m: PlanModel) {
    const { flow, entries, setEntries, goals, setGoals, globalSearch, setDeletedCopyIds, planSub, gq, activeGoals, archivedGoalsCount, goalsFiltered, showGoalForm, setShowGoalForm, goalForm, setGoalForm, goalErrors, setGoalErrors, goalCtx, setGoalCtx, showFundForm, setShowFundForm, fundForm, setFundForm, confirmGoalDelete, setConfirmGoalDelete, lm, lmSurplus, sweep, setSweep, sweepGoals, canSweep, openSweep, sweepCat, applySweep, saveGoal, applyFunds, archiveGoal, restoreArchivedGoals } = m;
      const openGoalForm = (g) => {
        setGoalForm(g ? { ...g, target: String(centsToDollars(g.target)), saved: String(centsToDollars(g.saved)), monthly: String(centsToDollars(g.monthly)) } : { id: null, name: "", target: "", saved: "0", monthly: "", targetDate: "", repeatMonths: 0, linkEntry: true, payoutEntry: true });
        setGoalErrors({});
        setShowGoalForm(true);
      };
      return <Card className={"mb-20" + (planSub === "goals" ? "" : " cf-hidden")}>
        <div className="goal-header-row" style={{ marginBottom: goals.length ? 14 : 0 }}>
          <SectionTitle className="mb-0">Savings Goals</SectionTitle>
          {goals.length > 0 && <div className="cf-row cf-gap-8 goal-header-actions">
            {archivedGoalsCount > 0 && <button onClick={restoreArchivedGoals} className="debt-restore-btn">
              {"Restore "}
              {archivedGoalsCount}
              {" archived"}
            </button>}
            <ExportBar
              onCSV={() => downloadCSV(
            "CashFlow_Goals.csv",
            activeGoals.map((g) => [g.name, centsToDollars(g.target), centsToDollars(g.saved), centsToDollars(g.monthly), g.targetDate || "", g.target > 0 ? Math.round(g.saved / g.target * 100) : 0]),
            ["Goal", "Target", "Saved", "Monthly", "Target Date", "% Funded"]
          )}
              onPrint={() => printView("CashFlow Savings Goals")}
            />
            {canSweep && <button
              onClick={openSweep}
              className="cf-btn cf-btn--secondary cf-btn--md cf-btn--nowrap"
              title={`${MONTHS[lm.month]} ended ${fmt(lmSurplus)} ahead`}
            >
              {"Move "}{MONTHS[lm.month]}{" surplus\u2026"}
            </button>}
            <button
              onClick={() => openGoalForm(null)}
              className="cf-btn cf-btn--primary cf-btn--md cf-btn--nowrap"
            >
              + Add
            </button>
          </div>}
        </div>
        {goals.length === 0 ? <div className="goal-empty-wrap">
          <EmptyState
            icon={<Icon name="target" size={26} className="c-textLt" />}
            message="Save toward big expenses — property taxes, vacations, emergency fund."
            actionLabel="+ Add Goal"
            onAction={() => openGoalForm(null)}
          />
          {(() => {
            // Review §2.7: an example to start from, sized to this household —
            // three months of its own spending, saved over a year.
            const yearOut = (flow || []).filter((r) => isOutflowEvent(r)).reduce((a, r) => a + (r.amount || 0), 0);
            const monthly = Math.round(yearOut / 12);
            if (monthly <= 0) return null;
            const target = Math.ceil(monthly * 3 / 10000) * 10000;
            const d = new Date(); d.setFullYear(d.getFullYear() + 1);
            const by = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
            return <div className="goal-suggest">
              <div className="goal-suggest-ex">
                {"For example: "}<strong>Emergency fund</strong>{` \u2014 ${fmt(target)} by ${MONTHS[d.getMonth()]} ${d.getFullYear()}, about ${fmt(Math.ceil(target / 12 / 100) * 100)} a month (three months of your spending).`}
              </div>
              <button type="button" className="cf-btn cf-btn--secondary cf-btn--md" onClick={() => {
                openGoalForm(null);
                setGoalForm((f) => ({ ...f, name: "Emergency fund", target: String(centsToDollars(target)), monthly: String(centsToDollars(Math.ceil(target / 12 / 100) * 100)), targetDate: by }));
              }}>
                Suggest a goal
              </button>
            </div>;
          })()}
        </div> : <>
        {gq && <div className="notice notice--sm mb-12" data-tone="warn" role="status">
          <Icon name="search" size={12} className="icon-lead" />
          Filtering goals by "
          {globalSearch}
          {'" \u2014 '}
          {goalsFiltered.length}
          {" match"}
          {goalsFiltered.length !== 1 ? "es" : ""}
        </div>}
        {goalsFiltered.length === 0 ? <div className="goal-empty-wrap">
          {gq ? "No goals match your search." : "All goals are archived."}
        </div> : <div
          className="goal-list"
        >
          {goalsFiltered.map((g) => {
        const pct = g.target > 0 ? Math.min(100, Math.round(g.saved / g.target * 100)) : 0;
        // When it will be funded at its monthly amount (lib/goals.ts), and
        // the next milestone on the way (review §4.7).
        const proj = goalProjection(g);
        const remaining = proj.remaining;
        const projLabel = proj.status === "funded" ? "Funded" : proj.completeDate ? MONTHS[proj.completeDate.getMonth()] + " " + proj.completeDate.getFullYear() : null;
        const onTrack = proj.status === "funded" ? true : proj.status === "behind" ? false : proj.status === "onTrack" && g.targetDate ? true : null;
        const neededMonthly = proj.status === "behind" ? proj.neededMonthly : null;
        const nextMs = nextMilestone(g.saved, g.target);
        const barColor = remaining <= 0 ? "var(--greenDk)" : onTrack === false ? "var(--amberInk)" : "var(--text)";
        return <div
          key={g.id}
          onContextMenu={(e) => {
              e.preventDefault();
              setGoalCtx({ x: e.clientX, y: e.clientY, goal: g });
            }}
          className="goal-row-cursor"
        >
          <div className="goal-title-row">
            <span className="tx-sb goal-name" title={g.name}>{g.name}</span>
            <div className="goal-amounts-row">
              <span className="goal-amounts-text">
                {fmt(g.saved)}
                {" "}
                <span className="c-textLt">of</span>
                {" "}
                {fmt(g.target)}
                <span className="goal-pct" style={{ color: barColor }}>{pct}%</span>
              </span>
              <button
                onClick={(e) => {
                e.stopPropagation();
                setGoalCtx({ x: e.clientX, y: e.clientY, goal: g });
              }}
                aria-label={`${g.name} actions`}
                className="cf-checkbtn row-menu-btn"
              >
                ⋮
              </button>
            </div>
          </div>
          <div className="progress-track-8 goal-track">
            <div className="progress-fill" style={{ width: pct + "%", background: barColor }} />
            {[25, 50, 75].map((m) => <span
              key={m}
              className="goal-ms-tick"
              data-reached={pct >= m ? "true" : void 0}
              style={{ left: m + "%" }}
              aria-hidden="true"
            />)}
          </div>
          {nextMs && remaining > 0 && <div className="goal-ms-next">
            {"Next milestone: "}{nextMs.pct}{nextMs.pct === 100 ? "% (funded) at " : "% at "}{fmt(nextMs.amount)}
            {" \u2014 "}{fmt(nextMs.amount - g.saved)}{" to go"}
          </div>}
          <div className="goal-footer-row">
            <span>
              {g.monthly > 0 ? fmt(g.monthly) + "/mo" : "No monthly funding set"}
              {g.targetDate && <span className="goal-target-date">
                {" \u00B7 by "}
                {(() => {
            const t = new Date(g.targetDate + "T00:00:00");
            return MONTHS[t.getMonth()] + " " + t.getFullYear();
          })()}
              </span>}
            </span>
            {projLabel && <span
              style={{ color: remaining <= 0 ? "var(--greenDk)" : onTrack === false ? "var(--amberInk)" : "var(--textLt)", fontWeight: onTrack === false || remaining <= 0 ? 700 : 400 }}
            >
              {remaining <= 0 ? "\u2713 Funded" : onTrack === false ? neededMonthly ? `\u26A0 Need ${fmt(neededMonthly)}/mo by target` : "\u26A0 Projected " + projLabel : "On track \u2014 " + projLabel}
            </span>}
          </div>
        </div>;
      })}
        </div>}
      </>}
        {goalCtx && <ContextMenu
          x={goalCtx.x}
          y={goalCtx.y}
          onClose={() => setGoalCtx(null)}
          items={[
            { icon: "\u270E", label: "Edit goal", action: () => openGoalForm(goalCtx.goal) },
            { icon: "\uFF0B", label: "Add funds", action: () => {
              setFundForm({ goal: goalCtx.goal, amount: "" });
              setShowFundForm(true);
            } },
            "---",
            { icon: <Icon name="eye-off" size={15} />, label: "Archive goal", action: () => archiveGoal(goalCtx.goal) },
            { icon: "\u2715", label: "Delete goal", action: () => setConfirmGoalDelete(goalCtx.goal), danger: true }
          ]}
        />}
        {showGoalForm && goalForm && <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Goal form"
        >
          <div className="modal-card goalform-modal-card" onClick={(e) => e.stopPropagation()}>
            <SheetHandle
              onDismiss={() => {
            setShowGoalForm(false);
            setGoalForm(null);
          }}
            />
            <div className="modal-title-lg">{goalForm.id ? "Edit Goal" : "Add Goal"}</div>
            {(() => {
            const lblCls = "field-label";
            const inpCls = (err) => "field-input" + (err ? " field-error" : "");
            const errTxt = (k) => goalErrors[k] && <div className="field-error-text">{goalErrors[k]}</div>;
            return <div className="cf-col cf-gap-14">
              <div>
                <label className={lblCls} htmlFor="goal-name">
                  Goal name
                  <span className="required-mark">*</span>
                </label>
                <input maxLength={NAME_MAX}
                  id="goal-name"
                  autoFocus={autoFocusOnDesktop()}
                  className={inpCls(goalErrors.name)}
                  value={goalForm.name}
                  placeholder="e.g. Property Taxes"
                  onChange={(e) => setGoalForm((f) => ({ ...f, name: e.target.value }))}
                />
                {errTxt("name")}
              </div>
              <div className="entry-form-row2-12">
                <div>
                  <label className={lblCls} htmlFor="goal-target">
                    Target $
                    <span className="required-mark">*</span>
                  </label>
                  <MoneyInput
                    id="goal-target"
                    className={inpCls(goalErrors.target)}
                    value={goalForm.target}
                    onChange={(v) => setGoalForm((f) => ({ ...f, target: v }))}
                  />
                  {errTxt("target")}
                </div>
                <div>
                  <label className={lblCls} htmlFor="goal-saved">Saved so far $</label>
                  <MoneyInput
                    id="goal-saved"
                    className={inpCls(goalErrors.saved)}
                    value={goalForm.saved}
                    onChange={(v) => setGoalForm((f) => ({ ...f, saved: v }))}
                  />
                  {errTxt("saved")}
                </div>
              </div>
              <div className="entry-form-row2-12">
                <div>
                  <label className={lblCls} htmlFor="goal-monthly">Monthly funding $</label>
                  <MoneyInput
                    id="goal-monthly"
                    className={inpCls(goalErrors.monthly)}
                    value={goalForm.monthly}
                    onChange={(v) => setGoalForm((f) => ({ ...f, monthly: v }))}
                  />
                  {errTxt("monthly")}
                </div>
                <div>
                  <label className={lblCls} htmlFor="goal-target-date">
                    Target date
                    {goalForm.payoutEntry && <span className="required-mark">*</span>}
                  </label>
                  <DateField
                    id="goal-target-date"

                    className={inpCls(goalErrors.targetDate)}
                    value={goalForm.targetDate}
                    onChange={(e) => setGoalForm((f) => ({ ...f, targetDate: e.target.value }))}
                  />
                  {errTxt("targetDate")}
                </div>
              </div>
              <div className="mt-12">
                <label className={lblCls} htmlFor="goal-repeat">Repeats</label>
                <select
                  id="goal-repeat"
                  className="field-input"
                  value={String(goalForm.repeatMonths || 0)}
                  onChange={(e) => setGoalForm((f) => ({ ...f, repeatMonths: Number(e.target.value) }))}
                >
                  <option value="0">Once</option>
                  <option value="1">Every month</option>
                  <option value="3">Every 3 months</option>
                  <option value="6">Every 6 months</option>
                  <option value="12">Every year</option>
                </select>
                <div className="hint mt-6">
                  A goal that repeats is a sinking fund: when the target date arrives the money is spent, and the goal starts again for the next one. Anything saved over the target carries over.
                </div>
              </div>
              {!goalForm.id && <>
                <label className="goal-checkbox-label">
                  <input
                    type="checkbox"
                    checked={goalForm.linkEntry}
                    onChange={(e) => setGoalForm((f) => ({ ...f, linkEntry: e.target.checked }))}
                    className="checkbox-16"
                  />
                  Add monthly contribution to my budget as a recurring entry
                </label>
                <div className="checkbox-help-row">
                  <label className="goal-checkbox-label">
                    <input
                      type="checkbox"
                      checked={goalForm.payoutEntry}
                      onChange={(e) => setGoalForm((f) => ({ ...f, payoutEntry: e.target.checked }))}
                      className="checkbox-16"
                    />
                    Add the payout as a one-time expense on the target date
                  </label>
                  <HelpTip
                    label="Add the payout as an expense"
                    text="Models the spending in your forecast: on the target date the saved-up amount leaves the budget as a one-time expense, so the running balance shows the purchase actually happening."
                  />
                </div>
              </>}
            </div>;
          })()}
            <div className="oem-footer-row">
              <button onClick={() => setShowGoalForm(false)} className="cf-btn cf-btn--secondary">
                Cancel
              </button>
              <button onClick={saveGoal} className="cf-btn cf-btn--primary fw-700 btn-pad-24">Save</button>
            </div>
          </div>
        </div>}
        {sweep && <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="Move surplus into goals">
          <div className="modal-card modal-card-420" onClick={(e) => e.stopPropagation()}>
            <SheetHandle onDismiss={() => setSweep(null)} />
            <div className="fundform-title">{`Move ${MONTHS[lm.month]}'s surplus into goals`}</div>
            <div className="fundform-subtitle">
              {`${MONTHS[lm.month]} ${lm.year} ended ${fmt(lmSurplus)} ahead. Split it across your goals \u2014 the ones behind their date come first.`}
            </div>
            {(() => {
      const total = sweepGoals.reduce((a, g) => a + dollarsToCents(sweep.amts[g.id] || "0"), 0);
      const over = total > lmSurplus;
      return <>
        <div className="sweep-list">
          {sweepGoals.map((g) => <div key={g.id} className="sweep-row">
            <div className="sweep-row-main">
              <div className="tx-sb">{g.name}</div>
              <div className="hint">{fmt(g.saved)}{" of "}{fmt(g.target)}{" \u00b7 needs "}{fmt(g.target - g.saved)}</div>
            </div>
            <MoneyInput
              value={sweep.amts[g.id] || ""}
              placeholder="0"
              aria-label={`Amount for ${g.name}`}
              onChange={(v) => setSweep((sw) => ({ ...sw, amts: { ...sw.amts, [g.id]: v } }))}
              className="sweep-input"
            />
          </div>)}
        </div>
        <div className={"sweep-total" + (over ? " sweep-total--over" : "")} role="status">
          {"Moving "}{fmt(total)}{" of "}{fmt(lmSurplus)}
          {over ? " \u2014 that's more than the surplus." : total < lmSurplus ? ` \u00b7 ${fmt(lmSurplus - total)} stays in your balance` : ""}
        </div>
        <label className="sweep-record">
          <input type="checkbox" checked={sweep.record} onChange={(e) => setSweep((sw) => ({ ...sw, record: e.target.checked }))} />
          <span>{"Record it as money leaving your balance today (one entry per goal, in "}{sweepCat}{")"}</span>
        </label>
        <div className="modal-btn-row-18">
          <button onClick={() => setSweep(null)} className="cf-btn cf-btn--secondary">Cancel</button>
          <button onClick={applySweep} disabled={over || total <= 0} className="cf-btn cf-btn--primary fw-700 btn-pad-24">
            {"Move "}{fmt(total)}
          </button>
        </div>
      </>;
    })()}
          </div>
        </div>}
        {showFundForm && fundForm && <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Add funds"
        >
          <div className="modal-card modal-card-360" onClick={(e) => e.stopPropagation()}>
            <SheetHandle
              onDismiss={() => {
            setShowFundForm(false);
            setFundForm(null);
          }}
            />
            <div className="fundform-title">Add funds</div>
            <div className="fundform-subtitle">{fundForm.goal.name}</div>
            <MoneyInput
              autoFocus={autoFocusOnDesktop()}
              value={fundForm.amount}
              placeholder="Amount"
              onChange={(v) => setFundForm((f) => ({ ...f, amount: v }))}
              onKeyDown={(e) => {
                if (e.key === "Enter") applyFunds();
              }}
              className="moneyinput-lg"
            />
            <div className="modal-btn-row-18">
              <button onClick={() => setShowFundForm(false)} className="cf-btn cf-btn--secondary">
                Cancel
              </button>
              <button onClick={applyFunds} className="cf-btn cf-btn--primary fw-700 btn-pad-24">Add</button>
            </div>
          </div>
        </div>}
        {confirmGoalDelete && <ConfirmDialog
          title="Delete goal?"
          message={`"${confirmGoalDelete.name}" will be removed.${confirmGoalDelete.entryId || confirmGoalDelete.payoutEntryId ? " Its linked budget entries (contribution/payout) will also be deleted." : ""}`}
          onCancel={() => setConfirmGoalDelete(null)}
          onConfirm={() => {
            const rm = [confirmGoalDelete.entryId, confirmGoalDelete.payoutEntryId].filter(Boolean);
            if (rm.length) {
              const removedCopyFroms = entries.filter((e) => rm.includes(e.id) && e.copiedFrom !== void 0).map((e) => e.copiedFrom);
              if (removedCopyFroms.length) setDeletedCopyIds((prev) => {
                const next = { ...prev };
                removedCopyFroms.forEach((id) => {
                  next[id] = true;
                });
                return next;
              });
              setEntries((prev) => prev.filter((e) => !rm.includes(e.id)));
            }
            setGoals((prev) => prev.filter((g) => g.id !== confirmGoalDelete.id));
            setConfirmGoalDelete(null);
          }}
        />}
      </Card>;
  }
