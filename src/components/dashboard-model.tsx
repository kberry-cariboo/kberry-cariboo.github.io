// Everything Today and Reports compute before drawing: the view's state, its
// derived figures and the panel order. The panels themselves are in
// dashboard-today.tsx and dashboard-reports.tsx and take this model whole.
import { useEffect, useMemo, useState } from "../lib/runtime.js";
import { getCurrentBalance, getMonthSummaries, todayStr } from "../lib/dates.js";
import { findAmountDrift } from "../lib/drift.js";
import { auditSubscriptions } from "../lib/subscriptions.js";
import { categoryDetail } from "../lib/cat-detail.js";
import { fmt, roundMoney } from "../lib/format.js";
import { MONTHS, RUNWAY_DAYS, useIsMobile } from "../lib/app-data.js";
import { useMoreBelow, useTweenedNumber } from "./primitives.js";
import { RECONCILE_DESC, reconcileCategory } from "./reconcile.js";
import { toast } from "../lib/toast.js";
import type { Cents, Entry, FlowRow, OverridesByYear, YearConfig } from "../types.js";
  export interface DashboardViewProps {
    /** Which page of panels: Today (the default) or Reports. */
    view?: "today" | "reports";
    apiKey?: string;
    isOffline?: boolean;
    flow: FlowRow[];
    openBal: Cents;
    yearFlows: any;
    viewFlows?: any;
    /** viewFlows plus years not added yet, projected for looking ahead (useFlows). */
    forecastFlows?: any;
    projectedYears?: number[];
    onAddNextYear?: (() => void) | null;
    /** Open an entry in the Entries editor (the palette's "find entry"). */
    onOpenEntry?: ((desc: string, id: string | number) => void) | null;
    yearConfigs: YearConfig[];
    alertThreshold: any;
    activeYear: number;
    budgetTargets?: Record<string, any>;
    categories?: string[];
    categoryColors?: Record<string, any>;
    users?: any[];
    sessionUser?: any;
    entries?: Entry[];
    toggleComplete?: (...args: any[]) => any;
    setYearConfigs?: (...args: any[]) => any;
    addEntry?: (...args: any[]) => any;
    setTab?: (...args: any[]) => any;
    overridesByYr?: OverridesByYear;
    applyDriftFix?: (...args: any[]) => any;
    setEntries?: (...args: any[]) => any;
    completed?: Record<string, any>;
    dashHidden?: Record<string, any>;
    setDashHidden?: (...args: any[]) => any;
    dashOrder?: any[];
    setDashOrder?: (...args: any[]) => any;
    debtData?: Record<string, any>;
    assets?: any[];
  }
  export function useDashboardModel({ view = "today", apiKey = "", isOffline = false, flow, openBal, yearFlows, viewFlows = null, yearConfigs, alertThreshold, activeYear, budgetTargets = {}, categories = [], categoryColors = {}, users = [], sessionUser = null, entries = [], toggleComplete = () => {
  }, setYearConfigs = () => {
  }, addEntry = () => {
  }, setTab = () => {
  }, overridesByYr = {}, applyDriftFix = () => {
  }, setEntries = () => {
  }, completed = {}, dashHidden = {}, setDashHidden = () => {
  }, dashOrder = [], setDashOrder = () => {
  }, debtData = {}, assets = [], forecastFlows = null, projectedYears = [], onAddNextYear = null, onOpenEntry = null }: DashboardViewProps) {
    // Every event Today can look ahead to, across budget years and into any
    // year not added yet (projected), in date order. The active year's flow
    // alone ends on 31 December, which is where the 90-day strip and the low
    // point used to stop seeing anything.
    const [catWrapRef, catMore] = useMoreBelow();
    const [bvaWrapRef, bvaMore] = useMoreBelow();
    const lookAhead = forecastFlows || viewFlows || { [activeYear]: flow };
    const aheadEvents = useMemo(
      () => Object.keys(lookAhead).reduce((acc, y) => acc.concat(lookAhead[y] || []), []).sort((a, b) => a.date - b.date),
      [lookAhead]
    );
    const isMobile = useIsMobile();
    const [showCustomize, setShowCustomize] = useState(false);
    // Every other dismissible dialog in the app closes on Escape — the
    // confirm dialogs, the occurrence editor, the context menus, the receipt
    // lightbox. Customize was the exception, and it has nothing to lose by
    // closing: each toggle applies as you make it, so Done is a way out, not
    // a commit.
    useEffect(() => {
      if (!showCustomize) return;
      const h = (e) => {
        if (e.key === "Escape") setShowCustomize(false);
      };
      window.addEventListener("keydown", h);
      return () => window.removeEventListener("keydown", h);
    }, [showCustomize]);
    const [obDraft, setObDraft] = useState("");
    // "Can I afford it?" inside the 90-day card: an amount and a day, played
    // against the same projection the strip draws.
    const [affordOpen, setAffordOpen] = useState(false);
    const [affordAmt, setAffordAmt] = useState("");
    const [affordDate, setAffordDate] = useState(() => todayStr());
    useEffect(() => {
      if (dashHidden.charts || dashHidden.incomeRow) {
        setDashHidden((prev) => {
          const next = { ...prev };
          if (next.charts) {
            next.balanceChart = 1;
            next.surplusChart = 1;
            next.incExpChart = 1;
            next.topCatsChart = 1;
            delete next.charts;
          }
          if (next.incomeRow) {
            next.incomeSources = 1;
            next.bvaYear = 1;
            delete next.incomeRow;
          }
          return next;
        });
      }
    }, []);
    const DASH_CHART_H = 220;
    const [yoyMetric, setYoyMetric] = useState("surplus");
    // Which row of the Annual Comparison table has its "vs Prior Year" cell
    // open. Null is closed; otherwise the year that was clicked, explained
    // against the year on the row above it.
    const [yoyDetailYear, setYoyDetailYear] = useState(null);
    // Which expense categories in that modal have been expanded to the entries
    // underneath them. Cleared on every open and close: carrying a previous
    // year's open rows into a fresh comparison is a small, avoidable lie about
    // what you are looking at.
    const [yoyOpenRows, setYoyOpenRows] = useState({});
    // Whether the list is showing every mover or the biggest few with the rest
    // rolled up. Reset with the rows, for the same reason.
    const [yoyShowAll, setYoyShowAll] = useState(false);
    // Which category's breakdown is open, by name. The widget shows a total
    // and had no way to ask what it was made of — the answer was two screens
    // away, in Flow, behind a filter set by hand.
    const [catDetailName, setCatDetailName] = useState(null);
    const [catOpenRows, setCatOpenRows] = useState({});
    const openCatDetail = (cat) => { setCatOpenRows({}); setCatDetailName(cat); };
    const closeCatDetail = () => { setCatOpenRows({}); setCatDetailName(null); };
    // Escape closes it, as it does the year-over-year sheet. It is a reading
    // surface with nothing to commit, so leaving costs nothing.
    useEffect(() => {
      if (catDetailName === null) return;
      const h = (e) => { if (e.key === "Escape") closeCatDetail(); };
      window.addEventListener("keydown", h);
      return () => window.removeEventListener("keydown", h);
    }, [catDetailName]);
    const openYoyDetail = (year) => {
      setYoyOpenRows({});
      setYoyShowAll(false);
      setYoyDetailYear(year);
    };
    const closeYoyDetail = () => {
      setYoyOpenRows({});
      setYoyShowAll(false);
      setYoyDetailYear(null);
    };
    // Same bargain as Customize above: Escape closes it. It is a reading
    // surface with nothing to commit, so there is nothing to lose by leaving.
    useEffect(() => {
      if (yoyDetailYear === null) return;
      const h = (e) => {
        if (e.key === "Escape") closeYoyDetail();
      };
      window.addEventListener("keydown", h);
      return () => window.removeEventListener("keydown", h);
    }, [yoyDetailYear]);
    const [catView, setCatView] = useState("bar");
    const [balView, setBalView] = useState("area");
    const [surplusView, setSurplusView] = useState("bar");
    const [incExpView, setIncExpView] = useState("grouped");
    const [summaryView, setSummaryView] = useState("table");
    const [incView, setIncView] = useState("bar");
    // "All users" first: the household's whole picture is the default
    // everywhere else, and until the filter actually filtered (see userId in
    // expandEntries) it is what this view has always shown.
    const [sharedView, setSharedView] = useState(true);
    const effectiveFlow = useMemo(() => {
      if (sharedView || !sessionUser) return flow;
      // Member ids are strings. Anything else — the placeholder 1 older builds
      // stamped on entries added while signed out — is nobody's, so shown.
      return flow.filter((e) => typeof e.userId !== "string" || e.userId === sessionUser.id);
    }, [flow, sharedView, sessionUser]);
    // Declared here rather than beside its state above, because it reads
    // effectiveFlow and a const is in its temporal dead zone until the line
    // that declares it.
    const catDetail = useMemo(
      () => (catDetailName === null ? null : categoryDetail(effectiveFlow, catDetailName)),
      [effectiveFlow, catDetailName]
    );
    const [showReconcile, setShowReconcile] = useState(false);
    // Posts the difference between the projected balance and the real one as a
    // dated one-time transfer. See ReconcileModal for why a transfer and not
    // an income/expense entry.
    const recordReconcile = ({ actualCents, diff }) => {
      const today = todayStr();
      addEntry({
        desc: RECONCILE_DESC,
        type: "transfer",
        transferDirection: diff > 0 ? "in" : "out",
        amount: Math.abs(diff),
        category: reconcileCategory(categories),
        notes: `Reconciled to a bank balance of ${fmt(actualCents)} on ${today}.`,
        startDate: today,
        repeats: false,
        recurEvery: 1,
        recurUnit: "month",
        recurDays: [],
        recurEnd: "",
        monthlyAmounts: null
      });
      setShowReconcile(false);
      toast(`Adjustment of ${fmt(diff, true)} recorded — today's balance now matches your bank.`);
    };
    const summaries = useMemo(() => getMonthSummaries(effectiveFlow, openBal), [effectiveFlow, openBal]);
    const catTotals = useMemo(() => {
      const map: Record<string, number> = {};
      effectiveFlow.filter((e) => e.type === "expense").forEach((e) => {
        map[e.category] = (map[e.category] || 0) + e.amount;
      });
      return Object.entries(map).sort((a, b) => b[1] - a[1]).slice(0, 8);
    }, [effectiveFlow]);
    // Income groups by entry description, not category — most income shares one
    // "Income" category, which collapsed this widget into a single useless bar.
    const incTotals = useMemo(() => {
      const map: Record<string, number> = {};
      effectiveFlow.filter((e) => e.type === "income").forEach((e) => {
        const key = e.desc || e.category || "Income";
        map[key] = (map[key] || 0) + e.amount;
      });
      return Object.entries(map).sort((a, b) => b[1] - a[1]).slice(0, 8);
    }, [effectiveFlow]);
    const catPieData = useMemo(() => catTotals.map(([name, value]) => ({ name, value })), [catTotals]);
    const incPieData = useMemo(() => incTotals.map(([name, value]) => ({ name, value })), [incTotals]);
    const totalIncome = summaries.reduce((s, m) => s + m.income, 0);
    const totalExpense = summaries.reduce((s, m) => s + m.expense, 0);
    const totalTransfersIn = summaries.reduce((s, m) => s + m.transfersIn, 0);
    const totalTransfersOut = summaries.reduce((s, m) => s + m.transfersOut, 0);
    // Sum of the monthly surpluses, each of which is that month's balance
    // movement — so this telescopes to (year-end close − opening balance) and
    // matches the Closing Balance column it is printed under. It used to be
    // totalIncome − totalExpense, which leaves transfers out (they are not
    // income or expense — see getMonthSummaries) and so reported a year-end
    // net that missed every transfer: twelve $500 monthly transfers went
    // $6,000 unaccounted for between the Annual Total row and the balance
    // directly above it.
    const netSurplus = summaries.reduce((s, m) => s + m.surplus, 0);
    // Whether to spend a column on transfers. Zero for the vast majority of
    // households, and the tables stay exactly as they were for them.
    const hasTransfers = totalTransfersIn > 0 || totalTransfersOut > 0;
    // Both Monthly Summary renderings (heatmap and table) share this, so the
    // sticky last-column rule can key off the array length instead of a
    // hardcoded index that a new column would silently break.
    const summaryCols = hasTransfers
      ? ["Month", "Income", "Expenses", "Transfers", "Surplus / Shortfall", "Closing Balance"]
      : ["Month", "Income", "Expenses", "Surplus / Shortfall", "Closing Balance"];
    const netTransfers = totalTransfersIn - totalTransfersOut;
    const lowestBal = summaries.length ? Math.min(...summaries.map((m) => m.close)) : 0;
    const lowestMon = summaries.find((m) => m.close === lowestBal)?.month;
    // One-sentence summaries of what each chart shows, attached to the SVGs as
    // aria-labels. A chart is a picture: without a description it is either
    // silence or, worse, a screen reader spelling out every tick and data
    // label in turn. Each one names the shape and the extreme, then points at
    // the Monthly Summary table below, which carries the same figures cell by
    // cell for anyone who wants the detail.
    const SEE_TABLE = " The same figures are in the Monthly Summary table below.";
    const chartAlts = useMemo(() => {
      if (!summaries.length) return {};
      const span = `${summaries[0].month} to ${summaries[summaries.length - 1].month} ${activeYear}`;
      const short = summaries.filter((m) => m.surplus < 0).length;
      const worst = summaries.reduce((a, m) => m.surplus < a.surplus ? m : a, summaries[0]);
      const best = summaries.reduce((a, m) => m.surplus > a.surplus ? m : a, summaries[0]);
      const share = (rows, total) => rows.slice(0, 3).map(([n, v]) => `${n} ${fmt(v)}${total > 0 ? ` (${Math.round(v / total * 100)}%)` : ""}`).join(", ");
      return {
        balance: `Line chart of the closing balance for each month, ${span}. It opens at ${fmt(summaries[0].close)} and ends at ${fmt(summaries[summaries.length - 1].close)}, with its low of ${fmt(lowestBal)} in ${lowestMon}.` + SEE_TABLE,
        surplus: `Chart of surplus or shortfall for each month, ${span}. ${short} of ${summaries.length} months spend more than they take in. Best month ${best.month} at ${fmt(best.surplus, true)}, worst ${worst.month} at ${fmt(worst.surplus, true)}.` + SEE_TABLE,
        incExp: `Chart comparing income against expenses for each month, ${span}. Income totals ${fmt(totalIncome)} against ${fmt(totalExpense)} of expenses, a net of ${fmt(netSurplus, true)}.` + SEE_TABLE,
        cats: catTotals.length ? `Breakdown of ${fmt(totalExpense)} of expenses across ${catTotals.length} categories. Largest: ${share(catTotals, totalExpense)}. Switch the view to Bars to list every category with its amount.` : "",
        inc: incTotals.length ? `Breakdown of ${fmt(totalIncome)} of income across ${incTotals.length} sources. Largest: ${share(incTotals, totalIncome)}. Switch the view to Bars to list every source with its amount.` : ""
      };
    }, [summaries, activeYear, lowestBal, lowestMon, catTotals, incTotals, totalIncome, totalExpense, netSurplus]);
    const showYoY = yearConfigs.length >= 2;
    const yoyMetrics = [{ id: "income", label: "Income" }, { id: "expense", label: "Expenses" }, { id: "surplus", label: "Surplus" }, { id: "close", label: "Balance" }];
    const YCOLS = ["#2F5496", "#E85D4A", "#27AE73", "#F5A623"];
    const yoyData = MONTHS.map((m, mi) => {
      const row = { month: m };
      yearConfigs.forEach((yc, yi) => {
        const f = yearFlows[yc.year];
        if (!f) return;
        const sums = getMonthSummaries(f, yc.openingBalance);
        row[yc.year] = sums[mi][yoyMetric];
      });
      return row;
    });
    const annualRows = yearConfigs.map((yc, yi) => {
      const f = yearFlows[yc.year];
      if (!f) return null;
      const sums = getMonthSummaries(f, yc.openingBalance);
      const inc = sums.reduce((s, m) => s + m.income, 0), exp = sums.reduce((s, m) => s + m.expense, 0);
      return { year: yc.year, income: inc, expense: exp, surplus: inc - exp, close: sums[11].close, color: YCOLS[yi % YCOLS.length] };
    }).filter(Boolean);
    // What actually moved behind a "vs Prior Year" cell, item by item.
    //
    // That cell is the movement in net surplus, and net surplus in this table
    // is income minus expenses (see annualRows just above) — a transfer is
    // neither, so it never reaches the figure and none appear here. The rows
    // below are built from those same two activity totals, which is what lets
    // the modal make the claim it makes: the drivers sum to the cell exactly,
    // with nothing swept into an "other" bucket and nothing rounded away. A
    // breakdown that does not reconcile to the number it is explaining is
    // worse than no breakdown — it sends the reader off hunting for money
    // that was never missing.
    //
    // Expenses group by category and income by description, matching the Top
    // Categories and Income Sources widgets further up the page, and for the
    // same reason those two disagree: nearly every income entry shares the one
    // "Income" category, so grouping income that way collapses the whole side
    // of the comparison into a single row that explains nothing.
    //
    // Not memoised. It reads annualRows, which is rebuilt on every render, so
    // a useMemo over it would either recompute anyway or go stale — and this
    // only runs while the modal is open, which is a deliberate act.
    const buildYoyDetail = (year) => {
      const i = annualRows.findIndex((r) => r.year === year);
      // The first year has nothing before it to compare against, so its cell
      // is an em dash and never opens this.
      if (i < 1) return null;
      const cur = annualRows[i], prev = annualRows[i - 1];
      // Two levels, because "Personal cost you $1,800 less" is the answer to
      // half a question — the other half is which entry in it. Expenses carry
      // their descriptions down one level; income is already grouped by
      // description, so a second level under it would just repeat the row.
      const tally = (flow) => {
        const inc = {}, exp = {};
        (flow || []).forEach((ev) => {
          if (ev.type === "income") {
            const k = ev.desc || ev.category || "Income";
            inc[k] = (inc[k] || 0) + ev.amount;
          } else if (ev.type === "expense") {
            const k = ev.category || "Uncategorised";
            const d = ev.desc || k;
            const g = exp[k] || (exp[k] = { total: 0, byDesc: {} });
            g.total += ev.amount;
            g.byDesc[d] = (g.byDesc[d] || 0) + ev.amount;
          }
        });
        return { inc, exp };
      };
      const c = tally(yearFlows[cur.year]), p = tally(yearFlows[prev.year]);
      // A line that did not move is not a driver. It contributes zero to the
      // total either way, so dropping it costs the reconciliation nothing and
      // saves a reader scrolling past twenty unchanged rows to reach the three
      // that matter.
      //
      // Spending less helps the surplus; earning less hurts it. So an expense
      // contributes the opposite sign to the one it moved in, and `effect` —
      // not `change` — is what the table sorts, colours and totals by. A
      // category that fell $900 reads as a $900 improvement everywhere it
      // appears, which is the question the reader came here with.
      const movers = (kind, now, then) => {
        const out = [];
        const names = new Set([...Object.keys(now), ...Object.keys(then)]);
        names.forEach((name) => {
          const was = roundMoney(then[name] || 0), is = roundMoney(now[name] || 0);
          const change = roundMoney(is - was);
          if (change === 0) return;
          out.push({ kind, name, prev: was, cur: is, change, effect: kind === "income" ? change : -change });
        });
        return out.sort((a, b) => Math.abs(b.effect) - Math.abs(a.effect) || a.name.localeCompare(b.name));
      };
      const rows = movers("income", c.inc, p.inc);
      const catNames = new Set([...Object.keys(c.exp), ...Object.keys(p.exp)]);
      catNames.forEach((name) => {
        const now = c.exp[name] || { total: 0, byDesc: {} }, then = p.exp[name] || { total: 0, byDesc: {} };
        const change = roundMoney(now.total - then.total);
        if (change === 0) return;
        const kids = movers("expense", now.byDesc, then.byDesc);
        rows.push({
          kind: "expense",
          name,
          prev: roundMoney(then.total),
          cur: roundMoney(now.total),
          change,
          effect: -change,
          // One child that says the same thing as its parent is a disclosure
          // triangle that opens onto a copy of the row above it. Only offer
          // the level where there is something new behind it.
          children: kids.length > 1 ? kids : []
        });
      });
      rows.sort((a, b) => Math.abs(b.effect) - Math.abs(a.effect) || a.name.localeCompare(b.name));
      // A busy year moves twenty-five categories, and twenty-five rows is
      // sixteen hundred pixels of scrolling on a phone before the way out.
      // The eight biggest answer the question; the rest go into one row that
      // carries their total, so the list still sums to the cell exactly — the
      // whole property this sheet is built on. Everything is one tap away,
      // and nothing is ever dropped.
      const TOP_N = 8;
      const shown = rows.slice(0, TOP_N);
      const rest = rows.slice(TOP_N);
      const restEffect = rest.reduce((a, r) => a + r.effect, 0);
      const rolled = rest.length ? [...shown, {
        kind: "other",
        name: `All other movements`,
        restCount: rest.length,
        prev: rest.reduce((a, r) => a + r.prev, 0),
        cur: rest.reduce((a, r) => a + r.cur, 0),
        change: rest.reduce((a, r) => a + r.change, 0),
        effect: roundMoney(restEffect),
        children: []
      }] : shown;
      return {
        cur,
        prev,
        rows,
        rolled,
        restCount: rest.length,
        // Scaled to the largest single mover either way, so collapsing and
        // expanding does not resize every bar under the reader.
        peak: rows.length ? Math.abs(rows[0].effect) : 0,
        incomeEffect: roundMoney(cur.income - prev.income),
        // Signed the way it lands on the surplus, like every row: expenses up
        // is a negative number here even though the spending went up.
        expenseEffect: roundMoney(prev.expense - cur.expense),
        delta: roundMoney(cur.surplus - prev.surplus),
        // A household with transfers has balance movement this figure does not
        // count. Saying so in one line is cheaper than letting them go looking
        // for it in a table that will never show it.
        hasTransfers: [cur.year, prev.year].some((y) => (yearFlows[y] || []).some((ev) => ev.type === "transfer"))
      };
    };
    const yoyDetail = yoyDetailYear === null ? null : buildYoyDetail(yoyDetailYear);
    const glance = useMemo(() => {
      try {
        const now = new Date();
        const isCurrentYear = now.getFullYear() === activeYear;
        const todayM = isCurrentYear ? now.getMonth() : 0, todayD = isCurrentYear ? now.getDate() : 1;
        const balanceNow = getCurrentBalance(flow, openBal, activeYear);
        const from = new Date(activeYear, todayM, todayD);
        let low = null;
        const end = new Date(from);
        end.setDate(end.getDate() + 60);
        // Across the year boundary: a low point on 3 January is still 17 days
        // away on 17 December.
        aheadEvents.forEach((ev) => {
          const d = new Date(ev.date.getFullYear(), ev.date.getMonth(), ev.date.getDate());
          if (d < from || d > end) return;
          if (low === null || ev.balance < low.balance) low = { balance: ev.balance, month: ev.month, day: ev.day, date: d };
        });
        // A "low point" above today's balance isn't one: the balance only
        // rises from here. The tile says so rather than showing a figure
        // higher than the one beside it under a heading that says low.
        if (low && low.balance >= balanceNow) low = null;
        const daysToLow = low ? Math.max(0, Math.round((low.date - (new Date(activeYear, todayM, todayD)).getTime()) / 864e5)) : null;
        const due = flow.filter((ev) => ev.type === "expense" && ev.month === todayM && ev.day >= todayD && !completed[ev.id]).reduce((s, ev) => s + ev.amount, 0);
        const dueCount = flow.filter((ev) => ev.type === "expense" && ev.month === todayM && ev.day >= todayD && !completed[ev.id]).length;
        // Safe to spend until payday (review §4.1): the most that could go
        // out today without the balance dipping under the alert threshold
        // before the next income lands. It is the lowest projected balance
        // between now and the day before payday, less the threshold — so a
        // big bill on the 28th counts even though it is not due yet, and the
        // threshold stays as the cushion it already is everywhere else.
        // With no income in the next 60 days, the 60 days are the window.
        const safeEnd = new Date(from);
        safeEnd.setDate(safeEnd.getDate() + 60);
        const payday = aheadEvents.find((ev) => {
          const d = new Date(ev.date.getFullYear(), ev.date.getMonth(), ev.date.getDate());
          return ev.type === "income" && d > from && d <= safeEnd && !completed[ev.id];
        }) || null;
        const until = payday ? new Date(payday.date.getFullYear(), payday.date.getMonth(), payday.date.getDate()) : safeEnd;
        let lowBefore = balanceNow;
        aheadEvents.forEach((ev) => {
          const d = new Date(ev.date.getFullYear(), ev.date.getMonth(), ev.date.getDate());
          if (d >= from && d < until && ev.balance < lowBefore) lowBefore = ev.balance;
        });
        const safe = { amount: roundMoney(lowBefore - alertThreshold), payday: payday ? until : null, paydayDesc: payday ? payday.desc : null };
        // What this month nets on the plan, for the line under the balance.
        const monthNet = isCurrentYear && summaries[todayM] ? summaries[todayM].surplus : null;
        return { balanceNow, low, daysToLow, due: roundMoney(due), dueCount, month: MONTHS[todayM], safe, monthNet };
      } catch (err) {
        console.error("dashboard glance computation failed, hiding Balance/Due/Low-point tiles", err);
        return null;
      }
    }, [flow, openBal, activeYear, completed, aheadEvents, alertThreshold, summaries]);
    // Eases to a new balance (mark paid, undo) instead of jumping to it.
    const balanceShown = useTweenedNumber(glance ? glance.balanceNow : NaN);
    // ── The runway ──────────────────────────────────────────────────────
    // The tiles answer "where am I now" and "how bad does it get"; between
    // them sat the question neither could show — *when*. A low point 40 days
    // out reads the same as one tomorrow, and a single dip reads the same as
    // three lean weeks. This is the projection drawn as one continuous strip,
    // a day per segment, tinted by the same railTone rule the ledger uses, so
    // "am I all right?" is answered by shape before any figure is read.
    const runway = useMemo(() => {
      try {
        const now = new Date();
        const isCurrentYear = now.getFullYear() === activeYear;
        const todayM = isCurrentYear ? now.getMonth() : 0, todayD = isCurrentYear ? now.getDate() : 1;
        const start = new Date(activeYear, todayM, todayD);
        // The last event on a day sets that day's closing balance; a quiet day
        // carries the one before it, which is what makes the strip continuous
        // rather than a scatter of the days something happened.
        const closeByOffset = new Map();
        let projectedFrom = null;
        aheadEvents.forEach((ev) => {
          const off = Math.round(((new Date(ev.date.getFullYear(), ev.date.getMonth(), ev.date.getDate())).getTime() - start.getTime()) / 864e5);
          if (off >= 0 && off <= RUNWAY_DAYS) closeByOffset.set(off, ev.balance);
        });
        // Where the horizon runs into a year the household hasn't added, the
        // days from its 1 January on are a projection, and the note says so.
        projectedYears.forEach((y) => {
          const off = Math.round(((new Date(y, 0, 1)).getTime() - start.getTime()) / 864e5);
          if (off >= 0 && off <= RUNWAY_DAYS && (projectedFrom === null || off < projectedFrom)) projectedFrom = off;
        });
        let bal = getCurrentBalance(flow, openBal, activeYear);
        const days: { balance: number; date: Date; height?: number }[] = [];
        for (let i = 0; i <= RUNWAY_DAYS; i++) {
          if (closeByOffset.has(i)) bal = closeByOffset.get(i);
          days.push({ balance: bal, date: new Date(start.getTime() + i * 864e5) });
        }
        const under = days.filter((d) => d.balance < alertThreshold).length;
        const negative = days.filter((d) => d.balance < 0).length;
        const low = days.reduce((lo, d) => d.balance < lo.balance ? d : lo, days[0]);
        // Colour alone answers "is anything wrong", and on a household where
        // nothing is, every segment came out the same 30% primary — a flat
        // slab that reads as a component that has not loaded yet. The comment
        // above promises shape before figures, so give the segments a height:
        // each day's balance against the range the horizon actually covers,
        // which makes the strip a filled balance line in the same tones. The
        // floor keeps a flat run visible as a line rather than nothing, and a
        // household whose balance never moves gets a full bar instead of NaN.
        // The range is the horizon's own low to high, not $0 up: a balance
        // moving between $40k and $56k drawn from zero is a flat block again.
        // Colour still carries the severity, so nothing is lost by not
        // showing the distance to zero.
        const hi = days.reduce((m, d) => Math.max(m, d.balance), -Infinity);
        const lo = low.balance;
        const span = hi - lo;
        const heightOf = (b: number) => span > 0 ? Math.round((12 + 88 * ((b - lo) / span)) * 10) / 10 : 100;
        days.forEach((d) => {
          d.height = heightOf(d.balance);
        });
        // Reference points, so the shape can be read against something: where
        // the low point is, and the alert threshold when it falls inside the
        // range drawn (outside it, the note under the strip says which side).
        const lowIndex = days.indexOf(low);
        const threshHeight = span > 0 && alertThreshold > lo && alertThreshold < hi ? heightOf(alertThreshold) : null;
        return { days, under, negative, low, lowIndex, threshHeight, start, end: days[days.length - 1].date, projectedYear: projectedFrom === null ? null : days[projectedFrom].date.getFullYear() };
      } catch (err) {
        console.error("dashboard runway computation failed, hiding the strip", err);
        return null;
      }
    }, [flow, openBal, activeYear, alertThreshold, aheadEvents, projectedYears]);
    // Order is the reading order of Today: what is happening to my money,
    // what do I owe, what changed, then the analysis. Customize reorders it
    // and hides what you do not want — hiding is the only thing that takes a
    // panel off the page, and it is the reader's choice rather than a rule.
    // Two pages share these panels (review §2.2). Today answers "am I OK
    // until payday?" — the balance, what is safe to spend, what is coming —
    // and Reports holds the analysis that used to make Today 2,900px tall in
    // December. Customize on each page orders and hides that page's panels.
    const DASH_WIDGET_DEFS = [
      { id: "balanceToday", label: "Balance today", size: "full", page: "today" },
      { id: "safeToSpend", label: "Safe to spend", size: "third", page: "today" },
      { id: "nextLow", label: "Next low point", size: "third", page: "today" },
      { id: "dueMonth", label: "Due rest of month", size: "third", page: "today" },
      { id: "runway", label: "Runway \u2014 next 90 days", size: "full", page: "today" },
      { id: "upcoming", label: "Upcoming \u2014 next 7", size: "full", page: "today" },
      { id: "drift", label: "Bills that have drifted", size: "full", page: "today" },
      { id: "endingSoon", label: "Ending-soon chips", size: "full", page: "today" },
      { id: "monthlyBrief", label: "What changed this month (AI)", size: "full", page: "today" },
      { id: "netWorth", label: "Net worth", size: "third", page: "today" },
      { id: "kpis", label: "KPI tiles", size: "full", page: "reports" },
      { id: "balanceChart", label: "Balance chart", size: "half", page: "reports" },
      { id: "surplusChart", label: "Monthly surplus chart", size: "half", page: "reports" },
      { id: "incExpChart", label: "Income vs Expenses chart", size: "wide", page: "reports" },
      { id: "topCatsChart", label: "Top expense categories", size: "narrow", page: "reports" },
      { id: "incomeSources", label: "Income sources", size: "half", page: "reports" },
      { id: "bvaYear", label: "Envelopes (year)", size: "half", page: "reports" },
      { id: "subscriptions", label: "Subscriptions", size: "full", page: "reports" },
      { id: "debtSnap", label: "Debt snapshot", size: "full", page: "reports" },
      { id: "summary", label: "Monthly summary table", size: "full", page: "reports" },
      { id: "yoy", label: "Year-over-Year comparison", size: "full", page: "reports" }
    ];
    const PAGE_IDS = DASH_WIDGET_DEFS.filter((w) => w.page === view).map((w) => w.id);
    const DASH_ORDER_DEFAULT = DASH_WIDGET_DEFS.map((w) => w.id);
    const dashOrderEff = useMemo(() => {
      const stored = Array.isArray(dashOrder) ? dashOrder.filter((id) => DASH_ORDER_DEFAULT.includes(id)) : [];
      const merged = [...stored];
      DASH_ORDER_DEFAULT.forEach((id, defIdx) => {
        if (!merged.includes(id)) merged.splice(Math.min(defIdx, merged.length), 0, id);
      });
      return merged;
    }, [dashOrder]);
    const pageOrder = dashOrderEff.filter((id) => PAGE_IDS.includes(id));
    // Colour is reserved for state. A balance that is simply fine is ordinary
    // text — it only takes a colour when it has something to say (amber under
    // the alert threshold, red overdrawn). Eleven of the fourteen balance
    // readouts already did this; the three that painted a healthy balance
    // green made the genuinely alarming ones harder to pick out.
    // What each recurring bill actually costs, against what its entry still
    // says. The evidence is the actuals already recorded on occurrences — see
    // src/lib/drift.js for when this is allowed to speak, which is the whole
    // design problem: a variable bill that swings either side of its planned
    // figure has not drifted, and saying so would make the panel noise.
    const driftFindings = useMemo(
      () => findAmountDrift(entries, overridesByYr, { asOf: todayStr() }),
      [entries, overridesByYr]
    );
    // The subscriptions audit (review §4.3): small repeating charges, what
    // each costs over the coming year, and the ones whose price went up.
    // src/lib/subscriptions.ts decides what counts.
    const subAudit = useMemo(
      () => auditSubscriptions(entries, overridesByYr, { asOf: todayStr() }),
      [entries, overridesByYr]
    );
    const [subsAll, setSubsAll] = useState(false);
    return {
      view,
      apiKey,
      isOffline,
      flow,
      openBal,
      yearFlows,
      viewFlows,
      yearConfigs,
      alertThreshold,
      activeYear,
      budgetTargets,
      categories,
      categoryColors,
      users,
      sessionUser,
      entries,
      toggleComplete,
      setYearConfigs,
      addEntry,
      setTab,
      overridesByYr,
      applyDriftFix,
      setEntries,
      completed,
      dashHidden,
      setDashHidden,
      dashOrder,
      setDashOrder,
      debtData,
      assets,
      forecastFlows,
      projectedYears,
      onAddNextYear,
      onOpenEntry,
      catWrapRef,
      catMore,
      bvaWrapRef,
      bvaMore,
      lookAhead,
      aheadEvents,
      isMobile,
      showCustomize,
      setShowCustomize,
      obDraft,
      setObDraft,
      affordOpen,
      setAffordOpen,
      affordAmt,
      setAffordAmt,
      affordDate,
      setAffordDate,
      DASH_CHART_H,
      yoyMetric,
      setYoyMetric,
      yoyDetailYear,
      setYoyDetailYear,
      yoyOpenRows,
      setYoyOpenRows,
      yoyShowAll,
      setYoyShowAll,
      catDetailName,
      setCatDetailName,
      catOpenRows,
      setCatOpenRows,
      openCatDetail,
      closeCatDetail,
      openYoyDetail,
      closeYoyDetail,
      catView,
      setCatView,
      balView,
      setBalView,
      surplusView,
      setSurplusView,
      incExpView,
      setIncExpView,
      summaryView,
      setSummaryView,
      incView,
      setIncView,
      sharedView,
      setSharedView,
      effectiveFlow,
      catDetail,
      showReconcile,
      setShowReconcile,
      recordReconcile,
      summaries,
      catTotals,
      incTotals,
      catPieData,
      incPieData,
      totalIncome,
      totalExpense,
      totalTransfersIn,
      totalTransfersOut,
      netSurplus,
      hasTransfers,
      summaryCols,
      netTransfers,
      lowestBal,
      lowestMon,
      SEE_TABLE,
      chartAlts,
      showYoY,
      yoyMetrics,
      YCOLS,
      yoyData,
      annualRows,
      buildYoyDetail,
      yoyDetail,
      glance,
      balanceShown,
      runway,
      DASH_WIDGET_DEFS,
      PAGE_IDS,
      DASH_ORDER_DEFAULT,
      dashOrderEff,
      pageOrder,
      driftFindings,
      subAudit,
      subsAll,
      setSubsAll
    };
  }
  export type DashModel = ReturnType<typeof useDashboardModel>;
