// Today and Reports: lays out the dashboard panels in the household's order.
import { genId } from "../lib/runtime.js";
import { MONEY_INPUT_MAX, MONEY_INPUT_MIN, checkMoney } from "../lib/validate.js";
import { fmt } from "../lib/format.js";
import { haptic } from "../lib/app-data.js";
import { Card, CategoryDetailSheet, HelpTip, PillToggle, SheetHandle } from "./primitives.js";
import { ReconcileModal, lastReconciledDate } from "./reconcile.js";
import { OnboardingWizard } from "./forecast-plan.js";
import { useDashboardModel } from "./dashboard-model.js";
import type { DashboardViewProps } from "./dashboard-model.js";
import { renderRunway, renderBalanceToday, renderSafeToSpend, renderNextLow, renderDueMonth, renderDrift, renderNetWorth, renderEndingSoon, renderUpcoming, renderMonthlyBrief } from "./dashboard-today.js";
import { renderSubscriptions, renderKpis, renderBalanceChart, renderSurplusChart, renderIncExpChart, renderTopCatsChart, renderIncomeSources, renderBvaYear, renderDebtSnap, renderSummary, renderYoy } from "./dashboard-reports.js";
  export function DashboardView(props: DashboardViewProps) {
    const m = useDashboardModel(props);
    const { view, openBal, yearConfigs, activeYear, categories, users, entries, setYearConfigs, addEntry, setTab, setEntries, dashHidden, setDashHidden, setDashOrder, showCustomize, setShowCustomize, obDraft, setObDraft, yoyOpenRows, setYoyOpenRows, yoyShowAll, setYoyShowAll, catOpenRows, setCatOpenRows, closeCatDetail, closeYoyDetail, sharedView, setSharedView, catDetail, showReconcile, setShowReconcile, recordReconcile, catTotals, totalIncome, totalExpense, yoyDetail, glance, DASH_WIDGET_DEFS, PAGE_IDS, dashOrderEff, pageOrder } = m;
    const WIDGET_RENDER: Record<string, () => React.ReactNode> = {
      subscriptions: () => renderSubscriptions(m),
      runway: () => renderRunway(m),
      balanceToday: () => renderBalanceToday(m),
      safeToSpend: () => renderSafeToSpend(m),
      nextLow: () => renderNextLow(m),
      dueMonth: () => renderDueMonth(m),
      drift: () => renderDrift(m),
      netWorth: () => renderNetWorth(m),
      endingSoon: () => renderEndingSoon(m),
      upcoming: () => renderUpcoming(m),
      monthlyBrief: () => renderMonthlyBrief(m),
      kpis: () => renderKpis(m),
      balanceChart: () => renderBalanceChart(m),
      surplusChart: () => renderSurplusChart(m),
      incExpChart: () => renderIncExpChart(m),
      topCatsChart: () => renderTopCatsChart(m),
      incomeSources: () => renderIncomeSources(m),
      bvaYear: () => renderBvaYear(m),
      debtSnap: () => renderDebtSnap(m),
      summary: () => renderSummary(m),
      yoy: () => renderYoy(m)
    };
    const loadSampleData = () => {
      const y = activeYear;
      const mk = (e) => ({ id: genId(), notes: "", repeats: false, recurEvery: 1, recurUnit: "month", recurDays: [], recurEnd: "", sample: true, ...e });
      setEntries((prev) => [...prev, ...[
        mk({ desc: "(Sample) Paycheque", type: "income", amount: 235000, category: "Income", repeats: true, recurUnit: "semimonth", startDate: `${y}-01-05` }),
        mk({ desc: "(Sample) Rent", type: "expense", amount: 140000, category: "Housing", repeats: true, startDate: `${y}-01-01` }),
        mk({ desc: "(Sample) Groceries", type: "expense", amount: 55000, category: "Food", repeats: true, startDate: `${y}-01-08` }),
        mk({ desc: "(Sample) Hydro & Internet", type: "expense", amount: 21000, category: "Utilities", repeats: true, startDate: `${y}-01-15` }),
        mk({ desc: "(Sample) Streaming", type: "expense", amount: 3200, category: "Subscriptions", repeats: true, startDate: `${y}-01-20` }),
        mk({ desc: "(Sample) Fuel", type: "expense", amount: 26000, category: "Transportation", repeats: true, startDate: `${y}-01-12` })
      ]]);
    };
    const stepBadge = (n, done) => <span
      aria-hidden={true}
      className="step-badge"
      style={{ background: done ? "var(--greenLt)" : "var(--stripe)", border: `1.5px solid ${done ? "var(--greenDk)" : "var(--border)"}`, color: done ? "var(--greenDk)" : "var(--textMid)" }}
    >
      {done ? "✓" : n}
    </span>;
    const quickAdd = (type = "expense") => window.dispatchEvent(new CustomEvent("cf:quickadd", { detail: { type } }));
    // An opening balance can be below zero (an overdrawn account) or zero.
    const obCheck = obDraft === "" ? null : checkMoney(obDraft, { label: "Opening balance", allowNegative: true, allowZero: true });
    const setOpening = () => {
      if (!obCheck || !obCheck.ok) return;
      setYearConfigs((prev) => prev.map((yc) => yc.year === activeYear ? { ...yc, openingBalance: obCheck.value as number } : yc));
    };
    const firstRunPanel = entries.length === 0 && <Card className="firstrun-card">
      <div className="firstrun-title">Welcome — let's map out your cash flow</div>
      <div className="firstrun-subtitle">Three quick steps and this dashboard comes to life.</div>
      <div className="cf-col cf-gap-14">
        <div className="cf-row cf-gap-12 cf-wrap">
          {stepBadge(1, openBal !== 0)}
          <span className="firstrun-step-text">
            <strong>Set your opening balance</strong>
            <span className="firstrun-step-hint">What's in the account today?</span>
          </span>
          <span className="cf-row cf-gap-8">
            <input
              type="number"
              inputMode="decimal"
              placeholder="e.g. 2500"
              min={MONEY_INPUT_MIN}
              max={MONEY_INPUT_MAX}
              step="0.01"
              aria-invalid={obCheck && !obCheck.ok || undefined}
              aria-describedby={obCheck && !obCheck.ok ? "firstrun-ob-err" : undefined}
              value={obDraft}
              onChange={(e) => setObDraft(e.target.value)}
              aria-label="Opening balance"
              className="field-input field-input--mono firstrun-ob-input"
              onKeyDown={(e) => {
      if (e.key === "Enter") setOpening();
    }}
            />
            <button
              className="cf-btn cf-btn--secondary cf-btn--md"
              disabled={!obCheck || !obCheck.ok}
              onClick={setOpening}
            >
              {openBal !== 0 ? "Update" : "Set"}
            </button>
          </span>
          {obCheck && !obCheck.ok && <span id="firstrun-ob-err" className="field-error-text">{obCheck.error}</span>}
        </div>
        <div className="cf-row cf-gap-12 cf-wrap">
          {stepBadge(2, false)}
          <span className="firstrun-step-text">
            <strong>Add your income</strong>
            <span className="firstrun-step-hint">
              Paycheques and anything else that comes in, with how often
            </span>
          </span>
          <button className="cf-btn cf-btn--primary cf-btn--md" onClick={() => quickAdd("income")}>+ Add income</button>
        </div>
        <div className="cf-row cf-gap-12 cf-wrap">
          {stepBadge(3, false)}
          <span className="firstrun-step-text">
            <strong>Add your bills</strong>
            <span className="firstrun-step-hint">
              Rent, utilities, loans — recurring entries fill the whole year
            </span>
          </span>
          <button className="cf-btn cf-btn--primary cf-btn--md" onClick={() => quickAdd("expense")}>+ Add bills</button>
        </div>
      </div>
      <div className="firstrun-footer">
        <span className="firstrun-footer-text">
          Just looking around? Load clearly-marked fictional data — one tap removes it again.
        </span>
        <button className="cf-btn cf-btn--secondary cf-btn--md" onClick={loadSampleData}>
          Load sample data
        </button>
      </div>
    </Card>;
    return <div className="cf-page dash-wrap dash-page">
      {showReconcile && <ReconcileModal
        projected={glance ? glance.balanceNow : openBal}
        categories={categories}
        lastReconciled={lastReconciledDate(entries)}
        onCancel={() => setShowReconcile(false)}
        onConfirm={recordReconcile}
      />}
      {firstRunPanel}
      <CategoryDetailSheet
        detail={catDetail}
        openRows={catOpenRows}
        onToggleRow={(key) => setCatOpenRows((prev) => ({ ...prev, [key]: !prev[key] }))}
        onClose={closeCatDetail}
        scope={activeYear}
        year={activeYear}
      />
      {yoyDetail && <div
        className="modal-overlay"
        role="dialog"
        aria-modal="true"
        aria-label={`What drove the change from ${yoyDetail.prev.year} to ${yoyDetail.cur.year}`}
      >
        <div className="modal-card yoy-detail-card">
          <SheetHandle onDismiss={closeYoyDetail} />
          <div className="modal-title-lg mb-6">
            {`What changed: ${yoyDetail.cur.year} vs ${yoyDetail.prev.year}`}
          </div>
          <div className="yoyd-intro">
            Net surplus is what the year took in less what it spent. These are the two sides of it, and then every line that moved between them.
          </div>
          {// The bridge: last year's surplus, the two effects, this year's
        // surplus. Four rows that add up in front of the reader, so the big
        // number at the bottom is arrived at rather than asserted.
        <div className="yoyd-bridge">
          {// The opening and closing surplus, on one line. It replaces the two
          // full rows below at narrow widths, where the bridge cost 212px
          // before the reader reached a single driver — half the height, the
          // same two numbers, and the two effect rows in between still add up
          // between them.
          <div className="yoyd-bridge-row yoyd-bridge-row--compact">
            <span className="yoyd-bridge-lbl">Net surplus</span>
            <span className="cf-text-mono-13 yoyd-bridge-amt">
              {`${fmt(yoyDetail.prev.surplus, true)} \u2192 ${fmt(yoyDetail.cur.surplus, true)}`}
            </span>
          </div>
}
          <div className="yoyd-bridge-row yoyd-bridge-row--wide">
            <span className="yoyd-bridge-lbl">{`${yoyDetail.prev.year} net surplus`}</span>
            <span className="cf-text-mono-13 yoyd-bridge-amt">{fmt(yoyDetail.prev.surplus, true)}</span>
          </div>
          {[
            { key: "income", label: "Income", was: yoyDetail.prev.income, is: yoyDetail.cur.income, effect: yoyDetail.incomeEffect },
            { key: "expense", label: "Expenses", was: yoyDetail.prev.expense, is: yoyDetail.cur.expense, effect: yoyDetail.expenseEffect }
          ].map((r) => <div key={r.key} className="yoyd-bridge-row yoyd-bridge-row--step">
            <span className="yoyd-bridge-lbl">
              {r.is === r.was ? `${r.label} unchanged` : `${r.label} ${r.is > r.was ? "up" : "down"} ${fmt(Math.abs(r.is - r.was))}`}
              <span className="cf-text-mono-13 yoyd-bridge-from">{`${fmt(r.was)} → ${fmt(r.is)}`}</span>
            </span>
            <span
              className={"cf-text-mono-13 yoyd-bridge-amt " + (r.effect > 0 ? "yoy-delta-pos" : r.effect < 0 ? "yoy-delta-neg" : "")}
            >
              {fmt(r.effect, true)}
            </span>
          </div>)}
          <div className="yoyd-bridge-row yoyd-bridge-row--total yoyd-bridge-row--wide">
            <span className="yoyd-bridge-lbl">{`${yoyDetail.cur.year} net surplus`}</span>
            <span className="cf-text-mono-13 yoyd-bridge-amt">{fmt(yoyDetail.cur.surplus, true)}</span>
          </div>
        </div>
}
          <div className="yoyd-sub">
            <span className="yoy-title">What moved</span>
            <HelpTip
              label="What moved"
              text="Effect is what that line did to the net surplus, and the list is sorted by it, biggest first. Income lifts the surplus, so earning more is a gain; spending does the opposite, so a category you spent less on is a gain too — which is why an expense's Effect carries the opposite sign to the direction it moved in. Every line adds up to the change in the table you came from, with nothing left out. A ▸ opens the entries behind a category."
            />
          </div>
          {yoyDetail.rows.length === 0 ? <div className="yoyd-none">
            {`Nothing moved. Every income source and expense category came to the same total in ${yoyDetail.cur.year} as in ${yoyDetail.prev.year}.`}
          </div> : <div
            // Not .hscroll. That wrapper exists to give a too-wide table its own
            // scrollport, and it brought a max-height with it — so the sheet
            // scrolled, and the table scrolled inside it, and the sticky Done
            // bar covered whatever the inner scroll happened to be showing. The
            // table is fixed-layout now and never outruns its width, so there is
            // nothing to scroll horizontally and no reason for a second
            // scrollport: the sheet is the only thing that scrolls. Without
            // scrolling there is nothing for tabIndex to do either.
            className="yoyd-table-wrap"
          >
            {// A real table, and a fixed one. Auto layout sizes columns from
          // their content, so `max-width` on a cell is a suggestion it is free
          // to ignore: eleven movers with a long description wanted 581px of
          // the 552px this sheet has, and the Effect column — the one the
          // reader opened this for — was what went over the edge. Fixed layout
          // takes the widths from the colgroup below instead, so a long name
          // ellipsizes inside its cell rather than pushing the money out of
          // the sheet, at every width and for any household.
          //
          // The roles are redundant while this is a table and are the point at
          // narrow widths, where the CSS reflows it to a grid: changing an
          // element's display drops the implicit table semantics from the
          // accessibility tree, and these put them back.
          <table className="forecast-table yoy-table" role="table">
            <colgroup>
              <col className="yoyd-col-name" />
              <col className="yoyd-col-year" />
              <col className="yoyd-col-year" />
              <col className="yoyd-col-effect" />
            </colgroup>
            <thead>
              <tr className="thead-row" role="row">
                <th className="yoy-th-desc" role="columnheader">Line</th>
                <th className="yoy-th-num yoyd-year-col" role="columnheader">{yoyDetail.prev.year}</th>
                <th className="yoy-th-num yoyd-year-col" role="columnheader">{yoyDetail.cur.year}</th>
                <th className="yoy-th-num" role="columnheader">Effect</th>
              </tr>
            </thead>
            <tbody>
              {(yoyShowAll ? yoyDetail.rows : yoyDetail.rolled).map((r) => {
              const rowKey = r.kind + "|" + r.name;
              const open = !!yoyOpenRows[rowKey];
              const kids = r.kind === "other" ? [] : r.children || [];
              return <React.Fragment key={rowKey}>
                <tr className={"yoy-tr" + (r.kind === "other" ? " yoyd-tr--other" : "")} role="row">
                  <td className="yoy-td-desc" role="cell">
                    <div className="yoyd-name-row">
                      {// The triangle hangs in a gutter the cell reserves for
                      // it, rather than sitting in the flow with an empty
                      // spacer on the rows that have none. In the flow it
                      // indented only the name, leaving the kind and the two
                      // amounts under it starting 18px further left — so each
                      // row had two left edges, and the rows with a triangle
                      // made the mismatch obvious.
                      kids.length ? <button
                        type="button"
                        className="yoyd-expand"
                        aria-expanded={open ? "true" : "false"}
                        aria-label={`${open ? "Hide" : "Show"} the entries behind ${r.name}`}
                        onClick={() => setYoyOpenRows((prev) => ({ ...prev, [rowKey]: !prev[rowKey] }))}
                      >
                        {open ? "\u25BE" : "\u25B8"}
                      </button> : null
}
                      <span className="yoyd-name" title={r.name}>{r.name}</span>
                      {r.kind !== "other" && r.prev === 0 && <span className="yoy-tag yoy-tag--new">New</span>}
                      {r.kind !== "other" && r.cur === 0 && <span className="yoy-tag yoy-tag--gone">
                        Gone
                      </span>}
                    </div>
                    <span className="yoyd-kind">
                      {r.kind === "other" ? `${r.restCount} smaller lines` : r.kind === "income" ? "Income" : "Expense"}
                      {kids.length ? ` \u00b7 ${kids.length} moved` : ""}
                    </span>
                    {// The two year columns, folded into the name cell. A phone
                    // is 361px of usable sheet and the four columns want 421 —
                    // and the one that would have gone over the edge is Effect,
                    // which is what the reader opened this for. Hidden on
                    // anything wider, where the columns themselves show.
                    <span className="cf-text-mono-13 yoyd-inline-amts">
                      {`${fmt(r.prev)} \u2192 ${fmt(r.cur)}`}
                    </span>
}
                  </td>
                  <td className="cf-text-mono-13 yoy-num yoyd-year-col" role="cell">{fmt(r.prev)}</td>
                  <td className="cf-text-mono-13 yoy-num yoyd-year-col" role="cell">{fmt(r.cur)}</td>
                  <td
                    role="cell"
                    className={"cf-text-mono-13 yoy-num yoyd-effect-td " + (r.effect > 0 ? "yoy-delta-pos" : "yoy-delta-neg")}
                  >
                    {// A bar rather than a fifth number: the figure beside it
                    // already says how much, and what a reader wants from a
                    // sorted list is how far its top outruns the rest. Drawn
                    // behind the figure and scaled to the largest effect in
                    // the list, not to the total — two lines that each moved
                    // the surplus by half of it should both read as big.
                    <span
                      className={"yoyd-fill" + (r.effect >= 0 ? " yoyd-fill--pos" : " yoyd-fill--neg")}
                      aria-hidden="true"
                      style={{ width: `${yoyDetail.peak ? Math.max(3, Math.round(Math.abs(r.effect) / yoyDetail.peak * 100)) : 0}%` }}
                    />
}
                    <span className="yoyd-effect-val">{fmt(r.effect, true)}</span>
                  </td>
                </tr>
                {open && kids.map((k) => <tr
                  key={rowKey + "|" + k.name}
                  className="yoy-tr yoyd-child-tr"
                  role="row"
                >
                  <td className="yoy-td-desc yoyd-child-td" role="cell">
                    <div className="yoyd-name-row">
                      <span className="yoyd-name" title={k.name}>{k.name}</span>
                      {k.prev === 0 && <span className="yoy-tag yoy-tag--new">New</span>}
                      {k.cur === 0 && <span className="yoy-tag yoy-tag--gone">Gone</span>}
                    </div>
                    <span className="cf-text-mono-13 yoyd-inline-amts">
                      {`${fmt(k.prev)} \u2192 ${fmt(k.cur)}`}
                    </span>
                  </td>
                  <td className="cf-text-mono-13 yoy-num yoyd-year-col" role="cell">{fmt(k.prev)}</td>
                  <td className="cf-text-mono-13 yoy-num yoyd-year-col" role="cell">{fmt(k.cur)}</td>
                  <td
                    role="cell"
                    className={"cf-text-mono-13 yoy-num yoyd-effect-td " + (k.effect > 0 ? "yoy-delta-pos" : "yoy-delta-neg")}
                  >
                    <span className="yoyd-effect-val">{fmt(k.effect, true)}</span>
                  </td>
                </tr>)}
              </React.Fragment>;
            })}
            </tbody>
            <tfoot>
              <tr className="yoy-foot" role="row">
                <td className="yoy-td-desc" role="cell">
                  Net surplus
                  <span className="cf-text-mono-13 yoyd-inline-amts">
                    {`${fmt(yoyDetail.prev.surplus, true)} \u2192 ${fmt(yoyDetail.cur.surplus, true)}`}
                  </span>
                </td>
                <td className="cf-text-mono-13 yoy-num yoyd-year-col" role="cell">
                  {fmt(yoyDetail.prev.surplus, true)}
                </td>
                <td className="cf-text-mono-13 yoy-num yoyd-year-col" role="cell">
                  {fmt(yoyDetail.cur.surplus, true)}
                </td>
                <td
                  className={"cf-text-mono-13 yoy-num " + (yoyDetail.delta > 0 ? "yoy-delta-pos" : yoyDetail.delta < 0 ? "yoy-delta-neg" : "")}
                  data-yoyd-total={true}
                  role="cell"
                >
                  <span className="yoyd-effect-val">{fmt(yoyDetail.delta, true)}</span>
                </td>
              </tr>
            </tfoot>
          </table>
}
          </div>}
          {yoyDetail.restCount > 0 && <div className="yoyd-showall-row">
            <button
              type="button"
              className="cf-btn cf-btn--secondary cf-btn--sm"
              aria-expanded={yoyShowAll ? "true" : "false"}
              onClick={() => setYoyShowAll((v) => !v)}
            >
              {yoyShowAll ? `Show the ${yoyDetail.rolled.length - 1} biggest` : `Show all ${yoyDetail.rows.length} lines`}
            </button>
          </div>}
          {yoyDetail.hasTransfers && <div className="yoyd-foot-note">
            One of these years has transfers in it. A transfer is neither income nor an expense, so it moves the balance without touching the net surplus above — which is why none appear here.
          </div>}
          <div className="yoyd-done-row">
            <button onClick={closeYoyDetail} className="cf-btn cf-btn--primary fw-700 btn-pad-24">
              Done
            </button>
          </div>
        </div>
      </div>}
      {// The shared-view toggle stays here: it changes *what* you are reading, so
    // it belongs above the reading. Customize changes the page itself and now
    // sits at its foot — see .dash-foot.
    <div className="dash-toolbar" data-noprint={true}>
      {showCustomize && <div
        className="modal-overlay"
        role="dialog"
        aria-modal="true"
        aria-label="Customize dashboard"
      >
        <div className="modal-card customize-modal-card" onClick={(e) => e.stopPropagation()}>
          <SheetHandle onDismiss={() => setShowCustomize(false)} />
          <div className="customize-title">{view === "reports" ? "Customize Reports" : "Customize Today"}</div>
          <div className="customize-note">
            {`Everything ticked here is on ${view === "reports" ? "Reports" : "Today"}, in this order. Untick a panel to take it off the page — nothing is hidden behind a tap.`}
          </div>
          <div className="customize-list">
            {pageOrder.map((id, idx) => {
          const w = DASH_WIDGET_DEFS.find((x) => x.id === id);
          if (!w) return null;
          const move = (dir) => {
            haptic();
            const next = [...pageOrder];
            const j = idx + dir;
            if (j < 0 || j >= next.length) return;
            [next[idx], next[j]] = [next[j], next[idx]];
            // The other page's order is kept as it was, after this one's.
            setDashOrder([...next, ...dashOrderEff.filter((x) => !PAGE_IDS.includes(x))]);
          };
          const item = <div
            key={id}
            className="customize-item"
            style={{
            background: dashHidden[id] ? "transparent" : "var(--stripe)"
          }}
          >
            <input
              type="checkbox"
              checked={!dashHidden[id]}
              onChange={(e) => setDashHidden((prev) => ({ ...prev, [id]: !e.target.checked }))}
              className="customize-checkbox"
            />
            <span className="customize-label" style={{ opacity: dashHidden[id] ? 0.5 : 1 }}>{w.label}</span>
            <button
              aria-label="Move up"
              className="wm-arrow"
              style={{ opacity: idx === 0 ? 0.3 : 1 }}
              disabled={idx === 0}
              onClick={() => move(-1)}
            >
              ↑
            </button>
            <button
              aria-label="Move down"
              className="wm-arrow"
              style={{ opacity: idx === pageOrder.length - 1 ? 0.3 : 1 }}
              disabled={idx === pageOrder.length - 1}
              onClick={() => move(1)}
            >
              ↓
            </button>
          </div>;
          return item;
        })}
          </div>
          <div className="customize-done-row">
            <button
              onClick={() => setShowCustomize(false)}
              className="cf-btn cf-btn--primary fw-700 btn-pad-24"
            >
              Done
            </button>
          </div>
        </div>
      </div>}
      {view === "today" && entries.length === 0 && <OnboardingWizard
        yearConfigs={yearConfigs}
        setYearConfigs={setYearConfigs}
        addEntry={addEntry}
        categories={categories}
        setTab={setTab}
      />}
      {users.length > 1 && <div className="dash-customize-row" data-noprint={true}>
        <PillToggle
          options={[{ id: false, label: "My entries" }, { id: true, label: "All users" }]}
          value={sharedView}
          onChange={setSharedView}
          size="sm"
        />
      </div>}
    </div>
}
      {(() => {
      const GLANCE_IDS = ["balanceToday", "safeToSpend", "nextLow", "dueMonth"];
      const visible = pageOrder.filter((id) => !dashHidden[id] && !(GLANCE_IDS.includes(id) && (!glance || entries.length === 0)));
      const sizeOf = (id) => (DASH_WIDGET_DEFS.find((w) => w.id === id) || {}).size || "full";
      // Rows, not widgets: thirds pack three across and halves two, so the
      // pairing has to be decided over the visible list rather than per
      // widget — a hidden half would otherwise leave its partner alone in a
      // two-column grid.
      const rows = [];
      // Today on a wide screen reads as two columns (review §2.2): Upcoming
      // on the left, and beside it what the app noticed — drifted bills,
      // ending-soon, what changed, net worth. Below 1200px the same block is
      // one column again (CSS), in the order Customize gave it.
      const SIDE_IDS = ["drift", "endingSoon", "monthlyBrief", "netWorth"];
      const sideIds = view === "today" && visible.includes("upcoming") ? visible.filter((id) => SIDE_IDS.includes(id)) : [];
      const sideEls = sideIds.map((id) => [id, WIDGET_RENDER[id]()]).filter(([, el]) => el);
      let i = 0;
      while (i < visible.length) {
        const id = visible[i], sz = sizeOf(id);
        if (sideIds.includes(id)) {
          i += 1;
          continue;
        }
        if (id === "upcoming" && sideEls.length) {
          rows.push(<div key="dash-columns" className="dash-columns">
            <div className="dash-col-main">{WIDGET_RENDER[id]()}</div>
            <div className="dash-col-side" aria-label="Alerts and insights" role="region">
              {sideEls.map(([sid, el]) => <React.Fragment key={sid}>{el}</React.Fragment>)}
            </div>
          </div>);
          i += 1;
          continue;
        }
        if (sz === "third") {
          const run = [id];
          while (run.length < 3 && i + run.length < visible.length && sizeOf(visible[i + run.length]) === "third") run.push(visible[i + run.length]);
          rows.push(<div key={run.join("_")} className="glance-grid" data-cols={run.length}>
            {run.map((rid) => <React.Fragment key={rid}>{WIDGET_RENDER[rid]()}</React.Fragment>)}
          </div>);
          i += run.length;
        } else if (sz !== "full" && i + 1 < visible.length && sizeOf(visible[i + 1]) !== "full" && sizeOf(visible[i + 1]) !== "third") {
          const id2 = visible[i + 1], sz2 = sizeOf(id2);
          // The split is named rather than written as a track list, so the
          // stylesheet owns the columns. It used to arrive as an inline style,
          // which outranks every layer and is why the mobile override needed
          // !important — the last two in the file.
          const split = sz === "wide" && sz2 === "narrow" ? "wide-narrow" : sz === "narrow" && sz2 === "wide" ? "narrow-wide" : "even";
          rows.push(<div key={id + "_" + id2} className="chart-grid" data-split={split}>
            {WIDGET_RENDER[id]()}
            {WIDGET_RENDER[id2]()}
          </div>);
          i += 2;
        } else if (sz !== "full") {
          rows.push(<div key={id} className="chart-grid" data-split="single">{WIDGET_RENDER[id]()}</div>);
          i += 1;
        } else {
          rows.push(<React.Fragment key={id}>{WIDGET_RENDER[id]()}</React.Fragment>);
          i += 1;
        }
      }
      // Today is one page. It used to lead with eight panels and keep the
      // rest behind a "More on 2026" disclosure, which made a short page —
      // 1.6 screens — cost a tap to finish reading, and made the panels you
      // had chosen in Customize into panels the page had chosen for you.
      // Scrolling is cheaper than that tap, and Customize is already the
      // honest control: untick a panel and it is gone, everywhere, for good.
      //
      // The foot of Today is the way to change what is on it — something you
      // reach for having read the page, not before.
      const foot = <div key="dash-foot" className="dash-foot dash-customize-row" data-noprint={true}>
        {// A doorway with something behind it: the year's totals and where
        // most of it goes, rather than a bare link that read as unfinished.
        view === "today" && entries.length > 0 && <button className="dash-foot-reports" onClick={() => setTab("reports")}>
          <span className="dash-foot-reports-title">{"Reports \u203a"}</span>
          <span className="dash-foot-reports-sub">
            {`${activeYear}: ${fmt(totalIncome)} in \u00b7 ${fmt(totalExpense)} out`}
            {catTotals.length > 0 && ` \u00b7 most on ${catTotals[0][0]}`}
          </span>
        </button>}
        {entries.length > 0 && <button className="dash-foot-customize" onClick={() => setShowCustomize(true)}>
          {view === "today" ? "\u2699 Customize Today" : "\u2699 Customize"}
        </button>}
      </div>;
      return [...rows, foot];
    })()}
    </div>;
  }
