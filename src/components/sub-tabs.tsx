// The Flow and Plan sub-tab strips.
import { useEffect, useRef } from "../lib/runtime.js";
import { haptic, prefersReducedMotion, useRovingTabs } from "../lib/app-data.js";
import { Icon } from "./icon.js";
  // A strip that scrolls sideways gives no hint that it does: the last pill
  // just stops at the screen edge ("ots" for Goals). This marks which ends
  // have more behind them, and the stylesheet fades those ends.
  function useScrollEdges(ref: { current: HTMLElement | null }) {
    useEffect(() => {
      const el = ref.current;
      if (!el) return;
      const update = () => {
        const max = el.scrollWidth - el.clientWidth;
        el.setAttribute("data-more-start", String(max > 2 && el.scrollLeft > 2));
        el.setAttribute("data-more-end", String(max > 2 && el.scrollLeft < max - 2));
      };
      update();
      el.addEventListener("scroll", update, { passive: true });
      window.addEventListener("resize", update);
      return () => {
        el.removeEventListener("scroll", update);
        window.removeEventListener("resize", update);
      };
    }, []);
  }
  export interface BudgetSubTabsProps {
    value: any;
    onChange: (...args: any[]) => any;
  }
  export function BudgetSubTabs({ value, onChange }: BudgetSubTabsProps) {
    const ref = useRef<HTMLDivElement | null>(null);
    const roving = useRovingTabs();
    useScrollEdges(ref);
    useEffect(() => {
      const el = ref.current;
      if (!el || el.scrollWidth <= el.clientWidth) return;
      const btn = el.querySelector('[data-active="true"]');
      if (btn && btn.scrollIntoView) btn.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", inline: "center", block: "nearest" });
    }, [value]);
    const tabs = [
      { id: "list", label: "List", icon: "file-list" },
      { id: "calendar", label: "Calendar", icon: "calendar" },
      { id: "curve", label: "Curve", icon: "trending-up" },
      { id: "entries", label: "Entries", icon: "grid" }
    ];
    return <div
      ref={ref}
      role="group"
      aria-label="Lenses"
      onKeyDown={roving.onKeyDown}
      className="budget-subtabs budget-subtabs-row"
    >
      {tabs.map((s) => <button
        key={s.id}
        data-active={value === s.id}
        // data-active styles the pill; aria-pressed is what actually tells a
        // screen reader which sub-tab is showing. Matches the month pills.
        aria-pressed={value === s.id}
        // One tab stop for the strip; arrow keys move within it.
        tabIndex={value === s.id ? 0 : -1}
        className="budget-subtab-pill budget-subtab-btn"
        onClick={() => {
          haptic();
          onChange(s.id);
        }}
        aria-label={s.label}
        title={s.label}
        style={{
          // --stripe is byte-identical to --bg in the light theme, so an
          // inactive pill with border:none had no visible container at all —
          // on mobile, where the labels were hidden too, the tabs read as
          // loose glyphs floating on the page. --border is the same inactive
          // surface .cf-pill already uses everywhere else.
          background: value === s.id ? "var(--primary)" : "var(--border)",
          color: value === s.id ? "#fff" : "var(--textMid)"
        }}
      >
        <Icon name={s.icon} size={15} className="va-middle shrink-0" />
        <span className="bp-label">{" "}{s.label}</span>
      </button>)}
    </div>;
  }
  export interface PlanSubTabsProps {
    value: any;
    onChange: (...args: any[]) => any;
  }
  export function PlanSubTabs({ value, onChange }: PlanSubTabsProps) {
    const ref = useRef<HTMLDivElement | null>(null);
    const roving = useRovingTabs();
    useScrollEdges(ref);
    useEffect(() => {
      const el = ref.current;
      if (!el || el.scrollWidth <= el.clientWidth) return;
      const btn = el.querySelector('[data-active="true"]');
      if (btn && btn.scrollIntoView) btn.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", inline: "center", block: "nearest" });
    }, [value]);
    const tabs = [
      { id: "goals", label: "Goals", icon: "target" },
      { id: "debt", label: "Debts", icon: "credit-card" },
      { id: "strategy", label: "Payoff", icon: "mountain" },
      { id: "networth", label: "Net worth", icon: "banknote" },
      { id: "tax", label: "Tax", icon: "file-list" },
      { id: "shared", label: "Shared", icon: "users" },
      { id: "insights", label: "Insights", icon: "sparkle" }
    ];
    return <div
      ref={ref}
      role="group"
      aria-label="Sub-views"
      onKeyDown={roving.onKeyDown}
      className="budget-subtabs budget-subtabs-row"
    >
      {tabs.map((s) => <button
        key={s.id}
        data-active={value === s.id}
        // data-active styles the pill; aria-pressed is what actually tells a
        // screen reader which sub-tab is showing. Matches the month pills.
        aria-pressed={value === s.id}
        // One tab stop for the strip; arrow keys move within it.
        tabIndex={value === s.id ? 0 : -1}
        className="budget-subtab-pill budget-subtab-btn"
        onClick={() => {
          haptic();
          onChange(s.id);
        }}
        aria-label={s.label}
        title={s.label}
        style={{
          // --stripe is byte-identical to --bg in the light theme, so an
          // inactive pill with border:none had no visible container at all —
          // on mobile, where the labels were hidden too, the tabs read as
          // loose glyphs floating on the page. --border is the same inactive
          // surface .cf-pill already uses everywhere else.
          background: value === s.id ? "var(--primary)" : "var(--border)",
          color: value === s.id ? "#fff" : "var(--textMid)"
        }}
      >
        <Icon name={s.icon} size={15} className="va-middle shrink-0" />
        <span className="bp-label">{" "}{s.label}</span>
      </button>)}
    </div>;
  }
