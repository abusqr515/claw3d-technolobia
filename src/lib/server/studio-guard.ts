import { NextResponse } from "next/server";
import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Defence in depth for write routes.
 *
 * The server-level access gate already rejects unauthenticated requests before
 * they reach a route handler. This check keeps a write route closed if that
 * gate is ever removed, misconfigured, or bypassed (for example when a route is
 * mounted behind a different server).
 */
const parseCookies = (header: string | null): Record<string, string> => {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key) out[key] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
};

const safeEqual = (a: string, b: string): boolean => {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
};


/**
 * Same session cookie the OAuth gate issues (base64url(payload).base64url(HMAC-SHA256)).
 * Kept in step with server/oauth-session.js: same secret, same fields, constant-time compare.
 */
const oauthSessionValid = (cookieHeader: string | null): boolean => {
  const raw = parseCookies(cookieHeader).tq_sess ?? "";
  const secret = (process.env.SESSION_SECRET ?? "").trim();
  const allowed = (process.env.ALLOWED_EMAIL ?? "").trim().toLowerCase();
  if (!raw || !secret || !allowed) return false;
  const i = raw.lastIndexOf(".");
  if (i < 1) return false;
  const payload = raw.slice(0, i);
  const sig = raw.slice(i + 1);
  const want = createHmac("sha256", secret).update(payload).digest("base64url");
  const a = Buffer.from(want);
  const b = Buffer.from(sig);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return false;
  try {
    const j = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!j || !j.x || j.x < Date.now()) return false;
    return String(j.e || "").toLowerCase() === allowed;
  } catch {
    return false;
  }
};

export const isStudioAuthorized = (request: Request): boolean => {
  const token = (process.env.STUDIO_ACCESS_TOKEN ?? "").trim();
  if (!token) return true; // gate disabled locally: nothing to enforce
  const cookieHeader = request.headers.get("cookie");
  if (oauthSessionValid(cookieHeader)) return true;
  const cookies = parseCookies(cookieHeader);
  if (safeEqual(cookies.studio_access ?? "", token)) return true;
  const header = request.headers.get("authorization") ?? "";
  const bearer = header.replace(/^Bearer\s+/i, "").trim();
  return safeEqual(bearer, token);
};

/** Returns a 401 response when the caller is not the studio owner, else null. */
export const requireStudioAuth = (request: Request): NextResponse | null => {
  if (isStudioAuthorized(request)) return null;
  return NextResponse.json({ error: "unauthorized" }, { status: 401 });
};
