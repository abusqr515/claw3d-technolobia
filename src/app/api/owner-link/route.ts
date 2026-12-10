import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { requireStudioAuth } from "@/lib/server/studio-guard";
import { officeOwnerEmail } from "@/lib/server/office-db";

/**
 * Owner sign-in by link, so the owner never types the entry code.
 *
 * The link carries an expiry and an HMAC over it. The signing key is derived
 * from a secret that already lives in the environment (STUDIO_ACCESS_TOKEN), so
 * nothing secret travels in the URL and no new env var is needed. A bad, forged
 * or expired token lands on the normal login page, never on a raw error.
 *
 * Tokens are single use. The record of used tokens is kept in memory on the
 * instance, so a restart inside the one-hour window would let a token be used
 * again; the expiry is the hard bound.
 */

const TOKEN_TTL_SECONDS = 60 * 60;
const usedTokens = new Map<string, number>();

const signingKey = (): Buffer | null => {
  const base = String(process.env.STUDIO_ACCESS_TOKEN ?? "").trim();
  if (!base) return null;
  return crypto.createHash("sha256").update(`owner-link:v1:${base}`).digest();
};

const signatureFor = (key: Buffer, expiresAt: number): string =>
  crypto.createHmac("sha256", key).update(`v1:${expiresAt}`).digest("base64url");

const pruneUsed = (now: number) => {
  for (const [token, expiresAt] of usedTokens) {
    if (expiresAt * 1000 < now) usedTokens.delete(token);
  }
};

/** Mints a fresh link for the current request's origin. Owner-only route. */
export async function POST(request: Request) {
  const guard = requireStudioAuth(request);
  if (guard) return guard;
  const key = signingKey();
  if (!key) {
    return NextResponse.json({ error: "owner link is not configured" }, { status: 500 });
  }
  const url = new URL(request.url);
  const expiresAt = Math.floor(Date.now() / 1000) + TOKEN_TTL_SECONDS;
  const token = `${expiresAt}.${signatureFor(key, expiresAt)}`;
  return NextResponse.json(
    {
      url: `${url.origin}/api/owner-link?t=${encodeURIComponent(token)}`,
      expiresAt: new Date(expiresAt * 1000).toISOString(),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const loginUrl = new URL("/login", url.origin);
  const token = url.searchParams.get("t")?.trim() ?? "";
  const key = signingKey();
  if (!key || !token) return NextResponse.redirect(loginUrl, 302);

  const [expiresRaw, signature] = token.split(".");
  const expiresAt = Number(expiresRaw);
  const now = Date.now();
  if (!Number.isFinite(expiresAt) || expiresAt * 1000 < now) {
    return NextResponse.redirect(loginUrl, 302);
  }
  const expected = Buffer.from(signatureFor(key, expiresAt));
  const given = Buffer.from(signature ?? "");
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
    return NextResponse.redirect(loginUrl, 302);
  }
  pruneUsed(now);
  if (usedTokens.has(token)) return NextResponse.redirect(loginUrl, 302);
  usedTokens.set(token, expiresAt);

  const accessToken = String(process.env.STUDIO_ACCESS_TOKEN ?? "").trim();
  const ownerEmail = officeOwnerEmail();
  const secure = url.protocol === "https:";
  const response = NextResponse.redirect(new URL("/office", url.origin), 302);
  const cookieSuffix = `Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${secure ? "; Secure" : ""}`;
  response.headers.append("Set-Cookie", `studio_access=${encodeURIComponent(accessToken)}; ${cookieSuffix}`);
  if (ownerEmail) {
    response.headers.append(
      "Set-Cookie",
      `office_owner=${encodeURIComponent(ownerEmail)}; ${cookieSuffix}`,
    );
  }
  return response;
}
