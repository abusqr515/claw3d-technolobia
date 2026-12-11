// Single implementation of the OAuth session check, shared by the studio access
// gate and the WebSocket upgrade handler. Cookie shape:
//   tq_sess = base64url(payload) + "." + base64url(HMAC-SHA256(payload, SESSION_SECRET))
// payload = { e: <email>, x: <expiry ms> }
const { createHmac, timingSafeEqual } = require("node:crypto");

const cookieValue = (cookieHeader, name) => {
  const m = new RegExp("(?:^|;\\s*)" + name + "=([^;]+)").exec(cookieHeader || "");
  return m ? m[1] : null;
};

const verifyOAuthSession = (cookieHeader) => {
  const raw = cookieValue(cookieHeader, "tq_sess");
  if (!raw) return null;
  const secret = process.env.SESSION_SECRET || "";
  const allowed = String(process.env.ALLOWED_EMAIL || "").toLowerCase();
  if (!secret || !allowed) return null;
  const i = raw.lastIndexOf(".");
  if (i < 1) return null;
  const payload = raw.slice(0, i);
  const sig = raw.slice(i + 1);
  const want = createHmac("sha256", secret).update(payload).digest("base64url");
  const a = Buffer.from(want);
  const b = Buffer.from(sig);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const j = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!j || !j.x || j.x < Date.now()) return null;
    if (String(j.e || "").toLowerCase() !== allowed) return null;
    return j;
  } catch {
    return null;
  }
};

module.exports = { verifyOAuthSession };
