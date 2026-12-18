import { safeStorage, useCallback, useEffect, useState } from "../lib/runtime.js";
import { supabaseClient } from "../lib/supabase-config.js";
import { fmt } from "../lib/format.js";
import { type FeedState, disableFeed, enableFeed, feedIcs, feedSignature, loadFeed, publishFeed } from "../lib/calendar-feed.js";

  // Keeps the household's live calendar link current: reads whether it is on,
  // and while it is, republishes the bills a few seconds after they change —
  // but only when the events themselves changed, so opening the app on a quiet
  // day costs one read and no write. Viewers never publish (the server would
  // refuse anyway); any member who can edit keeps it fresh.
  export interface CalendarFeedArgs {
    household: unknown;
    canWrite: boolean;
    /** The events ahead, keyed by year, for the next `days` days. */
    calendarFlows: ((days: number) => Record<string, any[]>) | null;
    completed: Record<string, boolean>;
  }
  export function useCalendarFeed({ household, canWrite, calendarFlows, completed }: CalendarFeedArgs) {
    const [feed, setFeed] = useState<FeedState | null>(null);
    const [loaded, setLoaded] = useState(false);
    useEffect(() => {
      if (!household || !supabaseClient) return;
      let live = true;
      loadFeed().then((f) => { if (live) { setFeed(f); setLoaded(true); } }).catch(() => { if (live) setLoaded(true); });
      return () => { live = false; };
    }, [household]);

    const publishNow = useCallback(async (state: FeedState | null, force = false) => {
      if (!state || !canWrite || !calendarFlows) return false;
      const ics = feedIcs(calendarFlows(366), { completed, includeIncome: state.includeIncome, format: (c) => fmt(c) });
      const sig = state.token.slice(0, 8) + ":" + feedSignature(ics);
      if (!force && safeStorage.get("cf_ics_feed_sig") === sig) return true;
      const ok = await publishFeed(ics);
      if (ok) safeStorage.set("cf_ics_feed_sig", sig);
      return ok;
    }, [canWrite, calendarFlows, completed]);

    useEffect(() => {
      if (!feed || !canWrite) return;
      const id = setTimeout(() => { publishNow(feed).catch(() => {}); }, 3000);
      return () => clearTimeout(id);
    }, [feed, publishNow, canWrite]);

    const turnOn = async (includeIncome: boolean, rotate = false) => {
      const next = await enableFeed(includeIncome, rotate);
      await publishNow(next, true);
      setFeed(next);
      return next;
    };
    const turnOff = async () => {
      await disableFeed();
      safeStorage.set("cf_ics_feed_sig", "");
      setFeed(null);
    };
    return { feed, loaded, available: !!(household && supabaseClient), turnOn, turnOff };
  }
