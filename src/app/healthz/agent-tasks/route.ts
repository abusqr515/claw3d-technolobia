import { NextResponse } from "next/server";

/**
 * Machine path for the office agents.
 *
 * Mounted at /healthz/agent-tasks on purpose: the server-level access gate
 * exempts /healthz and nothing else, so this is the one place an unattended
 * process can reach without a browser session. The route still checks its own
 * key header and fails closed.
 *
 * This route exists so an unattended process (a scheduled worker, a script on a
 * server) can read and write office tasks without a browser session, and
 * without touching the owner's routes. It is deliberately narrow:
 *
 *   - it authenticates with its own key header, not the studio session cookie;
 *   - it can only read and write public.office_tasks, nothing else;
 *   - it fails closed when the key is not configured on the server.
 *
 * The owner's /api/office/tasks route stays exactly as it is: browser only.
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

const TASK_SELECT = "id,title,assigned_agent,status,created_at,updated_at,is_test";

/** Constant-time-ish comparison so a wrong key cannot be probed by timing. */
const keyMatches = (given: string, expected: string) => {
  if (!given || !expected || given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < given.length; i += 1) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
};

const guard = (request: Request) => {
  const expected = agentKey();
  if (!expected) {
    return NextResponse.json({ error: "agent path is not configured" }, { status: 503, headers: noStore });
  }
  if (!keyMatches(String(request.headers.get("x-office-agent-key") ?? ""), expected)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: noStore });
  }
  if (!dbUrl() || !dbKey()) {
    return NextResponse.json({ error: "office database is not configured" }, { status: 500, headers: noStore });
  }
  return null;
};

/** Read the newest real tasks, same shape the panel shows. */
export async function GET(request: Request) {
  const denied = guard(request);
  if (denied) return denied;

  const url = new URL(request.url);
  const status = url.searchParams.get("status") ?? "";
  const limitRaw = Number(url.searchParams.get("limit") ?? "20");
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(Math.trunc(limitRaw), 1), 50) : 20;

  const filter = [`select=${TASK_SELECT}`, "is_test=eq.false", "order=created_at.desc", `limit=${limit}`];
  if (status) filter.push(`status=eq.${encodeURIComponent(status)}`);

  const res = await fetch(`${dbUrl()}/rest/v1/office_tasks?${filter.join("&")}`, {
    headers: headers(),
    cache: "no-store",
  });
  if (!res.ok) {
    const detail = await res.text();
    return NextResponse.json({ error: "task read failed", detail }, { status: 502, headers: noStore });
  }
  const tasks = (await res.json()) as unknown[];
  return NextResponse.json({ tasks }, { headers: noStore });
}

/**
 * Write a task, then read it back by id before answering.
 *
 * Same contract as the owner's route: the reply only says ok after the row has
 * been read back, so a green answer always corresponds to a row that exists.
 */
export async function POST(request: Request) {
  const denied = guard(request);
  if (denied) return denied;

  let body: { title?: unknown; assignedAgent?: unknown; status?: unknown; source?: unknown };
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
  if (!title) {
    return NextResponse.json({ error: "title is required" }, { status: 400, headers: noStore });
  }
  if (title.length > 200) {
    return NextResponse.json({ error: "title is too long" }, { status: 400, headers: noStore });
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
    return NextResponse.json({ ok: false, error: "row not found on read-back", id }, { status: 502, headers: noStore });
  }

  return NextResponse.json({ ok: true, id, task: rows[0], verified: true }, { headers: noStore });
}
