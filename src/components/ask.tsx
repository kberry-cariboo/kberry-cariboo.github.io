// "Ask your budget": a question box at the top of Plan → Insights. The model
// answers from askContext's summary; when the question is a hypothetical, the
// change it describes is run through the forecast here (evaluateWhatIf) and the
// verdict shown is the engine's, not the model's. See src/lib/ask.ts.
import { useEffect, useRef, useState } from "../lib/runtime.js";
import { aiCanRun, aiErrorMessage, aiProbeProxy, callClaude } from "../lib/ai.js";
import { ASK_SCHEMA, ASK_SYSTEM, askContext, evaluateWhatIf } from "../lib/ask.js";
import { fmt } from "../lib/format.js";
import { humanShortDate } from "../lib/dates.js";
import { Card, SectionTitle } from "./primitives.js";

export interface AskPanelProps {
  flowsAhead: (days: number) => Record<number, any[]>;
  entries: any[];
  yearConfigs: any[];
  overridesByYr: Record<string, any>;
  threshold: number;
  goals?: any[];
  apiKey?: string;
  currency?: string;
  isOffline?: boolean;
  onOpenSettings?: () => void;
}

const EXAMPLES = [
  "Can we afford $2,000 in March?",
  "Where does most of our money go?",
  "What if we cancel the gym?",
  "When is money tightest this year?",
];
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const day = (d: Date) => humanShortDate(iso(d));
const fmtDate = (s: string) => humanShortDate(s);

function Verdict({ r, threshold }) {
  if (!r || !r.verdict) return null;
  const what = r.used.map((c) => c.type === "remove" ? `no more ${c.desc} from ${fmtDate(c.date)}`
    : `${c.desc}: ${c.type === "income" ? "+" : "\u2212"}${fmt(Math.round(c.amount * 100))}${c.repeat !== "none" ? ` every ${c.every > 1 ? c.every + " " : ""}${c.repeat}${c.every > 1 ? "s" : ""}` : ""} from ${fmtDate(c.date)}`);
  const head = r.verdict === "fine"
    ? `Stays above your ${fmt(threshold)} threshold.`
    : r.verdict === "tight"
      ? (r.alreadyUnder ? `Your budget already dips under ${fmt(threshold)} without this; it stays above zero.` : `Dips under your ${fmt(threshold)} threshold on ${day(r.firstUnder)}, but stays above zero.`)
      : `Goes below zero on ${day(r.firstNegative)}.`;
  return <div className="ask-verdict" data-tone={r.verdict === "fine" ? "good" : r.verdict === "tight" ? "warn" : "bad"} role="status">
    <div className="ask-verdict-label">Checked against your forecast</div>
    <div className="ask-verdict-head">{head}</div>
    <div className="ask-verdict-figs">
      <span>{"Lowest point "}<b>{fmt(r.lowAfter.balance)}</b>{` on ${day(r.lowAfter.date)}`}{r.lowAfter.balance !== r.lowBefore.balance ? ` (now ${fmt(r.lowBefore.balance)})` : ""}</span>
      <span>{`By ${day(r.end)}: `}<b>{fmt(r.endAfter)}</b>{` instead of ${fmt(r.endBefore)}`}</span>
    </div>
    <ul className="ask-verdict-assume">{what.map((w) => <li key={w}>{w}</li>)}</ul>
    {r.skipped.length > 0 && <div className="hint">{`Couldn't test: ${r.skipped.map((s) => (s.change && s.change.desc) || "a change").join(", ")}.`}</div>}
  </div>;
}

export function AskPanel({ flowsAhead, entries, yearConfigs, overridesByYr, threshold, goals = [], apiKey = "", currency = "CAD", isOffline = false, onOpenSettings = () => {} }: AskPanelProps) {
  const [q, setQ] = useState("");
  const [turns, setTurns] = useState([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [proxyReady, setProxyReady] = useState(false);
  const inputRef = useRef(null);
  useEffect(() => {
    let alive = true;
    aiProbeProxy().then((ok) => { if (alive) setProxyReady(ok); });
    // The command palette's "Ask your budget…" lands here and wants the box.
    const focus = () => inputRef.current && inputRef.current.focus();
    window.addEventListener("cf:ask-focus", focus);
    if (sessionStorage.getItem("cf_ask_focus")) { sessionStorage.removeItem("cf_ask_focus"); setTimeout(focus, 50); }
    return () => { alive = false; window.removeEventListener("cf:ask-focus", focus); };
  }, []);
  const canRun = proxyReady || aiCanRun(apiKey);

  const ask = async (question) => {
    const text = String(question || "").trim();
    if (!text || busy) return;
    setErr("");
    setBusy(true);
    setQ("");
    try {
      const today = new Date();
      const flows = flowsAhead(400);
      const context = askContext({ flowsByYear: flows, entries, threshold, goals, today, currency });
      // The last few turns ride along, so "and in April?" means something.
      const history = turns.slice(-3).flatMap((t) => [
        { role: "user", content: t.q },
        { role: "assistant", content: t.answer },
      ]);
      const { data } = await callClaude({
        system: ASK_SYSTEM + "\n\nThe household's budget:\n" + context,
        messages: [...history, { role: "user", content: text }],
        schema: ASK_SCHEMA,
        maxTokens: 3000,
        effort: "low",
        apiKey,
      });
      const changes = (data && data.whatIf && data.whatIf.changes) || [];
      const result = changes.length ? evaluateWhatIf({ entries, yearConfigs, overridesByYr, changes, threshold, today }) : null;
      setTurns((p) => [...p, { q: text, answer: String((data && data.answer) || ""), result, followUps: ((data && data.followUps) || []).slice(0, 3) }]);
    } catch (e) {
      setErr(aiErrorMessage(e));
      setQ(text);
    } finally {
      setBusy(false);
    }
  };

  return <Card className="mb-20 ask-card">
    <SectionTitle help="Ask about your budget in plain words. Your budget summary — balances, the next twelve months, categories, entries and goals — goes to Claude with the question. When you ask about a change (a purchase, a raise, cancelling something), the answer is checked against your actual forecast, and that check is what the coloured box shows.">
      Ask your budget
    </SectionTitle>
    {turns.length > 0 && <div className="ask-thread" aria-live="polite">
      {turns.map((t, i) => <div key={i} className="ask-turn">
        <div className="ask-q">{t.q}</div>
        <div className="ask-a">{t.answer}</div>
        <Verdict r={t.result} threshold={threshold} />
        {i === turns.length - 1 && t.followUps.length > 0 && <div className="ask-chips">
          {t.followUps.map((f) => <button key={f} className="ask-chip" disabled={busy || !canRun || isOffline} onClick={() => ask(f)}>{f}</button>)}
        </div>}
      </div>)}
    </div>}
    {busy && <div className="hint ask-busy" role="status">Thinking about your budget…</div>}
    {err && <div className="form-err-text" role="alert">{err}</div>}
    <form className="ask-form" onSubmit={(e) => { e.preventDefault(); ask(q); }}>
      <input
        ref={inputRef}
        className="field-input ask-input"
        aria-label="Ask a question about your budget"
        placeholder={turns.length ? "Ask a follow-up…" : "e.g. Can we afford $2,000 in March?"}
        value={q}
        maxLength={400}
        disabled={busy}
        onChange={(e) => setQ(e.target.value)}
      />
      <button type="submit" className="cf-btn cf-btn--primary cf-btn--md" disabled={busy || !q.trim() || !canRun || isOffline}>Ask</button>
    </form>
    {turns.length === 0 && <div className="ask-chips">
      {EXAMPLES.map((ex) => <button key={ex} className="ask-chip" disabled={busy || !canRun || isOffline} onClick={() => ask(ex)}>{ex}</button>)}
    </div>}
    <div className="hint ask-foot">
      {isOffline ? "You're offline — asking needs a connection."
        : !canRun ? <>{"Asking needs AI access. "}<button className="cf-btn cf-btn--secondary cf-btn--xs" onClick={onOpenSettings}>Add an API key</button></>
          : proxyReady ? "Your question and a summary of your budget go to Claude through your household's shared AI."
            : "Your question and a summary of your budget go straight to Anthropic with your API key."}
      {turns.length > 0 && <> {" "}<button className="link-btn-sm" onClick={() => { setTurns([]); setErr(""); }}>Start over</button></>}
    </div>
  </Card>;
}
