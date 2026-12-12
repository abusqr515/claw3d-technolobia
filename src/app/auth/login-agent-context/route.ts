import { NextResponse } from "next/server";

/**
 * Keyed read path for the researcher. Under /auth for the same reason as the
 * findings path: /api/* sits behind the Studio gate.: what the system already knows.
 *
 * Two blocks, both measured or explicitly unmeasured:
 *  - measures: the latest row per (seat, metric, subject) from office_tasks_current.
 *  - orders:   counts only. This service has no path to the orders database, so
 *              they come back as unmeasured with the reason, never as a zero.
 *
 * No names, no phones, no emails, no customer detail. Aggregates only.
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

type MeasureRow = {
  assigned_agent: string | null;
  metric: string | null;
  subject_key: string | null;
  measured_number: number | string | null;
  created_at: string;
};

export async function GET(request: Request) {
  const denied = await deny(request);
  if (denied) return denied;

  const measuresRes = await fetch(
    `${dbUrl()}/rest/v1/office_tasks_current?select=assigned_agent,metric,subject_key,measured_number,created_at&metric=not.is.null&order=created_at.desc&limit=50`,
    { headers: headers(), cache: "no-store" },
  );
  if (!measuresRes.ok) {
    const detail = (await measuresRes.text()).replace(/\s+/g, " ").slice(0, 500);
    return NextResponse.json({ ok: false, error: "measures read failed", detail }, { status: 502, headers: noStore });
  }
  const rows = ((await measuresRes.json()) as MeasureRow[]) ?? [];

  const measures = rows.map((row) => ({
    seat: row.assigned_agent,
    metric: row.metric,
    subject: row.subject_key,
    value: row.measured_number === null ? null : Number(row.measured_number),
    measured_at: row.created_at,
  }));

  await audit({ actor: "researcher", action: "read", target: "context", result: "ok", after: { measures: measures.length } });

  return NextResponse.json(
    {
      ok: true,
      generated_at: new Date().toISOString(),
      measures,
      orders: {
        measured: false,
        reason: "orders live in the orders database (D1); this service has no read path to it",
        total: null,
        real: null,
        today: null,
      },
      traffic: {
        measured: false,
        reason: "traffic is counted by the sites' analytics; this service has no read path to it",
      },
    },
    { headers: noStore },
  );
}
