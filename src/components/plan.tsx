// The Plan tab: savings goals and debts, side by side under one sub-tab strip.
import { renderDebtsSection } from "./plan-debts.js";
import { renderGoalsSection } from "./plan-goals.js";
import { usePlanModel } from "./plan-model.js";
import type { PlanViewProps } from "./plan-model.js";

  export function PlanView(props: PlanViewProps) {
    const m = usePlanModel(props);
    // The year badge is rendered by App.js *above* the sub-tabs, matching
    // Budget — it used to live here, which put the same two elements in the
    // opposite order one tap apart.
    return <div className="cf-page">
      {renderGoalsSection(m)}
      {renderDebtsSection(m)}
    </div>;
  }
