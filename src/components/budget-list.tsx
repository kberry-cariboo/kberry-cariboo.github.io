// Budget → List: the month's ledger, with bulk actions and the totals row.
import { centsToDollars } from "../lib/migrate.js";
import { daysInMonth, isInflowEvent, isOutflowEvent } from "../lib/dates.js";
import { downloadCSV, fmt, printView } from "../lib/format.js";
import { ExportBar } from "./export-bar.js";
import { BUDGET_COL_LABELS, MONTHS, haptic } from "../lib/app-data.js";
import { Card, ConfirmDialog, RepeatingDeleteDialog, GridPagination, SheetHandle } from "./primitives.js";
import { ContextMenu, EntryForm } from "./forms.js";
import { Icon } from "./icon.js";
import { OccurrenceEditModal } from "./occurrence-editor.js";
import { TodayLine } from "./today-line.js";
import type { BudgetModel } from "./budget-model.js";

  export function renderListLens(m: BudgetModel) {
    const { apiKey, isOffline, prevYearConfigured, entries, clearOverride, categories, monthIdx, alertThreshold, globalSearch, templates, setTemplates, completed, toggleComplete, activeYear, isMobile, isCoarsePointer, lens, showOccurrenceForm, setShowOccurrenceForm, editingEv, setEditingEv, showEntryForm, setShowEntryForm, editingEntry, setEditingEntry, editingInitial, openOccurrenceEdit, handleOccurrenceSave, skipOccurrence, confirmDelEv, setConfirmDelEv, requestDeleteEntry, confirmDeleteEntry, delEvEntry, delEvEnd, openEntryEdit, openAddEntry, handleEntrySave, s, prevYear, compareYoy, setCompareYoy, yoyActive, gq, budgetCtx, setBudgetCtx, selIds, setSelIds, setPgPage, pgSize, changePageSize, viewCols, dragOverBCol, onBColDragStart, onBColDragOver, onBColDrop, moveBCol, clearSel, monthEvents, period1, period2, monthPg, pagedPeriod1, pagedPeriod2, todayMarkerId, renderEventRow, renderPeriodHdr, renderMonthlyMobileCards, renderYoyCompare } = m;
    return lens === "list" && <div className="budget-list-lens">
        <div className={"budget-toolbar-row" + (prevYearConfigured ? "" : " budget-toolbar-row--end")}>
          {prevYearConfigured && <button
            onClick={() => {
            haptic();
            setCompareYoy((v) => !v);
          }}
            aria-pressed={compareYoy}
            title={`Compare ${MONTHS[monthIdx]} ${activeYear} with ${prevYear}`}
            data-noprint={true}
            className={"cf-btn cf-btn--secondary cf-btn--sm cf-btn--iconrow-sm" + (compareYoy ? " yoy-toggle-active" : "")}
          >
            <Icon name="chart-grouped" size={12} />
            {`Compare ${prevYear}`}
          </button>}
          <ExportBar
            onAdd={openAddEntry}
            onCSV={() => {
            const rows = monthEvents.map((ev) => [`${MONTHS[monthIdx]} ${ev.day}`, ev.desc, ev.category, isInflowEvent(ev) ? centsToDollars(ev.amount) : "", isOutflowEvent(ev) ? centsToDollars(ev.amount) : "", centsToDollars(ev.balance)]);
            downloadCSV(`CashFlow_Budget_${MONTHS[monthIdx]}_Monthly.csv`, rows, ["Date", "Description", "Category", "Income", "Expense", "Balance"]);
          }}
            onPrint={() => printView(`CashFlow Budget - ${MONTHS[monthIdx]} (Monthly)`)}
          />
        </div>
        {yoyActive && renderYoyCompare()}
        {isMobile ? renderMonthlyMobileCards() : <Card className="cf-card--flush">
          <div
            className="hscroll hscroll--paged"
            tabIndex={0}
            role="region"
            aria-label="Monthly budget table"
          >
            <table className="forecast-table budget-monthly-table">
              {(() => {
        const allIds = [...pagedPeriod1, ...pagedPeriod2].map((e) => e.id);
        return <thead>
          <tr className="thead-row">
            <th className="budget-col-checkbox budget-th-checkbox" aria-label="Select all rows">
              {(() => {
          const allSel = allIds.length > 0 && allIds.every((id) => selIds.has(id));
          const someSel = allIds.some((id) => selIds.has(id));
          return <button
            onClick={() => {
                if (allSel) clearSel();
                else setSelIds(new Set(allIds));
              }}
            role="checkbox"
            aria-checked={allSel}
            aria-label={allSel ? "Deselect all rows" : "Select all rows"}
            title={allSel ? "Deselect all" : "Select all"}
            className="budget-selectall-btn"
            style={{
                border: allSel ? "none" : "1.5px solid rgba(255,255,255,0.4)",
                background: allSel ? "var(--navy)" : someSel ? "rgba(255,255,255,0.25)" : "transparent",
                boxShadow: allSel ? "0 0 0 1.5px #fff" : "none"
              }}
          >
            {allSel ? "\u2713" : someSel ? "\u2013" : ""}
          </button>;
        })()}
            </th>
            <th className="budget-col-day budget-th-day">Day</th>
            {viewCols.map((col) => <th
              key={col}
              draggable={!isCoarsePointer && col !== "amount"}
              tabIndex={0}
              aria-label={`${BUDGET_COL_LABELS[col]} column${isCoarsePointer || col === "amount" ? "" : " — press left or right arrow to reorder"}`}
              onKeyDown={(e) => {
              if (e.key === "ArrowLeft") {
                e.preventDefault();
                moveBCol(col, -1);
              } else if (e.key === "ArrowRight") {
                e.preventDefault();
                moveBCol(col, 1);
              }
            }}
              onDragStart={() => onBColDragStart(col)}
              onDragOver={(e) => onBColDragOver(e, col)}
              onDrop={() => onBColDrop(col)}
              className={(col === "category" ? "budget-col-cat budget-col-category" : `budget-col-${col}`) + " budget-th-col"}
              style={{
              textAlign: ["income", "expense", "balance", "amount"].includes(col) ? "right" : "left",
              background: dragOverBCol === col ? "#3d5570" : "var(--navy)"
            }}
            >
              {BUDGET_COL_LABELS[col]}
            </th>)}
            <th className="budget-th-actions" aria-label="Actions" />
          </tr>
        </thead>;
      })()}
              <tbody>
                <tr className="openbal-row">
                  {// No background of their own: .openbal-row paints the row, and these two
      // were left painting --amberLt from an earlier design where the whole
      // row was amber. Against the row's --stripe that is a 68px cream block
      // at its head, in both themes. The totals row below does the same thing
      // with --navy on a navy row, which is why only this one shows a seam.
      <td className="budget-col-checkbox budget-spacer-td" />
}
                  <td className="budget-col-day budget-day-spacer-td" />
                  {viewCols.map((col) => {
        if (col === "balance") return <td
          key={col}
          className="budget-col-balance cf-text-mono-13 budget-balance-td"
          style={{ color: s.open < 0 ? "var(--red)" : s.open < alertThreshold ? "var(--amberInk)" : "var(--text)" }}
        >
          {fmt(s.open)}
        </td>;
        if (col === "desc") return <td key={col} className="budget-col-desc budget-label-cell">
          Opening Balance
        </td>;
        const cls = col === "category" ? "budget-col-cat budget-col-category" : `budget-col-${col}`;
        return <td key={col} className={`${cls} pad-8-14`} />;
      })}
                  <td className="budget-th-actions" />
                </tr>
                {pagedPeriod1.length > 0 && <>
                  {renderPeriodHdr(`${MONTHS[monthIdx]} 1\u201314`)}
                  {pagedPeriod1.map((ev, i) => <React.Fragment key={ev.id}>
                    {ev.id === todayMarkerId && <TodayLine span={viewCols.length + 3} />}
                    {renderEventRow(ev, i)}
                  </React.Fragment>)}
                </>}
                {pagedPeriod2.length > 0 && <>
                  {renderPeriodHdr(`${MONTHS[monthIdx]} 15\u2013${daysInMonth(monthIdx, activeYear)}`)}
                  {pagedPeriod2.map((ev, i) => <React.Fragment key={ev.id}>
                    {ev.id === todayMarkerId && <TodayLine span={viewCols.length + 3} />}
                    {renderEventRow(ev, i)}
                  </React.Fragment>)}
                </>}
                {period1.length === 0 && period2.length === 0 && <tr>
                  <td colSpan={viewCols.length + 3} className="budget-empty-msg">
                    {gq ? `No entries match "${globalSearch}" in ${MONTHS[monthIdx]}. Try another month \u2014 matching months are marked above.` : `No entries scheduled for ${MONTHS[monthIdx]} ${activeYear}.`}
                  </td>
                </tr>}
                {todayMarkerId === "AFTER_ALL" && monthPg.safePage === monthPg.totalPages - 1 && <TodayLine span={viewCols.length + 3} />}
                <tr className="budget-totals-row">
                  <td
                    className="budget-col-checkbox budget-spacer-td bg-navy"
                  />
                  <td className="budget-col-day budget-day-spacer-td bg-navy" />
                  {viewCols.map((col) => {
        // The In and Out cells sum what the columns above them actually show,
        // transfers included — this is the ledger's own footer, not the
        // activity totals. They used to print s.income/s.expense, which leave
        // transfers out (see getMonthSummaries), so a month with one $500
        // transfer out showed a $5,180 column of figures under a $4,680
        // total. The Surplus cell is the balance movement, so the three cells
        // reconcile with each other and with the Closing Balance above.
        if (col === "desc") return <td key={col} className="budget-col-desc budget-totals-label">
          Monthly Totals
        </td>;
        if (col === "category") return <td
          key={col}
          className="budget-col-cat budget-col-category pad-10-14"
        />;
        if (col === "income") return <td
          key={col}
          className="budget-col-income cf-text-mono-13 budget-totals-amt c-mint"
        >
          {fmt(s.income + s.transfersIn)}
        </td>;
        if (col === "expense") return <td
          key={col}
          className="budget-col-expense cf-text-mono-13 budget-totals-amt c-coral"
        >
          {fmt(s.expense + s.transfersOut)}
        </td>;
        if (col === "amount") return <td
          key={col}
          className="budget-col-amount cf-text-mono-13 budget-totals-amt budget-totals-split"
        >
          <span className="c-mint">{fmt(s.income + s.transfersIn, true)}</span>
          <span className="c-coral">{fmt(-(s.expense + s.transfersOut), true)}</span>
        </td>;
        if (col === "balance") return <td
          key={col}
          className="budget-col-balance cf-text-mono-13 budget-totals-amt"
          style={{ color: s.surplus >= 0 ? "var(--mint)" : "var(--coral)" }}
        >
          {fmt(s.surplus, true)}
        </td>;
        return null;
      })}
                  <td className="budget-th-actions" />
                </tr>
              </tbody>
            </table>
            <GridPagination
              pageInfo={monthPg}
              setPage={setPgPage}
              pageSize={pgSize}
              setPageSize={changePageSize}
              label="events"
            />
          </div>
        </Card>}
        {showEntryForm && <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Entry form"
        >
          <div className="modal-card entryform-modal-card" onClick={(e) => e.stopPropagation()}>
            <SheetHandle
              onDismiss={() => {
          setShowEntryForm(false);
          setEditingEntry(null);
        }}
            />
            <div className="modal-title-lg">{editingEntry ? "Edit Entry" : "Add Entry"}</div>
            <EntryForm
              initial={editingInitial || editingEntry}
              onSave={handleEntrySave}
              onCancel={() => {
              setShowEntryForm(false);
              setEditingEntry(null);
            }}
              categories={categories}
              apiKey={apiKey}
              isOffline={isOffline}
              templates={templates}
              onSaveTemplate={(t) => {
              setTemplates((prev) => [...prev.filter((x) => x.desc !== t.desc), t]);
            }}
            />
          </div>
        </div>}
        {showOccurrenceForm && editingEv && <OccurrenceEditModal
          apiKey={apiKey}
          isOffline={isOffline}
          categories={categories}
          ev={editingEv}
          orig={entries.find((e) => e.id === editingEv.entryId) || {}}
          onSave={handleOccurrenceSave}
          onCancel={() => {
            setShowOccurrenceForm(false);
            setEditingEv(null);
          }}
          onReset={clearOverride ? () => {
            clearOverride(editingEv.id);
            setShowOccurrenceForm(false);
            setEditingEv(null);
          } : null}
          onDelete={() => requestDeleteEntry(editingEv)}
          onEditEntry={() => {
            const ev = editingEv;
            setShowOccurrenceForm(false);
            setEditingEv(null);
            openEntryEdit(ev);
          }}
          onSkip={editingEv.repeats ? () => skipOccurrence(editingEv) : null}
        />}
        {confirmDelEv && delEvEnd && <RepeatingDeleteDialog
          desc={confirmDelEv.desc}
          startDate={delEvEntry?.startDate}
          defaultEnd={delEvEnd}
          onEnd={(d) => confirmDeleteEntry({ endOn: d })}
          onDeleteAll={() => confirmDeleteEntry({ everywhere: true })}
          onCancel={() => setConfirmDelEv(null)}
        />}
        {confirmDelEv && !delEvEnd && <ConfirmDialog
          title="Delete Entry?"
          message={confirmDelEv.repeats ? `This permanently removes "${confirmDelEv.desc}" and every scheduled occurrence in all months — not just this one.` : `This permanently removes "${confirmDelEv.desc}".`}
          confirmLabel="Delete"
          onConfirm={() => confirmDeleteEntry()}
          onCancel={() => setConfirmDelEv(null)}
        />}
        {budgetCtx && <ContextMenu
          x={budgetCtx.x}
          y={budgetCtx.y}
          onClose={() => setBudgetCtx(null)}
          items={[
            {
              icon: completed[budgetCtx.ev.id] ? "\u2610" : "\u2611",
              label: completed[budgetCtx.ev.id] ? "Mark incomplete" : "Mark complete",
              action: () => {
                haptic();
                toggleComplete(budgetCtx.ev.id);
              }
            },
            "---",
            ...budgetCtx.ev.repeats ? [
              { icon: "\u270E", label: "Edit this occurrence", action: () => {
                openOccurrenceEdit(budgetCtx.ev);
              } },
              { icon: "\u21BB", label: "Edit recurring entry", action: () => {
                openEntryEdit(budgetCtx.ev);
              } },
              { icon: "\u23ED", label: "Skip this occurrence", action: () => {
                skipOccurrence(budgetCtx.ev);
              } }
            ] : [
              { icon: "\u270E", label: "Edit entry", action: () => {
                openEntryEdit(budgetCtx.ev);
              } }
            ],
            ...budgetCtx.ev.isOverride ? [{ icon: "\u21BA", label: "Reset occurrence", action: () => {
              clearOverride && clearOverride(budgetCtx.ev.id);
            } }] : [],
            "---",
            { icon: "\u2715", label: "Delete entry", action: () => requestDeleteEntry(budgetCtx.ev), danger: true }
          ]}
        />}
      </div>;
  }
