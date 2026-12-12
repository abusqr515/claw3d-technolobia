import { NextResponse } from "next/server";

/**
 * Keyed machine path for office agents: read the newest rows of one agent.
 *
 * Mounted under /auth because the server-level access gate passes every /auth/*
 * path to the app. It authenticates with the same key header as the write path,
 * reads only public.office_tasks, and fails closed when the key is missing or
 * wrong. Agents use it to pick up their own stored cursor, so a rotating slice
 * is never recomputed from the date.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const dbUrl = () => String(process.env.SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
const dbKey = () => String(process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
const agentKey = () => String(process.env.OFFICE_AGENT_KEY ?? "").trim();

const noStore = { "Cache-Control": "no-store" } as const;

const keyMatches = (given: string, expected: string) => {
  if (!given || !expected || given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < given.length; i += 1) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
};

export async function GET(request: Request) {
  const expected = agentKey();
  if (!expected) {
    return NextResponse.json({ error: "agent path not configured" }, { status: 503, headers: noStore });
  }
  const given = String(request.headers.get("x-office-agent-key") ?? "").trim();
  if (!keyMatches(given, expected)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: noStore });
  }
  if (!dbUrl() || !dbKey()) {
    return NextResponse.json({ error: "database not configured" }, { status: 503, headers: noStore });
  }

  const url = new URL(request.url);
  const agent = String(url.searchParams.get("agent") ?? "").trim();
  const asked = Number(url.searchParams.get("limit") ?? "1");
  const limit = Math.min(Math.max(Number.isFinite(asked) ? Math.trunc(asked) : 1, 1), 20);

  const query = new URLSearchParams({
    select: "id,title,assigned_agent,status,source_url,created_at",
    order: "created_at.desc",
    limit: String(limit),
  });
  if (agent) query.set("assigned_agent", `eq.${agent}`);

  const response = await fetch(`${dbUrl()}/rest/v1/office_tasks?${query.toString()}`, {
    headers: { apikey: dbKey(), Authorization: `Bearer ${dbKey()}`, Accept: "application/json" },
    cache: "no-store",
  });

  if (!response.ok) {
    const detail = await response.text();
    return NextResponse.json(
      { error: "read failed", detail: detail.slice(0, 200) },
      { status: 502, headers: noStore },
    );
  }

  const rows = await response.json();
  return NextResponse.json({ ok: true, agent: agent || null, rows }, { headers: noStore });
}
