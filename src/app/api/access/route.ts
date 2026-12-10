import { NextResponse } from "next/server";
import { createHmac } from "node:crypto";

export const runtime = "nodejs";

const entryCodeFor = (token: string, index: number) =>
  createHmac("sha256", token).update(String(index)).digest("base64url").slice(0, 12);

const safeEqual = (a: string, b: string): boolean => {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
};

export async function POST(request: Request) {
  const token = (process.env.STUDIO_ACCESS_TOKEN ?? "").trim();
  if (!token) {
    return NextResponse.json({ error: "gate_disabled" }, { status: 503 });
  }
  let code = "";
  try {
    const body = (await request.json()) as { code?: unknown };
    code = String(body.code ?? "").trim();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  if (!code) return NextResponse.json({ error: "code_required" }, { status: 400 });

  const windowIndex = Math.floor(Date.now() / (30 * 60 * 1000));
  const accepted = [windowIndex, windowIndex - 1, windowIndex - 2].some((i) =>
    safeEqual(code, entryCodeFor(token, i)),
  );
  if (!accepted && !safeEqual(code, token)) {
    return NextResponse.json({ error: "bad_code" }, { status: 401 });
  }

  const secure = new URL(request.url).protocol === "https:";
  const response = NextResponse.json({ ok: true });
  response.cookies.set("studio_access", token, {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
  return response;
}
