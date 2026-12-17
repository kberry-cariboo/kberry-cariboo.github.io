import { safeStorage, useMemo, useState } from "../lib/runtime.js";
import { planYearRollforward } from "../lib/year-copy.js";
import { fmt, fmtDate } from "../lib/format.js";
import { MONTHS } from "../lib/app-data.js";
import { Card, SheetHandle } from "./primitives.js";
import { Icon } from "./misc-ui.js";

// Review §3: from 1 December, one card on Today offers to set up next year,
// and a three-step sheet walks through what that does — the opening balance it
// carries, the one-time entries it would copy, and the budget targets — so
// nothing arrives in January unannounced. Recurring entries need no review:
// they carry into a new year by themselves.
export interface YearRolloverCardProps {
  latestYear: number;
  closeBalance: number;
  entries: any[];
  overridesByYr: any;
  budgetTargets: any;
  deletedCopyIds: any;
  canWrite: boolean;
  onRoll: (opts: { keepClone: (c: any) => boolean; includeTargets: boolean }) => void;
  now?: Date;
}

export function YearRolloverCard({ latestYear, closeBalance, entries, overridesByYr, budgetTargets, deletedCopyIds, canWrite, onRoll, now = new Date() }: YearRolloverCardProps) {
  const next = latestYear + 1;
  const dismissKey = "cf_rollover_later_" + next;
  const [later, setLater] = useState(() => safeStorage.get(dismissKey) === "1");
  const [step, setStep] = useState(0);
  const [skip, setSkip] = useState(() => new Set<string>());
  const [withTargets, setWithTargets] = useState(true);
  const due = canWrite && now.getFullYear() === latestYear && now.getMonth() === 11;
  const plan = useMemo(() => due && step > 0 ? planYearRollforward({ entries, overridesByYr, budgetTargets, fromYear: latestYear, toYear: next, deletedCopyIds }) : null,
    [due, step, entries, overridesByYr, budgetTargets, latestYear, next, deletedCopyIds]);
  if (!due || later) return null;
  const close = () => setStep(0);
  const finish = () => {
    onRoll({ keepClone: (c) => !skip.has(String(c.copiedFrom)), includeTargets: withTargets });
    setStep(0);
  };
  const targetMonths = plan ? Object.keys(plan.targetAdds).length : 0;
  return <>
    <Card className="rollover-card" data-noprint={true}>
      <div className="rollover-card-row">
        <span className="rollover-card-icon" aria-hidden="true"><Icon name="calendar" size={18} /></span>
        <div className="flex-1">
          <div className="rollover-card-title">{`Set up ${next}`}</div>
          <div className="hint">Your recurring entries carry over; review the one-offs and targets.</div>
        </div>
        <button type="button" className="cf-btn cf-btn--secondary cf-btn--md" onClick={() => { safeStorage.set(dismissKey, "1"); setLater(true); }}>Later</button>
        <button type="button" className="cf-btn cf-btn--primary cf-btn--md" onClick={() => setStep(1)}>{`Set up ${next}`}</button>
      </div>
    </Card>
    {step > 0 && plan && <div className="modal-overlay" role="dialog" aria-modal="true" aria-label={`Set up ${next}`}>
      <div className="modal-card rollover-sheet" onClick={(e) => e.stopPropagation()}>
        <SheetHandle onDismiss={close} />
        <div className="cf-row-between mb-12">
          <div className="modal-title-lg">{`Set up ${next}`}</div>
          <span className="hint">{`Step ${step} of 3`}</span>
        </div>
        {step === 1 && <div>
          <div className="rollover-step-title">Opening balance</div>
          <p className="txm">{`${next} opens with `}<strong>{fmt(closeBalance)}</strong>{` \u2014 where ${latestYear} is planned to close on 31 December. It follows ${latestYear} automatically, so a change to December carries into January.`}</p>
        </div>}
        {step === 2 && <div>
          <div className="rollover-step-title">One-time entries</div>
          {plan.clones.length === 0 ? <p className="txm">{`Nothing one-time in ${latestYear} to copy.`}</p> : <>
            <p className="txm">{`These happened once in ${latestYear}. Untick any that won't happen again in ${next}.`}</p>
            <div className="rollover-list">
              {plan.clones.map((c) => {
                const k = String(c.copiedFrom);
                return <label key={k} className="rollover-item">
                  <input type="checkbox" checked={!skip.has(k)} onChange={() => setSkip((prev) => { const n = new Set(prev); if (n.has(k)) n.delete(k); else n.add(k); return n; })} />
                  <span className="flex-1">{c.desc}</span>
                  <span className="hint">{fmtDate(c.startDate, null)}</span>
                  <span className="cf-text-mono-13">{fmt(c.amount)}</span>
                </label>;
              })}
            </div>
          </>}
        </div>}
        {step === 3 && <div>
          <div className="rollover-step-title">Budget targets</div>
          {targetMonths === 0 ? <p className="txm">{`No envelope targets to bring from ${latestYear}.`}</p> : <label className="rollover-item">
            <input type="checkbox" checked={withTargets} onChange={(e) => setWithTargets(e.target.checked)} />
            <span className="flex-1">{`Copy ${plan.counts.targets} target${plan.counts.targets === 1 ? "" : "s"} across ${targetMonths} month${targetMonths === 1 ? "" : "s"} (${MONTHS[0]}\u2013${MONTHS[11]}). Months you've already set in ${next} are left alone.`}</span>
          </label>}
        </div>}
        <div className="cf-row cf-gap-10 justify-end mt-20">
          <button type="button" className="cf-btn cf-btn--secondary" onClick={step === 1 ? close : () => setStep(step - 1)}>{step === 1 ? "Cancel" : "Back"}</button>
          {step < 3 ? <button type="button" className="cf-btn cf-btn--primary" onClick={() => setStep(step + 1)}>Next</button>
            : <button type="button" className="cf-btn cf-btn--primary" onClick={finish}>{`Add ${next}`}</button>}
        </div>
      </div>
    </div>}
  </>;
}
