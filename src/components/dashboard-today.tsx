// The panels on Today. Each draws from the dashboard model.
import { dollarsToCents } from "../lib/migrate.js";
import { depositShiftNote, getCurrentBalance, monthlyEquivalent, signedAmount, startOfToday, todayStr } from "../lib/dates.js";
import { affordCheck } from "../lib/afford.js";
import { DateField } from "./date-field.js";
import { netWorthSummary } from "../lib/networth.js";
import { MINUS, fmt } from "../lib/format.js";
import { MONTHS, railTone } from "../lib/app-data.js";
import { Card, CatChip, HelpTip, LedgerRow, SectionTitle } from "./primitives.js";
import { Icon } from "./icon.js";
import type { DashModel } from "./dashboard-model.js";
import { MonthlyBriefCard } from "./monthly-brief.js";
  export interface GlanceTileProps {
    title: any;
    children: React.ReactNode;
  }
  // Hoisted out of DashboardView's render body — an inline component
  // definition creates a new type each render and forces React to remount.
  export const GlanceTile = ({ title, children }: GlanceTileProps) => <div className="glance-tile">
    <div className="glance-tile-title">{title}</div>
    {children}
  </div>;
  export function renderRunway(m: DashModel) {
    const { alertThreshold, onAddNextYear, affordOpen, setAffordOpen, affordAmt, setAffordAmt, affordDate, setAffordDate, runway } = m;
    return runway && <Card className="runway-card">
        <div className="runway-head">
          <span className="lbl">Next 90 days</span>
          <span className="runway-figs" aria-hidden="true">
            {"Low "}
            <strong className={"mno " + (runway.low.balance < 0 ? "c-red" : runway.low.balance < alertThreshold ? "c-amberInk" : "")}>{fmt(runway.low.balance)}</strong>
            {" " + MONTHS[runway.low.date.getMonth()] + " " + runway.low.date.getDate()}
            <span className="runway-figs-sep">{"\u00b7"}</span>
            {MONTHS[runway.end.getMonth()] + " " + runway.end.getDate() + " "}
            <strong className="mno">{fmt(runway.days[runway.days.length - 1].balance)}</strong>
          </span>
        </div>
        <div
          className="runway-bar"
          role="img"
          // The strip is a picture of a number, so it says the number: a
          // reader who cannot see the colour still gets the low point, the
          // date it falls on and how much of the horizon is under water.
          aria-label={"Projected balance for the next 90 days. Low point " + fmt(runway.low.balance)
            + " on " + MONTHS[runway.low.date.getMonth()] + " " + runway.low.date.getDate() + ". "
            + (runway.negative > 0
              ? runway.negative + (runway.negative === 1 ? " day" : " days") + " projected overdrawn."
              : runway.under > 0
                ? runway.under + (runway.under === 1 ? " day" : " days") + " below your " + fmt(alertThreshold) + " alert threshold."
                : "Every day stays above your " + fmt(alertThreshold) + " alert threshold.")}
        >
          {runway.days.map((d, i) => <i
            key={i}
            className="runway-seg"
            style={{ background: railTone(d.balance, alertThreshold), height: d.height + "%" }}
          />)}
          {runway.threshHeight !== null && <span
            className="runway-thresh"
            style={{ bottom: runway.threshHeight + "%" }}
            title={"Alert threshold " + fmt(alertThreshold)}
          />}
          <span
            className="runway-low"
            style={{ left: ((runway.lowIndex + 0.5) / runway.days.length * 100) + "%", bottom: runway.days[runway.lowIndex].height + "%" }}
            title={"Low point " + fmt(runway.low.balance)}
          />
        </div>
        <div className="runway-scale">
          <span>Today</span>
          <span>{MONTHS[runway.days[45].date.getMonth()]}{" "}{runway.days[45].date.getDate()}</span>
          <span>{MONTHS[runway.end.getMonth()]}{" "}{runway.end.getDate()}</span>
        </div>
        <div className="runway-note">
          {runway.negative > 0
            ? <span className="runway-note-bad">
              {"Projected overdrawn on "}
              {runway.negative}
              {runway.negative === 1 ? " day" : " days"}
            </span>
            : runway.under > 0
              ? <span className="runway-note-warn">
                {runway.under}
                {runway.under === 1 ? " day" : " days"}
                {" below your "}
                {fmt(alertThreshold)}
                {" threshold"}
              </span>
              : <span>{"Above your "}{fmt(alertThreshold)}{" threshold the whole way"}</span>}
        </div>
        {!affordOpen ? <button type="button" className="glance-action runway-afford-open" onClick={() => setAffordOpen(true)}>
          Can I afford something?
        </button> : (() => {
          const amt = Number(String(affordAmt).replace(/[^0-9.]/g, ""));
          const r = affordCheck(runway.days, amt > 0 ? dollarsToCents(String(amt)) : 0, affordDate, alertThreshold);
          const today = new Date();
          const when = (d?: Date) => !d ? "" : d.toDateString() === today.toDateString() ? "today" : "on " + MONTHS[d.getMonth()] + " " + d.getDate();
          return <div className="runway-afford" role="group" aria-label="Can I afford it?">
            <div className="runway-afford-head">
              <span className="runway-afford-title">Can I afford it?</span>
              <button type="button" className="link-btn-sm runway-afford-close" onClick={() => { setAffordOpen(false); setAffordAmt(""); }} aria-label="Close the affordability check">
                {"\u2715"}
              </button>
            </div>
            <div className="runway-afford-row">
              <label className="runway-afford-field">
                <span className="field-label">Amount</span>
                <input maxLength={16}
                  className="field-input field-input--mono"
                  inputMode="decimal"
                  placeholder="e.g. 450"
                  value={affordAmt}
                  autoFocus
                  onChange={(e) => setAffordAmt(e.target.value)}
                />
              </label>
              <label className="runway-afford-field">
                <span className="field-label">On</span>
                <DateField
                  value={affordDate}
                  min={todayStr()}
                  onChange={(e) => setAffordDate(e.target.value || todayStr())}
                />
              </label>
            </div>
            <div className="runway-afford-answer" aria-live="polite">
              {r.status === "none" ? <span className="txl">Enter an amount to see what it does to the next 90 days.</span>
                : r.status === "outside" ? <span className="txl">Pick a day in the next 90 days.</span>
                : r.status === "ok" ? <span><strong className="c-greenDk">Yes.</strong>{` Your lowest balance after it would be ${fmt(r.low)} ${when(r.lowDate)}, ${fmt(r.headroom)} above your ${fmt(alertThreshold)} threshold.`}</span>
                : r.status === "tight" ? <span><strong className="c-amberInk">Tight.</strong>{` You'd dip to ${fmt(r.low)} ${when(r.lowDate)}, under your ${fmt(alertThreshold)} threshold but not overdrawn.`}</span>
                : <span><strong className="c-red">Not by then.</strong>{` You'd be overdrawn by ${fmt(-(r.low ?? 0))} ${when(r.lowDate)}. A later day may work.`}</span>}
            </div>
          </div>;
        })()}
        {runway.projectedYear !== null && <div className="runway-note runway-note-projected">
          <span>
            {`From Jan 1 this is projected from your repeating entries — ${runway.projectedYear} isn't set up yet.`}
          </span>
          {onAddNextYear && <button className="glance-action" onClick={() => onAddNextYear()}>
            {`Add ${runway.projectedYear}`}
          </button>}
        </div>}
      </Card>;
  }
    // The hero (review §2.2): the one number people open a budget app for,
    // at display size, with what this month nets on the plan beneath it.
  export function renderBalanceToday(m: DashModel) {
    const { alertThreshold, addEntry, setShowReconcile, glance, balanceShown } = m;
    return <div className="glance-tile glance-hero">
        <div className="glance-tile-title">Balance today</div>
        <div
          className="glance-value glance-hero-value"
          style={{
        color: !glance ? "var(--textLt)" : glance.balanceNow < 0 ? "var(--red)" : glance.balanceNow < alertThreshold ? "var(--amberInk)" : "var(--text)"
      }}
        >
          {glance ? fmt(balanceShown) : "\u2014"}
        </div>
        <div className="glance-hero-foot">
          {glance && glance.monthNet !== null && <span
            className={"glance-hero-delta " + (glance.monthNet > 0 ? "is-up" : glance.monthNet < 0 ? "is-down" : "")}
            title={`What ${glance.month} nets on the plan: every income less every expense scheduled this month`}
          >
            {fmt(glance.monthNet, true)}
            {` in ${glance.month}`}
          </span>}
          {glance && addEntry && <button
            className="glance-action"
            onClick={() => setShowReconcile(true)}
            title="Compare this against your real bank balance and record the difference"
          >
            Reconcile…
          </button>}
        </div>
      </div>;
  }
  export function renderSafeToSpend(m: DashModel) {
    const { alertThreshold, glance } = m;
    return <GlanceTile title="Safe to spend">
        {glance ? <div
          className="glance-value"
          style={{
        color: glance.safe.amount < 0 ? "var(--red)" : "var(--text)"
      }}
          title={"Your lowest projected balance " + (glance.safe.payday ? "before " + (glance.safe.paydayDesc || "your next income") : "over the next 60 days") + ", less your " + fmt(alertThreshold) + " alert threshold"}
        >
          {fmt(Math.max(0, glance.safe.amount))}
          <span className="glance-value-sub">
            {glance.safe.amount < 0
              ? `${fmt(-glance.safe.amount)} short`
              : glance.safe.payday
                ? `until ${MONTHS[glance.safe.payday.getMonth()]} ${glance.safe.payday.getDate()}`
                : "next 60 days"}
          </span>
        </div> : <div className="txl">—</div>}
      </GlanceTile>;
  }
  export function renderNextLow(m: DashModel) {
    const { alertThreshold, glance } = m;
    return <GlanceTile title="Next low point">
        {glance && glance.low ? <div
          className="glance-value"
          style={{
        color: glance.low.balance < 0 ? "var(--red)" : glance.low.balance < alertThreshold ? "var(--amberInk)" : "var(--text)"
      }}
        >
          {fmt(glance.low.balance)}
          <span className="glance-value-sub">
            {glance.daysToLow === 0 ? "today" : `in ${glance.daysToLow}d`}
          </span>
        </div> : glance ? <div className="glance-value c-text">
          No dip
          <span className="glance-value-sub">next 60 days</span>
        </div> : <div
        className="txl"
      >
        —
      </div>}
      </GlanceTile>;
  }
  export function renderDueMonth(m: DashModel) {
    const { glance } = m;
    return <GlanceTile title={"Due rest of " + (glance ? glance.month : "month")}>
        {glance ? <div className="glance-value c-text">
          {fmt(glance.due)}
          <span className="glance-value-sub">
            {glance.dueCount}
            {" item"}
            {glance.dueCount !== 1 ? "s" : ""}
          </span>
        </div> : <div
          className="txl"
        >
          —
        </div>}
      </GlanceTile>;
  }
  export function renderDrift(m: DashModel) {
    const { applyDriftFix, driftFindings } = m;
    return driftFindings.length > 0 && <Card>
        <SectionTitle
          help="A recurring entry says what you expect to pay. When the amounts you have actually recorded against it keep landing somewhere else, every projection past today is using the wrong figure — these are the ones far enough out, for long enough, to be worth correcting."
        >
          Bills that have drifted
        </SectionTitle>
        <div className="drift-list">
          {driftFindings.slice(0, 5).map((d) => <div key={d.entryId} className="drift-row">
            <div className="drift-row-main">
              <div className="drift-desc">{d.desc}</div>
              <div className="hint">
                {"Entry says "}
                {fmt(d.planned)}
                {" \u00b7 last "}
                {d.samples}
                {d.samples === 1 ? " payment" : " payments"}
                {" ranged "}
                {fmt(d.low)}
                –
                {fmt(d.high)}
              </div>
            </div>
            <div className="drift-row-figure">
              <div
                className="drift-suggested"
                // Direction is the news, so it carries the colour: a bill that
                // has risen is the one that makes the forecast optimistic.
                style={{ color: d.direction === "up" ? "var(--red)" : "var(--greenDk)" }}
              >
                {d.direction === "up" ? "\u2191 " : "\u2193 "}
                {fmt(d.suggested)}
              </div>
              <div className="hint">{d.delta > 0 ? "+" : "\u2212"}{fmt(Math.abs(d.delta))}{" a time"}</div>
            </div>
            <button
              className="cf-btn cf-btn--secondary cf-btn--compact"
              onClick={() => applyDriftFix(d)}
              aria-label={`Update ${d.desc} to ${fmt(d.suggested)}`}
            >
              Update
            </button>
          </div>)}
        </div>
        {driftFindings.length > 5 && <div className="hint mt-8">
          {"and "}
          {driftFindings.length - 5}
          {" more"}
        </div>}
      </Card>;
  }
  export function renderNetWorth(m: DashModel) {
    const { flow, openBal, activeYear, setTab, debtData, assets } = m;
        const nw = netWorthSummary({
          assets, debtData, cash: getCurrentBalance(flow, openBal, activeYear), asOf: todayStr()
        });
        // Nothing recorded is not a net worth of zero. A tile reading "$0.00"
        // would be a claim about the household rather than an absence of one,
        // so the empty state says what to do instead.
        return <GlanceTile title="Net worth">
          {nw.empty
            ? <div className="hint">Nothing recorded yet</div>
            : <>
              <div className="glance-value" style={nw.total < 0 ? { color: "var(--red)" } : void 0}>
                {fmt(nw.total, true)}
              </div>
              <div className="hint">{fmt(nw.assets + nw.cash)}{" owned \u00b7 "}{fmt(nw.debts)}{" owed"}</div>
            </>}
          <button
            className="glance-action"
            onClick={() => { setTab("plan"); window.location.hash = "#/plan/networth"; }}
            title="What you own, what is in your accounts, and what you owe"
          >
            {nw.empty ? "Add what you own\u2026" : "Details\u2026"}
          </button>
        </GlanceTile>;
      
  }
  export function renderEndingSoon(m: DashModel) {
    const { entries } = m;
    return <>
        {(() => {
        const today = startOfToday();
        const horizon = new Date(today);
        horizon.setDate(horizon.getDate() + 60);
        const ending = entries.filter((e) => {
          if (!e.repeats || !e.recurEnd) return false;
          const d = new Date(e.recurEnd + "T00:00:00");
          return d >= today && d <= horizon;
        }).map((e) => {
          const monthly = monthlyEquivalent(e);
          const d = new Date(e.recurEnd + "T00:00:00");
          return { ...e, monthly, endLabel: MONTHS[d.getMonth()] + " " + d.getDate() };
        }).sort((a, b) => a.recurEnd.localeCompare(b.recurEnd)).slice(0, 4);
        if (!ending.length) return null;
        return <div className="ending-soon-row">
          {ending.map((e) => <div
            key={e.id}
            className="ending-soon-chip"
            style={{
          background: e.type === "expense" ? "var(--greenLt)" : "var(--amberLt)",
          border: `1px solid ${e.type === "expense" ? "var(--greenDk)" : "var(--amberInk)"}33`
        }}
          >
            <span
              style={{ color: e.type === "expense" ? "var(--greenDk)" : "var(--amberInk)", display: "inline-flex" }}
            >
              {e.type === "expense" ? <Icon name="party" size={15} /> : <Icon
                name="alert-triangle"
                size={15}
              />}
            </span>
            <span className="c-text">
              <strong>{e.desc}</strong>
              {" ends "}
              {e.endLabel}
              {e.monthly > 0 && <span
                style={{ color: e.type === "expense" ? "var(--greenDk)" : "var(--amberInk)", fontWeight: 700 }}
              >
                {e.type === "expense" ? " \u2014 frees " : " \u2014 reduces income "}
                {fmt(e.monthly)}
                /mo
              </span>}
            </span>
          </div>)}
        </div>;
      })()}
      </>;
  }
  export function renderUpcoming(m: DashModel) {
    const { alertThreshold, categories, categoryColors, toggleComplete, completed, lookAhead, isMobile } = m;
    return <>
        {(() => {
        const today = startOfToday();
        // The next seven things still outstanding — a count of items, not a
        // window of days. It used to be "everything due in the next seven
        // days, capped at six", which made the card a hostage to the shape of
        // the week: a quiet stretch showed two rows and looked broken, and a
        // busy one hid the tail behind a footnote. Neither is what the card is
        // for. Seven things, always, however far ahead they reach.
        //
        // Read across every budget year rather than the active one. That was
        // already wrong for a week straddling New Year — seven days from the
        // 28th of December end on the 4th of January, and filtering a single
        // year's events by that range left the January half not missing from
        // the card but missing from the array the card filters, with the
        // count agreeing so nothing on screen contradicted anything else. It
        // matters more now: the seventh item ahead crosses into next year
        // routinely, not just at New Year.
        //
        // viewFlows is keyed by year and already carries the account view the
        // rest of the page is in, and each year's opening balance carries from
        // the last, so a row on 2 January still shows a balance that follows
        // on from 31 December.
        const byYear = lookAhead;
        const ahead = Object.keys(byYear).reduce((acc, y) => acc.concat(byYear[y] || []), [])
          .filter((ev) => ev.date >= today && !completed[ev.id])
          .sort((a, b) => a.date - b.date);
        const upcoming = ahead.slice(0, 7);
        if (upcoming.length === 0) return null;
        const lastShown = upcoming[upcoming.length - 1].date;
        return <Card className="mb-16">
          <div className="upcoming-header-row">
            <span className="upcoming-hdr-label">Upcoming — Next 7</span>
            <span className="upcoming-count">
              {// How far ahead those seven reach. A bare "7 events" beside a
          // heading that says Next 7 tells the reader nothing they cannot
          // already see; the date they run out to is the thing they cannot.
          // When fewer than seven remain, that is the more useful fact.
          upcoming.length < 7
            ? `${upcoming.length} still ahead`
            : `through ${lastShown.toLocaleDateString("en-US", { month: "short", day: "numeric" })}`
}
            </span>
          </div>
          <div className="upcoming-list">
            {upcoming.map((ev) => {
          const d = ev.date;
          const label = d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
          const signed = signedAmount(ev);
          const isInc = signed >= 0;
          const isPaid = !!completed[ev.id];
          const balColor = ev.balance < 0 ? "var(--red)" : ev.balance < alertThreshold ? "var(--amberInk)" : "var(--text)";
          const amtColor = isPaid ? "var(--textLt)" : ev.type === "transfer" ? "var(--accent)" : isInc ? "var(--greenDk)" : "var(--text)";
          const barDiv = null;
          const paidBtn = <button
            type="button"
            onClick={() => toggleComplete(ev.id)}
            title={isPaid ? "Mark as not paid" : "Mark as paid"}
            aria-label={(isPaid ? "Mark as not paid: " : "Mark as paid: ") + ev.desc}
            aria-pressed={isPaid}
            className="cf-checkbtn paid-btn"
          >
            {isPaid ? "\u2713" : ""}
          </button>;
          if (isMobile) {
            // The same row this week's occurrences get everywhere else, rail
            // and all — this list used to draw its own, without one.
            return <LedgerRow
              key={ev.id}
              ev={ev}
              alertThreshold={alertThreshold}
              paid={isPaid}
              dateLabel={label}
              onTogglePaid={toggleComplete}
              categories={categories}
              categoryColors={categoryColors}
            />;
          }
          return <div key={ev.id} style={{ opacity: isPaid ? 0.6 : 1 }}>
            <div className="upcoming-desktop-row">
              <div className="upcoming-desktop-left">
                {paidBtn}
                <span className="upcoming-desktop-date">
                  {label}
                  {ev.depositShifted && <HelpTip
                    icon="↤"
                    variant="mark"
                    label="Deposit date"
                    text={depositShiftNote(ev)}
                  />}
                </span>
                <span
                  className="upcoming-desktop-desc"
                  style={{
            textDecoration: isPaid ? "line-through" : "none"
          }}
                >
                  {ev.desc}
                </span>
                <CatChip category={ev.category} className="fs-3xs" />
              </div>
              <div className="upcoming-desktop-amts">
                <span
                  className="cf-text-mono-13"
                  style={{
            color: amtColor
          }}
                >
                  {isInc ? "+" : MINUS}
                  {fmt(ev.amount)}
                </span>
                <span
                  className="cf-text-mono-13"
                  style={{
            color: balColor
          }}
                >
                  {fmt(ev.balance)}
                </span>
              </div>
            </div>
            {barDiv}
          </div>;
        })}
          </div>
          {ahead.length > upcoming.length && <div className="upcoming-more-note">
            Ticking one off brings the next one up — the ledger has the rest.
          </div>}
        </Card>;
      })()}
      </>;
  }
  export function renderMonthlyBrief(m: DashModel) {
    const { apiKey, isOffline, flow, activeYear, categories } = m;
    return <MonthlyBriefCard
        flow={flow}
        activeYear={activeYear}
        categories={categories}
        apiKey={apiKey}
        isOffline={isOffline}
      />;
  }
