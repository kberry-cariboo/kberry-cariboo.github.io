// ics-feed — the household's live calendar link (review §4.4 follow-up).
//
// Google Calendar, Apple Calendar and Outlook subscribe to a URL and re-read
// it every few hours. They cannot sign in, so the link carries a random token
// (calendar_feeds.token) and this function returns the calendar the app last
// published for it (save_calendar_feed). The app builds that text itself, with
// the same engine as every other view, whenever someone who can edit opens it.
//
// Deploy:  supabase functions deploy ics-feed --no-verify-jwt
//          (JWT verification OFF: a calendar app has no login to send. The
//          token in the URL is the credential; turning the link off or making
//          a new one in Settings revokes it.)
// Secrets: none beyond SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY, which are
//          injected already. The service role is used for one read by token.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { handle } from "./handler.ts";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

Deno.serve((req) => handle(req, {
  lookup: async (token) => {
    const { data, error } = await admin.from("calendar_feeds").select("ics, updated_at").eq("token", token).maybeSingle();
    if (error) throw error;
    return data ? { ics: data.ics, updatedAt: data.updated_at } : null;
  },
}));
