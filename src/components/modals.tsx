// Small modal views: the sync-divergence choice and the receipt lightbox.
import { useEffect, useState } from "../lib/runtime.js";
  export interface SyncDivergenceModalProps {
    /** From useHouseholdData; `names` lists the rows both sides changed, when known. */
    divergence: { payload: any; names?: string[] | null } | null;
    onKeepLocal: (...args: any[]) => any;
    onUseCloud: (...args: any[]) => any;
  }
  // Shown only when this device has edits the server never received *and* the
  // cloud copy also changed since. Both outcomes lose somebody's work, so the
  // app refuses to guess — it stops syncing and asks. Local state is left
  // exactly as-is until a button is pressed, so dismissing by accident can't
  // destroy anything (there is deliberately no dismiss).
  export function SyncDivergenceModal({ divergence, onKeepLocal, onUseCloud }: SyncDivergenceModalProps) {
    const [busy, setBusy] = useState(false);
    if (!divergence) return null;
    const when = (() => {
      try {
        const iso = localStorage.getItem("cf_unsaved_since");
        return iso ? new Date(iso).toLocaleString() : null;
      } catch (e) {
        return null;
      }
    })();
    const cloudWhen = (() => {
      try {
        return divergence.payload && divergence.payload.savedAt
          ? new Date(divergence.payload.savedAt).toLocaleString()
          : null;
      } catch (e) {
        return null;
      }
    })();
    const run = (fn: () => unknown) => async () => {
      setBusy(true);
      try {
        await fn();
      } finally {
        setBusy(false);
      }
    };
    return <div
      className="modal-overlay"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="sync-divergence-title"
    >
      <div className="modal-card profile-modal-card">
        <div id="sync-divergence-title" className="settings-header-title mb-8">
          {divergence.names ? "You both changed the same thing" : "Two versions of your budget"}
        </div>
        {divergence.names ? <>
          <div className="txm mb-8">
            While you were editing, another member saved a different change to
            {divergence.names.length === 1 ? " this" : " these"}:
          </div>
          <ul className="txm mb-8 sync-clash-list">
            {divergence.names.slice(0, 6).map((n, i) => <li key={i}>{n}</li>)}
            {divergence.names.length > 6 && <li>{"and " + (divergence.names.length - 6) + " more"}</li>}
          </ul>
          <div className="txm mb-14">
            Everything else either of you changed is already combined. Pick whose
            version of {divergence.names.length === 1 ? "this one" : "these"} to keep.
          </div>
        </> : <div className="txm mb-14">
          This device has changes that were never saved to the cloud
          {when ? ` (since ${when})` : ""}
          , and the cloud copy has changed too
          {cloudWhen ? ` (last saved ${cloudWhen})` : ""}
          . Keeping one means losing the other, so pick which to keep.
        </div>}
        <div className="cf-row cf-gap-12 cf-wrap">
          <button onClick={run(onKeepLocal)} disabled={busy} className="cf-btn cf-btn--primary cf-btn--md">
            {busy ? "Working\u2026" : divergence.names ? "Keep mine" : "Keep this device's version"}
          </button>
          <button onClick={run(onUseCloud)} disabled={busy} className="cf-btn cf-btn--secondary cf-btn--md">
            {divergence.names ? "Keep theirs" : "Use the cloud version"}
          </button>
        </div>
        <div className="txl mt-14">
          {"Not sure? Export a backup first from Settings \u2192 Data Backup & Restore \u2014 that saves this device's current version to a file either way."}
        </div>
      </div>
    </div>;
  }

  export interface ReceiptLightboxProps {
    src: any;
    onClose: (...args: any[]) => any;
  }
  export function ReceiptLightbox({ src, onClose }: ReceiptLightboxProps) {
    useEffect(() => {
      const h = (e: KeyboardEvent) => {
        if (e.key === "Escape") onClose();
      };
      window.addEventListener("keydown", h);
      return () => window.removeEventListener("keydown", h);
    }, [onClose]);
    if (!src) return null;
    return <div onClick={onClose} className="receipt-lightbox">
      <img src={src} alt="Receipt" className="receipt-lightbox-img" />
      <button onClick={onClose} aria-label="Close" className="receipt-lightbox-close">✕</button>
    </div>;
  }
