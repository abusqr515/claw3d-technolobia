import { NextResponse } from "next/server";

/**
 * One read model for the whole office screen.
 *
 * Every element on the screen takes its data from here, and here everything comes
 * from the database. A seat with no row has no work, so it is returned with
 * visible:false and the reason instead of a decorative "Idle" badge.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const dbUrl = () => String(process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
const dbKey = () => String(process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();

const noStore = { "Cache-Control": "no-store" } as const;

const read = async (schema: string, path: string) => {
  const res = await fetch(`${dbUrl()}/rest/v1/${path}`, {
    headers: {
      apikey: dbKey(),
      Authorization: `Bearer ${dbKey()}`,
      "Accept-Profile": schema,
    },
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`${schema}.${path.split("?")[0]} -> ${res.status}`);
  return (await res.json()) as Record<string, unknown>[];
};

type Seat = {
  code: string;
  name: string;
  status: string;
  task_rows: number;
  messages_sent: number;
  messages_received: number;
  last_row_at: string | null;
  visible: boolean;
  reason: string | null;
};

let lastGood: Record<string, unknown> | null = null;

export async function GET() {
  const generatedAt = new Date().toISOString();
  if (!dbUrl() || !dbKey()) {
    if (lastGood) return NextResponse.json({ ...lastGood, stale: true }, { headers: noStore });
    return NextResponse.json({ error: "office database is not configured" }, { status: 500, headers: noStore });
  }

  try {
    const [seatsRaw, tasks, metrics, approvals] = await Promise.all([
      read("public", "agents_state?select=agent_code,agent_name,status&order=agent_code"),
      read("public", "office_tasks?select=assigned_agent,created_at&is_test=eq.false&order=created_at.desc&limit=1000"),
      read("public", "business_metrics_current?select=metric,subject_key,measured_number,measured_at,label_ar,definition_ar,window_ar,unit_ar&order=measured_at.desc"),
      read("public", "approval_requests?select=id&status=eq.pending&limit=200"),
    ]);

    let messages: Record<string, unknown>[] = [];
    try {
      messages = await read("office", "agent_messages?select=from_agent,to_agent&limit=1000");
    } catch {
      messages = [];
    }

    const bySeat = new Map<string, { rows: number; last: string | null; sent: number; received: number }>();
    const bump = (code: string) => {
      const cur = bySeat.get(code) ?? { rows: 0, last: null, sent: 0, received: 0 };
      bySeat.set(code, cur);
      return cur;
    };
    for (const row of tasks) {
      const code = String(row.assigned_agent ?? "");
      if (!code) continue;
      const cur = bump(code);
      cur.rows += 1;
      const at = row.created_at ? String(row.created_at) : null;
      if (at && (!cur.last || at > cur.last)) cur.last = at;
    }
    for (const row of messages) {
      const from = String(row.from_agent ?? "");
      const to = String(row.to_agent ?? "");
      if (from && bySeat.has(from)) bump(from).sent += 1;
      if (from && !bySeat.has(from)) bump(from).sent += 1;
      if (to) bump(to).received += 1;
    }

    const seats: Seat[] = seatsRaw.map((row) => {
      const code = String(row.agent_code ?? "");
      const stats = bySeat.get(code) ?? { rows: 0, last: null, sent: 0, received: 0 };
      const visible = stats.rows > 0;
      return {
        code,
        name: String(row.agent_name ?? ""),
        status: String(row.status ?? ""),
        task_rows: stats.rows,
        messages_sent: stats.sent,
        messages_received: stats.received,
        last_row_at: stats.last,
        visible,
        reason: visible ? null : "مفيش ولا صف شغل ليه في القاعدة، فالرسائل لوحدها مش مخرج",
      };
    });

    const payload = {
      ok: true,
      stale: false,
      generated_at: generatedAt,
      seats,
      visible_seats: seats.filter((s) => s.visible).length,
      hidden_seats: seats.filter((s) => !s.visible).length,
      metrics,
      open_approvals: approvals.length,
      sources: {
        seats: "public.agents_state",
        tasks: "public.office_tasks",
        messages: "office.agent_messages",
        metrics: "public.business_metrics_current",
        approvals: "public.approval_requests",
      },
    };
    lastGood = payload;
    return NextResponse.json(payload, { headers: noStore });
  } catch (error) {
    if (lastGood) return NextResponse.json({ ...lastGood, stale: true, error: String((error as Error).message) }, { headers: noStore });
    return NextResponse.json({ ok: false, error: String((error as Error).message), generated_at: generatedAt }, { status: 502, headers: noStore });
  }
}
