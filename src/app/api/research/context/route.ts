import { NextResponse } from "next/server";

/**
 * Keyed read path for the researcher: what the system already knows.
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
const researchKey = () => String(process.env.RESEARCH_AGENT_KEY ?? "").trim();

const headers = () => ({
  apikey: dbKey(),
  Authorization: `Bearer ${dbKey()}`,
  "Accept-Profile": "public",
  "Content-Type": "application/json",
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

type MeasureRow = {
  assigned_agent: string | null;
  metric: string | null;
  subject_key: string | null;
  measured_number: number | string | null;
  created_at: string;
};

export async function GET(request: Request) {
  const denied = deny(request);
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
