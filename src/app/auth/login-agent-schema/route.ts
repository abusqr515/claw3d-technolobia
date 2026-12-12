import { NextResponse } from "next/server";

/**
 * Keyed machine path: the bus vocabulary.
 *
 * The CHECK on agent_messages.message_type rejects the types this project's
 * reader writes (note / reply / command_result). Every value already sitting in
 * the table satisfies that CHECK, so the table itself is the cheapest honest
 * source for the allowed set — no guessing, no reading of pg_constraint, and no
 * database password anywhere near a log.
 *
 * Named columns only, newest first, hard limit: a read has to have a known cost.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" } as const;

const dbUrl = () => String(process.env.SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
const dbKey = () => String(process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
const agentKey = () => String(process.env.OFFICE_AGENT_KEY ?? "").trim();

const headers = () => ({
  apikey: dbKey(),
  Authorization: `Bearer ${dbKey()}`,
  "Accept-Profile": "office",
  "Content-Profile": "office",
  "Content-Type": "application/json",
});

const keyMatches = (given: string, expected: string) => {
  if (!given || !expected || given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < given.length; i += 1) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
};

type Row = {
  message_type: string | null;
  status: string | null;
  from_agent: string | null;
  to_agent: string | null;
};

const tally = (rows: Row[], pick: (row: Row) => string | null) => {
  const seen: Record<string, number> = {};
  for (const row of rows) {
    const key = String(pick(row) ?? "null");
    seen[key] = (seen[key] ?? 0) + 1;
  }
  return seen;
};

export async function GET(request: Request) {
  const expected = agentKey();
  if (!expected) return NextResponse.json({ error: "agent path is not configured" }, { status: 503, headers: noStore });
  if (!keyMatches(String(request.headers.get("x-office-agent-key") ?? ""), expected)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: noStore });
  }
  if (!dbUrl() || !dbKey()) return NextResponse.json({ error: "office database is not configured" }, { status: 500, headers: noStore });

  const res = await fetch(
    `${dbUrl()}/rest/v1/agent_messages?select=message_type,status,from_agent,to_agent&order=id.desc&limit=200`,
    { headers: headers(), cache: "no-store" },
  );
  if (!res.ok) {
    const detail = (await res.text()).replace(/\s+/g, " ").slice(0, 900);
    return NextResponse.json({ ok: false, error: `bus read failed: ${detail}` }, { status: 502, headers: noStore });
  }

  const rows = (await res.json().catch(() => [])) as Row[];
  return NextResponse.json(
    {
      ok: true,
      sampled_rows: rows.length,
      message_type: tally(rows, (row) => row.message_type),
      status: tally(rows, (row) => row.status),
      from_agent: tally(rows, (row) => row.from_agent),
      to_agent: tally(rows, (row) => row.to_agent),
    },
    { headers: noStore },
  );
}
