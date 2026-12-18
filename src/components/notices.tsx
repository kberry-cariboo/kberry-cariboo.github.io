// Every transient notice in one stack.
import { useMemo, useState } from "../lib/runtime.js";
import type { ReactNode } from "react";
import { haptic } from "../lib/app-data.js";
import { Icon } from "./icon.js";
  // Every transient notice in the app, in one place, on one scale.
  //
  // They used to be scattered: a low-balance banner and a backup nudge at app
  // level, an alert banner and a sample-data strip inside Today, each with its
  // own shape, padding and margin. On an overdrawn household two of them fired
  // at once and printed the same figure and the same date in two differently
  // sized red boxes — 238px of banner before the first real content. They read
  // as one family and then missed each other by 4px of padding and 2px of
  // margin, which is the tell that they were never designed together.
  //
  // One notice renders as a row. More than one collapses behind a count, so a
  // bad month can never rebuild the wall: the worst tone leads, and opening it
  // is one tap. Sorting is by severity, not by which effect happened to run
  // first, so the thing that matters is the thing you read.
  export const NOTICE_RANK: Record<string, number> = { critical: 0, warn: 1, info: 2 };
  export interface NoticeAction {
    label: string;
    onClick: () => void;
    ariaLabel?: string;
    primary?: boolean;
  }
  export interface Notice {
    id: string;
    tone: string; // critical, warn or info: see NOTICE_RANK
    msg: ReactNode;
    // The one-line summary shown when several notices collapse behind a count.
    plain?: string;
    icon?: string;
    actions?: NoticeAction[];
  }
  export interface NoticeStackProps {
    notices?: (Notice | null | undefined | false)[];
  }
  export function NoticeStack({ notices = [] }: NoticeStackProps) {
    const [open, setOpen] = useState(false);
    const list = useMemo(
      () => notices.filter((n): n is Notice => !!n).slice().sort((a, b) => NOTICE_RANK[a.tone] - NOTICE_RANK[b.tone]),
      [notices]
    );
    if (!list.length) return null;
    const row = (n: Notice) => <div
      key={n.id}
      className="notice"
      data-tone={n.tone}
      role={n.tone === "critical" ? "alert" : "status"}
    >
      <span className="notice-icon" aria-hidden="true">
        <Icon name={n.icon || "alert-triangle"} size={16} />
      </span>
      <span className="notice-msg">{n.msg}</span>
      {// Every action is a labelled button, including the one that dismisses.
      // A bare "×" on "back up your data" does not say whether it defers the
      // prompt or turns it off, and the words already existed.
      <span className="notice-actions">
        {(n.actions || []).map((a) => <button
          key={a.label}
          onClick={a.onClick}
          aria-label={a.ariaLabel}
          className={"cf-btn cf-btn--tiny " + (a.primary ? "cf-btn--primary fw-700" : "cf-btn--secondary")}
        >
          {a.label}
        </button>)}
      </span>
}
    </div>;
    if (list.length === 1) {
      return <div className="cf-page notice-stack" data-noprint={true}>{row(list[0])}</div>;
    }
    return <div className="cf-page notice-stack" data-noprint={true}>
      <button
        className="notice notice-summary"
        data-tone={list[0].tone}
        aria-expanded={open ? "true" : "false"}
        onClick={() => { haptic(); setOpen(!open); }}
      >
        <span className="notice-icon" aria-hidden="true">
          <Icon name={list[0].icon || "alert-triangle"} size={16} />
        </span>
        <span className="notice-msg">
          <strong>{list.length}{" notices"}</strong>
          {" \u2014 "}
          {list[0].plain}
        </span>
        <span className="notice-chev" aria-hidden="true">{open ? "\u2303" : "\u2304"}</span>
      </button>
      {open && <div className="notice-stack-body">{list.map(row)}</div>}
    </div>;
  }
