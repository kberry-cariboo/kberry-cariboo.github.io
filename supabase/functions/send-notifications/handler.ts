// send-notifications, the logic: who is due a notification this hour, what it
// says, and what happens when a send fails. index.ts wires it to Supabase and
// web-push; tests/send-notifications.mjs drives it with fakes, so it needs no
// Deno, no database and no network.
import { signClaim } from "../_shared/notify-token.ts";

export type Sub = {
  endpoint: string;
  household_id: string;
  p256dh: string;
  auth: string;
  timezone: string;
  notify_hour: number;
  failure_count: number;
};
export type Item = { id: string; desc: string; cents: number };
export type ItemRow = { seq: number; entry_id: string | null; description: string; cents: number | string };
export type Row = {
  for_date: string;
  kind: string;
  occurrence_id: string;
  title: string;
  body: string;
  url: string;
  // The bills inside a digest live in their own table; PostgREST embeds them
  // through the foreign key.
  notification_schedule_items: ItemRow[] | null;
};
export type SendKey = { endpoint: string; for_date: string; kind: string; occurrence_id: string };
export type Money = { locale?: string | null; currency?: string | null };

// Everything the run needs from the database. index.ts implements it with the
// service-role client; the test implements it with arrays.
export interface Store {
  subscriptions(): Promise<Sub[]>;
  subscription(endpoint: string): Promise<Sub | null>;
  schedule(householdId: string, dates: string[]): Promise<Row[]>;
  completed(householdId: string): Promise<Set<string>>;
  money(householdId: string): Promise<Money>;
  // Insert into the send ledger; false when this device already had it.
  recordSend(key: SendKey): Promise<boolean>;
  undoSend(key: SendKey): Promise<void>;
  // Snoozes whose time has come; claimSnooze deletes one and says whether
  // this run got it (so two overlapping runs can't both re-send).
  dueSnoozes(now: Date): Promise<SendKey[]>;
  claimSnooze(key: SendKey): Promise<boolean>;
  resetFailures(endpoint: string): Promise<void>;
  bumpFailures(endpoint: string, count: number): Promise<void>;
  deleteSubscription(endpoint: string): Promise<void>;
  prune(sendsBefore: string, snoozesBefore: string): Promise<void>;
}
export type Push = (sub: Sub, payload: string) => Promise<void>;
export interface Options {
  // Signs the Snooze button's token. Without it there is no Snooze button.
  actionSecret?: string;
  // Where the service worker sends a snooze: the notification-snooze function.
  snoozeUrl?: string;
}

export const SNOOZE_TOKEN_HOURS = 36;

export function itemsOf(row: Row): Item[] {
  return (row.notification_schedule_items ?? [])
    .slice()
    .sort((a, b) => a.seq - b.seq)
    .map((i) => ({ id: i.entry_id ?? "", desc: i.description, cents: Number(i.cents) || 0 }));
}

// Mirror of `fmt` in src/lib/format.ts, in the household's own currency and
// number format: the symbol on its own, then the grouped number, a leading
// minus. Amounts are integer cents everywhere. An unknown locale or currency
// falls back to en-CA / the currency code, as the app does.
export function moneyFormatter({ locale, currency }: Money): (cents: number) => string {
  const loc = locale || "en-CA";
  const cur = currency || "CAD";
  let nf: Intl.NumberFormat;
  try {
    nf = new Intl.NumberFormat(loc, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  } catch {
    nf = new Intl.NumberFormat("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  let sym = cur + "\u00a0";
  for (const l of [loc, "en-CA"]) {
    try {
      const part = new Intl.NumberFormat(l, { style: "currency", currency: cur, currencyDisplay: "narrowSymbol" })
        .formatToParts(0).find((p) => p.type === "currency");
      if (part && part.value) { sym = part.value; break; }
    } catch {
      // try the next
    }
  }
  return (cents: number) => {
    const abs = nf.format(Math.abs(cents / 100));
    return cents < 0 ? `\u2212${sym}${abs}` : `${sym}${abs}`;
  };
}

// Mirror of billDigestMessage in src/lib/push.ts. Once bills paid since the
// schedule was published are filtered out, the stored count and total are
// wrong and the message has to be rebuilt around what's left.
export function billDigest(items: Item[], money: (c: number) => string): { title: string; body: string } | null {
  if (!items.length) return null;
  if (items.length === 1) {
    return { title: `${items[0].desc} is due today`, body: money(items[0].cents) };
  }
  const total = items.reduce((s, i) => s + i.cents, 0);
  return {
    title: `${items.length} bills due today · ${money(total)}`,
    body: items.map((i) => `${i.desc} — ${money(i.cents)}`).join("\n"),
  };
}

// The device's own date and hour. Intl is the only correct way: a fixed UTC
// offset is wrong for half the year in any DST zone. An unknown zone falls
// back to UTC rather than taking the whole run down.
export function localParts(tz: string, at: Date): { date: string; hour: number } {
  const fmt = (zone: string) => new Intl.DateTimeFormat("en-CA", {
    timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hour12: false,
  }).formatToParts(at);
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = fmt(tz || "UTC");
  } catch {
    parts = fmt("UTC");
  }
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  // Some runtimes give "24" for midnight; normalise to 0.
  return { date: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")) % 24 };
}

// Constant-time string comparison for the cron secret.
export function sameSecret(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

// What one schedule row says to one device right now, or null when there is
// nothing left to say (every bill in it has been paid).
export async function compose(row: Row, sub: Sub, completed: Set<string>, money: (c: number) => string, now: Date, opts: Options): Promise<string | null> {
  let title = row.title;
  let body = row.body;
  const items = itemsOf(row);
  // The bills this notification is about, for its "Mark paid" button.
  let occurrences: string[] = [];
  if (items.length) {
    const outstanding = items.filter((i) => !completed.has(i.id));
    if (!outstanding.length) return null;
    occurrences = outstanding.map((i) => i.id).filter(Boolean);
    // Re-worded whenever the amounts are shown in the household's own format
    // or some bills have been paid since the schedule was written.
    const rebuilt = billDigest(outstanding, money);
    if (rebuilt) {
      title = rebuilt.title;
      body = rebuilt.body;
    }
  } else if (row.occurrence_id && completed.has(row.occurrence_id)) {
    return null;
  }
  let snooze: { url: string; token: string } | undefined;
  if (occurrences.length && opts.actionSecret && opts.snoozeUrl) {
    snooze = {
      url: opts.snoozeUrl,
      token: await signClaim(opts.actionSecret, {
        e: sub.endpoint, d: row.for_date, k: row.kind, o: row.occurrence_id ?? "",
        x: Math.floor(now.getTime() / 1000) + SNOOZE_TOKEN_HOURS * 3600,
      }),
    };
  }
  return JSON.stringify({
    title,
    body,
    // One tag per (kind, date): a re-send replaces the earlier notification.
    tag: `cf-${row.kind}-${row.for_date}`,
    url: row.url || "./",
    // Bill digests only: the service worker turns these into "Mark paid" and
    // "Remind me later" buttons.
    ...(occurrences.length ? { occurrences: occurrences.slice(0, 30) } : {}),
    ...(snooze ? { snooze } : {}),
  });
}

async function deliver(store: Store, push: Push, sub: Sub, payload: string, stats: Record<string, number>, onFail?: () => Promise<void>) {
  try {
    await push(sub, payload);
    stats.sent++;
    if (sub.failure_count > 0) await store.resetFailures(sub.endpoint);
  } catch (err) {
    const status = (err as { statusCode?: number }).statusCode;
    // 404/410: the push service has dropped this endpoint for good (app
    // uninstalled, permission revoked). Deleting is right; retrying is not.
    if (status === 404 || status === 410) {
      await store.deleteSubscription(sub.endpoint);
      stats.pruned++;
    } else {
      await store.bumpFailures(sub.endpoint, sub.failure_count + 1);
      stats.failed++;
    }
    if (onFail) await onFail();
  }
}

export async function run(store: Store, push: Push, now: Date, opts: Options = {}): Promise<Record<string, number>> {
  const stats = { subscriptions: 0, due: 0, sent: 0, skipped: 0, failed: 0, pruned: 0, snoozed: 0 };
  const subs = await store.subscriptions();
  stats.subscriptions = subs.length;

  // Devices due right now, grouped by household so each household's schedule
  // and paid set is fetched once.
  const dueByHousehold = new Map<string, { sub: Sub; localDate: string }[]>();
  for (const sub of subs) {
    const { date, hour } = localParts(sub.timezone, now);
    if (hour !== sub.notify_hour) continue;
    const list = dueByHousehold.get(sub.household_id) ?? [];
    list.push({ sub, localDate: date });
    dueByHousehold.set(sub.household_id, list);
  }

  for (const [householdId, devices] of dueByHousehold) {
    const rows = await store.schedule(householdId, [...new Set(devices.map((d) => d.localDate))]);
    if (!rows.length) continue;
    const completed = await store.completed(householdId);
    const money = moneyFormatter(await store.money(householdId));
    for (const { sub, localDate } of devices) {
      for (const row of rows) {
        if (row.for_date !== localDate) continue;
        stats.due++;
        const payload = await compose(row, sub, completed, money, now, opts);
        if (!payload) {
          stats.skipped++;
          continue;
        }
        const key = { endpoint: sub.endpoint, for_date: row.for_date, kind: row.kind, occurrence_id: row.occurrence_id ?? "" };
        // Already delivered to this device? The hourly cadence would
        // otherwise re-send on a DST fall-back, when a local hour repeats.
        if (!(await store.recordSend(key))) {
          stats.skipped++;
          continue;
        }
        // A failed send rolls its ledger entry back, so the next run retries.
        await deliver(store, push, sub, payload, stats, () => store.undoSend(key));
      }
    }
  }

  // Snoozed reminders whose time has come go out again, whatever the hour.
  for (const key of await store.dueSnoozes(now)) {
    if (!(await store.claimSnooze(key))) continue;
    const sub = await store.subscription(key.endpoint);
    if (!sub) continue;
    // A reminder for a day that has passed on this device would say "due
    // today" about yesterday's bills; let it go.
    if (key.for_date !== localParts(sub.timezone, now).date) continue;
    const row = (await store.schedule(sub.household_id, [key.for_date]))
      .find((r) => r.kind === key.kind && (r.occurrence_id ?? "") === key.occurrence_id);
    if (!row) continue;
    const payload = await compose(row, sub, await store.completed(sub.household_id), moneyFormatter(await store.money(sub.household_id)), now, opts);
    if (!payload) {
      stats.skipped++;
      continue;
    }
    stats.snoozed++;
    await deliver(store, push, sub, payload, stats);
  }

  // Old rows serve no purpose and would grow forever.
  const day = (ms: number) => new Date(now.getTime() - ms).toISOString().slice(0, 10);
  await store.prune(day(30 * 864e5), day(2 * 864e5));
  return stats;
}

// The HTTP surface: only the cron job (holding CRON_SECRET) may start a run.
// Fails closed: a missing secret refuses every request, so forgetting to set
// it breaks the cron job visibly instead of leaving the endpoint open.
export async function handle(req: Request, deps: { cronSecret?: string; vapidReady: boolean; run: () => Promise<Record<string, number>> }): Promise<Response> {
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "Content-Type": "application/json" } });
  if (!deps.cronSecret) return new Response("forbidden: CRON_SECRET not configured", { status: 403 });
  if (!sameSecret(req.headers.get("x-cron-secret") ?? "", deps.cronSecret)) return new Response("forbidden", { status: 403 });
  if (!deps.vapidReady) return json({ error: "VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY are not set" }, 500);
  try {
    return json(await deps.run());
  } catch (err) {
    console.error("send-notifications failed:", err);
    return json({ error: String(err) }, 500);
  }
}
