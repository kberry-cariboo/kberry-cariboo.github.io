// "What changed this month": the AI brief on Today.
import { useEffect, useMemo, useState } from "../lib/runtime.js";
import { fmt } from "../lib/format.js";
import { MONTHS, notifyStorageWriteFailure } from "../lib/app-data.js";
import { aiCanRun, aiErrorMessage, callClaude } from "../lib/ai.js";
import { Card, SectionTitle } from "./primitives.js";
import type { FlowRow } from "../types.js";
  export interface MonthlyBriefCardProps {
    flow: FlowRow[];
    activeYear: number;
    categories?: string[];
    apiKey?: string;
    isOffline?: boolean;
  }
  // "What changed this month" — the smallest useful AI surface in the app.
  // Everything it reports is computed here from the same flow the rest of the
  // dashboard draws; the model is only asked to say which of the differences
  // matter and why, never to do the arithmetic.
  export function MonthlyBriefCard({ flow, activeYear, categories = [], apiKey = "", isOffline = false }: MonthlyBriefCardProps) {
    const [brief, setBrief] = useState(null);
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState("");
    const now = new Date();
    const thisMonth = now.getFullYear() === activeYear ? now.getMonth() : 11;
    const CACHE_KEY = `cf_ai_brief_${activeYear}_${thisMonth}`;
    useEffect(() => {
      try {
        const cached = localStorage.getItem(CACHE_KEY);
        if (cached) {
          const parsed = JSON.parse(cached);
          if (parsed && parsed.brief) setBrief(parsed.brief);
          else setBrief(null);
        } else setBrief(null);
      } catch (e) {
        // Storage can throw outright in private/partitioned modes. Nothing
        // here is essential to the current interaction, so a failure is
        // genuinely ignorable — real save failures surface via
        // notifyStorageWriteFailure.
      }
    }, [CACHE_KEY]);
    // Both months' totals, plus per-category movement. Categories with no
    // activity in either month are dropped so the prompt carries signal
    // instead of a wall of zeroes.
    const delta = useMemo(() => {
      if (thisMonth < 1) return null;
      const prevMonth = thisMonth - 1;
      const totals = (mi, type) => flow.filter((ev) => ev.month === mi && ev.type === type).reduce((sum, ev) => sum + ev.amount, 0);
      const byCat = (mi) => {
        const o = {};
        flow.filter((ev) => ev.month === mi && ev.type === "expense").forEach((ev) => {
          o[ev.category] = (o[ev.category] || 0) + ev.amount;
        });
        return o;
      };
      const currCats = byCat(thisMonth), prevCats = byCat(prevMonth);
      const cats = [...new Set([...Object.keys(currCats), ...Object.keys(prevCats)])].map((cat) => ({
        cat,
        now: currCats[cat] || 0,
        before: prevCats[cat] || 0,
        change: (currCats[cat] || 0) - (prevCats[cat] || 0)
      })).filter((c) => c.now || c.before).sort((a, b) => Math.abs(b.change) - Math.abs(a.change)).slice(0, 10);
      return {
        prevMonth,
        income: { now: totals(thisMonth, "income"), before: totals(prevMonth, "income") },
        expense: { now: totals(thisMonth, "expense"), before: totals(prevMonth, "expense") },
        cats
      };
    }, [flow, thisMonth]);
    const run = async () => {
      if (!delta) return;
      setBusy(true);
      setErr("");
      try {
        const line = (label, d) => `${label}: ${fmt(d.now)} this month vs ${fmt(d.before)} last month (${d.now - d.before >= 0 ? "+" : ""}${fmt(d.now - d.before, true)})`;
        const catLines = delta.cats.map((c) => `  ${c.cat}: ${fmt(c.now)} vs ${fmt(c.before)} (${c.change >= 0 ? "+" : ""}${fmt(c.change, true)})`).join("\n");
        const { data } = await callClaude({
          system: "You explain month-to-month changes in a household budget. Be concrete and brief. Never restate a number without saying what it means.",
          messages: [{ role: "user", content: `${MONTHS[thisMonth]} ${activeYear} compared with ${MONTHS[delta.prevMonth]}.\n\n${line("Income", delta.income)}\n${line("Expenses", delta.expense)}\n\nExpense categories (this month vs last):\n${catLines}\n\nSay what actually changed and whether it matters. Skip anything that moved trivially.` }],
          schema: {
            type: "object",
            properties: {
              headline: { type: "string", description: "One sentence, under 15 words, on the month's main change." },
              bullets: { type: "array", description: "2-4 short observations, each naming a category and a dollar change.", items: { type: "string" } }
            },
            required: ["headline", "bullets"],
            additionalProperties: false
          },
          maxTokens: 1500,
          effort: "low",
          apiKey
        });
        setBrief(data);
        try {
          localStorage.setItem(CACHE_KEY, JSON.stringify({ brief: data }));
        } catch (e) {
          notifyStorageWriteFailure(e);
        }
      } catch (e) {
        setErr(aiErrorMessage(e));
      } finally {
        setBusy(false);
      }
    };
    if (!delta) return null;
    // mb-16 like every other full-width widget: .cf-card carries no margin of
    // its own, so the gap before whatever renders next is each widget's own
    // job. Without it this card sat flush against the Monthly Summary heading.
    return <Card className="mb-16">
      <div className="cf-row-between mb-12">
        <SectionTitle className="mb-0">{"What changed in "}{MONTHS[thisMonth]}</SectionTitle>
        <button
          onClick={run}
          disabled={busy || isOffline || !aiCanRun(apiKey)}
          title={isOffline ? "You're offline — this needs a connection." : !aiCanRun(apiKey) ? "AI is off. Add your own Anthropic API key in Settings → AI key, or ask whoever set up CashFlow to turn on shared AI." : void 0}
          className="cf-btn cf-btn--secondary cf-btn--tiny"
        >
          {busy ? "Thinking…" : brief ? "Refresh" : "✦ Summarise"}
        </button>
      </div>
      {err && <div className="field-error-text mb-8">{err}</div>}
      {brief ? <>
        <div className="txm mb-8 fw-600">{brief.headline}</div>
        {(brief.bullets || []).map((b, i) => <div
          key={i}
          className="ai-bullet-row mb-6"
        >
          <div
            className="ai-bullet-dot"
          />
          <div className="ai-item-text">{b}</div>
        </div>)}
      </> : <div className="txl">
        {"Compare "}
        {MONTHS[thisMonth]}
        {" with "}
        {MONTHS[delta.prevMonth]}
        {" and have Claude pick out what moved."}
      </div>}
    </Card>;
  }
