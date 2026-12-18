// notification-snooze, the logic. A bill reminder's "Remind me later" button
// posts here from the service worker, which has no signed-in session: the only
// credential is the token send-notifications signed into that reminder (see
// ../_shared/notify-token.ts). A genuine, unexpired token for a device that
// still exists records one snooze; anything else is refused and changes
// nothing. index.ts wires it to the database; tests/send-notifications.mjs
// drives it with fakes.
import { verifyClaim } from "../_shared/notify-token.ts";

export const SNOOZE_HOURS = 3;
export const MAX_BODY_BYTES = 4096;

export interface SnoozeDeps {
  secret: string;
  now: () => Date;
  deviceExists: (endpoint: string) => Promise<boolean>;
  snooze: (row: { endpoint: string; for_date: string; kind: string; occurrence_id: string; remind_at: string }) => Promise<void>;
}

// The service worker sends with mode "no-cors" (it doesn't read the answer),
// so the body arrives as text/plain. CORS headers are still sent so a page
// could call this too; the answer carries nothing secret.
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type",
};
const reply = (status: number, msg: string) => new Response(msg, { status, headers: { ...CORS, "Content-Type": "text/plain" } });

export async function handleSnooze(req: Request, deps: SnoozeDeps): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return reply(405, "method not allowed");
  // Fails closed, like the cron secret: no secret, no snoozes.
  if (!deps.secret) return reply(403, "forbidden: NOTIFY_ACTION_SECRET not configured");
  const text = await req.text();
  if (text.length > MAX_BODY_BYTES) return reply(413, "too large");
  let token: unknown;
  try {
    token = (JSON.parse(text) || {}).token;
  } catch {
    return reply(400, "bad request");
  }
  const now = deps.now();
  const claim = await verifyClaim(deps.secret, token, now.getTime());
  if (!claim) return reply(403, "forbidden");
  if (!(await deps.deviceExists(claim.e))) return reply(410, "gone");
  await deps.snooze({
    endpoint: claim.e,
    for_date: claim.d,
    kind: claim.k,
    occurrence_id: claim.o,
    remind_at: new Date(now.getTime() + SNOOZE_HOURS * 3600e3).toISOString(),
  });
  return reply(200, "ok");
}
