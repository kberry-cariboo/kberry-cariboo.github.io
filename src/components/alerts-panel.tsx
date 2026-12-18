// The Alerts page: distinct low-balance episodes and drift findings.
import { signedAmount } from "../lib/dates.js";
import { fmt } from "../lib/format.js";
import { MONTHS, lowBalanceEpisodes } from "../lib/app-data.js";
import { Sparkline } from "./primitives.js";
import { Icon } from "./icon.js";
import type { FlowRow } from "../types.js";
  type Episode = ReturnType<typeof lowBalanceEpisodes>[number];
  export interface AlertsPanelProps {
    flow: FlowRow[];
    alertThreshold: any;
    setTab: (...args: any[]) => any;
    findings?: any[];
    gotoForecast?: (...args: any[]) => any;
  }
    // The alerts page. See lowBalanceEpisodes for what an alert is and why it
  // is not one row per event: this page's whole job is to say how many
  // distinct things are wrong, and the old one said sixty when the answer
  // was one.
  export function AlertsPanel({ flow, alertThreshold, setTab, findings = [], gotoForecast = () => {
  } }: AlertsPanelProps) {
    const episodes = lowBalanceEpisodes(flow, alertThreshold);
    const dateLabel = (ev: { month: number; day: number }) => MONTHS[ev.month] + " " + ev.day;

    const renderEpisode = (ep: Episode) => {
      const worst = ep.tone === "critical";
      // The sentence a person would say. Everything else on the card is
      // detail under it, not a second version of it.
      const headline = worst
        ? "Below zero from " + dateLabel(ep.start)
        : "Below your " + fmt(alertThreshold) + " buffer from " + dateLabel(ep.start);
      const series = ep.events.map((e: { balance: number }) => e.balance);
      return <button key={ep.id} type="button" className="episode" data-tone={ep.tone} onClick={gotoForecast}>
        <div className="episode-head">
          <span className="episode-title">{headline}</span>
          <span className="episode-days">{ep.openEnded ? ep.days + "+ days" : ep.days + " days"}</span>
        </div>
        <div className="episode-low">
          <span className="episode-low-amt">{fmt(ep.low.balance)}</span>
          <span className="episode-low-when">{"lowest on "}{dateLabel(ep.low)}</span>
        </div>
        {series.length > 1 && <div className="episode-spark" aria-hidden="true">
          <Sparkline
            data={series}
            responsive={true}
            area={true}
            height={34}
            color={worst ? "var(--red)" : "var(--amberInk)"}
          />
        </div>}
        <div className="episode-facts">
          {// The one number that answers "what do I do about it".
          <span><strong>{fmt(ep.shortfall)}</strong>{" more would clear it"}</span>
}
          <span>
            {ep.openEnded
            ? "Still below at the end of the 90 days"
            : "Back above on " + (ep.recover ? dateLabel(ep.recover) : "")}
          </span>
        </div>
        {// What takes it under — the entries on the crossing day itself, not
        // every entry that happens while it is already under.
        ep.trigger.length > 0 && <div className="episode-trigger">
          {ep.trigger.length === 1 ? "Takes it under: " : "Take it under: "}
          {ep.trigger.map((t: Episode["trigger"][number], i: number) => <span key={t.id}>
            {i > 0 ? ", " : ""}
            <strong>{t.desc}</strong>
            {" "}
            {fmt(signedAmount(t))}
          </span>)}
        </div>
}
        <span className="episode-cta">See it on the forecast →</span>
      </button>;
    };

    const nothing = episodes.length === 0 && findings.length === 0;
    return <div className="cf-page alerts-page">
      <div className="alerts-head">
        <h2 className="alerts-title">
          {episodes.length === 0 ? "Nothing to flag"
            : episodes.length === 1 ? "1 thing to watch"
            : episodes.length + " things to watch"}
        </h2>
        <span className="alerts-sub">
          {"Next 90 days · buffer "}
          {fmt(alertThreshold)}
          {" · "}
          <a href="#/you/threshold" className="link-primary">change</a>
        </span>
      </div>
      {nothing && <div className="alerts-clear">
        <span className="alerts-clear-icon" aria-hidden="true"><Icon name="check-circle" size={30} /></span>
        <span className="alerts-clear-title">All clear</span>
        <span className="txl">
          {"Your balance stays above "}
          {fmt(alertThreshold)}
          {" for the next 90 days."}
        </span>
      </div>}
      {episodes.length > 0 && <div className="episode-list">{episodes.map(renderEpisode)}</div>}
      {// Everything else the app has worked out and would otherwise only say on
      // the one screen that computes it. "Centralised" has to mean you can come
      // here and see the lot, not just the balance warnings.
      findings.length > 0 && <>
        <h3 className="alerts-group-title">Worth knowing</h3>
        <div className="cf-col cf-gap-8">
          {findings.map((f) =>
          <button
            key={f.id}
            type="button"
            className="notice notice--sm alerts-finding"
            data-tone={f.tone}
            onClick={() => { window.location.hash = "#/" + f.route; }}
          >
            <span className="notice-icon" aria-hidden="true"><Icon name={f.icon} size={14} /></span>
            <span className="notice-msg">{f.text}</span>
            <span className="alert-row-cta">→</span>
          </button>)}
        </div>
      </>
}
    </div>;
  }
