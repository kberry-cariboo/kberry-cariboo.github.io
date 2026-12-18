  // The live calendar link (review §4.4 follow-up): the same events as the
  // downloadable .ics, published to the server so a calendar app can subscribe
  // to a URL instead of importing a snapshot. The server half is the
  // calendar_feeds table and the ics-feed Edge Function (supabase/).
  import { SUPABASE_URL, supabaseClient } from "./supabase-config.js";
  import { billEventsFromFlows, buildIcs } from "./ics.js";

  export interface FeedState { token: string; includeIncome: boolean }

  export const feedUrl = (token: string, base = SUPABASE_URL) => `${String(base).replace(/\/+$/, "")}/functions/v1/ics-feed?t=${token}`;
  // webcal:// opens the subscribe dialog in Apple Calendar and Outlook; Google
  // Calendar wants the https URL pasted under "From URL".
  export const webcalUrl = (token: string, base = SUPABASE_URL) => feedUrl(token, base).replace(/^https?:/, "webcal:");
  // Android has nothing that opens webcal://, and the Google Calendar app
  // cannot subscribe to a URL at all: Google only takes one through its web
  // page, which `cid` opens at "Add calendar?". Outlook.com has the same.
  export const googleCalendarUrl = (token: string, base = SUPABASE_URL) =>
    `https://calendar.google.com/calendar/render?cid=${encodeURIComponent(webcalUrl(token, base))}`;
  export const outlookCalendarUrl = (token: string, base = SUPABASE_URL) =>
    `https://outlook.live.com/calendar/0/addfromweb?url=${encodeURIComponent(feedUrl(token, base))}&name=${encodeURIComponent("CashFlow bills")}`;
  // Where a webcal:// link has something to open: Apple's platforms, and
  // desktops with a calendar app (Outlook, Thunderbird). Not Android.
  export const webcalWorksHere = (ua: string = typeof navigator !== "undefined" ? navigator.userAgent : "") => !/Android/i.test(ua);

  // The calendar text for the feed. A subscribed calendar is read for months
  // after it was last published, so it covers twelve months from today.
  export function feedIcs(flows: Record<string, any[]>, { completed = {}, includeIncome = false, format, now = new Date() }: { completed?: Record<string, boolean>; includeIncome?: boolean; format?: (cents: number) => string; now?: Date }) {
    const events = billEventsFromFlows(flows, { from: now, completed, includeIncome, format });
    return buildIcs(events, { calName: "CashFlow bills", now });
  }
  // What has to change for a republish to be worth it: the text without its
  // DTSTAMP lines, which move on every build.
  export const feedSignature = (ics: string) => {
    const body = String(ics || "").split("\r\n").filter((l) => !l.startsWith("DTSTAMP:")).join("\n");
    let h = 0x811c9dc5;
    for (let i = 0; i < body.length; i++) { h ^= body.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return `${body.length}:${h.toString(16)}`;
  };

  export async function loadFeed(): Promise<FeedState | null> {
    if (!supabaseClient) return null;
    const { data, error } = await supabaseClient.from("calendar_feeds").select("token, include_income").maybeSingle();
    if (error || !data || !/^[0-9a-f]{64}$/.test(String(data.token || ""))) return null;
    return { token: data.token, includeIncome: !!data.include_income };
  }
  export async function enableFeed(includeIncome: boolean, rotate = false): Promise<FeedState> {
    if (!supabaseClient) throw new Error("Cloud sync isn't set up, so there is nowhere to publish a calendar link.");
    const { data, error } = await supabaseClient.rpc("enable_calendar_feed", { p_include_income: includeIncome, p_rotate: rotate });
    if (error) throw new Error(/calendar_feed|function .* does not exist/i.test(error.message)
      ? "The server needs updating for calendar links: run supabase/schema.sql and deploy the ics-feed function."
      : error.message);
    return { token: String(data), includeIncome };
  }
  export async function disableFeed() {
    if (!supabaseClient) return;
    const { error } = await supabaseClient.rpc("disable_calendar_feed");
    if (error) throw new Error(error.message);
  }
  export async function publishFeed(ics: string) {
    if (!supabaseClient) return false;
    const { data, error } = await supabaseClient.rpc("save_calendar_feed", { p_ics: ics });
    return !error && data === true;
  }
