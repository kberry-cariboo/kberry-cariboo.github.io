// The panels on Reports. Each draws from the dashboard model.
import { centsToDollars } from "../lib/migrate.js";
import { downloadCSV, fmt, fmtAxisK, fmtDate, printView, roundMoney } from "../lib/format.js";
import { ExportBar } from "./export-bar.js";
import { Area, AreaChart, Bar, BarChart, CAT_PALETTE, CartesianGrid, Cell, Legend, Line, LineChart, MONTHS, Pie, PieChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "../lib/app-data.js";
import { Card, CatChip, ChartTip, ChartToggle, PillToggle, SectionTitle, Sparkline, getCatColor } from "./primitives.js";
import { Icon } from "./icon.js";
import { DASH_AXIS_TICK_X, DASH_AXIS_TICK_Y, projectPayoffBalances } from "./plan-dashboard-shared.js";
import type { FlowRow } from "../types.js";
import type { DashModel } from "./dashboard-model.js";
  export function renderSubscriptions(m: DashModel) {
    const { activeYear, onOpenEntry, subAudit, subsAll, setSubsAll } = m;
    return <Card className="subs-card">
        <SectionTitle
          help="Repeating charges that look like subscriptions or memberships: anything with a name like Netflix, gym or software, and any other repeating expense of $100 or less charged monthly or less often. The yearly figure is what the next twelve months will cost at today's price. A price rise is spotted two ways: you edited the amount upward from a month on, or the payments you've recorded keep coming in above what the entry says."
        >
          Subscriptions
        </SectionTitle>
        {subAudit.items.length === 0 ? <p className="hint subs-empty">
          No subscriptions found. Repeating expenses of $100 or less, or with a name like a streaming service, gym or software, show up here with what they cost a year.
        </p> : <>
          <div className="subs-summary">
            <div className="subs-total">
              <span className="subs-total-figure">{fmt(subAudit.totalAnnual)}</span>
              <span className="hint">{" a year \u00b7 about "}{fmt(subAudit.monthlyAverage)}{" a month \u00b7 "}{subAudit.items.length}{subAudit.items.length === 1 ? " subscription" : " subscriptions"}</span>
            </div>
            {subAudit.rises.length > 0 && <span className="subs-rise-pill">
              {"\u2191 "}{subAudit.rises.length}{subAudit.rises.length === 1 ? " price went up" : " prices went up"}
            </span>}
          </div>
          <div className="subs-list" role="list">
            {(subsAll ? subAudit.items : subAudit.items.slice(0, 8)).map((it) => <div key={it.entryId} className="subs-row" role="listitem">
              <div className="subs-row-main">
                <div className="subs-desc">{it.desc}</div>
                <div className="hint">
                  {it.cadence}{" \u00b7 "}{fmt(it.amount)}
                  {it.nextDate && <>{" \u00b7 next "}{fmtDate(it.nextDate, activeYear)}</>}
                </div>
                {it.rise && <div className="subs-rise">
                  {"\u2191 "}{it.rise.kind === "edit" ? "Up from " : "Paying "}
                  {it.rise.kind === "edit" ? fmt(it.rise.from) : fmt(it.rise.to)}
                  {it.rise.kind === "edit"
                    ? <>{" to "}{fmt(it.rise.to)}{it.rise.since ? <>{" on "}{fmtDate(it.rise.since, activeYear)}</> : null}</>
                    : <>{", entry says "}{fmt(it.rise.from)}</>}
                  {" (+"}{Math.round(it.rise.pct * 100)}{"%)"}
                </div>}
              </div>
              <div className="subs-row-figure">
                <div className="subs-annual">{fmt(it.annual)}</div>
                <div className="hint">a year</div>
              </div>
              {onOpenEntry && <button
                className="cf-btn cf-btn--secondary cf-btn--compact"
                onClick={() => onOpenEntry(it.desc, it.entryId)}
                aria-label={`Edit ${it.desc}`}
              >
                Edit
              </button>}
            </div>)}
          </div>
          {subAudit.items.length > 8 && <button className="cf-btn cf-btn--secondary cf-btn--compact subs-more" onClick={() => setSubsAll((v) => !v)}>
            {subsAll ? "Show fewer" : `Show all ${subAudit.items.length}`}
          </button>}
        </>}
      </Card>;
  }
  export function renderKpis(m: DashModel) {
    const { alertThreshold, summaries, totalIncome, totalExpense, netSurplus, lowestBal, lowestMon } = m;
    return <>
        <div className="kpi-grid-4">
          <Card className="kpi-tile">
            <div className="lbl mb-6">Annual Income</div>
            <div className="kpi-spark-row">
              <div className="kpi-spark-value c-greenDk">{fmt(totalIncome)}</div>
              <Sparkline data={summaries.map((m) => m.income)} height={28} width={64} />
            </div>
          </Card>
          <Card className="kpi-tile">
            <div className="lbl mb-6">Annual Expenses</div>
            <div className="kpi-spark-row">
              <div className="kpi-spark-value c-text">{fmt(totalExpense)}</div>
              <Sparkline data={summaries.map((m) => m.expense)} height={28} width={64} />
            </div>
          </Card>
          <Card className="kpi-tile">
            <div className="lbl mb-6">Net Surplus/Deficit</div>
            <div className="kpi-spark-row">
              <div
                className="kpi-spark-value"
                style={{ color: netSurplus >= 0 ? "var(--greenDk)" : "var(--red)" }}
              >
                {fmt(netSurplus, true)}
              </div>
              <Sparkline data={summaries.map((m) => m.surplus)} height={28} width={64} />
            </div>
            {netSurplus < 0 && <div className="kpi-warn-note">⚠ Spending exceeds income</div>}
          </Card>
          <Card className="kpi-tile">
            <div className="lbl mb-6">Lowest Balance</div>
            <div className="kpi-spark-row">
              <div
                className="kpi-spark-value"
                style={{ color: lowestBal < 0 ? "var(--red)" : lowestBal < alertThreshold ? "var(--amberInk)" : "var(--text)" }}
              >
                {fmt(lowestBal)}
              </div>
              <Sparkline data={summaries.map((m) => m.close)} height={28} width={64} />
            </div>
            <div className="kpi-sub-note">{"In "}{lowestMon}</div>
          </Card>
        </div>
      </>;
  }
  export function renderBalanceChart(m: DashModel) {
    const { alertThreshold, DASH_CHART_H, balView, setBalView, summaries, chartAlts } = m;
    return <>
        <Card>
          <SectionTitle
            action={<ChartToggle
              value={balView}
              onChange={setBalView}
              label="Running Balance"
              options={[{ id: "area", icon: <Icon name="chart-area" size={15} />, label: "Area" }, { id: "line", icon: <Icon
                name="chart-line"
                size={15}
              />, label: "Line" }, { id: "bar", icon: <Icon
                name="chart-bar"
                size={15}
              />, label: "Bar" }]}
            />}
          >
            Running Balance
          </SectionTitle>
          <div className="pb-28">
            <ResponsiveContainer width="100%" height={DASH_CHART_H}>
              {balView === "bar" ? <BarChart
                data={summaries}
                ariaLabel={chartAlts.balance}
                margin={{ top: 4, right: 4, bottom: 0, left: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                <XAxis dataKey="month" tick={DASH_AXIS_TICK_X} tickMargin={4} />
                <YAxis tickFormatter={fmtAxisK} tick={DASH_AXIS_TICK_Y} tickMargin={6} width={44} />
                <Tooltip content={ChartTip} />
                <ReferenceLine y={0} stroke="var(--red)" strokeDasharray="4 4" />
                <Bar dataKey="close" name="Balance" radius={[4, 4, 0, 0]}>
                  {summaries.map((m, i) => <Cell
                    key={i}
                    fill={m.close < 0 ? "var(--red)" : m.close < alertThreshold ? "var(--amberInk)" : "var(--primary)"}
                  />)}
                </Bar>
              </BarChart> : balView === "line" ? <LineChart
                data={summaries}
                ariaLabel={chartAlts.balance}
                margin={{ top: 4, right: 4, bottom: 0, left: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                <XAxis dataKey="month" tick={DASH_AXIS_TICK_X} tickMargin={4} />
                <YAxis tickFormatter={fmtAxisK} tick={DASH_AXIS_TICK_Y} tickMargin={6} width={44} fit />
                <Tooltip content={ChartTip} />
                <ReferenceLine y={0} stroke="var(--red)" strokeDasharray="4 4" />
                <Line
                  type="monotone"
                  dataKey="close"
                  name="Balance"
                  stroke="var(--primary)"
                  strokeWidth={2.5}
                  dot={{ r: 4, fill: "var(--primary)" }}
                  activeDot={{ r: 6 }}
                />
              </LineChart> : <AreaChart
                data={summaries}
                ariaLabel={chartAlts.balance}
                margin={{ top: 4, right: 4, bottom: 0, left: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                <XAxis dataKey="month" tick={DASH_AXIS_TICK_X} tickMargin={4} />
                <YAxis tickFormatter={fmtAxisK} tick={DASH_AXIS_TICK_Y} tickMargin={6} width={44} fit />
                <Tooltip content={ChartTip} />
                <ReferenceLine y={0} stroke="var(--red)" strokeDasharray="4 4" />
                <Area
                  type="monotone"
                  dataKey="close"
                  name="Balance"
                  stroke="var(--primary)"
                  strokeWidth={2.5}
                  fill="var(--primary)"
                  gradient
                  dot={{ r: 4, fill: "var(--primary)" }}
                />
              </AreaChart>}
            </ResponsiveContainer>
          </div>
        </Card>
      </>;
  }
  export function renderSurplusChart(m: DashModel) {
    const { DASH_CHART_H, surplusView, setSurplusView, summaries, chartAlts } = m;
    return <>
        <Card>
          <SectionTitle
            action={<ChartToggle
              value={surplusView}
              onChange={setSurplusView}
              label="Surplus / Shortfall"
              options={[{ id: "bar", icon: <Icon name="chart-bar" size={15} />, label: "Bar" }, { id: "line", icon: <Icon
                name="chart-line"
                size={15}
              />, label: "Line" }]}
            />}
          >
            Surplus / Shortfall
          </SectionTitle>
          <div className="pb-28">
            <ResponsiveContainer width="100%" height={DASH_CHART_H}>
              {surplusView === "line" ? <LineChart
                data={summaries}
                ariaLabel={chartAlts.surplus}
                margin={{ top: 4, right: 4, bottom: 0, left: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                <XAxis dataKey="month" tick={DASH_AXIS_TICK_X} tickMargin={4} />
                <YAxis tickFormatter={fmtAxisK} tick={DASH_AXIS_TICK_Y} tickMargin={6} width={44} />
                <Tooltip content={ChartTip} />
                <ReferenceLine y={0} stroke="var(--textLt)" strokeDasharray="4 4" />
                <Line
                  type="monotone"
                  dataKey="surplus"
                  name="Surplus"
                  stroke="var(--greenDk)"
                  strokeWidth={2.5}
                  dot={({ cx, cy, payload }) => <circle
                    key={cx}
                    cx={cx}
                    cy={cy}
                    r={4}
                    fill={payload.surplus >= 0 ? "var(--greenDk)" : "var(--red)"}
                    stroke="none"
                  />}
                  activeDot={{ r: 6 }}
                />
              </LineChart> : <BarChart
        data={summaries}
        ariaLabel={chartAlts.surplus}
        margin={{ top: 4, right: 4, bottom: 0, left: 4 }}
      >
        <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
        <XAxis dataKey="month" tick={DASH_AXIS_TICK_X} tickMargin={4} />
        <YAxis tickFormatter={fmtAxisK} tick={DASH_AXIS_TICK_Y} tickMargin={6} width={44} />
        <Tooltip content={ChartTip} />
        <ReferenceLine y={0} stroke="var(--textLt)" />
        <Bar dataKey="surplus" name="Surplus" radius={[4, 4, 0, 0]}>
          {summaries.map((m, i) => <Cell key={i} fill={m.surplus >= 0 ? "var(--greenDk)" : "var(--red)"} />)}
        </Bar>
      </BarChart>}
            </ResponsiveContainer>
          </div>
        </Card>
      </>;
  }
  export function renderIncExpChart(m: DashModel) {
    const { DASH_CHART_H, incExpView, setIncExpView, summaries, chartAlts } = m;
    return <>
        <Card>
          <SectionTitle
            action={<ChartToggle
              value={incExpView}
              onChange={setIncExpView}
              label="Income vs Expenses"
              options={[{ id: "grouped", icon: <Icon name="chart-grouped" size={15} />, label: "Grouped" }, { id: "stacked", icon: <Icon
                name="chart-stacked"
                size={15}
              />, label: "Stacked" }, { id: "line", icon: <Icon
                name="chart-line"
                size={15}
              />, label: "Line" }]}
            />}
          >
            Income vs Expenses
          </SectionTitle>
          <div className="pb-28">
            <ResponsiveContainer width="100%" height={DASH_CHART_H}>
              {incExpView === "line" ? <LineChart
                data={summaries}
                ariaLabel={chartAlts.incExp}
                margin={{ top: 4, right: 4, bottom: 34, left: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                <XAxis dataKey="month" tick={DASH_AXIS_TICK_X} tickMargin={4} />
                <YAxis tickFormatter={fmtAxisK} tick={DASH_AXIS_TICK_Y} tickMargin={6} width={44} />
                <Tooltip content={ChartTip} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Line
                  type="monotone"
                  dataKey="income"
                  name="Income"
                  stroke="var(--greenDk)"
                  strokeWidth={2.5}
                  dot={{ r: 3 }}
                  activeDot={{ r: 5 }}
                  endLabel={true}
                />
                <Line
                  type="monotone"
                  dataKey="expense"
                  name="Expenses"
                  stroke="var(--red)"
                  strokeWidth={2.5}
                  dot={{ r: 3 }}
                  activeDot={{ r: 5 }}
                  strokeDasharray="6 4"
                  endLabel={true}
                />
              </LineChart> : <BarChart
                data={summaries}
                ariaLabel={chartAlts.incExp}
                margin={{ top: 4, right: 4, bottom: 34, left: 4 }}
                barCategoryGap={incExpView === "stacked" ? "20%" : "10%"}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                <XAxis dataKey="month" tick={DASH_AXIS_TICK_X} tickMargin={4} />
                <YAxis tickFormatter={fmtAxisK} tick={DASH_AXIS_TICK_Y} tickMargin={6} width={44} />
                <Tooltip content={ChartTip} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar
                  dataKey="income"
                  name="Income"
                  fill="var(--greenDk)"
                  radius={incExpView === "stacked" ? [0, 0, 0, 0] : [3, 3, 0, 0]}
                  stackId={incExpView === "stacked" ? "a" : void 0}
                />
                <Bar
                  dataKey="expense"
                  name="Expenses"
                  fill="var(--red)"
                  radius={[3, 3, 0, 0]}
                  stackId={incExpView === "stacked" ? "a" : void 0}
                />
              </BarChart>}
            </ResponsiveContainer>
          </div>
        </Card>
      </>;
  }
  export function renderTopCatsChart(m: DashModel) {
    const { categories, categoryColors, catWrapRef, catMore, DASH_CHART_H, openCatDetail, catView, setCatView, catTotals, catPieData, totalExpense, chartAlts } = m;
    return <>
        <Card>
          <SectionTitle
            action={<ChartToggle
              options={[{ id: "bar", icon: <Icon name="chart-bar" size={15} />, label: "Bars" }, { id: "pie", icon: <Icon
                name="chart-pie"
                size={15}
              />, label: "Pie" }]}
              value={catView}
              onChange={setCatView}
              label="Top Expense Categories"
            />}
          >
            Top Expense Categories
          </SectionTitle>
          {catView === "bar" && <div
            ref={catWrapRef}
            className={"dash-cat-bar-wrap" + (catMore ? " scroll-more" : "")}
            tabIndex={0}
            role="group"
            aria-label="Top expense categories, scrollable"
          >
            {catTotals.map(([cat, total], i) => {
        const pct = total / totalExpense * 100;
        return <button
          key={cat}
          type="button"
          className="dash-cat-open"
          onClick={() => openCatDetail(cat)}
          // The row reads as a label and an amount; neither says what
          // pressing it does, and a screen reader gets only those two.
          aria-label={`${cat}, ${fmt(total)} \u2014 show the expenses behind it`}
        >
          <div className="label-amt-row">
            <span className="tx">{cat}</span>
            <span className="cf-text-mono-13 amt-mid-600">{fmt(total)}</span>
          </div>
          <div className="progress-track">
            <div
              className="progress-fill"
              style={{
          width: `${pct}%`,
          background: getCatColor(cat, categories, categoryColors)
        }}
            />
          </div>
        </button>;
      })}
          </div>}
          {catView === "pie" && <div className="pb-28">
            <ResponsiveContainer width="100%" height={DASH_CHART_H}>
              <PieChart ariaLabel={chartAlts.cats}>
                <Pie
                  data={catPieData}
                  cx="50%"
                  cy="50%"
                  outerRadius={80}
                  dataKey="value"
                  nameKey="name"
                  label={({ name, percent }) => name + " " + (percent * 100).toFixed(0) + "%"}
                  labelLine={false}
                  // A slice opens the same breakdown a bar does.
                  onClick={(d) => d && d.name && openCatDetail(d.name)}
                  className="dash-cat-slice"
                  // A wedge has no accessible name and its visible label is a
                  // percentage, so the slice says the category and the amount — the
                  // same sentence the bar's button says.
                  sliceLabel={(sl) => `${sl.name}, ${fmt(sl.value)} \u2014 show the expenses behind it`}
                >
                  {catTotals.map(([cat], i) => <Cell
                    key={i}
                    fill={getCatColor(cat, categories, categoryColors)}
                  />)}
                </Pie>
                <Tooltip
                  formatter={(v) => fmt(v)}
                  contentStyle={{ fontSize: 12, background: "var(--navy)", border: "none", borderRadius: 8, color: "#fff" }}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>}
          {catView === "table" && <table className="dash-cat-table">
            <thead>
              <tr className="dash-cat-table-hdr-row">
                {["Category", "Amount", "% of Spend"].map((h, i) => <th
                  key={h}
                  className="dash-cat-th"
                  style={{
        textAlign: i === 0 ? "left" : "right"
      }}
                >
                  {h}
                </th>)}
              </tr>
            </thead>
            <tbody>
              {catTotals.map(([cat, total], i) => <tr
                key={cat}
                className="dash-cat-tr dash-cat-tr--open"
                tabIndex={0}
                role="button"
                aria-label={`${cat}, ${fmt(total)} \u2014 show the expenses behind it`}
                onClick={() => openCatDetail(cat)}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openCatDetail(cat); } }}
              >
                <td className="dash-cat-td">
                  <div
                    className="dash-cat-dot"
                    style={{ background: getCatColor(cat, categories, categoryColors) }}
                  />
                  <span className="tx">{cat}</span>
                </td>
                <td className="cf-text-mono-13 dash-cat-amt-td">{fmt(total)}</td>
                <td className="cf-text-mono-13 dash-cat-pct-td">
                  {totalExpense > 0 ? (total / totalExpense * 100).toFixed(1) : 0}
                  %
                </td>
              </tr>)}
            </tbody>
          </table>}
        </Card>
      </>;
  }
  export function renderIncomeSources(m: DashModel) {
    const { DASH_CHART_H, incView, setIncView, incTotals, incPieData, totalIncome, chartAlts } = m;
    return <>
        <Card>
          <SectionTitle
            action={<ChartToggle
              value={incView}
              onChange={setIncView}
              label="Income Sources"
              options={[{ id: "bar", icon: <Icon name="chart-bar" size={15} />, label: "Bars" }, { id: "pie", icon: <Icon
                name="chart-pie"
                size={15}
              />, label: "Pie" }]}
            />}
          >
            Income Sources
          </SectionTitle>
          {incView === "bar" && <div className="cf-col cf-gap-8 mt-4">
            {incTotals.length === 0 && <div className="debt-empty-wrap">No income entries</div>}
            {incTotals.map(([cat, total], i) => {
        const pct = totalIncome > 0 ? total / totalIncome * 100 : 0;
        return <div key={cat}>
          <div className="label-amt-row">
            <span className="tx">{cat}</span>
            <span className="cf-text-mono-13 amt-mid-600">{fmt(total)}</span>
          </div>
          <div className="progress-track">
            <div
              className="progress-fill"
              style={{ width: `${pct}%`, background: CAT_PALETTE[i % CAT_PALETTE.length] }}
            />
          </div>
        </div>;
      })}
          </div>}
          {incView === "pie" && <div className="pb-28">
            <ResponsiveContainer width="100%" height={DASH_CHART_H}>
              <PieChart ariaLabel={chartAlts.inc}>
                <Pie
                  data={incPieData}
                  cx="50%"
                  cy="50%"
                  outerRadius={75}
                  dataKey="value"
                  nameKey="name"
                  label={({ name, percent }) => percent >= 0.08 ? name + " " + (percent * 100).toFixed(0) + "%" : ""}
                  labelLine={true}
                >
                  {incTotals.map((_, i) => <Cell key={i} fill={CAT_PALETTE[i % CAT_PALETTE.length]} />)}
                </Pie>
                <Tooltip
                  formatter={(v) => fmt(v)}
                  contentStyle={{ fontSize: 12, background: "var(--navy)", border: "none", borderRadius: 8, color: "#fff" }}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>}
        </Card>
      </>;
  }
  export function renderBvaYear(m: DashModel) {
    const { flow, activeYear, budgetTargets, categories, categoryColors, bvaWrapRef, bvaMore } = m;
    return <>
        <Card>
          <SectionTitle>{"Budget vs Actual \u2014 "}{activeYear}</SectionTitle>
          {(() => {
        const _now = new Date();
        const _lm = _now.getFullYear() > activeYear ? 11 : _now.getFullYear() === activeYear ? _now.getMonth() : -1;
        return _lm >= 0 ? <div className="bva-subtitle">
          {MONTHS[0]}
          –
          {MONTHS[_lm]}
          {" "}
          {activeYear}
          {" \xB7 year-to-date \xB7 "}
          <span className="cf-text-mono fs-3xs">spent / budget</span>
        </div> : null;
      })()}
          {(() => {
        const now = new Date();
        const isCurrentYear = now.getFullYear() === activeYear;
        const isPastYear = now.getFullYear() > activeYear;
        const lastMonth = isPastYear ? 11 : isCurrentYear ? now.getMonth() : -1;
        const actualByCat = {};
        flow.filter((e) => e.type === "expense" && e.month <= lastMonth).forEach((e) => {
          actualByCat[e.category] = (actualByCat[e.category] || 0) + e.amount;
        });
        const targetByCat = {};
        Object.keys(budgetTargets).forEach((key) => {
          if (!key.startsWith(activeYear + ":")) return;
          const mIdx = parseInt(key.split(":")[1]);
          if (isNaN(mIdx) || mIdx > lastMonth) return;
          const monthTargets = budgetTargets[key] || {};
          Object.keys(monthTargets).forEach((cat) => {
            targetByCat[cat] = (targetByCat[cat] || 0) + (Number(monthTargets[cat]) || 0);
          });
        });
        const cats = [...new Set([...Object.keys(targetByCat), ...Object.keys(actualByCat)])].filter((c) => targetByCat[c] > 0).sort((a, b) => (actualByCat[b] || 0) - (actualByCat[a] || 0));
        if (cats.length === 0) {
          return <div className="bva-empty-state">
            <div className="bva-empty-icon"><Icon name="target" size={26} /></div>
            <div className="bva-empty-title">No budget targets set yet</div>
            <div className="bva-empty-body">
              Set monthly category targets in the Budget tab under "Budget vs Actual" to track your spending against plan here.
            </div>
          </div>;
        }
        const rows = cats.map((c) => {
          const actual = roundMoney((actualByCat[c] || 0));
          const target = roundMoney((targetByCat[c] || 0));
          const diff = roundMoney((actual - target));
          const over = target > 0 && diff > 0;
          const color = !over ? "var(--greenDk)" : diff <= 5000 ? "var(--amberInk)" : "var(--red)";
          const pct = target > 0 ? Math.min(actual / target * 100, 100) : 0;
          return { cat: c, actual, target, diff, over, color, pct };
        });
        const totalActual = roundMoney(rows.reduce((s, r) => s + r.actual, 0));
        const totalTarget = roundMoney(rows.reduce((s, r) => s + r.target, 0));
        const tDiff = roundMoney((totalActual - totalTarget));
        const tOver = totalTarget > 0 && tDiff > 0;
        const tColor = !tOver ? "var(--greenDk)" : tDiff <= 5000 ? "var(--amberInk)" : "var(--red)";
        return <>
          <div
            ref={bvaWrapRef}
            className={"bva-rows-wrap" + (bvaMore ? " scroll-more" : "")}
            tabIndex={0}
            role="group"
            aria-label="Budget vs actual by category, scrollable"
          >
            {rows.map((r) => <div key={r.cat}>
              <div className="dash-bva-row-hdr">
                <CatChip
                  category={r.cat}
                  categories={categories}
                  categoryColors={categoryColors}
                  className="fs-3xs"
                />
                <div className="dash-bva-amounts">
                  <span
                    className="cf-text-mono-13"
                    style={{
          color: r.over ? r.color : "var(--text)"
        }}
                  >
                    {fmt(r.actual)}
                  </span>
                  {r.target > 0 && <span className="cf-text-mono-13 c-textMid">{"/ "}{fmt(r.target)}</span>}
                  {r.over && <span className="over-note" style={{ color: r.color }}>
                    {fmt(r.diff) + " over"}
                  </span>}
                </div>
              </div>
              {r.target > 0 && <div className="progress-track">
                <div
                  className="bva-progress-fill"
                  style={{
          width: `${r.pct}%`,
          background: r.color
        }}
                />
              </div>}
            </div>)}
          </div>
          <div className="bva-totals-row">
            <span className="bva-total-label">Total</span>
            <div className="cf-row cf-gap-8">
              <span
                className="cf-text-mono-13 fw-700"
                style={{
          color: tOver ? tColor : "var(--text)"
        }}
              >
                {fmt(totalActual)}
              </span>
              {totalTarget > 0 && <span className="cf-text-mono-13 c-textMid">{"/ "}{fmt(totalTarget)}</span>}
              {tOver && <span className="over-note" style={{ color: tColor }}>{fmt(tDiff) + " over"}</span>}
            </div>
          </div>
        </>;
      })()}
        </Card>
      </>;
  }
  export function renderDebtSnap(m: DashModel) {
    const { flow, debtData } = m;
    return <>
        {(() => {
        const dData = debtData && typeof debtData === "object" ? debtData : {};
        const dkw = [
          "debt",
          "credit",
          "loan",
          "mortgage",
          "line of credit",
          "cc-",
          "visa",
          "amex",
          "mastercard",
          "car payment",
          "truck payment",
          "trailer payment",
          "scotialine",
          "loc",
          "vehicle",
          "tractor"
        ];
        const autoAllEvs = {};
        flow.filter((ev) => ev.type === "expense" && dkw.some((k) => ev.desc.toLowerCase().includes(k) || ev.category.toLowerCase().includes(k))).forEach((ev) => {
          const k = ev.desc.replace(/[^a-zA-Z0-9]/g, "_");
          (autoAllEvs[k] || (autoAllEvs[k] = [])).push(ev);
        });
        // Same recurrence-rule annualization as the Debt Payoff Tracker's own
        // monthly total (see toMonthlyFromEvs in PlanView) — grouped by the
        // underlying entry so a description covered by more than one entry
        // sums each entry's own contribution instead of just the first found.
        const autoMonthly = (key) => {
          const evs = autoAllEvs[key] || [];
          if (!evs.length) return 0;
          const byEntry: Record<string, FlowRow[]> = {};
          evs.forEach((ev) => {
            const eid = ev.entryId != null ? ev.entryId : ev.id;
            (byEntry[eid] || (byEntry[eid] = [])).push(ev);
          });
          const total = Object.values(byEntry).reduce((sum, occs) => {
            const ev = occs[0];
            if (ev.repeats) {
              const every = ev.recurEvery || 1;
              const ppy = { day: 365 / every, week: 52 / every, month: 12 / every, monthend: 12 / every, monthweekday: 12 / every, year: 1 / every, semimonth: 24 }[ev.recurUnit || "month"] ?? 12;
              return sum + (ev.amount || 0) * (ppy / 12);
            }
            return sum + occs.reduce((s, e) => s + (e.amount || 0), 0) / 12;
          }, 0);
          return roundMoney(total);
        };
        const configuredDebts = Object.entries(dData).filter(([, v]) => !v.hidden && parseFloat(v.balance) > 0);
        if (configuredDebts.length === 0) return null;
        const totalBalance = configuredDebts.reduce((s, [, v]) => s + parseFloat(v.balance || 0), 0);
        return <Card className="mb-16">
          <div className="debtsnap-header-row">
            <SectionTitle>Debt Snapshot</SectionTitle>
            <div className="cf-text-mono-13 debt-item-bal">{"Total: "}{fmt(totalBalance)}</div>
          </div>
          <div className="cf-col cf-gap-10">
            {configuredDebts.map(([key, v]) => {
          const bal = parseFloat(v.balance) || 0;
          const rate = parseFloat(v.rate) || 0;
          const isManual = key.startsWith("manual_");
          const label = isManual ? v.label || "Unnamed debt" : key.replace(/_/g, " ");
          const pmt = !isManual ? autoMonthly(key) : parseFloat(v.payment) || 0;
          const r = rate / 100 / 12;
          const monthsLeft = bal > 0 && pmt > 0 && !(r > 0 && pmt <= bal * r) ? r > 0 ? Math.ceil(Math.log(pmt / (pmt - bal * r)) / Math.log(1 + r)) : Math.ceil(bal / pmt) : null;
          const totalInterest = monthsLeft && r > 0 ? roundMoney((pmt * monthsLeft - bal)) : null;
          const payoffDate = monthsLeft ? (() => {
            const d = new Date();
            d.setMonth(d.getMonth() + monthsLeft);
            return `${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
          })() : null;
          const pct = totalBalance > 0 ? Math.round(bal / totalBalance * 100) : 0;
          const payoffTrend = monthsLeft != null && monthsLeft > 1 ? projectPayoffBalances(bal, rate, pmt, monthsLeft) : null;
          return <div key={key}>
            <div className="debtsnap-row-top">
              <div className="cf-row cf-gap-8">
                <span className="tx">{label}</span>
                {rate > 0 && <span className="debtsnap-apr-badge">{rate}% APR</span>}
              </div>
              <div className="debtsnap-amounts">
                {payoffTrend && <span
                  title="Projected balance decline to payoff" className="inline-flex va-middle mr-2"
                >
                  <Sparkline data={payoffTrend} color="var(--red)" height={18} width={44} />
                </span>}
                <span className="cf-text-mono-13 debt-item-bal">{fmt(bal)}</span>
                {payoffDate && <span className="debtsnap-payoff">{"\u2713 "}{payoffDate}</span>}
                {totalInterest != null && <span className="fs-3xs c-textLt">
                  +
                  {fmt(totalInterest)}
                  {" int."}
                </span>}
              </div>
            </div>
            <div className="progress-track--clip">
              <div
                className="debtsnap-progress-fill"
                style={{
            width: `${pct}%`,
            background: pct > 50 ? "var(--red)" : pct > 25 ? "var(--amberInk)" : "var(--greenDk)"
          }}
              />
            </div>
            {pmt > 0 && (() => {
            const evs = autoAllEvs[key] || [];
            const perOcc = (evs[0]?.amount) || 0;
            const timesYr = evs.length;
            const label2 = timesYr === 26 ? "bi-weekly" : timesYr === 24 ? "2\xD7/mo" : timesYr === 12 ? "monthly" : timesYr > 0 ? `${timesYr}\xD7/yr` : "";
            return <div className="debtsnap-freq-note">
              {perOcc && label2 ? <>{fmt(perOcc)}{" "}{label2}{" \xB7 "}</> : ""}
              {fmt(pmt)}
              /mo
            </div>;
          })()}
          </div>;
        })}
          </div>
        </Card>;
      })()}
      </>;
  }
  export function renderSummary(m: DashModel) {
    const { alertThreshold, activeYear, summaryView, setSummaryView, summaries, totalIncome, totalExpense, netSurplus, hasTransfers, summaryCols, netTransfers } = m;
    return <Card className="card-flat summary-card">
        {// The heading and the export toolbar used to sit on the page ground
      // above a white table, so one widget read as two things: a label
      // floating over a card. They are inside it now, in a padded header,
      // and the table keeps the card's zero padding so its rows still run
      // to the edges.
      <div className="summary-head">
        <SectionTitle className="mb-12">Monthly Summary</SectionTitle>
        <div className="summary-toolbar-row">
          <div className="cf-row cf-gap-10">
            <ChartToggle
              value={summaryView}
              onChange={setSummaryView}
              label="Monthly Summary"
              options={[{ id: "table", icon: <Icon name="file-list" size={15} />, label: "Table" }, { id: "heat", icon: <Icon
                name="grid"
                size={15}
              />, label: "Heatmap" }]}
            />
          </div>
          <ExportBar
            onCSV={() => downloadCSV(
              `CashFlow_Monthly_Summary_${activeYear}.csv`,
              summaries.map((m) => [m.month, centsToDollars(m.income), centsToDollars(m.expense), centsToDollars(m.surplus), centsToDollars(m.close)]),
              ["Month", "Income", "Expenses", "Surplus", "Closing Balance"]
            )}
            onPrint={() => printView(`CashFlow Monthly Summary ${activeYear}`)}
          />
        </div>
      </div>
}
        {summaryView === "heat" && <div>
          <div className="hscroll" tabIndex={0} role="region" aria-label="Monthly summary heatmap">
            <table className="dash-table-wide">
              <thead>
                <tr className="thead-row">
                  {summaryCols.map((h, i) => <th
                    key={h}
                    className="dash-th-16"
                    style={{
          textAlign: i === 0 ? "left" : "right",
          position: i === summaryCols.length - 1 ? "sticky" : "static",
          right: i === summaryCols.length - 1 ? 0 : "auto",
          background: i === summaryCols.length - 1 ? "var(--navy)" : "transparent",
          boxShadow: i === summaryCols.length - 1 ? "-6px 0 8px -6px rgba(0,0,0,0.25)" : "none"
        }}
                  >
                    {h}
                  </th>)}
                </tr>
              </thead>
              <tbody>
                {summaries.map((m, i) => {
          const maxInc = Math.max(...summaries.map((s) => s.income), 1);
          const maxExp = Math.max(...summaries.map((s) => s.expense), 1);
          const maxAbs = Math.max(...summaries.map((s) => Math.abs(s.surplus)), 1);
          const maxBal = Math.max(...summaries.map((s) => Math.abs(s.close)), 1);
          const heatInc = `rgba(39,174,115,${0.1 + 0.7 * (m.income / maxInc)})`;
          const heatExp = `rgba(232,93,74,${0.1 + 0.7 * (m.expense / maxExp)})`;
          const heatSur = m.surplus >= 0 ? `rgba(39,174,115,${0.1 + 0.7 * (m.surplus / maxAbs)})` : `rgba(232,93,74,${0.1 + 0.7 * (Math.abs(m.surplus) / maxAbs)})`;
          const heatBal = m.close >= 0 ? `rgba(47,84,150,${0.1 + 0.5 * (m.close / maxBal)})` : `rgba(232,93,74,${0.15 + 0.6 * (Math.abs(m.close) / maxBal)})`;
          return <tr key={m.month} className="dash-table-row">
            <td className="dash-td-13">{m.month}</td>
            <td className="cf-text-mono-13 dash-amt-td-16 heat-inc-td" style={{ background: heatInc }}>
              {fmt(m.income)}
            </td>
            <td className="cf-text-mono-13 dash-amt-td-16 heat-exp-td" style={{ background: heatExp }}>
              {fmt(m.expense)}
            </td>
            {hasTransfers && <td className="cf-text-mono-13 dash-amt-td-16 c-text">
              {m.transfersIn || m.transfersOut ? fmt(m.transfersIn - m.transfersOut, true) : "\u2014"}
            </td>}
            <td
              className="cf-text-mono-13 dash-amt-td-16 fw-700"
              style={{ background: heatSur, color: m.surplus >= 0 ? "var(--greenDk)" : "var(--red)" }}
            >
              {fmt(m.surplus, true)}
            </td>
            <td
              className="cf-text-mono-13 dash-heat-bal-td"
              style={{ background: heatBal, color: m.close < 0 ? "var(--red)" : m.close < alertThreshold ? "var(--amberInk)" : "var(--text)" }}
            >
              {fmt(m.close)}
            </td>
          </tr>;
        })}
              </tbody>
            </table>
          </div>
        </div>}
        {summaryView === "table" && <div>
          <div className="hscroll" tabIndex={0} role="region" aria-label="Monthly summary table">
            <table className="dash-table-wide">
              <thead>
                <tr className="thead-row">
                  {summaryCols.map((h, i) => <th
                    key={h}
                    className="dash-th-16"
                    style={{
          textAlign: i === 0 ? "left" : "right",
          position: i === summaryCols.length - 1 ? "sticky" : "static",
          right: i === summaryCols.length - 1 ? 0 : "auto",
          background: i === summaryCols.length - 1 ? "var(--navy)" : "transparent",
          boxShadow: i === summaryCols.length - 1 ? "-6px 0 8px -6px rgba(0,0,0,0.25)" : "none"
        }}
                  >
                    {h}
                  </th>)}
                </tr>
              </thead>
              <tbody>
                {summaries.map((m, i) => <tr
                  key={m.month}
                  className="dash-table-row"
                  style={{ background: i % 2 === 0 ? "var(--bgCard)" : "var(--stripe)" }}
                >
                  <td className="dash-td-13">{m.month}</td>
                  <td className="cf-text-mono-13 dash-amt-td-16 c-text">{fmt(m.income)}</td>
                  <td className="cf-text-mono-13 dash-amt-td-16 c-text">{fmt(m.expense)}</td>
                  {hasTransfers && <td className="cf-text-mono-13 dash-amt-td-16 c-text">
                    {m.transfersIn || m.transfersOut ? fmt(m.transfersIn - m.transfersOut, true) : "\u2014"}
                  </td>}
                  <td
                    className="cf-text-mono-13 dash-amt-td-16 fw-700"
                    style={{
          color: m.surplus >= 0 ? "var(--greenDk)" : "var(--red)",
          background: m.surplus < 0 ? "var(--redLt)" : "transparent"
        }}
                  >
                    {fmt(m.surplus, true)}
                  </td>
                  <td
                    className="cf-text-mono-13 dash-table-bal-td"
                    style={{
          color: m.close < 0 ? "var(--red)" : m.close < alertThreshold ? "var(--amberInk)" : "var(--text)",
          background: m.close < 0 ? "var(--redLt)" : m.close < alertThreshold ? "var(--amberLt)" : i % 2 === 0 ? "var(--bgCard)" : "var(--stripe)"
        }}
                  >
                    {fmt(m.close)}
                  </td>
                </tr>)}
                <tr className="thead-row">
                  <td className="dash-annual-total-label">Annual Total</td>
                  <td className="cf-text-mono-13 dash-annual-total-amt">{fmt(totalIncome)}</td>
                  <td className="cf-text-mono-13 dash-annual-total-amt">{fmt(totalExpense)}</td>
                  {hasTransfers && <td className="cf-text-mono-13 dash-annual-total-amt">
                    {fmt(netTransfers, true)}
                  </td>}
                  <td
                    className="cf-text-mono-13 dash-total-amt-td"
                    style={{ color: netSurplus >= 0 ? "var(--mint)" : "var(--coral)" }}
                  >
                    {fmt(netSurplus, true)}
                  </td>
                  <td className="dash-total-spacer-td" />
                </tr>
              </tbody>
            </table>
          </div>
        </div>}
      </Card>;
  }
  export function renderYoy(m: DashModel) {
    const { yearConfigs, isMobile, DASH_CHART_H, yoyMetric, setYoyMetric, openYoyDetail, showYoY, yoyMetrics, YCOLS, yoyData, annualRows } = m;
    return <>
        {showYoY ? <Card className="mb-16">
          <SectionTitle
            action={<PillToggle options={yoyMetrics} value={yoyMetric} onChange={setYoyMetric} size="sm" />}
          >
            Year-over-Year Comparison
          </SectionTitle>
          <div className="pb-28">
            <ResponsiveContainer width="100%" height={DASH_CHART_H}>
              <LineChart
                data={yoyData}
                ariaLabel={`Line chart comparing ${(yoyMetrics.find((m) => m.id === yoyMetric) || {}).label} month by month across ${yearConfigs.map((y) => y.year).join(", ")}. The Annual Comparison table below carries the same figures.`}
                margin={{ top: 4, right: 8, bottom: 34, left: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                <XAxis dataKey="month" tick={DASH_AXIS_TICK_X} tickMargin={4} />
                <YAxis tickFormatter={fmtAxisK} tick={DASH_AXIS_TICK_Y} tickMargin={6} width={44} />
                <Tooltip content={ChartTip} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <ReferenceLine y={0} stroke="var(--textLt)" strokeDasharray="4 4" />
                {yearConfigs.map((yc, yi) => <Line
                  key={yc.year}
                  type="monotone"
                  dataKey={yc.year}
                  name={String(yc.year)}
                  stroke={YCOLS[yi % YCOLS.length]}
                  strokeWidth={2.5}
                  dot={{ r: 3 }}
                  activeDot={{ r: 5 }}
                />)}
              </LineChart>
            </ResponsiveContainer>
          </div>
          <div className="hscroll mt-16" tabIndex={0} role="region" aria-label="Annual comparison table">
            <table className="table-collapse">
              <thead>
                <tr className="thead-row">
                  {["Year", "Income", "Expenses", "Net Surplus", "Year-End Balance", "vs Prior Year"].map((h, i) => <th
                    key={h}
                    className="dash-th-14"
                    style={{
        textAlign: i === 0 ? "left" : "right"
      }}
                  >
                    {h}
                  </th>)}
                </tr>
              </thead>
              <tbody>
                {annualRows.map((row, i) => {
        const prev = annualRows[i - 1];
        const delta = prev ? row.surplus - prev.surplus : null;
        return <tr
          key={row.year}
          className="dash-table-row"
          style={{ background: i % 2 === 0 ? "var(--bgCard)" : "var(--stripe)" }}
        >
          <td className="dash-td-14">
            <div className="cf-row cf-gap-8">
              <div className="dash-year-dot" style={{ background: row.color }} />
              <span className="dash-year-label">{row.year}</span>
            </div>
          </td>
          <td className="cf-text-mono-13 dash-amt-td-14 c-greenDk">{fmt(row.income)}</td>
          <td className="cf-text-mono-13 dash-amt-td-14 c-text">{fmt(row.expense)}</td>
          <td
            className="cf-text-mono-13 dash-amt-td-14 fw-700"
            style={{ color: row.surplus >= 0 ? "var(--greenDk)" : "var(--red)" }}
          >
            {fmt(row.surplus, true)}
          </td>
          <td
            className="cf-text-mono-13 dash-amt-td-14 fw-700"
            style={{ color: row.close < 0 ? "var(--red)" : "var(--text)" }}
          >
            {fmt(row.close)}
          </td>
          <td
            className="cf-text-mono-13 dash-amt-td-14 fw-600"
            style={{ color: delta === null ? "#aaa" : delta >= 0 ? "var(--greenDk)" : "var(--red)" }}
          >
            {delta === null ? "\u2014" : <button
              type="button"
              className="yoy-drill-btn"
              onClick={() => openYoyDetail(row.year)}
              // The visible text is a bare amount, which tells a screen reader
              // nothing about what the button does or which two years it is
              // about. Both are in the row, and neither reaches the button.
              aria-label={`What drove the ${fmt(delta, true)} change from ${prev.year} to ${row.year}`}
            >
              {fmt(delta, true)}
              <span className="yoy-drill-caret" aria-hidden="true">›</span>
            </button>}
          </td>
        </tr>;
      })}
              </tbody>
            </table>
          </div>
          {annualRows.length > 1 && <div className="yoy-drill-hint" data-noprint={true}>
            {`${isMobile ? "Tap" : "Click"} any figure in the last column to see what drove it.`}
          </div>}
        </Card> : <div
        className="yoy-empty-wrap"
      >
        <Icon name="calendar" size={14} className="c-textLt shrink-0" />
        <span className="txl">Add a second year to unlock the Year-over-Year comparison.</span>
      </div>}
      </>;
  }
