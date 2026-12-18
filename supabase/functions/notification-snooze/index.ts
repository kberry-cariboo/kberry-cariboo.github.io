// notification-snooze — "Remind me later" on a bill reminder.
//
// Called by the service worker, which has no session, so the request's only
// credential is the signed token the reminder carried (handler.ts). The
// reminder comes back about three hours later, on the next hourly run of
// send-notifications after that.
//
// Deploy:  supabase functions deploy notification-snooze --no-verify-jwt
//          (no session to verify; the signed token is the check)
// Secrets: NOTIFY_ACTION_SECRET — the same value send-notifications signs
//          with. Without it every request is refused, and send-notifications
//          leaves the button off.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { handleSnooze } from "./handler.ts";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

Deno.serve((req) => handleSnooze(req, {
  secret: Deno.env.get("NOTIFY_ACTION_SECRET") ?? "",
  now: () => new Date(),
  async deviceExists(endpoint) {
    const { data, error } = await db.from("push_subscriptions").select("endpoint").eq("endpoint", endpoint).maybeSingle();
    if (error) throw error;
    return !!data;
  },
  async snooze(row) {
    const { error } = await db.from("notification_snoozes").upsert(row, { onConflict: "endpoint,for_date,kind,occurrence_id" });
    if (error) throw error;
  },
}));
