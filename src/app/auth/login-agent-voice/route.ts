import { NextRequest, NextResponse } from "next/server";

/**
 * A spoken command enters the office through exactly the same door as a typed one.
 * Same row: from_agent OWNER, message_type owner_command, status Unread, picked up by
 * the same exec workflow. Only payload.source differs, so voice and chat can be
 * counted apart without two code paths that drift.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const dbUrl = () => String(process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
const dbKey = () => String(process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
const agentKey = () => String(process.env.RESEARCH_AGENT_KEY ?? "").trim();

const noStore = { "Cache-Control": "no-store" } as const;

const dbHeaders = (schema: string, extra: Record<string, string> = {}) => ({
  apikey: dbKey(),
  Authorization: `Bearer ${dbKey()}`,
  "Accept-Profile": schema,
  "Content-Profile": schema,
  "Content-Type": "application/json",
  ...extra,
});

const audit = async (row: Record<string, unknown>) => {
  try {
    await fetch(`${dbUrl()}/rest/v1/audit_log`, {
      method: "POST",
      headers: dbHeaders("public", { Prefer: "return=minimal" }),
      body: JSON.stringify([row]),
    });
  } catch {
    /* the audit path must never break the command path */
  }
};

export async function POST(request: NextRequest) {
  const given = String(request.headers.get("x-agent-key") ?? "").trim();
  if (!agentKey() || given !== agentKey()) {
    await audit({ actor: "main", action: "refuse", target: "voice-command", result: "refused", error: "bad agent key" });
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: noStore });
  }
  if (!dbUrl() || !dbKey()) {
    return NextResponse.json({ error: "office database is not configured" }, { status: 500, headers: noStore });
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    await audit({ actor: "main", action: "refuse", target: "voice-command", result: "refused", error: "body not JSON" });
    return NextResponse.json({ error: "body must be JSON" }, { status: 400, headers: noStore });
  }

  const text = String(body.text ?? "").trim();
  const to = String(body.to ?? "W01").trim();
  if (!text) {
    await audit({ actor: "main", action: "refuse", target: "voice-command", result: "refused", error: "empty transcript" });
    return NextResponse.json({ error: "text is required" }, { status: 400, headers: noStore });
  }
  if (text.length > 2000) {
    return NextResponse.json({ error: "text is too long" }, { status: 400, headers: noStore });
  }
  if (!/^[A-Za-z0-9_-]{1,24}$/.test(to)) {
    return NextResponse.json({ error: "invalid agent code" }, { status: 400, headers: noStore });
  }

  const res = await fetch(`${dbUrl()}/rest/v1/agent_messages`, {
    method: "POST",
    headers: dbHeaders("office", { Prefer: "return=representation" }),
    body: JSON.stringify([
      { from_agent: "OWNER", to_agent: to, message_type: "owner_command", payload: { text, source: "voice" }, status: "Unread" },
    ]),
  });
  if (!res.ok) {
    const detail = (await res.text()).replace(/\s+/g, " ").slice(0, 300);
    await audit({ actor: "main", action: "refuse", target: "voice-command", result: "error", error: `insert ${res.status}: ${detail}` });
    return NextResponse.json({ error: "insert failed", detail }, { status: 502, headers: noStore });
  }
  const rows = (await res.json()) as Array<{ id: number }>;
  const id = rows[0]?.id ?? null;

  await audit({ actor: "main", action: "write", target: `agent_messages:${id}`, after: { source: "voice", to, length: text.length }, result: "ok" });

  return NextResponse.json({ ok: true, command_id: id, source: "voice", to }, { headers: noStore });
}
