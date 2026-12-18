// The Flow tab's Budget view: month picker, notices and the lens switch.
import { centsToDollars } from "../lib/migrate.js";
import { isInflowEvent, isOutflowEvent } from "../lib/dates.js";
import { downloadCSV, fmt, printView } from "../lib/format.js";
import { ExportBar } from "./export-bar.js";
import { MONTHS, haptic } from "../lib/app-data.js";
import { CategoryDetailSheet, KpiCard, MonthPicker } from "./primitives.js";
import { ContextMenu } from "./forms.js";
import { Icon } from "./icon.js";
import { renderMoveMoney, renderEnvelopeEditor, renderEnvelopeLens } from "./budget-envelopes.js";
import { renderListLens } from "./budget-list.js";
import { useBudgetModel } from "./budget-model.js";
import type { BudgetViewProps } from "./budget-model.js";
  export function BudgetView(props: BudgetViewProps) {
    const m = useBudgetModel(props);
    const { pushUndo, monthIdx, setMonthIdx, alertThreshold, globalSearch, budgetTargets, setBudgetTargets, activeYear, onAddNextYear, logActivity, lens, showSwipeCoach, dismissSwipeCoach, restoreSkipped, openAddEntry, summaries, s, ps, yoyDeltaSub, gq, matchingMonths, setShowBvaModal, monthSummaryOpen, setMonthSummaryOpen, selIds, clearSel, markSelectedPaid, setBvaModalData, bvaCtxMenu, setBvaCtxMenu, setMoveMoney, bvaOpenRows, setBvaOpenRows, openBvaDetail, closeBvaDetail, bvaDetail, monthEvents, skippedThisMonth, selTotal, calendar, renderCalendar, handleTouchStart, handleTouchEnd } = m;
    return <div className="cf-page" onTouchStart={handleTouchStart} onTouchEnd={handleTouchEnd}>
      {selIds.size > 0 && lens === "list" && <div className="budget-bulkbar budget-bulkbar--accent">
        <span className="budget-bulkbar-count">{selIds.size}{" selected"}</span>
        <span className="budget-bulkbar-total">{fmt(selTotal, true)}</span>
        <button onClick={markSelectedPaid} className="budget-bulk-markpaid-btn">
          ✓ Mark paid (
          {MONTHS[monthIdx]}
          )
        </button>
        <button onClick={clearSel} aria-label="Clear selection" className="budget-bulk-clear-btn">
          Clear
        </button>
      </div>}
      <MonthPicker
        value={monthIdx}
        onChange={(v) => {
            setMonthIdx(v);
          }}
        noMargin={false}
        // Which months close below the alert threshold, so the strip marks
        // them rather than making you open each one to find out.
        monthCloses={summaries.map((m) => m.close)}
        alertThreshold={alertThreshold}
        matchingMonths={true && gq ? matchingMonths : null}
        onAddNextYear={onAddNextYear}
        nextYear={onAddNextYear ? activeYear + 1 : null}
        year={activeYear || (new Date()).getFullYear()}
      />
      {(lens === "list" || lens === "calendar") && skippedThisMonth.length > 0 && <div
        className="notice notice--sm"
        data-tone="warn"
        role="status"
        data-noprint={true}
      >
        <div className="cf-row cf-gap-8 cf-wrap items-center">
          <Icon name="clock" size={12} className="shrink-0" />
          <span>
            {skippedThisMonth.length}
            {" occurrence"}
            {skippedThisMonth.length !== 1 ? "s" : ""}
            {" skipped in "}
            {MONTHS[monthIdx]}
            :
          </span>
          {skippedThisMonth.map((s) => <span
            key={s.occId}
            className="cf-row cf-gap-6 budget-skip-chip"
          >
            {s.desc}
            {" ("}
            {s.day}
            )
            <button
              onClick={() => restoreSkipped(s.occId)}
              aria-label={`Restore ${s.desc} on ${MONTHS[s.month]} ${s.day}`}
              title="Restore this occurrence"
              className="link-btn-sm"
            >
              ↺
            </button>
          </span>)}
        </div>
      </div>}
      {lens === "list" && showSwipeCoach && <div className="swipe-coach" data-noprint={true}>
        <span className="cf-row cf-gap-6">
          <Icon name="arrow-right" size={13} className="shrink-0" />
          Tip: swipe left or right on the grid to change months
        </span>
        <button onClick={dismissSwipeCoach} className="gotit-btn">Got it</button>
      </div>}
      {gq && <div className="notice notice--sm" data-tone="warn" role="status">
        <Icon name="search" size={12} className="icon-lead" />
        Filtering by "
        {globalSearch}
        {'" \u2014 '}
        {monthEvents.length}
        {" match"}
        {monthEvents.length !== 1 ? "es" : ""}
        . Clear search to see all entries.
      </div>}
      {// Surplus/Shortfall is the month's balance movement, so when the month
      // holds transfers it deliberately differs from Total Income minus Total
      // Expenses sitting beside it — those two exclude transfers by design.
      // The card says so in its sub-line rather than leaving the reader to
      // find a gap they can't account for; the year-over-year delta gives up
      // its place for that, which only happens in months that have transfers.
      lens !== "bva" && <div className="month-summary">
        {// Two-thirds of a phone screen went by before the first ledger row,
        // and the biggest single item was this: four tiles in a 2x2 grid,
        // ~200px, above the rows they summarise. The line states the month's
        // answer; the tiles are one tap under it, with the year-over-year
        // deltas and the transfer note they carry.
        <button
          className="month-summary-line"
          aria-expanded={monthSummaryOpen ? "true" : "false"}
          onClick={() => { haptic(); setMonthSummaryOpen(!monthSummaryOpen); }}
        >
          <span className="month-summary-lead">
            <strong
              className="cf-text-mono-13"
              style={{ color: s.surplus >= 0 ? "var(--greenDk)" : "var(--red)" }}
            >
              {fmt(s.surplus, true)}
            </strong>
            {s.surplus >= 0 ? " surplus" : " shortfall"}
          </span>
          {/* Review §2.3: the month's four figures on one line where there is
              room for them; the tiles under the chevron keep the deltas. */}
          <span className="month-summary-io">
            {"in "}<strong className="cf-text-mono-13 c-greenDk">{fmt(s.income)}</strong>
            {" \u00B7 out "}<strong className="cf-text-mono-13">{fmt(s.expense)}</strong>
          </span>
          <span className="month-summary-close">
            {"closes "}
            <strong className="cf-text-mono-13">{fmt(s.close)}</strong>
          </span>
          <span className={"month-summary-chev" + (monthSummaryOpen ? " month-summary-chev--open" : "")}>
            <Icon name="chevron-down" size={15} strokeWidth={2.25} />
          </span>
        </button>
}
        {monthSummaryOpen && <div className="kpi-grid">
          <KpiCard
            label="Total Income"
            value={fmt(s.income)}
            color="var(--greenDk)"
            sub={yoyDeltaSub(s.income, ps.income)}
          />
          <KpiCard
            label="Total Expenses"
            value={fmt(s.expense)}
            color="var(--text)"
            sub={yoyDeltaSub(s.expense, ps.expense)}
          />
          <KpiCard
            label="Surplus/Shortfall"
            value={fmt(s.surplus, true)}
            color={s.surplus >= 0 ? "var(--greenDk)" : "var(--red)"}
            sub={s.transfersIn || s.transfersOut ? `incl. ${fmt(s.transfersIn - s.transfersOut, true)} transfers` : yoyDeltaSub(s.surplus, ps.surplus)}
          />
          <KpiCard
            label="Closing Balance"
            value={fmt(s.close)}
            color={s.close < 0 ? "var(--red)" : s.close < alertThreshold ? "var(--amberInk)" : "var(--text)"}
          />
        </div>}
      </div>
}
      {renderListLens(m)}
      {lens === "calendar" && <>
        <div className="forecast-exportbar-row">
          <ExportBar
            onAdd={openAddEntry}
            onCSV={() => {
            const rows = calendar.flat().filter(Boolean).flatMap((d) => d.events.map((ev) => [`${MONTHS[monthIdx]} ${d.day}`, ev.desc, ev.category, isInflowEvent(ev) ? centsToDollars(ev.amount) : "", isOutflowEvent(ev) ? centsToDollars(ev.amount) : "", centsToDollars(d.balance)]));
            downloadCSV(`CashFlow_Budget_${MONTHS[monthIdx]}_Calendar.csv`, rows, ["Date", "Description", "Category", "Income", "Expense", "Balance"]);
          }}
            onPrint={() => printView(`CashFlow Budget - ${MONTHS[monthIdx]} (Calendar)`)}
          />
        </div>
        {renderCalendar()}
      </>}
      {bvaCtxMenu && <ContextMenu
        x={bvaCtxMenu.x}
        y={bvaCtxMenu.y}
        onClose={() => setBvaCtxMenu(null)}
        items={[
            { icon: "\u{1F50D}", label: "Show the expenses", action: () => openBvaDetail(bvaCtxMenu.cat) },
            ...bvaCtxMenu.target > 0 ? [{ icon: "\u21C4", label: "Move money\u2026", action: () => setMoveMoney({ from: bvaCtxMenu.cat, to: "", amount: "", err: "" }) }] : [],
            { icon: "\u270E", label: "Edit target", action: () => {
              setBvaModalData({ cat: bvaCtxMenu.cat, target: bvaCtxMenu.target ? String(centsToDollars(bvaCtxMenu.target)) : "", editCat: bvaCtxMenu.cat, rollover: !!(budgetTargets._rollover || {})[bvaCtxMenu.cat] });
              setShowBvaModal(true);
            } },
            // Removing a target is undoable; editing one is not, deliberately
            // — an edit leaves the new value on screen in a field you can type
            // over, so a toast per save would be noise. A removal leaves
            // nothing behind to correct from.
            { icon: "\u2715", label: "Remove target", action: () => {
              const bk = `${activeYear || (new Date()).getFullYear()}:${monthIdx}`;
              const prevTargets = budgetTargets, removedCat = bvaCtxMenu.cat;
              pushUndo(`Target for "${removedCat}" removed`, () => setBudgetTargets(prevTargets));
              logActivity("target", `Removed the ${MONTHS[monthIdx]} target for ${removedCat}`);
              setBudgetTargets((prev) => {
                const n = { ...prev };
                if (n[bk]) {
                  const m = { ...n[bk] };
                  delete m[bvaCtxMenu.cat];
                  n[bk] = m;
                }
                return n;
              });
            }, danger: true }
          ]}
      />}
      <CategoryDetailSheet
        detail={bvaDetail}
        openRows={bvaOpenRows}
        onToggleRow={(key) => setBvaOpenRows((prev) => ({ ...prev, [key]: !prev[key] }))}
        onClose={closeBvaDetail}
        // A month, where Today's widget asks about a year. Same sheet, and
        // the only thing that changes is the sentence under the total.
        scope={`${MONTHS[monthIdx]} ${activeYear || (new Date()).getFullYear()}`}
        year={activeYear}
      />
      {renderMoveMoney(m)}
      {renderEnvelopeEditor(m)}
      {renderEnvelopeLens(m)}
    </div>;
  }
