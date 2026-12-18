import { useEffect, useState } from "../lib/runtime.js";
import { parsePaidIds, resolvePaidIds } from "../lib/push.js";
import { toast } from "../lib/toast.js";

// A bill notification's "Mark paid" button (see sw.js). The ids arrive two
// ways: as ?paid=<ids> when the button launched the app, or as a message from
// the service worker to a window that was already open. They wait here until
// the household's data is loaded, so an id is only marked once it names a real
// occurrence that isn't paid yet; anything else is ignored.
export function usePushPaid({ flows, completed, markOccurrencesPaid }: {
  flows: unknown;
  completed: Record<string, unknown> | null;
  markOccurrencesPaid: (ids: string[]) => void;
}) {
  const [pending, setPending] = useState<string[]>(() => {
    try {
      const params = new URLSearchParams(location.search);
      const ids = parsePaidIds(params.get("paid") || "");
      if (params.has("paid")) {
        // Taken off the URL straight away, so a reload doesn't repeat it.
        params.delete("paid");
        const q = params.toString();
        history.replaceState(null, "", location.pathname + (q ? "?" + q : "") + location.hash);
      }
      return ids;
    } catch (e) {
      return [];
    }
  });

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const onMessage = (e: MessageEvent) => {
      const d = e.data;
      if (!d || d.type !== "cf-mark-paid") return;
      const ids = parsePaidIds(d.ids);
      if (ids.length) setPending((prev) => parsePaidIds([...prev, ...ids]));
    };
    navigator.serviceWorker.addEventListener("message", onMessage);
    return () => navigator.serviceWorker.removeEventListener("message", onMessage);
  }, []);

  useEffect(() => {
    if (!pending.length) return;
    const found = resolvePaidIds(pending, flows, completed);
    if (!found.length) return;
    markOccurrencesPaid(found.map((f) => f.id));
    const done = new Set(found.map((f) => f.id));
    setPending((prev) => prev.filter((id) => !done.has(id)));
    toast(found.length === 1 ? `${found[0].desc} marked paid` : `${found.length} bills marked paid`);
  }, [pending, flows, completed]);
}
