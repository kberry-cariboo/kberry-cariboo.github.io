// Navigation: the phone bottom bar, the in-page section index, and the
// account filter.
import { useEffect, useState } from "../lib/runtime.js";
import { haptic, prefersReducedMotion } from "../lib/app-data.js";
import { SheetHandle } from "./primitives.js";
import type { Account } from "../types.js";
import { Icon } from "./icon.js";
  export interface AccountFilterProps {
    accounts?: Account[];
    value?: string;
    onChange?: (...args: any[]) => any;
  }
  // The account filter. Only rendered once a household has more than one
  // account — with a single account "All accounts" and "Chequing" are the same
  // set, and a control whose two options do the same thing is worse than no
  // control.
  //
  // Combined stands first and is the default. Every view behind this reads a
  // flow and an opening balance, so narrowing is a matter of handing them a
  // smaller pair; none of them knows this exists.
  export function AccountFilter({ accounts = [], value = "", onChange = () => {
  } }: AccountFilterProps) {
    if (!Array.isArray(accounts) || accounts.length < 2) return null;
    return <div className="account-filter" data-noprint={true}>
      <label htmlFor="account-filter-select" className="account-filter-label">Account</label>
      <select
        id="account-filter-select"
        className="account-filter-select"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">All accounts</option>
        {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>
    </div>;
  }
  export interface SectionNavProps {
    sections?: any[];
    label?: string;
  }
  // Help runs 22 phone screens across 39 headings and Settings 7.9 across 15.
  // Both offered a link index at the top and nothing after it, so fifteen
  // screens down the way back was a long scroll. This is that index, made
  // permanent: a sticky bar naming the section you are actually in, which
  // opens the full list.
  //
  // On a phone it replaces the index strip rather than joining it — the strip
  // is a two-column grid of fourteen pills, about 200px, and it is only useful
  // at the top of the page. Desktop keeps the strip and never renders this.
  export function SectionNav({ sections = [], label = "Section" }: SectionNavProps) {
    const [open, setOpen] = useState(false);
    const [current, setCurrent] = useState(null);
    // Scroll position, not intersection. "First section currently on screen"
    // reads wrong at the foot of the page, where several short sections are
    // visible at once and the earliest one wins — jump to the last section and
    // the bar names one several above it. The last section whose heading has
    // passed the top of the viewport is what you are actually reading.
    useEffect(() => {
      if (!sections.length) return void 0;
      const scroller = document.querySelector(".app-scroll") || window;
      let frame = 0;
      const measure = () => {
        frame = 0;
        let found = null;
        for (const s of sections) {
          const el = document.getElementById(s.id);
          if (!el) continue;
          if (el.getBoundingClientRect().top <= 96) found = s.id;
        }
        setCurrent(found || (sections[0] && sections[0].id));
      };
      const onScroll = () => {
        if (frame) return;
        frame = requestAnimationFrame(measure);
      };
      measure();
      scroller.addEventListener("scroll", onScroll, { passive: true });
      window.addEventListener("resize", onScroll);
      return () => {
        if (frame) cancelAnimationFrame(frame);
        scroller.removeEventListener("scroll", onScroll);
        window.removeEventListener("resize", onScroll);
      };
    }, [sections]);
    if (sections.length < 3) return null;
    const here = sections.find((s) => s.id === current) || sections[0];
    const go = (id: string) => {
      setOpen(false);
      const el = document.getElementById(id);
      if (el) el.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
    };
    return <div className="section-nav" data-noprint={true}>
      <button
        className="section-nav-btn"
        onClick={() => { haptic(); setOpen(true); }}
        aria-haspopup="dialog"
        aria-label={label + ": " + here.title + ". Jump to a section"}
      >
        <span className="section-nav-here">{here.title}</span>
        <span className="section-nav-count">{sections.length}{" sections"}</span>
        <span className="section-nav-chev"><Icon name="chevron-down" size={15} strokeWidth={2.25} /></span>
      </button>
      {open && <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="Jump to a section">
        <div className="modal-card entries-mobilefilters-card">
          <SheetHandle onDismiss={() => setOpen(false)} />
          <div className="modal-title-lg">Jump to a section</div>
          <div className="section-nav-list">
            {sections.map((s) => <button
              key={s.id}
              className="section-nav-item"
              onClick={() => go(s.id)}
              aria-current={s.id === here.id ? "true" : void 0}
            >
              {s.title}
            </button>)}
          </div>
        </div>
      </div>}
    </div>;
  }
  export interface BottomNavProps {
    tab: any;
    setTab: (...args: any[]) => any;
    lowAlert?: boolean;
    onCompose?: (...args: any[]) => any;
  }
  // Four destinations and one action. Settings, Help and the account moved
  // behind the avatar as "You" — they are things you visit occasionally, and
  // they were taking a fifth of the thumb's reach from the money.
  //
  // The centre button is the one thing the old nav had no room for: adding an
  // entry. It was reachable only through Budget → Entries → the toolbar, which
  // is three taps for the app's most common act.
  export function BottomNav({ tab, setTab, lowAlert = false, onCompose }: BottomNavProps) {
    const items = [
      { id: "today", icon: "home", label: "Today" },
      { id: "flow", icon: "trending-up", label: "Flow" },
      { compose: true, icon: "plus", label: "Add" },
      { id: "envelopes", icon: "envelope", label: "Envelopes" },
      { id: "plan", icon: "target", label: "Plan" }
    ];
    return <nav className="cf-bottomnav" aria-label="Primary" data-noprint={true}>
      {items.map((it) => it.compose ? <button
        key="compose"
        onClick={() => {
          haptic();
          if (onCompose) onCompose();
        }}
        aria-label="Add an entry"
        className="bottomnav-btn bottomnav-compose"
      >
        <span className="bottomnav-compose-mark"><Icon name={it.icon} size={21} /></span>
        <span className="bottomnav-label">{it.label}</span>
      </button> : <button
      key={it.id}
      onClick={() => {
          haptic();
          setTab(it.id);
        }}
      aria-label={it.label}
      aria-current={tab === it.id ? "page" : void 0}
      className="bottomnav-btn"
      style={{
          color: tab === it.id ? "var(--text)" : "var(--textLt)",
          fontWeight: tab === it.id ? 700 : 500
        }}
    >
      <span
        className="bottomnav-icon-wrap"
        style={{
        background: tab === it.id ? "var(--accentLt)" : "transparent"
      }}
      >
        <Icon name={it.icon} size={18} />
        {it.id === "today" && lowAlert && <span className="bottomnav-alert-dot" />}
      </span>
      <span className="bottomnav-label">{it.label}</span>
    </button>)}
    </nav>;
  }
