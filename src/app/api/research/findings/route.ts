import { NextResponse } from "next/server";

/**
 * Keyed write path for the researcher.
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
const researchKey = () => String(process.env.RESEARCH_AGENT_KEY ?? "").trim();

const headers = (extra: Record<string, string> = {}) => ({
  apikey: dbKey(),
  Authorization: `Bearer ${dbKey()}`,
  "Accept-Profile": "public",
  "Content-Profile": "public",
  "Content-Type": "application/json",
  ...extra,
});

const noStore = { "Cache-Control": "no-store" } as const;

const keyMatches = (given: string, expected: string) => {
  if (!given || !expected || given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < given.length; i += 1) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
};

const deny = (request: Request) => {
  const expected = researchKey();
  if (!expected) return NextResponse.json({ error: "research path is not configured" }, { status: 503, headers: noStore });
  if (!keyMatches(String(request.headers.get("x-research-key") ?? ""), expected)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: noStore });
  }
  if (!dbUrl() || !dbKey()) return NextResponse.json({ error: "office database is not configured" }, { status: 500, headers: noStore });
  return null;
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
  const denied = deny(request);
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

  if (!topic) return NextResponse.json({ error: "topic is required" }, { status: 400, headers: noStore });
  if (!claim) return NextResponse.json({ error: "claim is required" }, { status: 400, headers: noStore });
  if (!CONFIDENCE.includes(confidence as (typeof CONFIDENCE)[number])) {
    return NextResponse.json(
      { error: "confidence must be one of verified, estimated, unknown", got: confidence },
      { status: 400, headers: noStore },
    );
  }
  if (confidence === "verified" && !sourceUrl) {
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
  return NextResponse.json({ ok: true, id, verified: true, finding: rows[0] }, { headers: noStore });
}
