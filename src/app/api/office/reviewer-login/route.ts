import { NextResponse } from "next/server";
import { isReviewConfigured, readReviewerByEmail, verifyPassword } from "@/lib/server/office-work-db";
import { isSessionConfigured, issueSession } from "@/lib/server/reviewer-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const send = (body: object, status: number, headers: Record<string, string> = {}) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });

const sameOrigin = (req: Request): boolean => {
  const origin = req.headers.get("origin");
  const host = (req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "").split(",")[0].trim();
  const proto = (req.headers.get("x-forwarded-proto") ?? (process.env.NODE_ENV === "production" ? "https" : "http")).split(",")[0].trim();
  return !!origin && !!host && origin === `${proto}://${host}`;
};

export async function POST(req: Request) {
  if (!isReviewConfigured() || !isSessionConfigured()) return send({ error: "unavailable" }, 503);
  if (!sameOrigin(req)) return send({ error: "forbidden" }, 403);
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return send({ error: "invalid_input" }, 400);
  }
  const input = body as Record<string, unknown>;
  const email = typeof input?.email === "string" ? input.email.trim().toLowerCase() : "";
  const password = typeof input?.password === "string" ? input.password : "";
  if (!email || !email.includes("@") || password.length < 8 || password.length > 200) {
    return send({ error: "invalid_input" }, 400);
  }
  const reviewer = await readReviewerByEmail(email);
  // Same answer for unknown email and wrong password.
  const ok = reviewer ? await verifyPassword(password, reviewer.password_hash) : false;
  if (!ok || !reviewer) return send({ error: "bad_credentials" }, 401);
  const session = issueSession({ id: reviewer.id, email: reviewer.email, name: reviewer.display_name });
  if (!session) return send({ error: "unavailable" }, 503);
  return send({ signedIn: true, name: reviewer.display_name }, 200, { "Set-Cookie": session.cookie });
}
