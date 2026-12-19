// ⌘K / Ctrl+K: one box that goes anywhere and does the common things
// (review §2.6). Every screen, every Settings page, "Add an entry", "Switch to
// 2027", "Export backup", and any entry by name. The route table and the
// shortcuts already existed; this is the one place they are all reachable
// from the keyboard without knowing which letter goes where.
//
// Matching is word-prefix and case-insensitive ("bud yr" finds "Budget years")
// and ranks a match at the start of the label first. Arrow keys move, Enter
// runs, Escape closes. It opens from anywhere, a text field included, because
// ⌘K is never something you meant to type.
import { safeStorage, useEffect, useMemo, useRef, useState } from "../lib/runtime.js";
import { VIEW_NAMES } from "../lib/app-data.js";
import { fmt } from "../lib/format.js";
import { signedAmount } from "../lib/dates.js";
import { Icon } from "./icon.js";
import type { Entry } from "../types.js";

// The Settings pages by route, in the words their headings use.
export const YOU_TITLES: Record<string, string> = {
  accounts: "Accounts", years: "Budget years", categories: "Categories", money: "Currency & format",
  holidays: "Statutory holidays", reset: "Envelope targets from your plan", appearance: "Appearance",
  threshold: "Alert threshold", notifications: "Notifications", household: "Household",
  backup: "Backup & restore", sync: "Cloud sync", templates: "Entry templates", activity: "Activity",
  ai: "AI key", security: "Security", danger: "Danger zone",
};

export interface PaletteCommand {
  id: string;
  label: string;
  group: string;
  hint?: string;
  run: () => void;
}

// The last few commands run, newest first, so an empty box offers the way
// back to what you were just doing.
const RECENT_KEY = "cf_palette_recent";
const RECENT_MAX = 5;
export function readRecent(): string[] {
  try {
    const v = JSON.parse(safeStorage.get(RECENT_KEY) || "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string").slice(0, RECENT_MAX) : [];
  } catch (e) {
    return [];
  }
}
export function rememberRecent(id: string, prev: string[] = readRecent()): string[] {
  const next = [id, ...prev.filter((x) => x !== id)].slice(0, RECENT_MAX);
  safeStorage.set(RECENT_KEY, JSON.stringify(next));
  return next;
}

// Exported for the unit test: the ranking is the feature.
export function rankCommands(cmds: PaletteCommand[], query: string, recent: string[] = []): PaletteCommand[] {
  const q = query.trim().toLowerCase();
  if (!q) {
    // Recent first, under their own heading; then places and actions. An
    // entry shows here only if it was opened recently.
    const recentCmds = recent.map((id) => cmds.find((c) => c.id === id)).filter((c): c is PaletteCommand => !!c).map((c) => ({ ...c, group: "Recent" }));
    const shown = new Set(recentCmds.map((c) => c.id));
    return [...recentCmds, ...cmds.filter((c) => c.group !== "Entries" && !shown.has(c.id))];
  }
  const words = q.split(/\s+/);
  const scored = [];
  for (const c of cmds) {
    const label = c.label.toLowerCase();
    const tokens = label.split(/[^a-z0-9]+/).filter(Boolean);
    // Every typed word has to start some word of the label, or appear in it.
    let score = 0;
    let ok = true;
    for (const w of words) {
      if (tokens.some((t) => t.startsWith(w))) score += 2;
      else if (label.includes(w)) score += 1;
      else {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    if (label.startsWith(q)) score += 3;
    scored.push([score, c]);
  }
  // Grouped first — places, then actions, then entries — and best match
  // first within a group. The list draws a heading where the group changes,
  // so the groups have to be contiguous; and a page is what someone typing a
  // page's name is after, even when an entry's name starts the same way.
  const rank = (g) => (g === "Go to" ? 0 : g === "Do" ? 1 : 2);
  return scored.sort((a, b) => rank(a[1].group) - rank(b[1].group) || b[0] - a[0]).map((x) => x[1]);
}

export interface CommandPaletteProps {
  years: number[];
  activeYear: number;
  entries: Entry[];
  youTitles: Record<string, string>;
  go: (tab: string, sub?: string | null) => void;
  setActiveYear: (y: number) => void;
  addNextYear?: () => void;
  exportBackup?: () => void;
  exportLedger?: () => void;
  toggleDark?: () => void;
  findEntry: (desc: string, id?: unknown) => void;
}

export function CommandPalette({ years, activeYear, entries, youTitles, go, setActiveYear, addNextYear, exportBackup, exportLedger, toggleDark, findEntry }: CommandPaletteProps) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const returnFocus = useRef<Element | null>(null);

  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && (e.key === "k" || e.key === "K")) {
        e.preventDefault();
        setOpen((v) => {
          if (!v) returnFocus.current = document.activeElement;
          return !v;
        });
      }
    };
    const onOpen = () => {
      returnFocus.current = document.activeElement;
      setOpen(true);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("cf:palette", onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("cf:palette", onOpen);
    };
  }, []);
  useEffect(() => {
    if (open) {
      setQ("");
      setSel(0);
      setTimeout(() => inputRef.current && inputRef.current.focus(), 0);
    } else if (returnFocus.current && (returnFocus.current as HTMLElement).focus) {
      (returnFocus.current as HTMLElement).focus();
      returnFocus.current = null;
    }
  }, [open]);

  const commands = useMemo(() => {
    const out: PaletteCommand[] = [];
    const place = (id, label, tab, sub = null) => out.push({ id: "go:" + id, label, group: "Go to", run: () => go(tab, sub) });
    place("today", "Today", "today");
    ["list", "calendar", "curve", "entries"].forEach((s) => place("flow/" + s, VIEW_NAMES["flow/" + s], "flow", s));
    place("envelopes", "Envelopes", "envelopes");
    ["goals", "strategy", "debt", "networth", "tax", "shared", "insights"].forEach((s) => place("plan/" + s, VIEW_NAMES["plan/" + s], "plan", s));
    place("reports", "Reports", "reports");
    place("alerts", "Alerts", "alerts");
    place("you", "Settings", "you");
    Object.entries(youTitles).forEach(([s, t]) => place("you/" + s, "Settings \u00b7 " + t, "you", s));
    place("help", "Help", "help");
    out.push({ id: "do:add", label: "Add an entry\u2026", group: "Do", hint: "N", run: () => window.dispatchEvent(new CustomEvent("cf:quickadd")) });
    out.push({ id: "do:add-income", label: "Add income\u2026", group: "Do", run: () => window.dispatchEvent(new CustomEvent("cf:quickadd", { detail: { type: "income" } })) });
    out.push({ id: "do:add-transfer", label: "Add a transfer\u2026", group: "Do", run: () => window.dispatchEvent(new CustomEvent("cf:quickadd", { detail: { type: "transfer" } })) });
    out.push({ id: "do:ask", label: "Ask your budget\u2026", group: "Do", run: () => {
      // The panel may not be mounted yet: it reads this on mount, or hears the
      // event if it already is.
      try { sessionStorage.setItem("cf_ask_focus", "1"); } catch (err) { /* only a convenience */ }
      go("plan", "insights");
      setTimeout(() => window.dispatchEvent(new CustomEvent("cf:ask-focus")), 60);
    } });
    out.push({ id: "do:receipts", label: "Receipt inbox\u2026", group: "Do", run: () => window.dispatchEvent(new CustomEvent("cf:receipt-inbox")) });
    years.filter((y) => y !== activeYear).forEach((y) => out.push({ id: "do:year:" + y, label: `Switch to ${y}`, group: "Do", run: () => setActiveYear(y) }));
    if (addNextYear && years.length) out.push({ id: "do:nextyear", label: `Add ${Math.max(...years) + 1}`, group: "Do", run: addNextYear });
    if (exportLedger) out.push({ id: "do:ledger-csv", label: `Export ${activeYear} ledger (CSV)`, group: "Do", run: exportLedger });
    if (exportBackup) out.push({ id: "do:backup", label: "Export backup", group: "Do", run: exportBackup });
    if (toggleDark) out.push({ id: "do:dark", label: "Toggle dark mode", group: "Do", run: toggleDark });
    const seen = new Set();
    (entries || []).forEach((e) => {
      const d = String(e.desc || "").trim();
      if (!d || seen.has(d.toLowerCase())) return;
      seen.add(d.toLowerCase());
      out.push({ id: "entry:" + e.id, label: d, group: "Entries", hint: fmt(signedAmount(e as Parameters<typeof signedAmount>[0]), true), run: () => findEntry(d, e.id) });
    });
    return out;
  }, [years, activeYear, entries, youTitles, go, setActiveYear, addNextYear, exportBackup, exportLedger, toggleDark, findEntry]);

  const [recent, setRecent] = useState<string[]>(() => readRecent());
  const results = useMemo(() => rankCommands(commands, q, recent).slice(0, 12), [commands, q, recent]);
  useEffect(() => setSel(0), [q]);

  if (!open) return null;
  const run = (c) => {
    if (!c) return;
    setOpen(false);
    returnFocus.current = null;
    setRecent(rememberRecent(c.id, recent));
    c.run();
  };
  const onKeyDown = (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSel((v) => Math.min(results.length - 1, v + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSel((v) => Math.max(0, v - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      run(results[sel]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    }
  };
  let lastGroup = null;
  return <div className="modal-overlay palette-overlay" onMouseDown={() => setOpen(false)}>
    <div
      className="palette-card"
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div className="palette-input-row">
        <Icon name="search" size={16} />
        <input maxLength={200}
          ref={inputRef}
          className="palette-input"
          placeholder="Go to a page, run a command, or find an entry…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={onKeyDown}
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={results[sel] ? "palette-opt-" + sel : void 0}
          aria-autocomplete="list"
        />
        <kbd className="palette-kbd">Esc</kbd>
      </div>
      <ul className="palette-list" id="palette-list" role="listbox" aria-label="Commands">
        {results.length === 0 && <li className="palette-empty">Nothing matches “{q}”.</li>}
        {results.map((c, i) => {
          const head = c.group !== lastGroup ? c.group : null;
          lastGroup = c.group;
          return [
            head && <li key={"h:" + head} className="palette-group" role="presentation">{head}</li>,
            <li
              key={c.id}
              id={"palette-opt-" + i}
              role="option"
              aria-selected={i === sel}
              className={"palette-opt" + (i === sel ? " is-sel" : "")}
              onMouseMove={() => setSel(i)}
              onClick={() => run(c)}
            >
              <span className="palette-opt-label">{c.label}</span>
              {c.hint && <span className="palette-opt-hint">{c.hint}</span>}
            </li>
          ];
        })}
      </ul>
      <div className="palette-foot">
        <span><kbd>↑</kbd> <kbd>↓</kbd> move</span>
        <span><kbd>Enter</kbd> open</span>
        <span><kbd>⌘K</kbd> / <kbd>Ctrl K</kbd> anywhere</span>
      </div>
    </div>
  </div>;
}
