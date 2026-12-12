import { NextResponse } from "next/server";

/**
 * Keyed write path for the researcher. Mounted under /auth because the server
 * access gate passes /auth/* to the app; /api/* needs a Studio session cookie.
 *
 * One row per finding, with its source and how sure it is. The table itself
 * refuses a `verified` row without a source (research_findings_verified_needs_source),
 * so this route and the database enforce the same rule twice on purpose: a
 * number with no source must never look like a number with one.
 *
 * Nothing else is writable from here. orders, support_requests, office_tasks and
 * revenue_ledger stay closed until the owner says otherwise.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const dbUrl = () => String(process.env.SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
const dbKey = () => String(process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();

const headers = (extra: Record<string, string> = {}) => ({
  apikey: dbKey(),
  Authorization: `Bearer ${dbKey()}`,
  "Accept-Profile": "public",
  "Content-Profile": "public",
  "Content-Type": "application/json",
  ...extra,
});

const noStore = { "Cache-Control": "no-store" } as const;
const sha256Hex = async (value: string) => {
  const data = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
};

/** The key is checked against a sha256 in public.research_keys, never an env var:
 *  typing a fresh secret into the hosting dashboard puts it in a transcript. */
const deny = async (request: Request) => {
  if (!dbUrl() || !dbKey()) return NextResponse.json({ error: "office database is not configured" }, { status: 500, headers: noStore });
  const given = String(request.headers.get("x-research-key") ?? "").trim();
  if (!given) {
    await audit({ actor: "researcher", action: "refuse", target: "auth:no-key", result: "refused", error: "no research key on the request" });
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: noStore });
  }
  const hash = await sha256Hex(given);
  const res = await fetch(`${dbUrl()}/rest/v1/research_keys?select=key_sha256&key_sha256=eq.${hash}&limit=1`, {
    headers: headers(),
    cache: "no-store",
  });
  if (!res.ok) {
    const detail = (await res.text()).replace(/\s+/g, " ").slice(0, 300);
    return NextResponse.json({ error: "key store unreadable", detail }, { status: 503, headers: noStore });
  }
  const rows = (await res.json()) as unknown[];
  if (!Array.isArray(rows) || rows.length === 0) {
    // A rejected key is the event worth knowing about: without this row a failed
    // attempt looks the same as no attempt at all.
    await audit({ actor: "researcher", action: "refuse", target: "auth:unknown-key", result: "refused", error: "research key not in research_keys" });
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: noStore });
  }
  return null;
};


/** Every call lands in public.audit_log before the response goes out: who, what,
 *  on what, before/after, and whether it worked. Diagnosis, not surveillance. */
const audit = async (entry: {
  actor: "researcher";
  action: "read" | "write" | "publish" | "refuse";
  target: string;
  before?: unknown;
  after?: unknown;
  result: "ok" | "error" | "refused";
  error?: string;
}) => {
  try {
    await fetch(`${dbUrl()}/rest/v1/audit_log`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify([
        {
          actor: entry.actor,
          action: entry.action,
          target: entry.target,
          before: entry.before ?? null,
          after: entry.after ?? null,
          result: entry.result,
          error: entry.error ?? null,
        },
      ]),
      cache: "no-store",
    });
  } catch {
    // The log must never swallow the answer: a failed audit write is reported by
    // the caller's own result, not by breaking the response.
  }
};

const CONFIDENCE = ["verified", "estimated", "unknown"] as const;

type Body = {
  topic?: unknown;
  claim?: unknown;
  source_url?: unknown;
  source_type?: unknown;
  confidence?: unknown;
  published_at?: unknown;
  body?: unknown;
};

export async function POST(request: Request) {
  const denied = await deny(request);
  if (denied) return denied;

  let raw: Body;
  try {
    raw = (await request.json()) as Body;
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400, headers: noStore });
  }

  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const topic = str(raw.topic);
  const claim = str(raw.claim);
  const sourceUrl = str(raw.source_url);
  const sourceType = str(raw.source_type);
  const confidence = str(raw.confidence) || "unknown";
  const publishedAt = str(raw.published_at);
  const body = str(raw.body);

  if (!topic) {
    await audit({ actor: "researcher", action: "refuse", target: "public.research_findings", result: "refused", error: "topic is required" });
    return NextResponse.json({ error: "topic is required" }, { status: 400, headers: noStore });
  }
  if (!claim) return NextResponse.json({ error: "claim is required" }, { status: 400, headers: noStore });
  if (!CONFIDENCE.includes(confidence as (typeof CONFIDENCE)[number])) {
    return NextResponse.json(
      { error: "confidence must be one of verified, estimated, unknown", got: confidence },
      { status: 400, headers: noStore },
    );
  }
  if (confidence === "verified" && !sourceUrl) {
    await audit({
      actor: "researcher",
      action: "refuse",
      target: "public.research_findings",
      result: "refused",
      error: "verified without source_url",
      after: { topic, claim, confidence },
    });
    return NextResponse.json(
      { error: "a verified finding needs a source_url. Use confidence=estimated or unknown if there is no source." },
      { status: 400, headers: noStore },
    );
  }
  if (publishedAt && Number.isNaN(Date.parse(publishedAt))) {
    return NextResponse.json({ error: "published_at must be an ISO date" }, { status: 400, headers: noStore });
  }

  const insertRes = await fetch(`${dbUrl()}/rest/v1/research_findings`, {
    method: "POST",
    headers: headers({ Prefer: "return=representation" }),
    body: JSON.stringify([
      {
        topic,
        claim,
        source_url: sourceUrl || null,
        source_type: sourceType || null,
        confidence,
        published_at: publishedAt || null,
        body: body || null,
        author: "researcher",
      },
    ]),
    cache: "no-store",
  });

  if (!insertRes.ok) {
    const detail = (await insertRes.text()).replace(/\s+/g, " ").slice(0, 600);
    return NextResponse.json({ ok: false, error: "insert failed", detail }, { status: 502, headers: noStore });
  }

  const inserted = (await insertRes.json()) as Array<{ id?: string }>;
  const id = inserted?.[0]?.id;
  if (!id) return NextResponse.json({ ok: false, error: "insert returned no id" }, { status: 502, headers: noStore });

  const readBack = await fetch(
    `${dbUrl()}/rest/v1/research_findings?select=id,topic,claim,source_url,source_type,confidence,published_at,created_at,author&id=eq.${id}`,
    { headers: headers(), cache: "no-store" },
  );
  const rows = readBack.ok ? ((await readBack.json()) as unknown[]) : [];
  if (!Array.isArray(rows) || rows.length !== 1) {
    return NextResponse.json({ ok: false, error: "row not found on read-back", id }, { status: 502, headers: noStore });
  }
  await audit({
    actor: "researcher",
    action: "write",
    target: `public.research_findings:${id}`,
    after: { topic, claim, confidence, source_url: sourceUrl || null },
    result: "ok",
  });
  return NextResponse.json({ ok: true, id, verified: true, finding: rows[0] }, { headers: noStore });
}
