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
    retryAfterSeconds(ip) {
      const entry = attempts.get(ip);
      if (!entry) return 0;
      const remaining = windowMs - (Date.now() - entry.start);
      return remaining > 0 ? Math.ceil(remaining / 1000) : 0;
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


const readBody = (req, maxBytes) =>
  new Promise((resolve) => {
    let data = "";
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        resolve(data);
        req.destroy();
        return;
      }
      data += chunk.toString("utf8");
    });
    req.on("end", () => resolve(data));
    req.on("error", () => resolve(data));
  });

const renderLoginPage = (errorCode, retryAfterSeconds) => {
  const message =
    errorCode === "link"
      ? "الرابط اللي معاك مش صالح أو اتلغى. اكتب كود الدخول لو معاك، أو اطلب رابط جديد."
      : errorCode === "1"
      ? "الكود غير صحيح. جرّب تاني."
      : errorCode === "busy"
        ? `محاولات كتير. استنى ${Math.max(1, Math.ceil(Number(retryAfterSeconds) || 60))} ثانية وجرّب تاني.`
        : "";
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>مقر تكنولوبيا</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
    background: #0a0a0a; color: #f5f5f5; font-family: system-ui, "Segoe UI", Tahoma, sans-serif; padding: 24px; }
  form { width: 100%; max-width: 380px; background: #171717; border: 1px solid #262626; border-radius: 16px; padding: 32px; }
  h1 { margin: 0; font-size: 20px; font-weight: 600; }
  p { margin: 8px 0 0; font-size: 14px; color: #a3a3a3; }
  input { margin-top: 24px; width: 100%; padding: 10px 12px; font-size: 16px; letter-spacing: 0.08em;
    background: #0a0a0a; border: 1px solid #404040; border-radius: 8px; color: #f5f5f5; outline: none; }
  input:focus { border-color: #737373; }
  button { margin-top: 20px; width: 100%; padding: 10px 12px; font-size: 15px; font-weight: 600;
    background: #f5f5f5; color: #0a0a0a; border: 0; border-radius: 8px; cursor: pointer; }
  button:hover { background: #e5e5e5; }
  .err { margin-top: 12px; font-size: 14px; color: #f87171; }
</style>
</head>
<body>
<form method="post" action="/api/login">
  <h1>مقر تكنولوبيا</h1>
  <p>دخول المالك فقط. اكتب كود الدخول.</p>
  <input name="code" type="password" inputmode="text" autocomplete="one-time-code" autofocus required aria-label="كود الدخول" placeholder="كود الدخول" />
  ${message ? `<div class="err">${message}</div>` : ""}
  <button type="submit">دخول</button>
</form>
</body>
</html>`;
};

function createAccessGate(options) {
  const token = String(options?.token ?? "").trim();
  const cookieName = String(options?.cookieName ?? "studio_access").trim() || "studio_access";
  // A fixed human entry code, separate from the API token: a code that rotates
  // every 30 minutes with no delivery channel locks the owner out.
  const entryCode = String(options?.entryCode ?? process.env.STUDIO_ENTRY_CODE ?? "").trim();
  // A second code used only for automated tests on a staging service. It is empty
  // wherever STUDIO_TEST_CODE is unset, so production accepts it from nobody.
  const testCode = String(options?.testCode ?? process.env.STUDIO_TEST_CODE ?? "").trim();

  const enabled = Boolean(token);
  const rateLimiter = createRateLimiter(10, 5 * 60_000);

  // Owner sign-in by link: /api/owner-link?t=<exp>.<sig>. The signature is an
  // HMAC derived from the studio token, so no extra secret and nothing secret in
  // the URL. The link expires after an hour and works once.
  // A chat app's link preview fetches the URL from its own servers before the
  // owner taps it, so one use is not enough: the link allows a small number of
  // uses and expires quickly instead.
  const OWNER_LINK_TTL_SECONDS = Math.max(
    60,
    Number(process.env.OWNER_LINK_TTL_SECONDS || 30 * 60),
  );
  const OWNER_LINK_MAX_USES = Math.max(1, Number(process.env.OWNER_LINK_MAX_USES || 5));
  const OWNER_LONG_MAX_USES = Math.max(1, Number(process.env.OWNER_LINK_DAY_MAX_USES || 10));
  const ownerLinkKey = crypto.createHmac("sha256", token).update("owner-link:v1").digest();
  const signOwnerLinkExpiry = (exp) =>
    crypto.createHmac("sha256", ownerLinkKey).update(String(exp)).digest("base64url");
  const mintOwnerLinkToken = (nowMs = Date.now(), ttlSeconds = OWNER_LINK_TTL_SECONDS) => {
    const exp = Math.floor(nowMs / 1000) + Math.max(60, Number(ttlSeconds) || OWNER_LINK_TTL_SECONDS);
    return `${exp}.${signOwnerLinkExpiry(exp)}`;
  };
  // رابط المالك طويل المدى: نفس التوقيع لكن بمدة سنة وبلا حد للاستخدام، عشان
  // المالك يفتح المقر بضغطة من غير إيميل. بيتلغي ويتجدد في خطوة واحدة بتغيير
  // STUDIO_ACCESS_TOKEN وإعادة النشر.
  // عمر رابط المالك: ٢٤ ساعة افتراضيًا، ويتحدد من البيئة لو احتاج.
  const OWNER_LONG_TTL_SECONDS = Math.max(
    300,
    Number(process.env.OWNER_LINK_DAY_TTL_SECONDS || 24 * 60 * 60),
  );
  const signLongOwnerLinkExpiry = (exp) =>
    crypto.createHmac("sha256", ownerLinkKey).update(`long:${exp}`).digest("base64url");
  const mintOwnerLongLinkToken = (nowMs = Date.now()) => {
    const exp = Math.floor(nowMs / 1000) + OWNER_LONG_TTL_SECONDS;
    return `${exp}.${signLongOwnerLinkExpiry(exp)}`;
  };
  const verifyOwnerLongLinkToken = (raw, nowMs = Date.now()) => {
    const value = String(raw || "").trim();
    const dot = value.indexOf(".");
    if (dot <= 0) return false;
    const expPart = value.slice(0, dot);
    const sigPart = value.slice(dot + 1);
    if (!/^[0-9]{1,12}$/.test(expPart) || !sigPart) return false;
    const exp = Number(expPart);
    if (!safeCompare(sigPart, signLongOwnerLinkExpiry(exp))) return false;
    if (exp * 1000 <= nowMs) return false;
    // استخدام محدود: الخريطة في الذاكرة، فمضمونة جوه عمر العملية بس؛ الضمان
    // الحقيقي هو عمر الرابط نفسه.
    const used = usedOwnerLinkTokens.get(value);
    if (used && used.uses >= OWNER_LONG_MAX_USES) return false;
    usedOwnerLinkTokens.set(value, { exp, uses: (used ? used.uses : 0) + 1 });
    return true;
  };
  const usedOwnerLinkTokens = new Map();
  const pruneUsedOwnerLinkTokens = (nowMs) => {
    for (const [key, entry] of usedOwnerLinkTokens) {
      if (entry.exp * 1000 <= nowMs) usedOwnerLinkTokens.delete(key);
    }
  };
  const verifyOwnerLinkToken = (raw, nowMs = Date.now()) => {
    const value = String(raw || "").trim();
    const dot = value.indexOf(".");
    if (dot <= 0) return { ok: false, reason: "malformed" };
    const expPart = value.slice(0, dot);
    const sigPart = value.slice(dot + 1);
    if (!/^[0-9]{1,12}$/.test(expPart) || !sigPart) return { ok: false, reason: "malformed" };
    const exp = Number(expPart);
    if (!safeCompare(sigPart, signOwnerLinkExpiry(exp))) return { ok: false, reason: "bad_signature" };
    if (exp * 1000 <= nowMs) return { ok: false, reason: "expired" };
    pruneUsedOwnerLinkTokens(nowMs);
    const used = usedOwnerLinkTokens.get(value);
    if (used && used.uses >= OWNER_LINK_MAX_USES) return { ok: false, reason: "already_used" };
    usedOwnerLinkTokens.set(value, { exp, uses: (used ? used.uses : 0) + 1 });
    return { ok: true, exp };
  };
  const sessionCookies = (req) => {
    const secure = req.headers?.["x-forwarded-proto"] === "https" || Boolean(req.socket?.encrypted);
    const cookies = [
      `${cookieName}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${secure ? "; Secure" : ""}`,
    ];
    const ownerEmail = String(process.env.OFFICE_OWNER_EMAIL || "").trim();
    if (ownerEmail) {
      cookies.push(
        `office_owner=${encodeURIComponent(ownerEmail)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${secure ? "; Secure" : ""}`,
      );
    }
    return cookies;
  };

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

  // The owner reads the last 20 attempts in one place; the full trail is stdout.
  const recentDenied = [];
  const rememberDenied = (entry) => {
    recentDenied.push(entry);
    if (recentDenied.length > 20) recentDenied.shift();
  };

  const logDenied = (req, statusCode, reason) => {
    try {
      const entry = {
        event: "security_denied",
        ts: new Date().toISOString(),
        method: String(req.method || ""),
        path: String(req.url || "").split("?")[0],
        ip: resolveClientIp(req),
        userAgent: String(req.headers?.["user-agent"] || "").slice(0, 120),
        status: statusCode,
        reason,
      };
      rememberDenied(entry);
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

  const handleHttp = async (req, res) => {
    // Fail closed: a deployment without a token must never serve anything.
    if (!enabled) return denyAll(req, res);

    // فحص صحة عام للمراقب الخارجي: ٢٠٠ ومعاه وقت السيرفر وبس — مفيش أعداد
    // ولا مفاتيح ولا إصدار. مكانه بعد فحص التوكن عشان السيرفر يفضل مقفول لو
    // التوكن نفسه مش متظبط، وقبل بوابة الدخول عشان المراقب ما يحتاجش جلسة.
    const healthUrl = (() => {
      try {
        return new URL(String(req.url || "/"), "http://studio.local");
      } catch {
        return null;
      }
    })();
    if (healthUrl && healthUrl.pathname === "/healthz") {
      const method = String(req.method || "GET").toUpperCase();
      if (method === "GET" || method === "HEAD") {
        res.statusCode = 200;
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.setHeader("Cache-Control", "no-store");
        res.end(JSON.stringify({ ok: true, ts: new Date().toISOString() }));
        return true;
      }
      res.statusCode = 405;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify({ error: "method_not_allowed" }));
      return true;
    }

    // جسر المكتب بيتكلم مع السيرفر نفسه على 127.0.0.1 من غير بروكسي، وده مش
    // طلب خارجي: بنسمحه عشان يسحب أوامر المحرك وينفذها على القاعدة.
    const remoteAddress = String((req.socket && req.socket.remoteAddress) || "");
    const behindProxy = Boolean(req.headers && req.headers["x-forwarded-for"]);
    const isLoopback =
      !behindProxy &&
      (remoteAddress === "127.0.0.1" || remoteAddress === "::1" || remoteAddress === "::ffff:127.0.0.1");
    if (isLoopback) return false;

    // أي طلب داخلي شايل توكن الاستوديو نفسه في الهيدر بيعدي: الجسر بيستخدمه
    // بدل الكوكي، والتوكن أصلاً على السيرفر مش في المتصفح.
    const bearerMatchesToken = (() => {
      const header = String((req.headers && req.headers.authorization) || "");
      const bearer = header.replace(/^Bearer\s+/i, "").trim();
      const token = String(process.env.STUDIO_ACCESS_TOKEN || "").trim();
      if (!token || !bearer || bearer.length !== token.length) return false;
      let diff = 0;
      for (let i = 0; i < token.length; i += 1) diff |= token.charCodeAt(i) ^ bearer.charCodeAt(i);
      return diff === 0;
    })();
    if (bearerMatchesToken) return false;

    // One-time owner entry: /access?token=... sets the studio_access cookie and
    // redirects to the app, so the token never has to be typed into a form or
    // kept in the address bar afterwards.
    let entryUrl = null;
    try {
      entryUrl = new URL(String(req.url || "/"), "http://studio.local");
    } catch {
      entryUrl = null;
    }
    // Plain HTML owner sign-in. The gate serves the page itself, so it works with
    // zero JavaScript and no Next.js assets are exposed to unauthenticated callers.
    if (entryUrl && entryUrl.pathname === "/login") {
      const method = String(req.method || "GET").toUpperCase();
      if (method === "GET" || method === "HEAD") {
        res.statusCode = 200;
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.setHeader("Cache-Control", "no-store");
        res.end(renderLoginPage(entryUrl.searchParams.get("e")));
        return true;
      }
      res.statusCode = 302;
      res.setHeader("Location", "/login");
      res.end();
      return true;
    }
    if (entryUrl && entryUrl.pathname === "/api/login" && String(req.method || "").toUpperCase() === "POST") {
      const ip = resolveClientIp(req);
      const body = await readBody(req, 8192);
      let submitted = "";
      try {
        submitted = String(new URLSearchParams(body).get("code") || "").trim();
      } catch {
        submitted = "";
      }
      const windowIndex = Math.floor(Date.now() / (30 * 60 * 1000));
      const entryCodeFor = (index) =>
        crypto.createHmac("sha256", token).update(String(index)).digest("base64url").slice(0, 12);
      const codeOk =
        submitted.length > 0 &&
        (safeCompare(submitted, entryCodeFor(windowIndex)) ||
          safeCompare(submitted, entryCodeFor(windowIndex - 1)) ||
          (entryCode.length > 0 && safeCompare(submitted, entryCode)) ||
          (testCode.length > 0 && safeCompare(submitted, testCode)) ||
          safeCompare(submitted, token));
      if (codeOk) {
        // A correct code always wins: it clears the lock immediately.
        rateLimiter.reset(ip);
        const secure = req.headers?.["x-forwarded-proto"] === "https" || Boolean(req.socket?.encrypted);
        res.statusCode = 302;
        const cookies = [
          `${cookieName}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${secure ? "; Secure" : ""}`,
        ];
        // The owner identity is bound to a successful login, never to an env value on its own.
        // Without it the settings API refuses writes (401) instead of guessing an owner.
        const ownerEmail = String(process.env.OFFICE_OWNER_EMAIL || "").trim();
        if (ownerEmail) {
          cookies.push(
            `office_owner=${encodeURIComponent(ownerEmail)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${secure ? "; Secure" : ""}`,
          );
        }
        res.setHeader("Set-Cookie", cookies);
        res.setHeader("Location", "/office");
        res.setHeader("Cache-Control", "no-store");
        res.end();
        return true;
      }
      logDenied(req, rateLimiter.isLimited(ip) ? 429 : 401, "bad_login_code");
      rateLimiter.recordFailure(ip);
      const limitedNow = rateLimiter.isLimited(ip);
      if (limitedNow) {
        const retryAfter = rateLimiter.retryAfterSeconds(ip) || 60;
        res.statusCode = 429;
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.setHeader("Retry-After", String(retryAfter));
        res.setHeader("Cache-Control", "no-store");
        res.end(renderLoginPage("busy", retryAfter));
        return true;
      }
      res.statusCode = 302;
      res.setHeader("Location", "/login?e=1");
      res.setHeader("Cache-Control", "no-store");
      res.end();
      return true;
    }
    // رابط المالك الدائم: /owner/<token>. بيفتح المقر على طول وبيحط كوكي الدخول،
    // فالمالك مش محتاج إيميل ولا كود كل مرة. التوكن بتاعه متغير بيئة منفصل عن
    // توكن الاستوديو: تغييره أو إلغاؤه خطوة واحدة (تغيير المتغير + إعادة نشر).
    const ownerToken = String(process.env.OWNER_ACCESS_TOKEN || "").trim();
    const isOwnerPath =
      entryUrl && (entryUrl.pathname === "/owner" || entryUrl.pathname.startsWith("/owner/"));
    if (isOwnerPath) {
      let provided = "";
      if (entryUrl.pathname === "/owner") {
        provided = String(entryUrl.searchParams.get("t") || "").trim();
      } else {
        try {
          provided = decodeURIComponent(entryUrl.pathname.slice("/owner/".length)).trim();
        } catch {
          provided = "";
        }
      }
      const method = String(req.method || "GET").toUpperCase();
      if ((method === "GET" || method === "HEAD") && ownerToken && provided && safeCompare(provided, ownerToken)) {
        rateLimiter.reset(resolveClientIp(req));
        res.statusCode = 302;
        res.setHeader("Set-Cookie", sessionCookies(req));
        res.setHeader("Location", "/office-control");
        res.setHeader("Cache-Control", "no-store");
        res.end();
        return true;
      }
      logDenied(req, 401, ownerToken ? "bad_owner_link" : "owner_link_not_configured");
      res.statusCode = 401;
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      res.end(renderLoginPage("link"));
      return true;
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

    // Service-to-service database gateway. The route itself requires the shared
    // OFFICE_API_SECRET header, so the browser cookie gate does not apply here.
    if (entryUrl && entryUrl.pathname === "/api/office/db") {
      return false;
    }

    // Owner sign-in by link. A bad, expired or already-used link lands on the
    // normal login page, never a raw error.
    if (entryUrl && entryUrl.pathname === "/api/owner-link") {
      const method = String(req.method || "GET").toUpperCase();
      if (method === "GET" || method === "HEAD") {
        const rawToken = entryUrl.searchParams.get("t");
        const longOk = verifyOwnerLongLinkToken(rawToken);
        const verdict = longOk ? { ok: true } : verifyOwnerLinkToken(rawToken);
        if (!verdict.ok) {
          logDenied(req, 302, `owner_link_${verdict.reason}`);
          res.statusCode = 302;
          res.setHeader("Location", "/login");
          res.setHeader("Cache-Control", "no-store");
          res.end();
          return true;
        }
        const nextRaw = String(entryUrl.searchParams.get("next") || "/office-control");
        const next = nextRaw.startsWith("/") && !nextRaw.startsWith("//") ? nextRaw : "/office-control";
        res.statusCode = 302;
        res.setHeader("Set-Cookie", sessionCookies(req));
        res.setHeader("Location", next);
        res.setHeader("Cache-Control", "no-store");
        res.end();
        return true;
      }
      const auth = getAuthState(req);
      if (!auth.authorized) {
        res.statusCode = 401;
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.end(JSON.stringify({ error: "unauthorized" }));
        return true;
      }
      if (method !== "POST") {
        res.statusCode = 405;
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.end(JSON.stringify({ error: "method_not_allowed" }));
        return true;
      }
      const origin = `https://${String(req.headers?.["host"] || "studio.local")}`;
      if (String(entryUrl.searchParams.get("kind") || "") === "long") {
        const t = mintOwnerLongLinkToken();
        res.statusCode = 200;
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.setHeader("Cache-Control", "no-store");
        res.end(
          JSON.stringify({
            url: `${origin}/api/owner-link?t=${t}&next=/office-control`,
            expires_in_seconds: OWNER_LONG_TTL_SECONDS,
            max_uses: OWNER_LONG_MAX_USES,
            max_uses_note: "in-memory per process lifetime; expiry is the real guarantee",
          }),
        );
        return true;
      }
      const t = mintOwnerLinkToken();
      res.statusCode = 200;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      res.end(
        JSON.stringify({
          url: `${origin}/api/owner-link?t=${t}`,
          expires_in_seconds: OWNER_LINK_TTL_SECONDS,
          max_uses: OWNER_LINK_MAX_USES,
        }),
      );
      return true;
    }

    if (entryUrl && entryUrl.pathname === "/api/security/attempts" && (req.method === "GET" || req.method === "HEAD")) {
      const auth = getAuthState(req);
      if (!auth.authorized) {
        res.statusCode = 401;
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.end(JSON.stringify({ error: "unauthorized" }));
        return true;
      }
      res.statusCode = 200;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      res.end(JSON.stringify({ count: recentDenied.length, attempts: recentDenied.slice().reverse() }));
      return true;
    }

    // قناة المنسق: المسارات التلاتة دي بس بتقبل هيدر x-coord-key بدل الكوكي،
    // عشان المنسق يسحب ويرد من غير متصفح. باقي الموقع مقفول زي ما هو.
    const coordPath =
      entryUrl &&
      (entryUrl.pathname === "/api/office/agent-inbox" ||
        entryUrl.pathname === "/api/office/agent-reply" ||
        entryUrl.pathname === "/api/office/agent-question");
    if (coordPath) {
      const expected = String(process.env.OFFICE_COORD_KEY || "").trim();
      const provided = String(req.headers?.["x-coord-key"] || "").trim();
      if (expected && provided && expected.length === provided.length) {
        let diff = 0;
        for (let i = 0; i < expected.length; i += 1) diff |= expected.charCodeAt(i) ^ provided.charCodeAt(i);
        if (diff === 0) return false;
      }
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
