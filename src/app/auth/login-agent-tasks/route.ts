import { NextResponse } from "next/server";

/**
 * Keyed machine path for office agents.
 *
 * Mounted under /auth because the server-level access gate passes every /auth/*
 * path to the app, so an unattended process can reach it without a browser
 * session. It authenticates with its own key header, writes only to
 * public.office_tasks, and fails closed when the key is missing or wrong.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const dbUrl = () => String(process.env.SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
const dbKey = () => String(process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
const agentKey = () => String(process.env.OFFICE_AGENT_KEY ?? "").trim();

const headers = (extra: Record<string, string> = {}) => ({
  apikey: dbKey(),
  Authorization: `Bearer ${dbKey()}`,
  "Content-Type": "application/json",
  ...extra,
});

const noStore = { "Cache-Control": "no-store" } as const;
const TASK_SELECT = "id,title,assigned_agent,status,metric,subject_key,measured_number,supersedes,created_at,updated_at,is_test";

const keyMatches = (given: string, expected: string) => {
  if (!given || !expected || given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < given.length; i += 1) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
};

const deny = (request: Request) => {
  const expected = agentKey();
  if (!expected) return NextResponse.json({ error: "agent path is not configured" }, { status: 503, headers: noStore });
  if (!keyMatches(String(request.headers.get("x-office-agent-key") ?? ""), expected)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: noStore });
  }
  if (!dbUrl() || !dbKey()) return NextResponse.json({ error: "office database is not configured" }, { status: 500, headers: noStore });
  return null;
};

/** Write a task, read it back by id, and only then answer ok. */
export async function POST(request: Request) {
  const denied = deny(request);
  if (denied) return denied;

  let body: { title?: unknown; assignedAgent?: unknown; status?: unknown; source?: unknown; metric?: unknown; measuredNumber?: unknown; subjectKey?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400, headers: noStore });
  }

  const title = typeof body.title === "string" ? body.title.trim() : "";
  const assignedAgent = typeof body.assignedAgent === "string" ? body.assignedAgent.trim() : "";
  const allowedStatus = ["Backlog", "Ready", "In_Progress", "Waiting_Approval", "Done", "Failed", "Blocked"];
  const requestedStatus = typeof body.status === "string" ? body.status.trim() : "";
  const status = allowedStatus.includes(requestedStatus) ? requestedStatus : "Backlog";
  const source = typeof body.source === "string" && body.source.trim() ? body.source.trim() : "agent";
  // A metric is a stable name, not a sentence. A number is a number, or null for
  // "not measured" — never zero as a stand-in. Both were missing on 12/12: 42
  // rows carried the literal «غير مقاس» while the real figure sat in the title.
  const metric = typeof body.metric === "string" && /^[a-z0-9_]{3,60}$/.test(body.metric.trim()) ? body.metric.trim() : null;
  const measuredNumber =
    typeof body.measuredNumber === "number" && Number.isFinite(body.measuredNumber) ? body.measuredNumber : null;
  // A row can name its own subject inside the metric (a page path, an entity id).
  // Without it, a per-page writer's rows would supersede each other in turn.
  const subjectKey = typeof body.subjectKey === "string" && body.subjectKey.trim() ? body.subjectKey.trim().slice(0, 200) : null;
  if (!title) return NextResponse.json({ error: "title is required" }, { status: 400, headers: noStore });
  if (title.length > 200) return NextResponse.json({ error: "title is too long" }, { status: 400, headers: noStore });

  // Same seat, same metric: the new row points at the one it corrects, so a
  // reader takes the last row in the chain instead of weighing two "Done" rows
  // with different numbers the same.
  let supersedes: string | null = null;
  if (metric && assignedAgent) {
    const subjectFilter = subjectKey ? `&subject_key=eq.${encodeURIComponent(subjectKey)}` : "&subject_key=is.null";
    const prevRes = await fetch(
      `${dbUrl()}/rest/v1/office_tasks?select=id&assigned_agent=eq.${encodeURIComponent(assignedAgent)}&metric=eq.${encodeURIComponent(metric)}${subjectFilter}&order=created_at.desc&limit=1`,
      { headers: headers(), cache: "no-store" },
    );
    if (prevRes.ok) {
      const prev = (await prevRes.json()) as Array<{ id?: string }>;
      supersedes = prev?.[0]?.id ?? null;
    }
  }

  const insertRes = await fetch(`${dbUrl()}/rest/v1/office_tasks`, {
    method: "POST",
    headers: headers({ Prefer: "return=representation" }),
    body: JSON.stringify([
      {
        title,
        assigned_agent: assignedAgent || null,
        status,
        source_url: source,
        is_test: false,
        metric,
        subject_key: subjectKey,
        measured_number: measuredNumber,
        supersedes,
      },
    ]),
    cache: "no-store",
  });
  if (!insertRes.ok) {
    return NextResponse.json({ ok: false, error: "insert failed", detail: await insertRes.text() }, { status: 502, headers: noStore });
  }

  const inserted = (await insertRes.json()) as Array<{ id?: string }>;
  const id = inserted?.[0]?.id;
  if (!id) return NextResponse.json({ ok: false, error: "insert returned no id" }, { status: 502, headers: noStore });

  const readBack = await fetch(`${dbUrl()}/rest/v1/office_tasks?select=${TASK_SELECT}&id=eq.${id}`, { headers: headers(), cache: "no-store" });
  if (!readBack.ok) {
    return NextResponse.json({ ok: false, error: "read-back failed", detail: await readBack.text() }, { status: 502, headers: noStore });
  }
  const rows = (await readBack.json()) as unknown[];
  if (!Array.isArray(rows) || rows.length !== 1) {
    return NextResponse.json({ ok: false, error: "row not found on read-back", id }, { status: 502, headers: noStore });
  }
  return NextResponse.json({ ok: true, id, metric, subject_key: subjectKey, measured_number: measuredNumber, supersedes, task: rows[0], verified: true }, { headers: noStore });
}
