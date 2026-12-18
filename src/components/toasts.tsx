// Transient messages: the feedback toast queue and the undo toast.
import { useEffect, useRef, useState } from "../lib/runtime.js";
  // Small FIFO queue (max 3) so a save-error toast can't be silently
  // overwritten by a routine success toast landing a moment later — each
  // queued message gets its own dwell time before the next one shows.
  // Errors dwell longer and are never dropped to make room; if the queue is
  // full, the oldest non-error message is bumped first.
  interface ToastMsg {
    kind?: string;
    message: string;
  }
  export function FeedbackToast() {
    const [queue, setQueue] = useState<ToastMsg[]>([]);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(() => {
      const h = (e: Event) => {
        const detail = (e as CustomEvent<ToastMsg>).detail;
        setQueue((prev) => {
          const next = [...prev, detail];
          if (next.length > 3) {
            const idx = next.findIndex((x) => x.kind !== "error");
            next.splice(idx >= 0 ? idx : 0, 1);
          }
          return next;
        });
      };
      window.addEventListener("cf:toast", h);
      return () => window.removeEventListener("cf:toast", h);
    }, []);
    useEffect(() => {
      if (!queue.length || timer.current) return;
      const dur = queue[0].kind === "error" ? 4500 : 3200;
      timer.current = setTimeout(() => {
        timer.current = null;
        setQueue((prev) => prev.slice(1));
      }, dur);
    }, [queue]);
    useEffect(() => () => {
      if (timer.current) clearTimeout(timer.current);
    }, []);
    const t = queue[0];
    const dismiss = () => {
      if (timer.current) {
        clearTimeout(timer.current);
        timer.current = null;
      }
      setQueue((prev) => prev.slice(1));
    };
    // The live-region container stays mounted (even with nothing to show) so
    // screen readers pick up the change reliably \u2014 a role="status" element
    // that's inserted into the DOM already carrying its text (the old
    // `if (!t) return null` here unmounted and remounted a fresh node per
    // toast) is easy for assistive tech to miss, since live-region
    // announcements are triggered by content changing inside an
    // already-present node, not by the node itself appearing.
    return <div role="status" aria-live="polite">
      {t && <div
        onClick={dismiss}
        className="feedback-toast"
        style={{ background: t.kind === "error" ? "var(--red)" : "var(--primary)" }}
      >
        <span>{t.kind === "error" ? "\u26A0" : "\u2713"}</span>
        {t.message}
        {queue.length > 1 && <span className="toast-count-badge">+{queue.length - 1}</span>}
      </div>}
    </div>;
  }
  export interface UndoToastProps {
    label?: any;
    count?: number;
    onUndo: (...args: any[]) => any;
    onDismiss: (...args: any[]) => any;
  }
  export function UndoToast({ label, count = 1, onUndo, onDismiss }: UndoToastProps) {
    const [secs, setSecs] = useState(5);
    // Restart the countdown when a further undoable action lands while the
    // toast is still up — the newest one gets the full undo window.
    useEffect(() => {
      setSecs(5);
      const iv = setInterval(() => setSecs((s) => {
        if (s <= 1) {
          clearInterval(iv);
          onDismiss();
          return 0;
        }
        return s - 1;
      }), 1e3);
      return () => clearInterval(iv);
    }, [label, count]);
    return <div className="undo-toast" role="status">
      <span>{label}{count > 1 ? ` (+${count - 1} more)` : ""}</span>
      <button onClick={onUndo} className="undo-btn">↩ Undo</button>
      <span className="undo-countdown">{secs}s</span>
    </div>;
  }
