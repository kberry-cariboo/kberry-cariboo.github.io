import { useContext, useEffect, useMemo, useRef, useState } from "../lib/runtime.js";
import { NAME_MAX } from "../lib/validate.js";
import { CategoriesContext } from "../lib/app-data.js";
import { expandEntries, localDateStr } from "../lib/dates.js";
import { getCatColor } from "./primitives.js";

// The pieces of the entry form that aren't plain fields: the type switch, the
// category picker and the schedule chips. Kept out of forms.tsx so each can be
// tested and read on its own.

// ── Remembered categories ────────────────────────────────────────────────────
// Two small local memories, both device-only and both safe to lose: the last
// few categories used (shown first in the picker), and the category last given
// to each description, so "Hydro" lands in Utilities the second time without
// being asked.
export const RECENT_CATS_KEY = "cf_recent_cats";
export const CAT_BY_DESC_KEY = "cf_cat_by_desc";
const MAX_DESC_MEMORY = 300;

const readJson = (key, fallback) => {
  try {
    const v = JSON.parse(localStorage.getItem(key) || "null");
    return v == null ? fallback : v;
  } catch {
    return fallback;
  }
};

export const descKey = (desc) => String(desc || "").trim().toLowerCase().replace(/\s+/g, " ");

export function readRecentCategories(): string[] {
  const v = readJson(RECENT_CATS_KEY, []);
  return Array.isArray(v) ? v.filter((c) => typeof c === "string") : [];
}

export function categoryForDescription(desc: string, categories: string[]): string {
  const k = descKey(desc);
  if (!k) return "";
  const map = readJson(CAT_BY_DESC_KEY, {});
  const c = map && typeof map === "object" ? map[k] : "";
  return typeof c === "string" && categories.includes(c) ? c : "";
}

export function rememberCategory(desc: string, category: string) {
  if (!category) return;
  try {
    const recent = [category, ...readRecentCategories().filter((c) => c !== category)].slice(0, 6);
    localStorage.setItem(RECENT_CATS_KEY, JSON.stringify(recent));
    const k = descKey(desc);
    if (!k) return;
    const map = readJson(CAT_BY_DESC_KEY, {});
    const next = map && typeof map === "object" && !Array.isArray(map) ? { ...map } : {};
    delete next[k];
    next[k] = category;
    // Insertion order is age: drop the oldest past the cap.
    const keys = Object.keys(next);
    for (let i = 0; i < keys.length - MAX_DESC_MEMORY; i++) delete next[keys[i]];
    localStorage.setItem(CAT_BY_DESC_KEY, JSON.stringify(next));
  } catch {
    // Storage full or blocked: the picker just won't remember.
  }
}

/**
 * The categories in the order the picker lists them. With no query: up to
 * three recent ones first, then the rest A–Z. With a query: names that start
 * with it, then names with a word that starts with it, then any other match.
 */
export function rankCategories(categories: string[], query: string, recent: string[] = []): { name: string; recent: boolean }[] {
  const all = [...new Set(categories)].sort((a, b) => a.localeCompare(b));
  const q = query.trim().toLowerCase();
  if (!q) {
    const top = recent.filter((c) => all.includes(c)).slice(0, 3);
    return [...top.map((name) => ({ name, recent: true })), ...all.filter((c) => !top.includes(c)).map((name) => ({ name, recent: false }))];
  }
  const score = (c) => {
    const l = c.toLowerCase();
    if (l.startsWith(q)) return 0;
    if (l.split(/[\s/&,-]+/).some((w) => w.startsWith(q))) return 1;
    return l.includes(q) ? 2 : -1;
  };
  return all.map((name) => ({ name, s: score(name) })).filter((x) => x.s >= 0).sort((a, b) => a.s - b.s || a.name.localeCompare(b.name)).map(({ name }) => ({ name, recent: false }));
}

// ── Category combobox ────────────────────────────────────────────────────────
export interface CategoryComboboxProps {
  id: string;
  value: string;
  categories: string[];
  onChange: (cat: string) => void;
  invalid?: boolean;
  className?: string;
}

export function CategoryCombobox({ id, value, categories, onChange, invalid = false, className = "" }: CategoryComboboxProps) {
  const { categories: ctxCats, categoryColors } = useContext(CategoriesContext);
  const colorOf = (c) => getCatColor(c, ctxCats && ctxCats.length ? ctxCats : categories, categoryColors || {});
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const recent = useMemo(() => readRecentCategories(), [open]);
  const options = rankCategories(categories, query || "", recent);
  const listRef = useRef(null);
  const listId = id + "-list";
  useEffect(() => {
    setActive(0);
  }, [query]);
  useEffect(() => {
    const el = listRef.current && listRef.current.querySelector(`[data-idx="${active}"]`);
    if (el && el.scrollIntoView) el.scrollIntoView({ block: "nearest" });
  }, [active, open]);
  const pick = (name) => {
    onChange(name);
    setQuery(null);
    setOpen(false);
  };
  const settle = () => {
    // Leaving the field with a typed name that is exactly a category picks
    // it; anything else goes back to what was chosen before.
    if (query != null) {
      const exact = categories.find((c) => c.toLowerCase() === query.trim().toLowerCase());
      if (exact) onChange(exact);
    }
    setQuery(null);
    setOpen(false);
  };
  const onKeyDown = (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open) setOpen(true);
      else setActive((a) => Math.min(a + 1, options.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter") {
      if (open && options[active]) {
        e.preventDefault();
        pick(options[active].name);
      }
    } else if (e.key === "Escape") {
      if (open) {
        // Close the list, not the sheet the form sits in.
        e.preventDefault();
        e.stopPropagation();
        setQuery(null);
        setOpen(false);
      }
    } else if (e.key === "Tab") {
      if (open && query && options[0]) pick(options[active] ? options[active].name : options[0].name);
      else settle();
    }
  };
  const shown = query != null ? query : value;
  const activeId = open && options[active] ? `${id}-opt-${active}` : void 0;
  const firstPlain = options.findIndex((o) => !o.recent);
  return <div className={"cat-combo" + (open ? " cat-combo--open" : "")}>
    <span
      className="cat-combo-dot"
      aria-hidden="true"
      style={{ background: value ? colorOf(value) : "transparent", borderColor: value ? "transparent" : "var(--border)" }}
    />
    <input maxLength={NAME_MAX}
      id={id}
      role="combobox"
      aria-expanded={open}
      aria-controls={listId}
      aria-autocomplete="list"
      aria-activedescendant={activeId}
      aria-invalid={invalid || void 0}
      autoComplete="off"
      spellCheck={false}
      className={className + " cat-combo-input"}
      placeholder="Search categories"
      value={shown}
      onFocus={() => setOpen(true)}
      onClick={() => setOpen(true)}
      onBlur={settle}
      onChange={(e) => {
        setQuery(e.target.value);
        setOpen(true);
      }}
      onKeyDown={onKeyDown}
    />
    <span className="cat-combo-chevron" aria-hidden="true">▾</span>
    {open && <ul id={listId} role="listbox" aria-label="Categories" className="cat-combo-list" ref={listRef}>
      {options.length === 0 && <li className="cat-combo-empty" role="presentation">No category matches “{query}”</li>}
      {options.map((o, i) => <li
        key={o.name}
        id={`${id}-opt-${i}`}
        data-idx={i}
        role="option"
        aria-selected={o.name === value}
        className={"cat-combo-opt" + (i === active ? " is-active" : "") + (i === firstPlain && firstPlain > 0 ? " cat-combo-opt--after-recent" : "")}
        onMouseDown={(e) => e.preventDefault()}
        onMouseEnter={() => setActive(i)}
        onClick={() => pick(o.name)}
      >
        <span className="cat-combo-dot cat-combo-dot--opt" aria-hidden="true" style={{ background: colorOf(o.name) }} />
        <span className="cat-combo-name">{o.name}</span>
        {o.recent && <span className="cat-combo-tag">Recent</span>}
        {o.name === value && <span className="cat-combo-check" aria-hidden="true">✓</span>}
      </li>)}
    </ul>}
  </div>;
}

// ── Segmented control ────────────────────────────────────────────────────────
export interface SegmentedProps {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
  className?: string;
}

/** A radiogroup drawn as one row of buttons. Arrow keys move the choice. */
export function Segmented({ label, value, options, onChange, className = "" }: SegmentedProps) {
  const ref = useRef(null);
  const onKeyDown = (e) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const i = Math.max(0, options.findIndex((o) => o.value === value));
    const next = options[(i + step + options.length) % options.length];
    onChange(next.value);
    requestAnimationFrame(() => {
      const el = ref.current && ref.current.querySelector(`[data-value="${next.value}"]`);
      if (el) el.focus();
    });
  };
  const hasValue = options.some((o) => o.value === value);
  return <div ref={ref} role="radiogroup" aria-label={label} className={"segmented " + className} onKeyDown={onKeyDown}>
    {options.map((o, i) => {
      const on = o.value === value;
      return <button
        key={o.value}
        type="button"
        role="radio"
        aria-checked={on}
        data-value={o.value}
        tabIndex={on || (!hasValue && i === 0) ? 0 : -1}
        className={"segmented-btn" + (on ? " is-on" : "")}
        onClick={() => onChange(o.value)}
      >
        {o.label}
      </button>;
    })}
  </div>;
}

// ── Schedule presets ─────────────────────────────────────────────────────────
export const SCHEDULE_PRESETS = [
  { value: "once", label: "Once" },
  { value: "weekly", label: "Weekly" },
  { value: "biweekly", label: "Every 2 weeks" },
  { value: "monthly", label: "Monthly" },
  { value: "yearly", label: "Yearly" },
  { value: "custom", label: "Custom…" }
];

/** Which chip a schedule is. Anything the presets don't cover is "custom". */
export function presetOf(f): string {
  if (!f.repeats) return "once";
  const n = parseInt(f.recurEvery, 10) || 1;
  const extraDays = Array.isArray(f.recurDays) && f.recurDays.length > 1;
  if (f.recurUnit === "week" && n === 1 && !extraDays) return "weekly";
  if (f.recurUnit === "week" && n === 2) return "biweekly";
  if (f.recurUnit === "month" && n === 1) return "monthly";
  if (f.recurUnit === "year" && n === 1) return "yearly";
  return "custom";
}

/** The schedule fields a chip sets, or null for "custom" (which keeps them). */
export function presetPatch(preset: string, startWD: number | null) {
  const days = startWD !== null ? [startWD] : [];
  switch (preset) {
    case "once": return { repeats: false };
    case "weekly": return { repeats: true, recurUnit: "week", recurEvery: 1, recurDays: days };
    case "biweekly": return { repeats: true, recurUnit: "week", recurEvery: 2, recurDays: days };
    case "monthly": return { repeats: true, recurUnit: "month", recurEvery: 1, recurDays: [] };
    case "yearly": return { repeats: true, recurUnit: "year", recurEvery: 1, recurDays: [] };
    default: return null;
  }
}

/**
 * The first date on or after `from` the schedule lands on, as YYYY-MM-DD, or
 * "" when there is none in the next two years (ended, or not a real schedule).
 */
export function nextOccurrence(f, from: string): string {
  if (!f || !f.startDate) return "";
  if (!f.repeats) return f.startDate >= from ? f.startDate : "";
  const y = parseInt(from.slice(0, 4), 10);
  const probe = {
    id: "next", desc: "", type: "expense", amount: 0, category: "", notes: "",
    startDate: f.startDate, repeats: true, recurUnit: f.recurUnit, recurEvery: parseInt(f.recurEvery, 10) || 1,
    recurDays: f.recurDays || [], recurNth: f.recurNth, recurEnd: f.recurEnd || "", monthlyAmounts: null
  };
  for (const year of [y, y + 1, y + 2]) {
    const evs = expandEntries([probe as any], year).map((ev) => localDateStr(ev.date)).filter((d) => d >= from).sort();
    if (evs.length) return evs[0];
  }
  return "";
}
