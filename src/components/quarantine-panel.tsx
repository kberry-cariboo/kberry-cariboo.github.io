// Records the data check set aside (app/use-data-guard.ts), under Settings →
// Backup. Shown only when there are any: a household whose data is sound
// never sees it.
import { useEffect, useState } from "../lib/runtime.js";
import { downloadBlob, fmtDate } from "../lib/format.js";
import { localDateStr } from "../lib/dates.js";
import { readQuarantine, writeQuarantine } from "../app/use-data-guard.js";
import { Card, ConfirmDialog, SectionTitle } from "./primitives.js";
import { Icon } from "./misc-ui.js";

export function QuarantinePanel() {
  const [list, setList] = useState(readQuarantine);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  useEffect(() => {
    const on = () => setList(readQuarantine());
    window.addEventListener("cf-quarantine", on);
    return () => window.removeEventListener("cf-quarantine", on);
  }, []);
  if (!list.length) return null;
  return <Card id="sec-quarantine" className="mb-20 quarantine-card">
    <SectionTitle>{`Set aside by the data check (${list.length})`}</SectionTitle>
    <p className="quarantine-lede">
      These records broke the app's data rules — an impossible date, an amount that isn't a number, a
      duplicate id — so they were taken out of your budget before they could be saved or skew a projection.
      Nothing was deleted: download them to see what they held, then re-add anything you still need.
    </p>
    <ul className="quarantine-list">
      {list.map((q, i) => {
        const e = (q.entry || {}) as { desc?: string };
        return <li key={i}>
          <strong>{e.desc || "Unnamed entry"}</strong>
          <span>{q.problems.join("; ")}</span>
          <span className="quarantine-at">{fmtDate(q.at.slice(0, 10), null)}</span>
        </li>;
      })}
    </ul>
    <div className="cf-row cf-gap-10 cf-wrap">
      <button
        className="cf-btn cf-btn--secondary cf-btn--md cf-btn--iconrow"
        onClick={() => downloadBlob(`CashFlow_SetAside_${localDateStr(new Date())}.json`,
          new Blob([JSON.stringify(list, null, 2)], { type: "application/json" }))}
      >
        <Icon name="download" size={14} />
        Download
      </button>
      <button className="cf-btn cf-btn--danger cf-btn--md" onClick={() => setConfirmDiscard(true)}>Discard</button>
    </div>
    {confirmDiscard && <ConfirmDialog
      title="Discard set-aside records?"
      message="They are already out of your budget; this removes the copies kept on this device. Download them first if you might want them."
      confirmLabel="Discard"
      onConfirm={() => {
        writeQuarantine([]);
        setConfirmDiscard(false);
      }}
      onCancel={() => setConfirmDiscard(false)}
    />}
  </Card>;
}
