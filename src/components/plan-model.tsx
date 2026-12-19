// The Plan tab's state and derived figures, shared by its two sections.
import { genId, useContext, useEffect, useState } from "../lib/runtime.js";
import { centsToDollars, dollarsToCents } from "../lib/migrate.js";
import { todayStr } from "../lib/dates.js";
import { fmt, roundMoney } from "../lib/format.js";
import { DEFAULT_ALERT_THRESHOLD, HouseholdContext, MONTHS, haptic, useLS } from "../lib/app-data.js";
import { toast } from "../lib/toast.js";
import { MONEY_MAX_CENTS, NAME_MAX, checkDate } from "../lib/validate.js";
import { lastMonth, milestoneCrossed, milestoneMessage, monthSurplus, planSurplusSweep } from "../lib/goals.js";
import type { Cents, Entry, FlowRow, Goal, YearConfig } from "../types.js";
  export interface PlanViewProps {
    flow: FlowRow[];
    /** Every budget year's flow, for last month's surplus (Goals). */
    yearFlows?: Record<string, FlowRow[]>;
    openBal: Cents;
    assets?: any[];
    setAssets?: (...args: any[]) => any;
    entries?: Entry[];
    setEntries?: (...args: any[]) => any;
    goals?: Goal[];
    setGoals?: (...args: any[]) => any;
    categories?: string[];
    alertThreshold?: number;
    activeYear?: number;
    debtData?: Record<string, any>;
    setDebtData?: (...args: any[]) => any;
    globalSearch?: string;
    yearConfigs?: YearConfig[];
    setActiveYear?: (...args: any[]) => any;
    setDeletedCopyIds?: (...args: any[]) => any;
    planSub?: string;
    setPlanSub?: (...args: any[]) => any;
    debtExtra?: string;
    setDebtExtra?: (...args: any[]) => any;
    debtSimExcluded?: any[];
    setDebtSimExcluded?: (...args: any[]) => any;
  }
  export function usePlanModel({ flow, yearFlows = {}, openBal, assets = [], setAssets = () => {
  }, entries = [], setEntries = () => {
  }, goals = [], setGoals = () => {
  }, categories = [], alertThreshold = DEFAULT_ALERT_THRESHOLD, activeYear = (new Date()).getFullYear(), debtData = {}, setDebtData = () => {
  }, globalSearch = "", yearConfigs = [], setActiveYear = () => {
  }, setDeletedCopyIds = () => {
  }, planSub = "debt", setPlanSub = () => {
  // The two inputs to the payoff simulation. Household data, not this
  // device's: they decide the debt-free date and the total interest this
  // screen reports, so two people looking at the same household have to be
  // looking at the same numbers.
  }, debtExtra = "100", setDebtExtra = () => {
  }, debtSimExcluded = [], setDebtSimExcluded = () => {
  } }: PlanViewProps) {
    const gq = (globalSearch || "").trim().toLowerCase();
    const activeGoals = goals.filter((g) => !g.archived);
    const archivedGoalsCount = goals.length - activeGoals.length;
    const goalsFiltered = gq ? activeGoals.filter((g) => (g.name || "").toLowerCase().includes(gq)) : activeGoals;
    const { logActivity } = useContext(HouseholdContext);

    // Which payoff order is on screen. Device-local: it is a reading
    // preference, not a decision the household has made.
    const [stratPick, setStratPick] = useLS("cf_debt_strategy", "avalanche");
    const [showDebtPicker, setShowDebtPicker] = useState(false);

    const [debtCtx, setDebtCtx] = useState(null);
    const [showDebtForm, setShowDebtForm] = useState(false);
    const [debtFormData, setDebtFormData] = useState<{ label: string; balance: string; rate: string; payment: string; editKey: string | null; err?: string }>({ label: "", balance: "", rate: "", payment: "", editKey: null });
    const [showAssetForm, setShowAssetForm] = useState(false);
    // An asset being added or edited: the stored row plus the value as typed.
    const [assetForm, setAssetForm] = useState<{ id?: string; name: string; kind: string; value: string; asOf: string; note: string; err?: string; [k: string]: unknown } | null>(null);
    const [showGoalForm, setShowGoalForm] = useState(false);
    const [goalForm, setGoalForm] = useState(null);
    const [goalErrors, setGoalErrors] = useState<Record<string, string>>({});
    const [goalCtx, setGoalCtx] = useState(null);
    const [showFundForm, setShowFundForm] = useState(false);
    const [fundForm, setFundForm] = useState(null);
    const [confirmGoalDelete, setConfirmGoalDelete] = useState(null);
    // Last month's surplus into goals (review §4.7). Offered once per month:
    // the months already moved are remembered on this device, and the
    // activity log says so for everyone else.
    const lm = lastMonth();
    const lmKey = `${lm.year}-${String(lm.month + 1).padStart(2, "0")}`;
    const lmSurplus = monthSurplus(yearFlows, lm.year, lm.month);
    const [sweptMonths, setSweptMonths] = useLS("cf_goal_swept", []);
    const [sweep, setSweep] = useState(null);
    const sweepGoals = goals.filter((g) => !g.archived && g.target > g.saved);
    const canSweep = lmSurplus !== null && lmSurplus > 0 && sweepGoals.length > 0 && !(sweptMonths || []).includes(lmKey);
    const openSweep = () => {
      const plan = planSurplusSweep(goals, lmSurplus);
      const amts = {};
      plan.allocations.forEach((a) => {
        amts[a.goalId] = a.amount ? String(centsToDollars(a.amount)) : "";
      });
      setSweep({ amts, record: true });
    };
    const sweepCat = categories.includes("Savings / RRSP") ? "Savings / RRSP" : categories.find((c) => /saving/i.test(c)) || categories[0] || "Savings";
    const applySweep = () => {
      const rows = sweepGoals.map((g) => ({ g, amt: dollarsToCents(sweep.amts[g.id] || "0") })).filter((r) => r.amt > 0);
      const total = rows.reduce((a, r) => a + r.amt, 0);
      if (!rows.length || total > lmSurplus) return;
      haptic();
      const byId = new Map(rows.map((r) => [r.g.id, r.amt]));
      setGoals((prev) => prev.map((g) => byId.has(g.id) ? { ...g, saved: roundMoney(g.saved + byId.get(g.id)) } : g));
      if (sweep.record) {
        const today = todayStr();
        setEntries((prev) => [...prev, ...rows.map((r) => ({
          id: genId(),
          desc: `Goal: ${r.g.name} \u2014 ${MONTHS[lm.month]} surplus`,
          type: "expense",
          amount: r.amt,
          startDate: today,
          repeats: false,
          recurEvery: 1,
          recurUnit: "month",
          recurDays: [],
          recurEnd: "",
          category: sweepCat,
          notes: "Surplus moved into a savings goal",
        }))]);
      }
      setSweptMonths((prev) => [...(Array.isArray(prev) ? prev : []).filter((k) => k !== lmKey).slice(-11), lmKey]);
      logActivity("goal", `Moved ${fmt(total)} of ${MONTHS[lm.month]}'s surplus into ${rows.length === 1 ? rows[0].g.name : rows.length + " goals"}`);
      const ms = rows.map((r) => milestoneCrossed(r.g.saved, r.g.saved + r.amt, r.g.target) && milestoneMessage(milestoneCrossed(r.g.saved, r.g.saved + r.amt, r.g.target), r.g.name)).filter(Boolean);
      toast(`Moved ${fmt(total)} into goals.` + (ms.length ? " " + ms.join(" ") : ""));
      setSweep(null);
    };
    // Escape closes, the backdrop doesn't — the bargain every other overlay in
    // the app strikes, and the four dialogs on this screen were the ones that
    // never struck it. The goal form, the funding form, the debt form and the
    // debt picker all opened over what you were reading with no keyboard way
    // out: a person who reaches for Escape (or an external keyboard on a
    // tablet) had to find Cancel with the pointer.
    //
    // One handler rather than four, because the state is all here and only one
    // of them is ever on screen. The delete confirmation is the exception: it
    // carries its own handler (ConfirmDialog), and it opens over the goal form
    // — so bail out while it is up rather than dismissing both with one press.
    useEffect(() => {
      if (confirmGoalDelete) return void 0;
      if (!showDebtPicker && !showFundForm && !showGoalForm && !showDebtForm && !sweep) return void 0;
      const h = (e) => {
        if (e.key !== "Escape") return;
        if (sweep) setSweep(null);
        else if (showDebtPicker) setShowDebtPicker(false);
        else if (showFundForm) setShowFundForm(false);
        else if (showGoalForm) setShowGoalForm(false);
        else if (showDebtForm) setShowDebtForm(false);
      };
      window.addEventListener("keydown", h);
      return () => window.removeEventListener("keydown", h);
    }, [confirmGoalDelete, showDebtPicker, showFundForm, showGoalForm, showDebtForm, sweep]);
    const saveGoal = () => {
      const errs: Record<string, string> = {};
      const name = (goalForm.name || "").trim();
      const target = dollarsToCents(goalForm.target);
      const saved = dollarsToCents(goalForm.saved);
      const monthly = dollarsToCents(goalForm.monthly);
      if (!name) errs.name = "Name is required.";
      else if (name.length > NAME_MAX) errs.name = `Keep the name under ${NAME_MAX} characters.`;
      if (isNaN(target) || target <= 0) errs.target = "Enter a target above $0.";
      else if (target > MONEY_MAX_CENTS) errs.target = "That target is too large.";
      if (saved < 0) errs.saved = "Cannot be negative.";
      if (monthly < 0) errs.monthly = "Cannot be negative.";
      if (goalForm.targetDate) {
        const d = checkDate(goalForm.targetDate, { label: "The target date" });
        if (!d.ok) errs.targetDate = d.error;
      }
      if (goalForm.payoutEntry && !goalForm.targetDate) errs.targetDate = "Target date is required for a payout expense.";
      setGoalErrors(errs);
      if (Object.keys(errs).length) return;
      haptic();
      if (goalForm.id) {
        const g0 = goals.find((g) => g.id === goalForm.id);
        if (g0?.payoutEntryId) {
          setEntries((prev) => prev.map((e) => e.id === g0.payoutEntryId ? { ...e, desc: `Goal payout: ${name}`, amount: target, startDate: goalForm.targetDate || e.startDate } : e));
        }
        setGoals((prev) => prev.map((g) => g.id === goalForm.id ? { ...g, repeatMonths: Number(goalForm.repeatMonths) || 0, name, target, saved, monthly, targetDate: goalForm.targetDate || "" } : g));
        logActivity("goal", `Edited the goal ${name} \u2014 ${fmt(saved)} of ${fmt(target)}`);
      } else {
        const id = genId();
        let entryId = null;
        if (goalForm.linkEntry && monthly > 0) {
          entryId = genId();
          const today = new Date();
          const startDate = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-01`;
          setEntries((prev) => [...prev, {
            id: entryId,
            desc: `Goal: ${name}`,
            type: "expense",
            amount: monthly,
            startDate,
            repeats: true,
            recurEvery: 1,
            recurUnit: "month",
            recurDays: [],
            recurEnd: goalForm.targetDate || "",
            category: "Savings / RRSP",
            notes: "Savings goal contribution"
          }]);
        }
        let payoutEntryId = null;
        if (goalForm.payoutEntry && goalForm.targetDate) {
          payoutEntryId = genId();
          setEntries((prev) => [...prev, {
            id: payoutEntryId,
            desc: `Goal payout: ${name}`,
            type: "expense",
            amount: target,
            startDate: goalForm.targetDate,
            repeats: false,
            recurEvery: 1,
            recurUnit: "month",
            recurDays: [],
            recurEnd: "",
            category: "Savings / RRSP",
            notes: "Planned goal spending"
          }]);
        }
        setGoals((prev) => [...prev, { id, repeatMonths: Number(goalForm.repeatMonths) || 0, name, target, saved, monthly, targetDate: goalForm.targetDate || "", entryId, payoutEntryId, createdAt: (new Date()).toISOString() }]);
        logActivity("goal", `Added the goal ${name} \u2014 ${fmt(target)}`);
      }
      toast(goalForm.id ? "Goal updated" : "Goal added");
      setShowGoalForm(false);
      setGoalForm(null);
    };
    const applyFunds = () => {
      const amt = dollarsToCents(fundForm.amount);
      if (amt <= 0) return;
      haptic();
      setGoals((prev) => prev.map((g) => g.id === fundForm.goal.id ? { ...g, saved: roundMoney(g.saved + amt) } : g));
      const g0 = goals.find((g) => g.id === fundForm.goal.id) || fundForm.goal;
      const ms = milestoneCrossed(g0.saved, roundMoney(g0.saved + amt), g0.target);
      toast(ms ? `Added ${fmt(amt)} \u2014 ${milestoneMessage(ms, g0.name)}` : `Added ${fmt(amt)} to ${fundForm.goal.name}`);
      logActivity("goal", `Added ${fmt(amt)} to ${g0.name}` + (ms ? ` \u2014 ${ms}%` : ""));
      setShowFundForm(false);
      setFundForm(null);
    };
    const archiveGoal = (goal) => {
      logActivity("goal", `Archived the goal ${goal.name}`);
      setGoals((prev) => prev.map((g) => g.id === goal.id ? { ...g, archived: true } : g));
      toast(`"${goal.name}" archived`);
    };
    const restoreArchivedGoals = () => {
      setGoals((prev) => prev.map((g) => g.archived ? { ...g, archived: false } : g));
    };
    return {
      flow,
      yearFlows,
      openBal,
      assets,
      setAssets,
      entries,
      setEntries,
      goals,
      setGoals,
      categories,
      alertThreshold,
      activeYear,
      debtData,
      setDebtData,
      globalSearch,
      yearConfigs,
      setActiveYear,
      setDeletedCopyIds,
      planSub,
      setPlanSub,
      debtExtra,
      setDebtExtra,
      debtSimExcluded,
      setDebtSimExcluded,
      gq,
      activeGoals,
      archivedGoalsCount,
      goalsFiltered,
      logActivity,
      stratPick,
      setStratPick,
      showDebtPicker,
      setShowDebtPicker,
      debtCtx,
      setDebtCtx,
      showDebtForm,
      setShowDebtForm,
      debtFormData,
      setDebtFormData,
      showAssetForm,
      setShowAssetForm,
      assetForm,
      setAssetForm,
      showGoalForm,
      setShowGoalForm,
      goalForm,
      setGoalForm,
      goalErrors,
      setGoalErrors,
      goalCtx,
      setGoalCtx,
      showFundForm,
      setShowFundForm,
      fundForm,
      setFundForm,
      confirmGoalDelete,
      setConfirmGoalDelete,
      lm,
      lmKey,
      lmSurplus,
      sweptMonths,
      setSweptMonths,
      sweep,
      setSweep,
      sweepGoals,
      canSweep,
      openSweep,
      sweepCat,
      applySweep,
      saveGoal,
      applyFunds,
      archiveGoal,
      restoreArchivedGoals
    };
  }
  export type PlanModel = ReturnType<typeof usePlanModel>;
