const crypto = require("node:crypto");


const parseCookies = (header) => {
  const raw = typeof header === "string" ? header : "";
  if (!raw.trim()) return {};
  const out = {};
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (!key) continue;
    out[key] = value;
  }
  return out;
};

/** Constant-time string comparison to prevent timing attacks. */
const safeCompare = (a, b) => {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) {
    // Compare against self to burn constant time, then return false
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
};

/** Simple in-memory rate limiter for auth attempts. */
const createRateLimiter = (maxAttempts = 10, windowMs = 60_000) => {
  const attempts = new Map();
  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of attempts) {
      if (now - entry.start > windowMs) attempts.delete(key);
    }
  }, windowMs);
  cleanup.unref();

  return {
    isLimited(ip) {
      const entry = attempts.get(ip);
      if (!entry) return false;
      return entry.count >= maxAttempts;
    },
    recordFailure(ip) {
      const now = Date.now();
      const entry = attempts.get(ip);
      if (!entry || now - entry.start > windowMs) {
        attempts.set(ip, { count: 1, start: now });
        return;
      }
      entry.count++;
    },
    reset(ip) {
      attempts.delete(ip);
    },
  };
};

/**
 * Resolve client IP for rate limiting.
 * When TRUSTED_PROXY=1 is set, the first value of X-Forwarded-For is used.
 * Only set TRUSTED_PROXY=1 when this server sits behind a reverse proxy that
 * you control (nginx, Caddy, Vercel edge). Without it, X-Forwarded-For is
 * ignored to prevent spoofing by direct clients.
 */
const resolveClientIp = (req) => {
  if (process.env.TRUSTED_PROXY === "1") {
    const forwarded = req.headers?.["x-forwarded-for"];
    if (typeof forwarded === "string") {
      const first = forwarded.split(",")[0]?.trim();
      if (first) return first;
    }
  }
  return req.socket?.remoteAddress || "unknown";
};

function createAccessGate(options) {
  const token = String(options?.token ?? "").trim();
  const cookieName = String(options?.cookieName ?? "studio_access").trim() || "studio_access";

  const enabled = Boolean(token);
  const rateLimiter = createRateLimiter(10, 60_000);

  const getAuthState = (req) => {
    if (!enabled) return { authorized: true, limited: false };
    const ip = resolveClientIp(req);
    const cookieHeader = req.headers?.cookie;
    const cookies = parseCookies(cookieHeader);
    const authorized = safeCompare(cookies[cookieName] || "", token);
    if (authorized) {
      rateLimiter.reset(ip);
      return { authorized: true, limited: false };
    }
    if (rateLimiter.isLimited(ip)) {
      return { authorized: false, limited: true };
    }
    rateLimiter.recordFailure(ip);
    return { authorized: false, limited: rateLimiter.isLimited(ip) };
  };

  const logDenied = (req, statusCode, reason) => {
    try {
      const entry = {
        event: "security_denied",
        ts: new Date().toISOString(),
        method: String(req.method || ""),
        path: String(req.url || "").split("?")[0],
        ip: resolveClientIp(req),
        status: statusCode,
        reason,
      };
      // stdout is collected by the host (Render) and is the audit trail.
      console.warn(JSON.stringify(entry));
    } catch {
      /* logging must never break the request path */
    }
  };

  const denyAll = (req, res) => {
    logDenied(req, 503, "gate_token_missing");
    res.statusCode = 503;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.end(JSON.stringify({ error: "Access gate is not configured. Refusing all requests." }));
    return true;
  };

  const handleHttp = (req, res) => {
    // Fail closed: a deployment without a token must never serve anything.
    if (!enabled) return denyAll(req, res);

    // One-time owner entry: /access?token=... sets the studio_access cookie and
    // redirects to the app, so the token never has to be typed into a form or
    // kept in the address bar afterwards.
    let entryUrl = null;
    try {
      entryUrl = new URL(String(req.url || "/"), "http://studio.local");
    } catch {
      entryUrl = null;
    }
    if (
      entryUrl &&
      (entryUrl.pathname === "/login" || entryUrl.pathname === "/api/access")
    ) {
      return false;
    }
    if (entryUrl && entryUrl.pathname === "/access" && (req.method === "GET" || req.method === "HEAD")) {
      const provided = String(entryUrl.searchParams.get("token") || "").trim();
      const shortCode = String(entryUrl.searchParams.get("code") || "").trim();
      const windowIndex = Math.floor(Date.now() / (30 * 60 * 1000));
      const entryCodeFor = (index) =>
        crypto.createHmac("sha256", token).update(String(index)).digest("base64url").slice(0, 12);
      const codeOk =
        shortCode.length > 0 &&
        (safeCompare(shortCode, entryCodeFor(windowIndex)) ||
          safeCompare(shortCode, entryCodeFor(windowIndex - 1)));
      if (!safeCompare(provided, token) && !codeOk) {
        res.statusCode = 401;
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        res.end("Access token is not valid.");
        return true;
      }
      const nextRaw = String(entryUrl.searchParams.get("next") || "/office");
      const next = nextRaw.startsWith("/") && !nextRaw.startsWith("//") ? nextRaw : "/office";
      const secure = req.headers?.["x-forwarded-proto"] === "https" || Boolean(req.socket?.encrypted);
      res.statusCode = 302;
      res.setHeader(
        "Set-Cookie",
        `${cookieName}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${secure ? "; Secure" : ""}`,
      );
      res.setHeader("Location", next);
      res.end();
      return true;
    }

    const auth = getAuthState(req);
    if (!auth.authorized) {
      const statusCode = auth.limited ? 429 : 401;
      const acceptsHtml = String(req.headers?.accept || "").includes("text/html");
      if (!auth.limited && acceptsHtml && !String(req.url || "/").startsWith("/api/")) {
        res.statusCode = 302;
        res.setHeader("Location", "/login");
        res.end();
        return true;
      }
      if (String(req.method || "GET").toUpperCase() !== "GET" && String(req.method || "").toUpperCase() !== "HEAD") {
        logDenied(req, statusCode, auth.limited ? "rate_limited" : "no_studio_cookie");
      }
      if (String(req.url || "/").startsWith("/api/")) {
        res.statusCode = statusCode;
        res.setHeader("Content-Type", "application/json");
        res.end(
          JSON.stringify({
            error: auth.limited
              ? "Too many failed studio access attempts. Wait a minute and retry."
              : "Studio access token required. Send the configured Studio access cookie and retry.",
          })
        );
      } else {
        res.statusCode = statusCode;
        res.setHeader("Content-Type", "text/plain");
        res.end(
          auth.limited
            ? "Too many failed studio access attempts. Wait a minute and retry."
            : "Studio access token required. Set the studio_access cookie to access this page."
        );
      }
      return true;
    }
    return false;
  };

  const allowUpgrade = (req) => {
    if (!enabled) return false;
    return getAuthState(req).authorized;
  };

  return { enabled, handleHttp, allowUpgrade };
}

module.exports = { createAccessGate };
