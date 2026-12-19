// The Budget view's state, handlers and derived figures, shared by its lenses.
import { genId, safeStorage, useContext, useEffect, useMemo, useRef, useState } from "../lib/runtime.js";
import { accountIdOf, daysInMonth, depositShiftNote, expireDateForDelete, getMonthSummaries, isInflowEvent, isOutflowEvent, signedAmount } from "../lib/dates.js";
import { categoryDetail } from "../lib/cat-detail.js";
import { fmt, roundMoney } from "../lib/format.js";
import { DEFAULT_ALERT_THRESHOLD, DEFAULT_BUDGET_COLS, HouseholdContext, MONTHS, accountName, eventMatchesSearch, haptic, mergeAmountCols, useIsCoarsePointer, useIsMobile, useLS, useMediaQuery, varianceTitle } from "../lib/app-data.js";
import { Card, CatChip, GridPagination, HelpTip, LedgerRow, cumulativeRows, getCatColor, paginateRows, useInfiniteScroll } from "./primitives.js";
import { Icon } from "./icon.js";
import { toast } from "../lib/toast.js";
import type { Cents, Entry, FlowRow } from "../types.js";
import { TodayLineCard } from "./today-line.js";
  export interface BudgetViewProps {
    apiKey?: string;
    isOffline?: boolean;
    flow: FlowRow[];
    prevYearFlow?: FlowRow[];
    prevYearConfigured?: boolean;
    openBal: Cents;
    entries?: Entry[];
    setOverride: (...args: any[]) => any;
    clearOverride: (...args: any[]) => any;
    categories: string[];
    categoryColors?: Record<string, any>;
    setEntries: (...args: any[]) => any;
    saveEntryEdit?: any;
    addEntry: (...args: any[]) => any;
    pushUndo?: (...args: any[]) => any;
    flowSub?: string;
    showEnvelopes?: boolean;
    setFlowSub?: (...args: any[]) => any;
    monthIdx: number;
    setMonthIdx: (...args: any[]) => any;
    alertThreshold?: number;
    globalSearch?: string;
    templates?: any[];
    setTemplates?: (...args: any[]) => any;
    budgetTargets?: Record<string, any>;
    setBudgetTargets?: (...args: any[]) => any;
    completed?: Record<string, any>;
    toggleComplete?: (...args: any[]) => any;
    skipOccurrenceAction?: ((occId: any) => void) | null;
    markOccurrencesPaid?: (...args: any[]) => any;
    activeYear?: number;
    budgetColOrder?: string[];
    setBudgetColOrder?: (...args: any[]) => any;
    /** Deletes entries by id: repeating ones that have already run are ended instead (useBudgetActions). */
    deleteEntries?: (ids: any[], opts?: any) => any;
    onAddNextYear?: any;
    skippedOccurrences?: any[];
  }
  export function useBudgetModel({ apiKey = "", isOffline = false, flow, prevYearFlow = [], prevYearConfigured = false, openBal, entries = [], setOverride, clearOverride, categories, categoryColors = {}, setEntries, saveEntryEdit = null, addEntry, pushUndo = () => {
  }, flowSub = "list", showEnvelopes = false, setFlowSub = () => {
  }, monthIdx, setMonthIdx, alertThreshold = DEFAULT_ALERT_THRESHOLD, globalSearch = "", templates = [], setTemplates, budgetTargets = {}, setBudgetTargets, completed = {}, toggleComplete = () => {
  }, markOccurrencesPaid = () => {
  }, activeYear = (new Date()).getFullYear(), budgetColOrder = DEFAULT_BUDGET_COLS, setBudgetColOrder = () => {
  }, deleteEntries = null, onAddNextYear = null, skippedOccurrences = [], skipOccurrenceAction = null }: BudgetViewProps) {
    const isMobile = useIsMobile();
    const isCoarsePointer = useIsCoarsePointer();
    const { logActivity, accounts: hhAccounts } = useContext(HouseholdContext);
    // Which account a row is in, shown only once there is more than one — with
    // a single account it would name the only place the money could be, on
    // every row. It also tells the two halves of an internal transfer apart:
    // in the combined ledger they are the same description twice, once leaving
    // one account and once arriving in the other.
    const acctTag = (ev) => (hhAccounts || []).length > 1
      ? <span className="row-account-tag">{accountName(hhAccounts, accountIdOf(ev))}</span>
      : null;
    // Envelopes is its own destination, so it wins over whichever lens the
    // Flow tab was last left on.
    const lens = showEnvelopes ? "bva" : flowSub;
    const [showSwipeCoach, setShowSwipeCoach] = useState(() => {
      try {
        return window.matchMedia && window.matchMedia("(pointer:coarse)").matches && !localStorage.getItem("cf_coach_swipe");
      } catch (e) {
        return false;
      }
    });
    const dismissSwipeCoach = () => {
      safeStorage.set("cf_coach_swipe", "1");
      setShowSwipeCoach(false);
    };
    const [showOccurrenceForm, setShowOccurrenceForm] = useState(false);
    const [editingEv, setEditingEv] = useState(null);
    const [showEntryForm, setShowEntryForm] = useState(false);
    const [editingEntry, setEditingEntry] = useState(null);
    const [editingInitial, setEditingInitial] = useState(null);
    const openOccurrenceEdit = (ev) => {
      setEditingEv(ev);
      setShowOccurrenceForm(true);
    };
    const handleOccurrenceSave = (data) => {
      if (editingEv && setOverride) {
        setOverride(editingEv.id, { desc: data.desc, amount: data.amount, month: data.month, day: data.day, notes: data.notes || "", attachment: data.attachment || null, actualAmount: data.actualAmount });
      }
      setShowOccurrenceForm(false);
      setEditingEv(null);
    };
    // Skipping removes just this one date from the recurrence — the entry
    // and every other occurrence are untouched. Only meaningful for
    // recurring entries; a one-time entry's only "occurrence" is the entry
    // itself, which is what Delete already covers.
    const skipOccurrence = (ev) => {
      if (!setOverride && !skipOccurrenceAction) return;
      haptic();
      // The action's undo toast says what was skipped; a second toast would
      // only repeat it.
      if (skipOccurrenceAction) skipOccurrenceAction(ev.id);
      else {
        setOverride(ev.id, { skipped: true });
        toast(`Skipped "${ev.desc}" — ${MONTHS[ev.month]} ${ev.day}`);
      }
      setShowOccurrenceForm(false);
      setEditingEv(null);
    };
    const restoreSkipped = (occId) => {
      if (!clearOverride) return;
      clearOverride(occId);
    };
    const [confirmDelEv, setConfirmDelEv] = useState(null);
    const requestDeleteEntry = (ev) => setConfirmDelEv(ev);
    const confirmDeleteEntry = (opts = {}) => {
      if (!confirmDelEv) return;
      const orig = entries.find((e) => e.id === confirmDelEv.entryId);
      const res = deleteEntries ? deleteEntries([confirmDelEv.entryId], opts) : (setEntries((prev) => prev.filter((e) => e.id !== confirmDelEv.entryId)), null);
      setConfirmDelEv(null);
      setShowOccurrenceForm(false);
      setEditingEv(null);
      if (res && res.expired && res.expired.length) toast(`Ended "${orig?.desc || confirmDelEv.desc}" \u2014 earlier dates kept`);
      else toast(`Deleted "${orig?.desc || confirmDelEv.desc}"`);
    };
    const delEvEntry = confirmDelEv ? entries.find((e) => e.id === confirmDelEv.entryId) : null;
    const delEvEnd = delEvEntry && deleteEntries ? expireDateForDelete(delEvEntry) : null;
    const openEntryEdit = (ev) => {
      const orig = entries.find((e) => e.id === ev.entryId);
      if (!orig) return;
      setEditingEntry({ ...orig, _editMonth: ev.month });
      setEditingInitial(orig);
      setShowEntryForm(true);
    };
    const openAddEntry = () => {
      setEditingEntry(null);
      setEditingInitial(null);
      setShowEntryForm(true);
    };
    const handleEntrySave = (data) => {
      if (editingEntry) {
        let finalData = { ...data, id: editingEntry.id };
        delete finalData._editMonth;
        if (saveEntryEdit) saveEntryEdit(editingEntry.id, finalData);
        else setEntries((prev) => prev.map((e) => e.id === editingEntry.id ? finalData : e));
      } else if (addEntry) addEntry(data);
      else setEntries((prev) => [...prev, { ...data, id: genId() }]);
      setShowEntryForm(false);
      setEditingEntry(null);
      setEditingInitial(null);
    };
    const dragRef = useRef(null);
    const justDraggedRef = useRef(false);
    const [draggingId, setDraggingId] = useState(null);
    const [dragOverDay, setDragOverDay] = useState(null);
    const handleDragStart = (e, ev) => {
      dragRef.current = { id: ev.id, fromDay: ev.day, startY: e.clientY, active: false, pointerId: e.pointerId };
    };
    const handleDragMove = (e) => {
      const d = dragRef.current;
      if (!d) return;
      const dy = e.clientY - d.startY;
      if (!d.active && Math.abs(dy) > 6) {
        d.active = true;
        setDraggingId(d.id);
        try {
          e.target.setPointerCapture(d.pointerId);
        } catch (e2) {
          // Pointer capture is an enhancement; drag still works without it.
        }
      }
      if (d.active) {
        e.preventDefault();
        const el = document.elementFromPoint(e.clientX, e.clientY);
        const rowEl = el && el.closest && el.closest("tr[data-day]");
        if (rowEl) {
          const day = parseInt(rowEl.getAttribute("data-day"), 10);
          if (!isNaN(day)) setDragOverDay(day);
        }
      }
    };
    const handleDragEnd = (e) => {
      const d = dragRef.current;
      if (d && d.active) {
        e.stopPropagation();
        if (dragOverDay != null && dragOverDay !== d.fromDay) setOverride(d.id, { day: dragOverDay });
        justDraggedRef.current = true;
        setTimeout(() => {
          justDraggedRef.current = false;
        }, 0);
      }
      dragRef.current = null;
      setDraggingId(null);
      setDragOverDay(null);
    };
    const summaries = useMemo(() => getMonthSummaries(flow, openBal), [flow, openBal]);
    const s = summaries[monthIdx] || summaries[0];
    // month -> category -> expense total, computed once per flow change in a
    // single pass — feeds both this month's BvA actuals and the envelope-
    // rollover carry loop below, which used to re-filter the whole `flow`
    // array per (month, category) pair (O(months * categories * flow.length)
    // on a year with several rollover categories active in December).
    const monthCatExpense = useMemo(() => {
      const byMonth = Array.from({ length: 12 }, () => ({}));
      flow.forEach((ev) => {
        if (ev.type !== "expense") return;
        const m = byMonth[ev.month];
        m[ev.category] = (m[ev.category] || 0) + ev.amount;
      });
      return byMonth;
    }, [flow]);
    const prevYear = (activeYear || (new Date()).getFullYear()) - 1;
    const [compareYoy, setCompareYoy] = useLS("cf_budgetCompareYoy", false);
    const yoyActive = lens === "list" && compareYoy && prevYearConfigured;
    const prevSummaries = useMemo(() => getMonthSummaries(prevYearFlow, 0), [prevYearFlow]);
    const ps = prevSummaries[monthIdx] || { income: 0, expense: 0, surplus: 0 };
    const prevHasData = prevYearFlow.length > 0;
    const yoyDeltaSub = (cur, prev) => {
      if (!yoyActive || !prevHasData) return null;
      const d = roundMoney((cur - prev));
      const sign = d > 0 ? "▲ " : d < 0 ? "▼ " : "";
      return `${sign}${fmt(Math.abs(d))} vs ${prevYear}`;
    };
    const yoyRows = useMemo(() => {
      if (!yoyActive) return [];
      const norm = (str) => (str || "").toLowerCase().trim();
      const r2 = (n) => roundMoney(n);
      const map = new Map();
      const add = (ev, key) => {
        const k = ev.type + "|" + norm(ev.desc);
        const signed = signedAmount(ev);
        let row = map.get(k);
        if (!row) {
          row = { desc: ev.desc, category: ev.category, type: ev.type, cur: 0, prev: 0, day: ev.day };
          map.set(k, row);
        }
        row[key] += signed;
        if (key === "cur" || row.day == null) row.day = ev.day;
      };
      flow.filter((ev) => ev.month === monthIdx).forEach((ev) => add(ev, "cur"));
      prevYearFlow.filter((ev) => ev.month === monthIdx).forEach((ev) => add(ev, "prev"));
      const rows = [...map.values()].map((row) => ({ ...row, cur: r2(row.cur), prev: r2(row.prev), delta: r2(row.cur - row.prev) }));
      rows.sort((a, b) => a.day - b.day || (a.desc || "").localeCompare(b.desc || ""));
      return rows;
    }, [yoyActive, flow, prevYearFlow, monthIdx]);
    const todayDate = new Date();
    const gq = (globalSearch || "").toLowerCase();
    const matchingMonths = useMemo(() => {
      if (!gq) return new Set<number>();
      const s2 = new Set<number>();
      flow.filter((ev) => eventMatchesSearch(ev, gq)).forEach((ev) => s2.add(ev.month));
      return s2;
    }, [gq, flow]);
    useEffect(() => {
      if (!gq) return;
      const arr = [...matchingMonths];
      if (!arr.length) return;
      // "Most recent" month with a match: the latest one up to today (for the
      // current year), falling back to the earliest future match.
      const nowMo = (new Date()).getFullYear() === activeYear ? (new Date()).getMonth() : 11;
      const past = arr.filter((m) => m <= nowMo);
      const target = past.length ? Math.max(...past) : Math.min(...arr);
      if (target !== monthIdx) setMonthIdx(target);
    }, [gq]);
    const [showBvaModal, setShowBvaModal] = useState(false);
    const [budgetCtx, setBudgetCtx] = useState(null);
    // Device-local: whether you want the month's four totals open is a
    // property of the screen you are reading on, like the analysis on Today.
    const [monthSummaryOpen, setMonthSummaryOpen] = useLS("cf_month_summary", false);
    const [selIds, setSelIds] = useState(() => new Set<string>());
    const [pgPage, setPgPage] = useState(0);
    const [pgSize, setPgSize] = useLS("cf_budgetPageSize", "all");
    const [mobileLoaded, setMobileLoaded] = useState(1);
    const changePageSize = (v) => {
      setPgSize(v);
      setPgPage(0);
      setMobileLoaded(1);
    };
    const bCols = Array.isArray(budgetColOrder) && budgetColOrder.length ? budgetColOrder : DEFAULT_BUDGET_COLS;
    const wideTable = useMediaQuery("(min-width: 1200px)");
    const amountMerged = !wideTable;
    // What the table draws: the member's order, with Income and Expense as
    // one signed Amount column below 1200px (mergeAmountCols).
    const viewCols = amountMerged ? mergeAmountCols(bCols) : bCols;
    const [dragBCol, setDragBCol] = useState(null);
    const [dragOverBCol, setDragOverBCol] = useState(null);
    const onBColDragStart = (col) => {
      setDragBCol(col);
    };
    const onBColDragOver = (e, col) => {
      e.preventDefault();
      setDragOverBCol(col);
    };
    const onBColDrop = (col) => {
      if (!dragBCol || dragBCol === col) return;
      const arr = [...bCols];
      const from = arr.indexOf(dragBCol), to = arr.indexOf(col);
      arr.splice(from, 1);
      arr.splice(to, 0, dragBCol);
      setBudgetColOrder(arr);
      setDragBCol(null);
      setDragOverBCol(null);
    };
    // Keyboard alternative to drag-reordering the columns.
    const moveBCol = (col, dir) => {
      const arr = [...bCols];
      const from = arr.indexOf(col), to = from + dir;
      if (from < 0 || to < 0 || to >= arr.length) return;
      arr.splice(from, 1);
      arr.splice(to, 0, col);
      setBudgetColOrder(arr);
    };
    const toggleSel = (id) => setSelIds((prev) => {
      const n = new Set(prev);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
    const clearSel = () => setSelIds(new Set());
    const markSelectedPaid = () => {
      try {
        const ids = [...selIds].filter((id) => !completed[id]);
        if (!ids.length) {
          toast("Nothing unpaid in selection", "error");
          return;
        }
        markOccurrencesPaid(ids);
        haptic();
        toast(`Marked ${ids.length} item${ids.length !== 1 ? "s" : ""} paid for ${MONTHS[monthIdx]}`);
        clearSel();
      } catch (err: any) {
        toast("Bulk update failed: " + err.message, "error");
      }
    };
    useEffect(() => {
      clearSel();
    }, [monthIdx, flowSub, activeYear]);
    const [bvaModalData, setBvaModalData] = useState<{ cat: string; target: string; editCat: string | null; rollover?: boolean; err?: string }>({ cat: "", target: "", editCat: null });
    const [bvaCtxMenu, setBvaCtxMenu] = useState(null);
    // "Move money…" (review §2.4): lower one envelope's target for this month
    // and raise another's by the same amount, so the month's plan total holds.
    const [moveMoney, setMoveMoney] = useState<{ from: string; to: string; amount: string; err: string } | null>(null);
    // Which envelope's breakdown is open. The row says Housing is $4,183.32
    // of $4,183.32 and stops there; the payments behind it were two screens
    // away, in Flow, behind a filter set by hand — the same gap Today's
    // category widget had, one scope down.
    const [bvaDetailCat, setBvaDetailCat] = useState(null);
    const [bvaOpenRows, setBvaOpenRows] = useState({});
    const openBvaDetail = (cat) => { setBvaOpenRows({}); setBvaDetailCat(cat); };
    const closeBvaDetail = () => { setBvaOpenRows({}); setBvaDetailCat(null); };
    // Escape closes it, as it does every other reading surface in the app.
    useEffect(() => {
      if (bvaDetailCat === null) return;
      const h = (e) => { if (e.key === "Escape") closeBvaDetail(); };
      window.addEventListener("keydown", h);
      return () => window.removeEventListener("keydown", h);
    }, [bvaDetailCat]);
    // Scoped to the month on screen, and scoped the same way the row's own
    // total is: monthCatExpense sums `flow` by ev.month, so this filters
    // `flow` by ev.month and nothing else. A breakdown that does not add up
    // to the figure the reader pressed is worse than no breakdown.
    const bvaDetail = useMemo(
      () => (bvaDetailCat === null ? null
        : categoryDetail(flow.filter((ev) => ev.month === monthIdx), bvaDetailCat)),
      [flow, monthIdx, bvaDetailCat]
    );
    const monthEvents = useMemo(() => flow.filter((ev) => ev.month === monthIdx && eventMatchesSearch(ev, gq)), [flow, monthIdx, gq]);
    // Skipped occurrences never enter `flow` at all, so this is the only way
    // to find (and undo) one — surfaced only for the currently-viewed month
    // to keep it relevant rather than a growing year-long list.
    const skippedThisMonth = useMemo(() => skippedOccurrences.filter((s) => s.month === monthIdx), [skippedOccurrences, monthIdx]);
    const period1 = monthEvents.filter((ev) => ev.day <= 14);
    const period2 = monthEvents.filter((ev) => ev.day > 14);
    // Monthly grid is paginated (bounded rows-per-page) rather than internally
    // scrolling — period1/period2 above stay as the "does this month have any
    // events at all" source of truth; the paged-* variants below are what
    // actually get rendered, re-split by period so the "Jan 1–14" / "15–31"
    // section headers only show when the current page has rows in them.
    const monthPg = isMobile ? cumulativeRows(monthEvents, mobileLoaded, pgSize) : paginateRows(monthEvents, pgPage, pgSize);
    useInfiniteScroll(isMobile && monthPg.hasMore, () => setMobileLoaded((l) => l + 1));
    const pagedPeriod1 = monthPg.rows.filter((ev) => ev.day <= 14);
    const pagedPeriod2 = monthPg.rows.filter((ev) => ev.day > 14);
    const selTotal = monthEvents.filter((ev) => selIds.has(ev.id)).reduce((sum, ev) => sum + signedAmount(ev), 0);
    const _isCurMonth = todayDate.getMonth() === monthIdx && todayDate.getFullYear() === activeYear;
    const todayMarkerId = _isCurMonth ? monthEvents.find((ev) => ev.day >= todayDate.getDate())?.id ?? "AFTER_ALL" : null;
    const isToday = (day) => activeYear === todayDate.getFullYear() && todayDate.getMonth() === monthIdx && todayDate.getDate() === day;
    const isPast = (day) => activeYear < todayDate.getFullYear() || activeYear === todayDate.getFullYear() && (monthIdx < todayDate.getMonth() || monthIdx === todayDate.getMonth() && day < todayDate.getDate());
    const renderEventRow = (ev, i) => {
      const past = isPast(ev.day);
      // A recurring entry appears several times in one month, so its name on
      // its own does not identify the row: five of September's ledger rows are
      // "Fuel". The day is what tells them apart on screen, so it is what
      // tells them apart to a screen reader too.
      const rowName = `${ev.desc}, ${MONTHS[monthIdx]} ${ev.day}`;
      const isDone = !!completed[ev.id];
      const isDragging = draggingId === ev.id;
      const isDropTarget = draggingId != null && draggingId !== ev.id && dragOverDay === ev.day;
      return <tr
        key={ev.id}
        data-day={ev.day}
        onClick={() => {
            if (justDraggedRef.current) return;
            openOccurrenceEdit(ev);
          }}
        onContextMenu={(e) => {
            e.preventDefault();
            setBudgetCtx({ x: e.clientX, y: e.clientY, ev });
          }}
        className="budget-event-tr"
        style={{
            background: selIds.has(ev.id) ? "var(--stripe)" : isDone ? "var(--doneBg)" : past ? "var(--pastBg)" : i % 2 === 0 ? "var(--bgCard)" : "var(--stripe)",
            borderBottom: isDropTarget ? "2px solid var(--primary)" : "1px solid var(--border)",
            // Past rows are tinted, not faded — see pastBg in app-data.js.
            // Drag opacity stays: it's a transient gesture, not a way of
            // presenting content you still have to read.
            opacity: isDragging ? 0.4 : 1
          }}
      >
        <td
          className="budget-col-checkbox budget-col-checkbox--cell"
          onClick={(e) => e.stopPropagation()}
          style={{
          background: isDone ? "var(--doneBg)" : selIds.has(ev.id) ? "var(--stripe)" : i % 2 === 0 ? "var(--bgCard)" : "var(--stripe)",
          boxShadow: isDone ? "inset 3px 0 0 0 var(--greenDk)" : "inset 3px 0 0 0 transparent"
        }}
        >
          <button
            onClick={(e) => {
              e.stopPropagation();
              haptic();
              if (isDone) toggleComplete(ev.id);
              else toggleSel(ev.id);
            }}
            role="checkbox"
            aria-checked={isDone || selIds.has(ev.id)}
            // Named, like the phone card beside it (LedgerRow) and the Entries
            // table's own checkbox — a monthly ledger puts twenty of these on
            // screen, and "Select row" told a screen reader nothing about
            // which row it had landed on.
            aria-label={(isDone ? "Mark unpaid: " : selIds.has(ev.id) ? "Deselect: " : "Select: ") + rowName}
            title={isDone ? "Paid \u2014 click to mark unpaid" : "Select to mark paid"}
            className="cf-checkbtn budget-row-checkbtn"
            style={{
              border: isDone || selIds.has(ev.id) ? "none" : "1.5px solid var(--controlBorder)",
              background: isDone ? "var(--greenDk)" : selIds.has(ev.id) ? "var(--primary)" : "transparent"
            }}
          >
            {isDone ? "\u2713" : selIds.has(ev.id) ? "\u2713" : ""}
          </button>
        </td>
        <td
          className="budget-col-day cf-text-mono-13 budget-day-cell"
          onPointerDown={(e) => handleDragStart(e, ev)}
          onPointerMove={handleDragMove}
          onPointerUp={handleDragEnd}
          onPointerCancel={handleDragEnd}
          title="Drag up/down to reschedule within this month"
          style={{
              color: isDone ? "var(--textLt)" : "var(--textMid)",
              textDecoration: isDone ? "line-through" : "none"
            }}
        >
          {ev.day}
          {ev.depositShifted && <HelpTip
            icon="↤"
            variant="mark"
            label="Deposit date"
            text={depositShiftNote(ev)}
          />}
          <span className="drag-dots">⠿</span>
        </td>
        {viewCols.map((col) => {
          if (col === "desc") return <td
            key={col}
            className="budget-desc-cell budget-col-desc budget-desc-td"
            title={ev.desc}
            style={{
            color: isDone ? "var(--textLt)" : "var(--text)",
            textDecoration: isDone ? "line-through" : "none"
          }}
          >
            {ev.desc}
            {ev.attachment && <span className="attach-indicator" title="Has receipt">
              <Icon name="paperclip" size={11} />
            </span>}
            {ev.isOverride && <span className="override-mark">✎</span>}
            {acctTag(ev)}
          </td>;
          if (col === "category") return <td key={col} className="budget-col-cat">
            <CatChip
              category={ev.category}
              categories={categories}
              categoryColors={categoryColors}
              className="budget-cat-chip"
            />
          </td>;
          if (col === "income") {
            const showHere = isInflowEvent(ev);
            return <td
              key={col}
              className="budget-col-income cf-text-mono-13 budget-amount-td"
              title={showHere ? varianceTitle(ev) : void 0}
              style={{
              color: isDone ? "var(--textLt)" : ev.type === "transfer" ? "var(--accent)" : "var(--greenDk)",
              textDecoration: isDone ? "line-through" : "none"
            }}
            >
              {showHere ? fmt(ev.amount) : ""}
            </td>;
          }
          if (col === "expense") {
            const showHere = isOutflowEvent(ev);
            return <td
              key={col}
              className="budget-col-expense cf-text-mono-13 budget-amount-td"
              title={showHere ? varianceTitle(ev) : void 0}
              style={{
              color: isDone ? "var(--textLt)" : ev.type === "transfer" ? "var(--accent)" : "var(--text)",
              textDecoration: isDone ? "line-through" : "none"
            }}
            >
              {showHere ? fmt(ev.amount) : ""}
            </td>;
          }
          if (col === "amount") {
            const inflow = isInflowEvent(ev);
            return <td
              key={col}
              className="budget-col-amount cf-text-mono-13 budget-amount-td"
              title={varianceTitle(ev)}
              style={{
              color: isDone ? "var(--textLt)" : ev.type === "transfer" ? "var(--accent)" : inflow ? "var(--greenDk)" : "var(--text)",
              textDecoration: isDone ? "line-through" : "none"
            }}
            >
              {fmt(inflow ? ev.amount : -ev.amount, true)}
            </td>;
          }
          if (col === "balance") return <td
            key={col}
            className="budget-col-balance cf-text-mono-13 budget-balance-td"
            style={{
            textDecoration: isDone ? "line-through" : "none",
            color: isDone ? "var(--textLt)" : ev.balance < 0 ? "var(--red)" : ev.balance < alertThreshold ? "var(--amberInk)" : "var(--text)"
          }}
          >
            {fmt(ev.balance)}
          </td>;
          return null;
        })}
        <td className="budget-th-actions" onClick={(e) => e.stopPropagation()}>
          <button
            onClick={(e) => {
              e.stopPropagation();
              setBudgetCtx({ x: e.clientX, y: e.clientY, ev });
            }}
            aria-label={rowName + " actions"}
            title={ev.desc + " actions"}
            className="cf-checkbtn row-menu-btn"
          >
            ⋮
          </button>
        </td>
      </tr>;
    };
    const renderPeriodHdr = (label) => (
      // borderLeft on <tr> (not <td>) so the 3px sits OUTSIDE the cell width,
      // matching exactly how data rows position the green/transparent stripe.
      <tr key={label}>
        <td
          className="budget-col-checkbox budget-spacer-td bg-navy-mid"
        />
        <td colSpan={viewCols.length + 2} className="period-hdr-td">{label}</td>
      </tr>
    );
    const renderPeriodCardHdr = (label) => <div key={label} className="period-hdr-td">{label}</div>;
    const renderEventCard = (ev, opts: { hideDayLabel?: boolean } = {}) => <LedgerRow
      key={ev.id}
      ev={ev}
      alertThreshold={alertThreshold}
      paid={!!completed[ev.id]}
      selected={selIds.has(ev.id)}
      past={isPast(ev.day)}
      // "Day 3" is not how the rest of the app dates a row — the alerts feed
      // and the forecast ledger both print "Sep 3" — and repeated down a
      // phone screen the word is ten copies of something the column header
      // says once on a desktop.
      dateLabel={opts.hideDayLabel ? null : MONTHS[ev.month] + " " + ev.day}
      onTogglePaid={toggleComplete}
      onToggleSelect={toggleSel}
      onOpen={openOccurrenceEdit}
      onMenu={(e, row) => setBudgetCtx({ x: e.clientX, y: e.clientY, ev: row })}
      onSwipeLeft={(row) => skipOccurrence(row)}
      categories={categories}
      categoryColors={categoryColors}
    />;
    const renderMonthlyMobileCards = () => <Card className="cf-card--flush">
      <div className="openbal-card-row">
        <span className="lbl">Opening Balance</span>
        <span
          className="mno mno-700"
          style={{
      color: s.open < 0 ? "var(--red)" : s.open < alertThreshold ? "var(--amberInk)" : "var(--text)"
    }}
        >
          {fmt(s.open)}
        </span>
      </div>
      {period1.length === 0 && period2.length === 0 ? <div className="budget-empty-msg">
        {gq ? `No entries match "${globalSearch}" in ${MONTHS[monthIdx]}. Try another month — matching months are marked above.` : `No entries scheduled for ${MONTHS[monthIdx]} ${activeYear}.`}
      </div> : <
      >
        {pagedPeriod1.length > 0 && <>
          {renderPeriodCardHdr(`${MONTHS[monthIdx]} 1–14`)}
          {pagedPeriod1.map((ev) => <React.Fragment key={ev.id}>
            {ev.id === todayMarkerId && <TodayLineCard />}
            {renderEventCard(ev)}
          </React.Fragment>)}
        </>}
        {pagedPeriod2.length > 0 && <>
          {renderPeriodCardHdr(`${MONTHS[monthIdx]} 15–${daysInMonth(monthIdx, activeYear)}`)}
          {pagedPeriod2.map((ev) => <React.Fragment key={ev.id}>
            {ev.id === todayMarkerId && <TodayLineCard />}
            {renderEventCard(ev)}
          </React.Fragment>)}
        </>}
        {todayMarkerId === "AFTER_ALL" && monthPg.safePage === monthPg.totalPages - 1 && <TodayLineCard />}
      </>}
      <div className="monthly-totals-row">
        <span className="totals-label">Monthly Totals</span>
        <span className="totals-amounts-row">
          <span className="mno mno-700-green">{fmt(s.income)}</span>
          <span className="mno mno-700-coral">{fmt(s.expense)}</span>
          <span className="mno mno-700" style={{ color: s.surplus >= 0 ? "var(--mint)" : "var(--coral)" }}>
            {fmt(s.surplus, true)}
          </span>
        </span>
      </div>
      <GridPagination
        pageInfo={monthPg}
        setPage={setPgPage}
        pageSize={pgSize}
        setPageSize={changePageSize}
        label="events"
        isMobile={true}
        onLoadMore={() => setMobileLoaded((l) => l + 1)}
      />
    </Card>;
    // ── Calendar ───────────────────────────────────────────────────────────
    // The month laid out as a month, which is the shape people already hold
    // this question in: "what's hitting my account, and when". Replaces Daily,
    // which restated Monthly one row per day — at 1440px that was a day
    // number, a wide empty middle and a balance pinned to the far right, about
    // a third of Monthly's density for the same content, which is why it was
    // cut from a phone. A grid earns the width Daily wasted, and it earns its
    // place on a phone too.
    const [calSelDay, setCalSelDay] = useState(null);
    // Reset the open day whenever the month or year moves — day 19 of the
    // month you just left is not a selection, it is a stale index.
    useEffect(() => {
      setCalSelDay(null);
    }, [monthIdx, activeYear]);
    const calendar = useMemo(() => {
      const total = daysInMonth(monthIdx, activeYear);
      // Weeks start Sunday, matching the app's other weekday handling
      // (recurDays, nthWeekdayInMonth) where 0 is Sunday.
      const lead = new Date(activeYear, monthIdx, 1).getDay();
      let runBal = s ? s.open : openBal;
      const cells = [];
      for (let i = 0; i < lead; i++) cells.push(null);
      for (let day = 1; day <= total; day++) {
        const evs = monthEvents.filter((ev) => ev.day === day);
        // A quiet day carries the balance from the day before — that carry is
        // what makes the grid a running balance rather than a scatter of the
        // days something happened.
        if (evs.length > 0) runBal = evs[evs.length - 1].balance;
        cells.push({
          day,
          events: evs,
          balance: runBal,
          net: evs.reduce((sum, ev) => sum + signedAmount(ev), 0)
        });
      }
      while (cells.length % 7 !== 0) cells.push(null);
      const weeks = [];
      for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
      return weeks;
    }, [monthEvents, s, monthIdx, activeYear, openBal]);
    const calSelected = calSelDay == null ? null : calendar.flat().find((c) => c && c.day === calSelDay) || null;
    const CAL_DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const renderCalendar = () => {
      // The month's heaviest day sets the top of the heat scale.
      const calMaxOut = Math.max(1, ...calendar.flat().filter(Boolean).map((c) => Math.max(0, -c.net)));
      return <>
      <Card className="cf-card--flush">
        <div
          className="cal-grid"
          role="grid"
          aria-label={`${MONTHS[monthIdx]} ${activeYear}, balance by day`}
        >
          <div className="cal-row cal-row--head" role="row">
            {CAL_DOW.map((d) => <div key={d} className="cal-dow" role="columnheader">
              <span className="cal-dow-full">{d}</span>
              <span className="cal-dow-short" aria-hidden={true}>{d[0]}</span>
            </div>)}
          </div>
          {calendar.map((week, wi) => <div key={wi} className="cal-row" role="row">
            {week.map((cell, ci) => {
        if (!cell) return <div
          key={ci}
          className="cal-cell cal-cell--blank"
          role="gridcell"
          aria-hidden={true}
        />;
        const low = cell.balance < 0 ? "neg" : cell.balance < alertThreshold ? "warn" : "";
        const today = isToday(cell.day);
        const openDay = calSelDay === cell.day;
        // Everything the cell shows, said once for a screen reader — reading
        // out a day number, a stack of amounts and a balance as loose text
        // gives no clue which day they belong to.
        const label = `${MONTHS[monthIdx]} ${cell.day}` + (today ? ", today" : "") + ", " + (cell.events.length === 0 ? "nothing scheduled" : `${cell.events.length} event${cell.events.length === 1 ? "" : "s"}, net ${fmt(cell.net, true)}`) + `, balance ${fmt(cell.balance)}` + (low === "neg" ? ", overdrawn" : low === "warn" ? ", below your alert threshold" : "");
        return <button
          key={ci}
          type="button"
          role="gridcell"
          className={"cal-cell" + (low ? " cal-cell--" + low : "") + (today ? " cal-cell--today" : "") + (openDay ? " cal-cell--open" : "") + (cell.events.length === 0 ? " cal-cell--quiet" : "")}
          aria-label={label}
          aria-pressed={openDay}
          // Review §2.3: heavy days are tinted by how much goes out on them,
          // relative to the month's heaviest day; the balance shows on hover.
          style={cell.net < 0 && !low ? { "--heat": String(Math.round(-cell.net / calMaxOut * 100) / 100) } as React.CSSProperties : void 0}
          data-heat={cell.net < 0 && !low ? "1" : void 0}
          title={`Balance ${fmt(cell.balance)}`}
          onClick={() => {
              haptic();
              setCalSelDay(openDay ? null : cell.day);
            }}
        >
          <span className="cal-daynum">{cell.day}</span>
          <span className="cal-bal mno">{fmt(cell.balance)}</span>
          {cell.events.length > 0 && cell.net !== 0 && <span className={"cal-net mno " + (cell.net > 0 ? "c-greenDk" : "")}>{fmt(cell.net, true)}</span>}
          <span className="cal-events">
            {cell.events.slice(0, 3).map((ev) => <span
              key={ev.id}
              className={"cal-ev" + (completed[ev.id] ? " cal-ev--done" : "")}
              title={`${ev.desc} ${fmt(signedAmount(ev), true)}`}
            >
              <span
                className="cal-ev-dot"
                style={{ background: getCatColor(ev.category, categories, categoryColors) }}
              />
              <span className="cal-ev-desc">{ev.desc}</span>
              {// With one event the day net above already says the amount;
              // repeating it only squeezes the name ("Gym memb…").
              cell.events.length > 1 && <span className="cal-ev-amt mno">{fmt(signedAmount(ev), true)}</span>}
            </span>)}
            {cell.events.length > 3 && <span className="cal-ev-more">+{cell.events.length - 3}{" more"}</span>}
          </span>
          {// The phone cell has no room for the lines above; it gets a dot per
          // event (capped) and the same tint, and opens the day below on tap.
          cell.events.length > 0 && <span className="cal-dots" aria-hidden={true}>
            {cell.events.slice(0, 4).map((ev) => <span
              key={ev.id}
              className="cal-dot"
              style={{ background: getCatColor(ev.category, categories, categoryColors) }}
            />)}
          </span>
}
        </button>;
      })}
          </div>)}
        </div>
      </Card>
      {calSelected && <Card className="cf-card--flush mt-16">
        <div className="cal-day-hdr">
          <span>
            {MONTHS[monthIdx]}
            {" "}
            {calSelected.day}
            <span className="cal-day-bal mno">{"balance "}{fmt(calSelected.balance)}</span>
          </span>
          <button
            type="button"
            className="cf-btn cf-btn--secondary cf-btn--tiny"
            onClick={() => setCalSelDay(null)}
          >
            Close
          </button>
        </div>
        {calSelected.events.length === 0 ? <div className="budget-empty-msg">
          Nothing scheduled on this day.
        </div> : calSelected.events.map((ev) => renderEventCard(ev, { hideDayLabel: true }))}
      </Card>}
    </>;
    };
    const renderYoyCompare = () => {
      const deltaCls = (d) => d > 0 ? "yoy-delta-pos" : d < 0 ? "yoy-delta-neg" : "";
      const amtCell = (v) => v === 0 ? <span className="c-textLt">—</span> : fmt(v, true);
      const totCur = yoyRows.reduce((a, r) => a + r.cur, 0);
      const totPrev = yoyRows.reduce((a, r) => a + r.prev, 0);
      const totDelta = roundMoney((totCur - totPrev));
      return <Card className="cf-card--flush yoy-card">
        <div className="yoy-header-row">
          <span className="yoy-title">
            {`${MONTHS[monthIdx]} ${activeYear} vs ${MONTHS[monthIdx]} ${prevYear}`}
          </span>
        </div>
        {!prevHasData ? <div className="budget-empty-msg">{`No ${prevYear} entries to compare against.`}</div> : yoyRows.length === 0 ? <div
          className="budget-empty-msg"
        >
          {`No entries in ${MONTHS[monthIdx]} for either year.`}
        </div> : <div
          className="hscroll"
          tabIndex={0}
          role="region"
          aria-label="Year-over-year comparison table"
        >
          <table className="forecast-table yoy-table">
            <thead>
              <tr className="thead-row">
                <th className="yoy-th-desc">Description</th>
                <th className="yoy-th-cat">Category</th>
                <th className="yoy-th-num">{prevYear}</th>
                <th className="yoy-th-num">{activeYear}</th>
                <th className="yoy-th-num">Δ</th>
              </tr>
            </thead>
            <tbody>
              {yoyRows.map((r, i) => <tr key={r.type + "|" + r.desc + "|" + i} className="yoy-tr">
                <td className="yoy-td-desc" title={r.desc}>
                  {r.desc}
                  {r.prev === 0 && r.cur !== 0 && <span className="yoy-tag yoy-tag--new">New</span>}
                  {r.cur === 0 && r.prev !== 0 && <span className="yoy-tag yoy-tag--gone">Dropped</span>}
                </td>
                <td className="yoy-td-cat">
                  <CatChip
                    category={r.category}
                    categories={categories}
                    categoryColors={categoryColors}
                    className="fs-3xs"
                  />
                </td>
                <td className="cf-text-mono-13 yoy-num">{amtCell(r.prev)}</td>
                <td className="cf-text-mono-13 yoy-num">{amtCell(r.cur)}</td>
                <td className={"cf-text-mono-13 yoy-num " + deltaCls(r.delta)}>
                  {r.delta === 0 ? <span className="c-textLt">—</span> : fmt(r.delta, true)}
                </td>
              </tr>)}
            </tbody>
            <tfoot>
              <tr className="yoy-foot">
                <td className="yoy-td-desc">Net</td>
                <td />
                <td className="cf-text-mono-13 yoy-num">{fmt(totPrev, true)}</td>
                <td className="cf-text-mono-13 yoy-num">{fmt(totCur, true)}</td>
                <td className={"cf-text-mono-13 yoy-num " + deltaCls(totDelta)}>{fmt(totDelta, true)}</td>
              </tr>
            </tfoot>
          </table>
        </div>}
      </Card>;
    };
    const touchStart = useRef(null);
    const handleTouchStart = (e) => {
      const t = e.target;
      // .hscroll panes scroll horizontally themselves — a fast table fling
      // must never double as a change-month swipe.
      if (t.closest && t.closest("input,button,select,textarea,a,.modal-overlay,.modal-card,[draggable],.hscroll,.ledger-row-wrap")) {
        touchStart.current = null;
        return;
      }
      touchStart.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() };
    };
    const handleTouchEnd = (e) => {
      if (!touchStart.current) return;
      const dx = e.changedTouches[0].clientX - touchStart.current.x;
      const dy = e.changedTouches[0].clientY - touchStart.current.y;
      const dt = Date.now() - touchStart.current.t;
      touchStart.current = null;
      if (document.querySelector(".modal-overlay")) return;
      if (dt > 600) return;
      if (Math.abs(dx) < 140) return;
      if (Math.abs(dy) > 60) return;
      if (Math.abs(dy) > Math.abs(dx) * 0.4) return;
      const dir = dx < 0 ? 1 : -1;
      haptic();
      setMonthIdx((v) => Math.max(0, Math.min(11, v + dir)));
      setShowOccurrenceForm(false);
      setEditingEv(null);
      setShowEntryForm(false);
      setEditingEntry(null);
      setEditingInitial(null);
    };
    return {
      apiKey,
      isOffline,
      flow,
      prevYearFlow,
      prevYearConfigured,
      openBal,
      entries,
      setOverride,
      clearOverride,
      categories,
      categoryColors,
      setEntries,
      saveEntryEdit,
      addEntry,
      pushUndo,
      flowSub,
      showEnvelopes,
      setFlowSub,
      monthIdx,
      setMonthIdx,
      alertThreshold,
      globalSearch,
      templates,
      setTemplates,
      budgetTargets,
      setBudgetTargets,
      completed,
      toggleComplete,
      markOccurrencesPaid,
      activeYear,
      budgetColOrder,
      setBudgetColOrder,
      deleteEntries,
      onAddNextYear,
      skippedOccurrences,
      skipOccurrenceAction,
      isMobile,
      isCoarsePointer,
      logActivity,
      hhAccounts,
      acctTag,
      lens,
      showSwipeCoach,
      setShowSwipeCoach,
      dismissSwipeCoach,
      showOccurrenceForm,
      setShowOccurrenceForm,
      editingEv,
      setEditingEv,
      showEntryForm,
      setShowEntryForm,
      editingEntry,
      setEditingEntry,
      editingInitial,
      setEditingInitial,
      openOccurrenceEdit,
      handleOccurrenceSave,
      skipOccurrence,
      restoreSkipped,
      confirmDelEv,
      setConfirmDelEv,
      requestDeleteEntry,
      confirmDeleteEntry,
      delEvEntry,
      delEvEnd,
      openEntryEdit,
      openAddEntry,
      handleEntrySave,
      dragRef,
      justDraggedRef,
      draggingId,
      setDraggingId,
      dragOverDay,
      setDragOverDay,
      handleDragStart,
      handleDragMove,
      handleDragEnd,
      summaries,
      s,
      monthCatExpense,
      prevYear,
      compareYoy,
      setCompareYoy,
      yoyActive,
      prevSummaries,
      ps,
      prevHasData,
      yoyDeltaSub,
      yoyRows,
      todayDate,
      gq,
      matchingMonths,
      showBvaModal,
      setShowBvaModal,
      budgetCtx,
      setBudgetCtx,
      monthSummaryOpen,
      setMonthSummaryOpen,
      selIds,
      setSelIds,
      pgPage,
      setPgPage,
      pgSize,
      setPgSize,
      mobileLoaded,
      setMobileLoaded,
      changePageSize,
      bCols,
      wideTable,
      amountMerged,
      viewCols,
      dragBCol,
      setDragBCol,
      dragOverBCol,
      setDragOverBCol,
      onBColDragStart,
      onBColDragOver,
      onBColDrop,
      moveBCol,
      toggleSel,
      clearSel,
      markSelectedPaid,
      bvaModalData,
      setBvaModalData,
      bvaCtxMenu,
      setBvaCtxMenu,
      moveMoney,
      setMoveMoney,
      bvaDetailCat,
      setBvaDetailCat,
      bvaOpenRows,
      setBvaOpenRows,
      openBvaDetail,
      closeBvaDetail,
      bvaDetail,
      monthEvents,
      skippedThisMonth,
      period1,
      period2,
      monthPg,
      pagedPeriod1,
      pagedPeriod2,
      selTotal,
      _isCurMonth,
      todayMarkerId,
      isToday,
      isPast,
      renderEventRow,
      renderPeriodHdr,
      renderPeriodCardHdr,
      renderEventCard,
      renderMonthlyMobileCards,
      calSelDay,
      setCalSelDay,
      calendar,
      calSelected,
      CAL_DOW,
      renderCalendar,
      renderYoyCompare,
      touchStart,
      handleTouchStart,
      handleTouchEnd
    };
  }
  export type BudgetModel = ReturnType<typeof useBudgetModel>;
