// send-notifications — delivers CashFlow's scheduled alerts as Web Push.
//
// Invoked hourly by pg_cron (see supabase/push-cron.sql). It has to run hourly
// rather than once a day because subscriptions carry their own timezone and
// preferred delivery hour: each run sends only to the devices whose local
// clock has just reached their chosen hour.
//
// Flow per run:
//   1. Load every push subscription.
//   2. Keep the ones whose local hour == notify_hour right now.
//   3. For each, read that household's notification_schedule rows for the
//      device's local date.
//   4. Drop bills already ticked off in completed_occurrences (the schedule was
//      written up to 90 days ago; "is it still unpaid?" is the one thing that
//      can't be precomputed).
//   5. Send, recording each delivery so the next hourly run doesn't repeat it.
//   6. Re-send any snoozed reminder whose time has come.
//
// The logic is in handler.ts (tested in Node by tests/send-notifications.mjs);
// this file only connects it to the database and the push service.
//
// Deploy:  supabase functions deploy send-notifications --no-verify-jwt
// Secrets: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT, CRON_SECRET
//          NOTIFY_ACTION_SECRET (optional: signs the Snooze button; without
//          it reminders have no Snooze. Set the same value for
//          notification-snooze.)
//          (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are injected already)
import { createClient } from "jsr:@supabase/supabase-js@2";
// 4.x is ESM-only with named exports and no default export, hence the
// namespace import.
import * as webpush from "npm:web-push@4.0.0";
import { handle, run, type Row, type SendKey, type Store, type Sub } from "./handler.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const VAPID_PUBLIC_KEY = Deno.env.get("VAPID_PUBLIC_KEY")!;
const VAPID_PRIVATE_KEY = Deno.env.get("VAPID_PRIVATE_KEY")!;
// Contact address the push service can reach you at if your pushes misbehave.
// Required by the VAPID spec; "mailto:" or an https URL.
const VAPID_SUBJECT = Deno.env.get("VAPID_SUBJECT") ?? "mailto:admin@example.com";
const ACTION_SECRET = Deno.env.get("NOTIFY_ACTION_SECRET") ?? "";

// The service role client bypasses RLS on purpose — this function reads every
// household's schedule and every device's subscription. It is never exposed to
// the browser: --no-verify-jwt plus the shared-secret check mean only the cron
// job can call it.
const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const SUB_COLS = "endpoint, household_id, p256dh, auth, timezone, notify_hour, failure_count";
const keyEq = <T extends { eq: (c: string, v: string) => T }>(q: T, k: SendKey): T =>
  q.eq("endpoint", k.endpoint).eq("for_date", k.for_date).eq("kind", k.kind).eq("occurrence_id", k.occurrence_id);

const store: Store = {
  async subscriptions() {
    const { data, error } = await db.from("push_subscriptions").select(SUB_COLS);
    if (error) throw error;
    return (data ?? []) as Sub[];
  },
  async subscription(endpoint) {
    const { data, error } = await db.from("push_subscriptions").select(SUB_COLS).eq("endpoint", endpoint).maybeSingle();
    if (error) throw error;
    return (data as Sub | null) ?? null;
  },
  async schedule(householdId, dates) {
    const { data, error } = await db.from("notification_schedule")
      .select("for_date, kind, occurrence_id, title, body, url, notification_schedule_items(seq, entry_id, description, cents)")
      .eq("household_id", householdId)
      .in("for_date", dates);
    if (error) throw error;
    return (data ?? []) as Row[];
  },
  async completed(householdId) {
    const { data, error } = await db.from("completed_occurrences").select("occurrence_id").eq("household_id", householdId);
    if (error) throw error;
    return new Set((data ?? []).map((d) => d.occurrence_id as string));
  },
  async money(householdId) {
    const { data, error } = await db.from("household_settings").select("locale, currency").eq("household_id", householdId).maybeSingle();
    if (error) throw error;
    return { locale: data?.locale ?? null, currency: data?.currency ?? null };
  },
  async recordSend(key) {
    const { error } = await db.from("notification_sends").insert(key);
    if (!error) return true;
    // 23505 = unique violation = already sent. Anything else is real.
    if ((error as { code?: string }).code === "23505") return false;
    throw error;
  },
  async undoSend(key) {
    await keyEq(db.from("notification_sends").delete(), key);
  },
  async dueSnoozes(now) {
    const { data, error } = await db.from("notification_snoozes")
      .select("endpoint, for_date, kind, occurrence_id")
      .lte("remind_at", now.toISOString());
    if (error) throw error;
    return (data ?? []) as SendKey[];
  },
  async claimSnooze(key) {
    const { data, error } = await keyEq(db.from("notification_snoozes").delete(), key).select("endpoint");
    if (error) throw error;
    return (data ?? []).length > 0;
  },
  async resetFailures(endpoint) {
    await db.from("push_subscriptions").update({ failure_count: 0 }).eq("endpoint", endpoint);
  },
  async bumpFailures(endpoint, count) {
    await db.from("push_subscriptions").update({ failure_count: count }).eq("endpoint", endpoint);
  },
  async deleteSubscription(endpoint) {
    await db.from("push_subscriptions").delete().eq("endpoint", endpoint);
  },
  async prune(sendsBefore, snoozesBefore) {
    await db.from("notification_sends").delete().lt("for_date", sendsBefore);
    await db.from("notification_snoozes").delete().lt("for_date", snoozesBefore);
  },
};

const push = async (sub: Sub, payload: string) => {
  await webpush.sendNotification(
    { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
    payload,
    { TTL: 12 * 60 * 60 },
  );
};

Deno.serve((req) => {
  const vapidReady = !!VAPID_PUBLIC_KEY && !!VAPID_PRIVATE_KEY;
  if (vapidReady) webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
  return handle(req, {
    // Fails closed when unset; pg_net sends it from the cron job (push-cron.sql).
    cronSecret: Deno.env.get("CRON_SECRET"),
    vapidReady,
    run: () => run(store, push, new Date(), {
      actionSecret: ACTION_SECRET,
      snoozeUrl: `${SUPABASE_URL}/functions/v1/notification-snooze`,
    }),
  });
});
