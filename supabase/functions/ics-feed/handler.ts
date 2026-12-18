// What the ics-feed function answers. Kept apart from index.ts so it runs
// under Node in tests/ics-feed.mjs with a fake lookup: no Deno, no Supabase.
//
// The URL's token is the only credential a calendar app can carry, so: a
// token of the wrong shape is refused before any lookup, an unknown one gets
// the same 404 as a malformed one (nothing to tell a guesser apart), and the
// response is never cached by anything shared.

export interface FeedDeps {
  /** The published calendar for this token, or null if there is none. */
  lookup: (token: string) => Promise<{ ics: string; updatedAt?: string } | null>;
}

const TOKEN_RE = /^[0-9a-f]{64}$/;
const NOT_FOUND = () => new Response("Not found\n", {
  status: 404,
  headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
});

export async function handle(req: Request, deps: FeedDeps): Promise<Response> {
  if (req.method !== "GET" && req.method !== "HEAD") {
    return new Response("Method not allowed\n", { status: 405, headers: { allow: "GET, HEAD" } });
  }
  const url = new URL(req.url);
  // ?t=<token>, or …/ics-feed/<token>.ics for calendar apps that want a
  // file-looking URL.
  let token = url.searchParams.get("t") || "";
  if (!token) {
    const m = /\/([0-9a-f]{64})(?:\.ics)?$/.exec(url.pathname);
    token = m ? m[1] : "";
  }
  if (!TOKEN_RE.test(token)) return NOT_FOUND();
  let row;
  try {
    row = await deps.lookup(token);
  } catch (e) {
    return new Response("Try again later\n", { status: 503, headers: { "retry-after": "300", "cache-control": "no-store" } });
  }
  if (!row || !row.ics) return NOT_FOUND();
  const headers: Record<string, string> = {
    "content-type": "text/calendar; charset=utf-8",
    "content-disposition": 'inline; filename="cashflow-bills.ics"',
    "cache-control": "private, max-age=900",
    "x-robots-tag": "noindex",
  };
  if (row.updatedAt) {
    const d = new Date(row.updatedAt);
    if (!isNaN(d.getTime())) headers["last-modified"] = d.toUTCString();
  }
  return new Response(req.method === "HEAD" ? null : row.ics, { status: 200, headers });
}
