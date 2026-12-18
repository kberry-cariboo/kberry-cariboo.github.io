// ai-proxy's request handling, with nothing platform-specific in it.
//
// index.ts wires this to Deno.serve and Supabase; everything that decides who
// is answered and what reaches Anthropic lives here, behind two injected
// functions, so tests/ai-proxy.mjs can drive it under plain Node with a fake
// caller and a fake Anthropic. It imports nothing for the same reason.
//
// Keep it to erasable TypeScript (types only — no enums, no parameter
// properties): the test runs it through Node's type stripping, not a compiler.

// Models this function is willing to bill your account for. The client only
// ever sends one of these, but the allowlist is what makes that true rather
// than merely intended — without it, anyone with a login could ask for the
// most expensive model available and you'd pay for it.
//
// The current generation, plus claude-opus-5: an installed copy of the app
// keeps sending the model it was built with until it next updates, and
// refusing it would break AI for those users in the meantime. Drop it once
// every client has had a release or two to pick up the new build.
export const ALLOWED_MODELS = new Set(["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-opus-5"]);
// The one beta this function will turn on, and only when the request asks for
// server-side refusal fallbacks in their simplest form.
export const FALLBACK_BETA = "server-side-fallback-2026-07-01";
// Ceiling on a single response. The app's largest request (the yearly
// assessment) asks for 4000; this leaves headroom without letting a caller
// request a 128k-token essay on your bill.
export const MAX_OUTPUT_TOKENS = 8000;
// Ceiling on a single request body. Receipt images are the big ones — a
// base64 photo runs to a few hundred KB — so this is generous, but it stops
// an unbounded upload from turning into an unbounded input-token bill.
export const MAX_BODY_BYTES = 6 * 1024 * 1024;

const CORS_BASE = {
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};
// Which web pages may call this from a browser. Empty means any — CORS is not
// what keeps this private (the membership check is), but naming the site the
// app is served from stops some other page from driving a signed-in member's
// browser at it. Set ALLOWED_ORIGINS, comma-separated, to your site's origin.
export function corsFor(req: Request, allowed: string[]): Record<string, string> {
  if (!allowed.length) return { ...CORS_BASE, "Access-Control-Allow-Origin": "*" };
  const origin = req.headers.get("Origin") ?? "";
  return allowed.includes(origin) ? { ...CORS_BASE, "Access-Control-Allow-Origin": origin } : { ...CORS_BASE };
}

// Who is calling. `member` is the answer that matters: signing up is open to
// anyone who finds the app, so a valid login proves only that someone has an
// account. It is membership of a household — an active one, not disabled —
// that makes them someone this deployment's owner has agreed to pay for.
export type Caller =
  | { ok: true; userId: string; member: boolean }
  | { ok: false };

export type Deps = {
  anthropicKey: string;
  allowedOrigins?: string[];
  // Counts one call against the caller's daily allowance and says whether it
  // fits. null means the count could not be taken (a database that predates
  // ai_usage); that is let through rather than switching AI off for everyone
  // until schema.sql is re-run.
  takeQuota?: () => Promise<boolean | null>;
  // Resolves the Authorization header to a caller. Never throws for a bad
  // token; that is `{ ok: false }`.
  identify: (authHeader: string) => Promise<Caller>;
  fetch: typeof fetch;
};

function jsonWith(cors: Record<string, string>) {
  return (body: unknown, status = 200): Response => new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

// The two objects the app sends inside the request are rebuilt key by key,
// like the request itself: an unknown key (a budget, a tool, a beta-only
// setting) never reaches Anthropic, and a bad value is refused rather than
// forwarded for Anthropic to bill an error on.
export const EFFORTS = new Set(["low", "medium", "high", "xhigh", "max"]);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

export function cleanThinking(v: unknown): Record<string, unknown> | { error: string } {
  if (!isObj(v) || v.type !== "adaptive") return { error: 'thinking must be { type: "adaptive" }' };
  const out: Record<string, unknown> = { type: "adaptive" };
  if (v.display === "summarized" || v.display === "omitted") out.display = v.display;
  return out;
}

export function cleanOutputConfig(v: unknown): Record<string, unknown> | { error: string } {
  if (!isObj(v)) return { error: "output_config must be an object" };
  const out: Record<string, unknown> = {};
  if (v.effort !== undefined) {
    if (typeof v.effort !== "string" || !EFFORTS.has(v.effort)) return { error: "output_config.effort is not a known level" };
    out.effort = v.effort;
  }
  if (v.format !== undefined) {
    const f = v.format;
    if (!isObj(f) || f.type !== "json_schema" || !isObj(f.schema)) return { error: "output_config.format must be a json_schema" };
    out.format = { type: "json_schema", schema: f.schema };
  }
  return out;
}

// Rebuilds the request from validated fields instead of forwarding what the
// caller sent. Passing the body through verbatim would let a client set any
// Messages API parameter it liked — a different model, a huge max_tokens, or
// parameters this function hasn't been reviewed against. Anything not listed
// here simply doesn't reach Anthropic.
export function sanitize(request: Record<string, unknown>): Record<string, unknown> | { error: string } {
  const model = String(request.model ?? "");
  if (!ALLOWED_MODELS.has(model)) return { error: `Model not allowed: ${model || "(none)"}` };

  const maxTokens = Number(request.max_tokens ?? 0);
  if (!Number.isInteger(maxTokens) || maxTokens < 1) return { error: "max_tokens must be a positive integer" };

  const messages = request.messages;
  if (!Array.isArray(messages) || messages.length === 0) return { error: "messages must be a non-empty array" };

  const out: Record<string, unknown> = {
    model,
    max_tokens: Math.min(maxTokens, MAX_OUTPUT_TOKENS),
    messages,
  };
  if (typeof request.system === "string" && request.system) out.system = request.system;
  if (request.thinking !== undefined) {
    const thinking = cleanThinking(request.thinking);
    if ("error" in thinking) return thinking;
    out.thinking = thinking;
  }
  if (request.output_config !== undefined) {
    const config = cleanOutputConfig(request.output_config);
    if ("error" in config) return config;
    out.output_config = config;
  }
  // Only the "default" form: the array form names models, which would be a
  // way around the allowlist above.
  if (request.fallbacks === "default") out.fallbacks = "default";
  return out;
}

export async function handle(req: Request, deps: Deps): Promise<Response> {
  const cors = corsFor(req, deps.allowedOrigins ?? []);
  const json = jsonWith(cors);
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  // Who's asking. Supabase already rejects an unsigned request before we get
  // here (verify_jwt defaults on), but checking explicitly means a
  // misconfigured deployment fails closed rather than becoming an open relay.
  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader.replace(/^Bearer\s+/i, "")) return json({ error: "Not signed in." }, 401);
  const caller = await deps.identify(authHeader);
  if (!caller.ok) return json({ error: "Not signed in." }, 401);
  // Checked before anything else is read — the capability probe included, so
  // an outsider learns nothing about whether a key is configured.
  if (!caller.member) {
    return json({ error: "AI features are available to household members only." }, 403);
  }

  let body: Record<string, unknown>;
  try {
    const raw = await req.text();
    if (raw.length > MAX_BODY_BYTES) return json({ error: "Request too large." }, 413);
    body = JSON.parse(raw);
  } catch {
    return json({ error: "Invalid JSON body." }, 400);
  }

  // Capability probe. The client calls this once per page load to decide
  // whether to prefer this function over a browser-held key, so it must not
  // spend tokens — and it must report an unconfigured key as "not available"
  // rather than pretending readiness and failing on the first real call.
  if (body.ping === true) {
    return deps.anthropicKey
      ? json({ ok: true, models: [...ALLOWED_MODELS] })
      : json({ ok: false, error: "ANTHROPIC_API_KEY is not set on this project." });
  }

  if (!deps.anthropicKey) return json({ error: "ANTHROPIC_API_KEY is not set on this project." }, 500);

  const request = body.request;
  if (!request || typeof request !== "object") return json({ error: "Missing `request`." }, 400);
  const clean = sanitize(request as Record<string, unknown>);
  if ("error" in clean) return json({ error: clean.error }, 400);

  // How much, per member per day (ai_usage / ai_take_quota). Taken only for a
  // request that is about to reach Anthropic — a refused or malformed one
  // costs nothing and counts for nothing.
  if (deps.takeQuota) {
    const ok = await deps.takeQuota();
    if (ok === false) return json({ error: "You've reached today's limit for AI features. It resets at midnight UTC." }, 429);
  }

  const res = await deps.fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": deps.anthropicKey,
      "anthropic-version": "2023-06-01",
      ...(clean.fallbacks ? { "anthropic-beta": FALLBACK_BETA } : {}),
    },
    body: JSON.stringify(clean),
  });

  const text = await res.text();
  if (!res.ok) {
    // Pass Anthropic's own message through — "credit balance too low" or
    // "rate limited" is far more actionable than a generic 502, and none of
    // it leaks the key.
    let message = `Anthropic returned ${res.status}`;
    try {
      const parsed = JSON.parse(text);
      message = parsed?.error?.message ?? message;
    } catch {
      // Non-JSON error body; the status line above stands on its own.
    }
    // 401/403 from Anthropic are about this function's key, not the caller's
    // login; passing them through would read as "you're signed out".
    const status = res.status === 401 || res.status === 403 ? 502 : res.status;
    return json({ error: message }, status);
  }

  return new Response(text, { status: 200, headers: { ...cors, "Content-Type": "application/json" } });
}
