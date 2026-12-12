import { NextRequest, NextResponse } from "next/server";

/**
 * One agent asking another, and the answer, on the same table the owner's commands
 * already use.
 *
 * A request is a row; a reply is a row that points back at it with in_reply_to.
 * That is the whole glue: no second bus, no second log. If the two rows are there,
 * the conversation happened and can be counted.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" } as const;

const dbUrl = () => String(process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
const dbKey = () => String(process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
const agentKey = () => String(process.env.RESEARCH_AGENT_KEY ?? "").trim();

const headers = (schema: string, extra: Record<string, string> = {}) => ({
  apikey: dbKey(),
  Authorization: `Bearer ${dbKey()}`,
  "Accept-Profile": schema,
  "Content-Profile": schema,
  "Content-Type": "application/json",
  ...extra,
});

const audit = async (row: Record<string, unknown>) => {
  try {
    await fetch(`${dbUrl()}/rest/v1/audit_log`, { method: "POST", headers: headers("public", { Prefer: "return=minimal" }), body: JSON.stringify([row]) });
  } catch {
    /* never break the message path for the audit path */
  }
};

const seatExists = async (code: string): Promise<boolean> => {
  const res = await fetch(`${dbUrl()}/rest/v1/agents_state?select=agent_code&agent_code=eq.${encodeURIComponent(code)}&limit=1`, {
    headers: headers("public"),
    cache: "no-store",
  });
  if (!res.ok) return false;
  const rows = (await res.json()) as unknown[];
  return Array.isArray(rows) && rows.length > 0;
};

export async function POST(request: NextRequest) {
  const given = String(request.headers.get("x-agent-key") ?? "").trim();
  if (!agentKey() || given !== agentKey()) {
    await audit({ actor: "main", action: "refuse", target: "agent-ask", result: "refused", error: "bad agent key" });
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: noStore });
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "body must be JSON" }, { status: 400, headers: noStore });
  }

  const from = String(body.from ?? "").trim();
  const to = String(body.to ?? "").trim();
  const text = String(body.text ?? "").trim();
  const replyTo = body.in_reply_to === undefined || body.in_reply_to === null ? null : Number(body.in_reply_to);

  if (!/^[A-Za-z0-9_-]{1,24}$/.test(from) || !/^[A-Za-z0-9_-]{1,24}$/.test(to)) {
    return NextResponse.json({ error: "from and to must be agent codes" }, { status: 400, headers: noStore });
  }
  if (!text || text.length > 2000) {
    return NextResponse.json({ error: "text is required and under 2000 characters" }, { status: 400, headers: noStore });
  }
  if (from === to) {
    return NextResponse.json({ error: "an agent cannot ask itself" }, { status: 400, headers: noStore });
  }

  const [fromOk, toOk] = await Promise.all([seatExists(from), seatExists(to)]);
  if (!fromOk || !toOk) {
    await audit({ actor: "main", action: "refuse", target: "agent-ask", result: "refused", error: `unknown seat ${!fromOk ? from : to}` });
    return NextResponse.json({ error: "unknown seat", seat: !fromOk ? from : to }, { status: 400, headers: noStore });
  }

  const messageType = replyTo === null ? "agent_request" : "agent_reply";
  const payload: Record<string, unknown> = { text };
  if (replyTo !== null) payload.in_reply_to = replyTo;

  const res = await fetch(`${dbUrl()}/rest/v1/agent_messages`, {
    method: "POST",
    headers: headers("office", { Prefer: "return=representation" }),
    body: JSON.stringify([{ from_agent: from, to_agent: to, message_type: messageType, payload, status: "Unread" }]),
  });
  if (!res.ok) {
    const detail = (await res.text()).replace(/\s+/g, " ").slice(0, 300);
    await audit({ actor: "main", action: "refuse", target: "agent-ask", result: "error", error: `insert ${res.status}: ${detail}` });
    return NextResponse.json({ error: "insert failed", detail }, { status: 502, headers: noStore });
  }
  const rows = (await res.json()) as Array<{ id: number }>;
  const id = rows[0]?.id ?? null;

  await audit({ actor: "main", action: "write", target: `agent_messages:${id}`, after: { from, to, message_type: messageType, in_reply_to: replyTo }, result: "ok" });

  return NextResponse.json({ ok: true, id, from, to, message_type: messageType, in_reply_to: replyTo }, { headers: noStore });
}
