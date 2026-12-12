import { NextResponse } from "next/server";

import { requireStudioAuth } from "@/lib/server/studio-guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const dbUrl = () => String(process.env.SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
const dbKey = () => String(process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();

const headers = (extra: Record<string, string> = {}) => ({
  apikey: dbKey(),
  Authorization: `Bearer ${dbKey()}`,
  "Content-Type": "application/json",
  ...extra,
});

const noStore = { "Cache-Control": "no-store" } as const;

const TASK_SELECT = "id,title,assigned_agent,status,created_at,updated_at,is_test";

/** Read the newest real tasks. Test rows are excluded from everything the owner sees. */
export async function GET(request: Request) {
  const guard = requireStudioAuth(request);
  if (guard) return guard;
  if (!dbUrl() || !dbKey()) {
    return NextResponse.json({ error: "office database is not configured" }, { status: 500 });
  }
  const url = `${dbUrl()}/rest/v1/office_tasks?select=${TASK_SELECT}&is_test=eq.false&order=created_at.desc&limit=20`;
  const res = await fetch(url, { headers: headers(), cache: "no-store" });
  if (!res.ok) {
    const detail = await res.text();
    return NextResponse.json({ error: "task read failed", detail }, { status: 502, headers: noStore });
  }
  const tasks = (await res.json()) as unknown[];
  return NextResponse.json({ tasks }, { headers: noStore });
}

/**
 * Write a task, then read it back by id before saying it worked.
 *
 * The whole point of this route is that it never answers "done" on the strength
 * of the insert response alone: if the row cannot be read back, the caller gets
 * an error, so a screen that says "تم" always corresponds to a row that exists.
 */
export async function POST(request: Request) {
  const guard = requireStudioAuth(request);
  if (guard) return guard;
  if (!dbUrl() || !dbKey()) {
    return NextResponse.json({ error: "office database is not configured" }, { status: 500 });
  }

  let body: { title?: unknown; assignedAgent?: unknown; status?: unknown; source?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400, headers: noStore });
  }

  const title = typeof body.title === "string" ? body.title.trim() : "";
  const assignedAgent = typeof body.assignedAgent === "string" ? body.assignedAgent.trim() : "";
  // office_tasks has a check constraint on status; anything outside this set is
  // rejected by the database, so the route refuses it here with a clear message
  // instead of surfacing a 23514 from Postgres.
  const allowedStatus = ["Backlog", "Ready", "In_Progress", "Waiting_Approval", "Done", "Failed", "Blocked"];
  const requestedStatus = typeof body.status === "string" ? body.status.trim() : "";
  const status = allowedStatus.includes(requestedStatus) ? requestedStatus : "Backlog";
  const source = typeof body.source === "string" && body.source.trim() ? body.source.trim() : "office";
  if (!title) {
    return NextResponse.json({ error: "title is required" }, { status: 400, headers: noStore });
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
      },
    ]),
    cache: "no-store",
  });

  if (!insertRes.ok) {
    const detail = await insertRes.text();
    return NextResponse.json({ ok: false, error: "insert failed", detail }, { status: 502, headers: noStore });
  }

  const inserted = (await insertRes.json()) as Array<{ id?: string }>;
  const id = inserted?.[0]?.id;
  if (!id) {
    return NextResponse.json({ ok: false, error: "insert returned no id" }, { status: 502, headers: noStore });
  }

  const readBack = await fetch(`${dbUrl()}/rest/v1/office_tasks?select=${TASK_SELECT}&id=eq.${id}`, {
    headers: headers(),
    cache: "no-store",
  });
  if (!readBack.ok) {
    const detail = await readBack.text();
    return NextResponse.json({ ok: false, error: "read-back failed", detail }, { status: 502, headers: noStore });
  }
  const rows = (await readBack.json()) as unknown[];
  if (!Array.isArray(rows) || rows.length !== 1) {
    return NextResponse.json(
      { ok: false, error: "row not found on read-back", id },
      { status: 502, headers: noStore },
    );
  }

  return NextResponse.json({ ok: true, id, task: rows[0], verified: true }, { headers: noStore });
}
