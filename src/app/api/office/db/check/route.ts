import { NextResponse } from "next/server";

import { requireStudioAuth } from "@/lib/server/studio-guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" } as const;

type DbReply = { ok?: boolean; error?: string; count?: number; rows?: Record<string, unknown>[]; logged?: boolean };

/**
 * فحص داخلي لبوابة القاعدة. بيتكلم مع المسار الحقيقي على نفس السيرفر بالسر
 * الموجود في بيئة الخدمة، فالقيمة ما بتخرجش من السيرفر ولا بتظهر في أي رد.
 * محمي بجلسة المالك.
 */
export async function GET(request: Request) {
  const guard = requireStudioAuth(request);
  if (guard) return guard;

  const secret = String(process.env.OFFICE_API_SECRET ?? "").trim();
  const origin = new URL(request.url).origin;
  const call = async (body: unknown, headerValue: string): Promise<{ status: number; body: DbReply }> => {
    const res = await fetch(`${origin}/api/office/db`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-office-secret": headerValue },
      body: JSON.stringify(body),
      cache: "no-store",
    });
    let parsed: DbReply = {};
    try {
      parsed = (await res.json()) as DbReply;
    } catch {
      parsed = {};
    }
    return { status: res.status, body: parsed };
  };

  const wrongSecret = await call({ table: "agents_state", op: "select", limit: 1 }, "not-the-secret");
  const blockedTable = await call({ table: "approval_requests", op: "select", limit: 1 }, secret);

  if (!secret) {
    return NextResponse.json(
      { secretConfigured: false, wrongSecretStatus: wrongSecret.status, blockedTableStatus: blockedTable.status },
      { headers: NO_STORE },
    );
  }

  const rounds: Record<string, unknown>[] = [];
  for (let round = 1; round <= 3; round += 1) {
    const title = `فحص جسر ${round}`;
    const insert = await call(
      {
        table: "office_tasks",
        op: "insert",
        values: { title, status: "test", agent_code: "W01", payload: { test: true, round } },
      },
      secret,
    );
    const id = insert.body.rows?.[0]?.id;
    let matchInsert = false;
    let updateStatus = 0;
    let matchUpdate = false;

    if (typeof id === "string") {
      const read = await call({ table: "office_tasks", op: "select", match: { id }, limit: 1 }, secret);
      const row = read.body.rows?.[0] ?? {};
      matchInsert = row.title === title && row.status === "test";

      const update = await call({ table: "office_tasks", op: "update", match: { id }, values: { status: "done" } }, secret);
      updateStatus = update.status;
      const readBack = await call({ table: "office_tasks", op: "select", match: { id }, limit: 1 }, secret);
      matchUpdate = readBack.body.rows?.[0]?.status === "done";
    }

    rounds.push({
      round,
      insertStatus: insert.status,
      inserted: typeof id === "string",
      logged: insert.body.logged ?? null,
      MATCH_insert: matchInsert,
      updateStatus,
      MATCH_update: matchUpdate,
    });
  }

  return NextResponse.json(
    {
      secretConfigured: true,
      wrongSecretStatus: wrongSecret.status,
      wrongSecretError: wrongSecret.body.error ?? null,
      blockedTableStatus: blockedTable.status,
      blockedTableError: blockedTable.body.error ?? null,
      rounds,
    },
    { headers: NO_STORE },
  );
}
