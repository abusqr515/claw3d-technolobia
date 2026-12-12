import { createHmac, timingSafeEqual } from "node:crypto";

/** Signed reviewer session. The identity comes from the server, never the request body. */
export type Reviewer = { id: string; email: string; name: string };

const COOKIE = "office_reviewer";
const TTL_MS = 8 * 60 * 60 * 1000;

const secret = (): string | null => {
  const value = (process.env.OFFICE_SESSION_SECRET ?? "").trim();
  return value.length >= 32 ? value : null;
};

const b64 = (value: string): string => Buffer.from(value, "utf8").toString("base64url");
const sign = (key: string, body: string): string => createHmac("sha256", key).update(body).digest("base64url");

export const isSessionConfigured = (): boolean => !!secret();

export const issueSession = (reviewer: Reviewer): { cookie: string; expiresAt: number } | null => {
  const key = secret();
  if (!key) return null;
  const expiresAt = Date.now() + TTL_MS;
  const body = b64(JSON.stringify({ ...reviewer, exp: expiresAt }));
  const token = `${body}.${sign(key, body)}`;
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return {
    cookie: `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(TTL_MS / 1000)}${secure}`,
    expiresAt,
  };
};

export const clearSession = (): string => {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
};

const readCookie = (header: string | null): string => {
  if (!header) return "";
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === COOKIE) return part.slice(idx + 1).trim();
  }
  return "";
};

export const readSession = (request: Request): Reviewer | null => {
  const key = secret();
  if (!key) return null;
  const token = readCookie(request.headers.get("cookie"));
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  const given = Buffer.from(token.slice(dot + 1));
  const expected = Buffer.from(sign(key, body));
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Record<string, unknown>;
    const id = typeof payload.id === "string" ? payload.id : "";
    const email = typeof payload.email === "string" ? payload.email : "";
    const name = typeof payload.name === "string" ? payload.name : "";
    const exp = typeof payload.exp === "number" ? payload.exp : 0;
    if (!id || !email || !name || !Number.isFinite(exp) || exp < Date.now()) return null;
    return { id, email, name };
  } catch {
    return null;
  }
};
