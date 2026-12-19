// Budget → Envelopes: the envelope lens, the envelope editor and Move money.
import { centsToDollars } from "../lib/migrate.js";
import { MONEY_INPUT_MAX, checkMoney } from "../lib/validate.js";
import { startOfToday } from "../lib/dates.js";
import { moveTarget } from "../lib/envelopes.js";
import { fmt, roundMoney } from "../lib/format.js";
import { MONTHS, autoFocusOnDesktop } from "../lib/app-data.js";
import { Card, CatChip, EmptyState, HelpTip } from "./primitives.js";
import { Icon } from "./icon.js";
import type { BudgetModel } from "./budget-model.js";

  export function renderMoveMoney(m: BudgetModel) {
    const { categories, pushUndo, monthIdx, budgetTargets, setBudgetTargets, activeYear, logActivity, moveMoney, setMoveMoney } = m;
    return moveMoney && (() => {
        const bKey = `${activeYear || (new Date()).getFullYear()}:${monthIdx}`;
        const month = budgetTargets[bKey] || {};
        const have = month[moveMoney.from] || 0;
        const dests = [...categories].filter((c) => c !== moveMoney.from).sort((a, b) => {
          // Envelopes that already have a target this month first: that is
          // where money is usually moved to.
          const ha = a in month ? 0 : 1, hb = b in month ? 0 : 1;
          return ha - hb || a.localeCompare(b);
        });
        const doMove = () => {
          const amt = checkMoney(moveMoney.amount, { label: "Amount" });
          if (!amt.ok) { setMoveMoney((m) => ({ ...m, err: amt.error })); return; }
          const cents = amt.value as number;
          const r = moveTarget(budgetTargets, bKey, moveMoney.from, moveMoney.to, cents);
          if (!r.ok) { setMoveMoney((m) => ({ ...m, err: r.reason })); return; }
          const before = budgetTargets;
          setBudgetTargets(r.next);
          logActivity("target", `Moved ${fmt(cents)} from ${moveMoney.from} to ${moveMoney.to} in ${MONTHS[monthIdx]}`);
          pushUndo(`Moved ${fmt(cents)} to ${moveMoney.to}`, () => setBudgetTargets(before));
          setMoveMoney(null);
        };
        return <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="Move money between envelopes" onClick={() => setMoveMoney(null)}>
          <div className="modal-card confirm-dialog-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-title-lg">Move money</div>
            <div className="cf-col cf-gap-14">
              <div className="txm">
                {"From "}<strong className="c-text">{moveMoney.from}</strong>{` \u2014 ${fmt(have)} in ${MONTHS[monthIdx]}`}
              </div>
              <div>
                <label className="field-label" htmlFor="mm-to">To<span className="required-mark">*</span></label>
                <select id="mm-to" className="field-input" value={moveMoney.to} autoFocus={autoFocusOnDesktop()}
                  onChange={(e) => setMoveMoney((m) => ({ ...m, to: e.target.value, err: "" }))}>
                  <option value="">— Select envelope —</option>
                  {dests.map((c) => <option key={c} value={c}>{c}{c in month ? ` (${fmt(month[c])})` : ""}</option>)}
                </select>
              </div>
              <div>
                <label className="field-label" htmlFor="mm-amt">Amount $<span className="required-mark">*</span></label>
                <input id="mm-amt" type="number" inputMode="decimal" min="0" max={MONEY_INPUT_MAX} step="0.01" className="field-input field-input--mono" aria-invalid={!!moveMoney.err || undefined}
                  placeholder={centsToDollars(have).toFixed(2)} value={moveMoney.amount}
                  onChange={(e) => setMoveMoney((m) => ({ ...m, amount: e.target.value, err: "" }))}
                  onKeyDown={(e) => { if (e.key === "Enter") doMove(); }} />
              </div>
              {moveMoney.err && <div role="alert" className="error-text-mt6">{moveMoney.err}</div>}
            </div>
            <div className="cf-row cf-gap-10 justify-end mt-20">
              <button onClick={() => setMoveMoney(null)} className="cf-btn cf-btn--secondary">Cancel</button>
              <button onClick={doMove} disabled={!moveMoney.to || !moveMoney.amount} className="cf-btn cf-btn--primary btn-pad-24">Move</button>
            </div>
          </div>
        </div>;
      })();
  }
  export function renderEnvelopeEditor(m: BudgetModel) {
    const { categories, monthIdx, budgetTargets, setBudgetTargets, activeYear, logActivity, showBvaModal, setShowBvaModal, bvaModalData, setBvaModalData } = m;
    return showBvaModal && (() => {
        const bKey = `${activeYear || (new Date()).getFullYear()}:${monthIdx}`;
        const availCats = !bvaModalData.editCat ? [...categories].sort((a, b) => a.localeCompare(b)).filter((c) => !(c in (budgetTargets[bKey] || {}))) : null;
        const saveBva = () => {
          // $0 is a real target ("nothing for this"); "abc" used to become
          // one too, and a missing category just did nothing.
          if (!bvaModalData.cat) { setBvaModalData((p) => ({ ...p, err: "Choose a category." })); return; }
          const chk = checkMoney(bvaModalData.target, { label: "Target", allowZero: true });
          if (!chk.ok) { setBvaModalData((p) => ({ ...p, err: chk.error })); return; }
          const t = chk.value as number;
          setBudgetTargets((prev) => {
            const next = { ...prev, [bKey]: { ...prev[bKey] || {}, [bvaModalData.cat]: t } };
            const ro = { ...prev._rollover || {} };
            if (bvaModalData.rollover) ro[bvaModalData.cat] = true;
            else delete ro[bvaModalData.cat];
            next._rollover = ro;
            return next;
          });
          logActivity("target", `${bvaModalData.editCat ? "Changed" : "Set"} the ${MONTHS[monthIdx]} target for ${bvaModalData.cat} to ${fmt(t)}`);
          setShowBvaModal(false);
        };
        return <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="Budget target">
          <div className="modal-card confirm-dialog-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-title-lg">
              {bvaModalData.editCat ? "Edit Budget Target" : "Add Budget Line"}
            </div>
            <div className="cf-col cf-gap-14">
              {!bvaModalData.editCat ? <div>
                <label className="field-label" htmlFor="bva-cat">Category<span className="required-mark">*</span></label>
                <select
                  id="bva-cat"
                  autoFocus={autoFocusOnDesktop()}
                  value={bvaModalData.cat}
                  onChange={(e) => setBvaModalData((p) => ({ ...p, cat: e.target.value, err: "" }))}
                  className="field-input"
                >
                  <option value="">— Select category —</option>
                  {availCats.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </div> : <div className="txm">
            {"Category: "}
            <strong className="c-text">{bvaModalData.editCat}</strong>
          </div>}
              <div>
                <label className="field-label" htmlFor="bva-target">
                  Monthly Budget Target $
                  <span className="required-mark">*</span>
                </label>
                <input
                  id="bva-target"
                  autoFocus={!!bvaModalData.editCat}
                  type="number"
                  inputMode="decimal"
                  min="0"
                  max={MONEY_INPUT_MAX}
                  step="0.01"
                  placeholder="e.g. 1500"
                  className="field-input field-input--mono"
                  aria-invalid={!!bvaModalData.err || undefined}
                  value={bvaModalData.target}
                  onChange={(e) => setBvaModalData((p) => ({ ...p, target: e.target.value, err: "" }))}
                  onKeyDown={(e) => {
                if (e.key === "Enter") saveBva();
              }}
                />
                {bvaModalData.err && <div role="alert" className="error-text-mt6">{bvaModalData.err}</div>}
              </div>
              <div className="checkbox-help-row">
                <label className="rollover-label">
                  <input
                    type="checkbox"
                    checked={!!bvaModalData.rollover}
                    onChange={(e) => setBvaModalData((p) => ({ ...p, rollover: e.target.checked }))}
                    className="mt-2"
                  />
                  <span>Roll over unspent budget</span>
                </label>
                <HelpTip
                  label="Roll over unspent budget"
                  text="Envelope-style budgeting: anything you didn't spend against this category earlier in the year is added to this month's target, so a quiet month funds a heavy one instead of being lost."
                />
              </div>
            </div>
            <div className="cf-row cf-gap-10 justify-end mt-20">
              <button onClick={() => setShowBvaModal(false)} className="cf-btn cf-btn--secondary">
                Cancel
              </button>
              <button
                onClick={saveBva}
                disabled={!bvaModalData.cat || !bvaModalData.target}
                className="cf-btn cf-btn--primary btn-pad-24"
              >
                {bvaModalData.editCat ? "Save Target" : "Add Line"}
              </button>
            </div>
          </div>
        </div>;
      })();
  }
  export function renderEnvelopeLens(m: BudgetModel) {
    const { flow, categories, categoryColors, pushUndo, monthIdx, budgetTargets, setBudgetTargets, completed, activeYear, lens, monthCatExpense, setShowBvaModal, setBvaModalData, setBvaCtxMenu, openBvaDetail } = m;
    return lens === "bva" && (() => {
        const yr = activeYear || (new Date()).getFullYear();
        const bKey = `${yr}:${monthIdx}`;
        const targets = budgetTargets[bKey] || {};
        const rollover = budgetTargets._rollover || {};
        const catExpenses = monthCatExpense[monthIdx];
        // What has actually gone out of each envelope, as distinct from what is
        // merely scheduled to. The row used to show one number — every expense
        // dated in the month — and call it "spent", so on the 3rd of the month
        // a groceries envelope read as nearly empty with three weeks of
        // shopping still ahead. An occurrence counts as spent once its date has
        // passed or it has been marked paid, which is the same line the ledger
        // draws; the rest is scheduled.
        const todayD = startOfToday();
        const catSpent = {};
        flow.forEach((ev) => {
          if (ev.type !== "expense" || ev.month !== monthIdx) return;
          const dated = new Date(yr, ev.month, ev.day);
          if (dated < todayD || completed[ev.id]) catSpent[ev.category] = (catSpent[ev.category] || 0) + ev.amount;
        });
        // Envelope carry: for opted-in categories, unspent target from earlier
        // months this year rolls forward (floored at zero, YNAB-style).
        const carryFor = (cat) => {
          if (!rollover[cat]) return 0;
          let carry = 0;
          for (let mi = 0; mi < monthIdx; mi++) {
            const t = (budgetTargets[`${yr}:${mi}`] || {})[cat] || 0;
            if (t <= 0 && carry <= 0) continue;
            const spent = monthCatExpense[mi][cat] || 0;
            carry = Math.max(0, carry + t - spent);
          }
          return roundMoney(carry);
        };
        const cats = [...new Set([...Object.keys(targets), ...Object.keys(catExpenses)])].sort((a, b) => (catExpenses[b] || 0) - (catExpenses[a] || 0));
        return <Card className="bva-card">
          <div
            className="bva-header-row mb-12"
          >
            <span className="bva-header-label">{"Envelopes \u2014 "}{MONTHS[monthIdx]}</span>
            <div className="cf-row cf-gap-8">
              <button
                onClick={() => {
              setBvaModalData({ cat: "", target: "", editCat: null, rollover: false });
              setShowBvaModal(true);
            }}
                className="cf-btn cf-btn--primary cf-btn--md cf-btn--nowrap"
              >
                + Add
              </button>
            </div>
          </div>
          {cats.length > 0 && Object.keys(targets).length === 0 && Object.keys(catExpenses).length > 0 && <div
            className="bva-plan-offer"
          >
            {// A month with spending and no targets. Targets are never raised
          // behind anyone's back any more, so this is the one-tap way to start
          // from what is already scheduled: each month of the year that has no
          // targets gets its own plan, and months someone has set are left alone.
          <span className="c-textMid">{"No targets for "}{MONTHS[monthIdx]}{" yet."}</span>
}
            <button
              type="button"
              className="cf-btn cf-btn--secondary cf-btn--md"
              onClick={() => {
              const before = budgetTargets;
              setBudgetTargets((prev) => {
                const next = { ...prev };
                for (let mi = 0; mi < 12; mi++) {
                  const key = `${yr}:${mi}`;
                  if (next[key] && Object.keys(next[key]).length) continue;
                  const plan = monthCatExpense[mi];
                  if (!Object.keys(plan).length) continue;
                  next[key] = Object.keys(plan).reduce((o, c) => {
                    o[c] = roundMoney(plan[c]);
                    return o;
                  }, {});
                }
                return next;
              });
              pushUndo(`Targets set from the ${yr} plan`, () => setBudgetTargets(before));
            }}
            >
              Use the plan as targets
            </button>
          </div>}
          <div className="bva-body">
            {cats.length === 0 && <div className="bva-empty-wrap">
              <EmptyState
                icon={<Icon name="target" size={26} className="c-textLt" />}
                message="No budget lines yet. Track a category against a monthly target."
                actionLabel="+ Add Budget Line"
                onAction={() => {
            setBvaModalData({ cat: "", target: "", editCat: null, rollover: false });
            setShowBvaModal(true);
          }}
              />
            </div>}
            {cats.map((cat) => {
          // `actual` stays the month's whole plan — spent and still scheduled —
          // because that is what can go over; `spent` is the part already gone.
          const actual = roundMoney((catExpenses[cat] || 0));
          const spent = roundMoney(Math.min(catSpent[cat] || 0, actual));
          const scheduled = roundMoney(actual - spent);
          const baseTarget = roundMoney((targets[cat] || 0));
          const carry = carryFor(cat);
          const target = roundMoney((baseTarget + carry));
          const diff = roundMoney((actual - target));
          const over = target > 0 && diff > 0;
          // Review §2.4: the bar says how the envelope is doing before the
          // numbers do. Red once it is over; amber inside the last 10%; full
          // primary when the plan lands exactly on the target; neutral
          // otherwise. Not green for "fully spent": in a money app green
          // means money left, and an envelope used to its last dollar is
          // done, not a windfall.
          const color = over ? "var(--red)"
            : target > 0 && diff === 0 ? "var(--primary)"
            : target > 0 && actual >= target * 0.9 ? "var(--amberInk)"
            : "color-mix(in srgb, var(--primary) 45%, transparent)";
          const pct = target > 0 ? Math.min(actual / target * 100, 100) : 0;
          const spentPct = target > 0 ? Math.min(spent / target * 100, pct) : 0;
          return <div
            key={cat}
            onContextMenu={(e) => {
                e.preventDefault();
                setBvaCtxMenu({ x: e.clientX, y: e.clientY, cat, target: baseTarget });
              }}
            className="context-menu-cursor"
          >
            <button
              type="button"
              className="bva-row-open"
              onClick={() => openBvaDetail(cat)}
              aria-label={`${cat}, ${fmt(spent)} spent${scheduled > 0 ? ", " + fmt(scheduled) + " scheduled" : ""}${target > 0 ? ", of " + fmt(target) : ""} \u2014 show the expenses behind it`}
            />
            <div className="bva-row">
              <CatChip
                category={cat}
                categories={categories}
                categoryColors={categoryColors}
                className="bva-cat"
              />
              <div className="bva-amounts">
                <span
                  className="cf-text-mono-13 bva-actual-amt"
                  style={{
              color: over ? color : "var(--text)"
            }}
                >
                  {fmt(spent)}
                </span>
                {target > 0 ? <span className="bva-target cf-text-mono-13">{"/ "}{fmt(target)}</span> : <button
                  className="bva-set-target"
                  onClick={(e) => {
                e.stopPropagation();
                setBvaModalData({ cat, target: "", editCat: cat, rollover: !!(budgetTargets._rollover || {})[cat] });
                setShowBvaModal(true);
              }}
                >
                  Set a target
                </button>}
                {target > 0 && <Icon name="chevron-right" size={14} className="bva-chevron" />}
                {/* One quiet line under the figure: what is still booked, then
                    either the room left or — in coral — how far over. */}
                <span className="bva-sub">
                  {carry > 0 && <span className="carry-note">{"incl. "}{fmt(carry)}{" carried"}</span>}
                  {scheduled > 0 && <span className="bva-scheduled-note">
                    {fmt(scheduled)}
                    {" scheduled"}
                  </span>}
                  {target > 0 && (over ? <span className="over-note">
                    {fmt(diff) + (scheduled > 0 ? " over plan" : " over")}
                  </span> : <span
                    className="left-note"
                  >
                    {diff === 0 ? (scheduled > 0 ? "All planned" : "Fully spent") : fmt(roundMoney(target - actual)) + (scheduled > 0 ? " free" : " left")}
                  </span>)}
                </span>
              </div>
              {// The kebab is a sibling of .bva-amounts, not a child of it: the
            // amounts group wraps to a second line on a phone once the actual,
            // the target and an overage all have to fit, and a row action that
            // wraps with them ends up orphaned on its own line.
            <button
              onClick={(e) => {
                  e.stopPropagation();
                  setBvaCtxMenu({ x: e.clientX, y: e.clientY, cat, target: baseTarget });
                }}
              aria-label={`Edit ${cat} budget target`}
              className="cf-checkbtn row-menu-btn"
            >
              ⋮
            </button>
}
            </div>
            {// Two segments on one track: solid for what has gone, hatched for
            // what is booked but has not happened yet.
            target > 0 && <div className="bva-progress-track">
              <div
                className="bva-progress-fill"
                style={{
              width: `${spentPct}%`,
              background: color
            }}
              />
              {pct > spentPct && <div
                className="bva-progress-fill bva-progress-fill--scheduled"
                style={{
              left: `${spentPct}%`,
              width: `${pct - spentPct}%`,
              "--bva-fill": color
            } as React.CSSProperties}
              />}
            </div>
}
          </div>;
        })}
            {cats.length > 0 && (() => {
          const totalActual = roundMoney(cats.reduce((s2, c) => s2 + (catExpenses[c] || 0), 0));
          const totalSpent = roundMoney(cats.reduce((s2, c) => s2 + Math.min(catSpent[c] || 0, catExpenses[c] || 0), 0));
          const totalScheduled = roundMoney(totalActual - totalSpent);
          const totalTarget = roundMoney(cats.reduce((s2, c) => s2 + (targets[c] || 0) + carryFor(c), 0));
          const tDiff = roundMoney((totalActual - totalTarget));
          const tOver = totalTarget > 0 && tDiff > 0;
          const tColor = !tOver ? "var(--greenDk)" : tDiff <= 5000 ? "var(--amberInk)" : "var(--red)";
          return <div className="bva-totals-row">
            <span className="bva-total-label">Total</span>
            <div className="cf-row cf-gap-8">
              <span
                className="cf-text-mono-13 fw-700"
                style={{
            color: tOver ? tColor : "var(--text)"
          }}
              >
                {fmt(totalSpent)}
              </span>
              {totalTarget > 0 && <span className="cf-text-mono-13 c-textMid">{"/ "}{fmt(totalTarget)}</span>}
              {totalScheduled > 0 && <span className="bva-scheduled-note">
                {fmt(totalScheduled)}
                {" scheduled"}
              </span>}
              {totalTarget > 0 && (tOver ? <span className="total-over-note" style={{ color: tColor }}>
                {fmt(tDiff) + (totalScheduled > 0 ? " over plan" : " over")}
              </span> : <span
                className="total-over-note left-note"
              >
                {tDiff === 0 ? (totalScheduled > 0 ? "All planned" : "Fully spent") : fmt(roundMoney(totalTarget - totalActual)) + (totalScheduled > 0 ? " free" : " left")}
              </span>)}
            </div>
          </div>;
        })()}
          </div>
        </Card>;
      })();
  }
