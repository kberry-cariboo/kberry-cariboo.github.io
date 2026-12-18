// Signed tokens for actions taken from a notification (today: Snooze).
//
// The service worker that shows a notification has no signed-in session, so
// it can't prove who it is to the server. Instead the push payload carries a
// token the server signed: it names one device (its push endpoint), one
// notification (date, kind, occurrence) and an expiry. The payload is
// encrypted to that device, so nobody else sees the token, and the signature
// means it can't be altered to point at another device or notification.
//
// Shared by send-notifications (which signs) and notification-snooze (which
// verifies). Runs unchanged in Deno and in Node (tests): both have WebCrypto.

export interface NotifyClaim {
  e: string; // push endpoint
  d: string; // for_date, YYYY-MM-DD
  k: string; // kind
  o: string; // occurrence_id ('' for digests)
  x: number; // expiry, seconds since the epoch
}

const enc = new TextEncoder();
const b64url = (bytes: Uint8Array): string => {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const fromB64url = (s: string): Uint8Array => {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

async function hmac(secret: string, data: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
}

// Constant-time comparison, so timing says nothing about how much matched.
export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

export async function signClaim(secret: string, claim: NotifyClaim): Promise<string> {
  const body = b64url(enc.encode(JSON.stringify(claim)));
  return body + "." + b64url(await hmac(secret, body));
}

// The claim if the token is genuine and unexpired, else null. Never throws.
export async function verifyClaim(secret: string, token: unknown, nowMs: number): Promise<NotifyClaim | null> {
  if (!secret || typeof token !== "string" || token.length > 2048) return null;
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  try {
    if (!sameBytes(fromB64url(token.slice(dot + 1)), await hmac(secret, body))) return null;
    const c = JSON.parse(new TextDecoder().decode(fromB64url(body)));
    if (!c || typeof c.e !== "string" || typeof c.d !== "string" || typeof c.k !== "string"
      || typeof c.o !== "string" || typeof c.x !== "number") return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(c.d) || !/^https:\/\//.test(c.e)) return null;
    if (c.x * 1000 < nowMs) return null;
    return { e: c.e, d: c.d, k: c.k, o: c.o, x: c.x };
  } catch {
    return null;
  }
}
