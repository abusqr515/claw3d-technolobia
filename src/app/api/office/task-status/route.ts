import { NextResponse } from "next/server";

import { isCoordAuthorized } from "@/lib/server/coord-guard";
import { OfficeDbError, isOfficeDbConfigured, logOfficeWrite, officeDbBaseUrl, officeDbKey } from "@/lib/server/office-db";
import { pushOfficeSnapshotSoon } from "@/lib/server/office-engine-sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" } as const;
const STATUSES = new Set(["Ready", "In_Progress", "Waiting_Approval", "Done", "Failed"]);

/** تحديث حالة مهمة، مع قراءة تأكيد من القاعدة قبل الرد. */
export async function POST(request: Request) {
  if (!isCoordAuthorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }
  if (!isOfficeDbConfigured()) {
    return NextResponse.json({ error: "database_not_configured" }, { status: 503, headers: NO_STORE });
  }
  let body: unknown = null;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400, headers: NO_STORE });
  }
  const record = (body ?? {}) as Record<string, unknown>;
  const id = typeof record.id === "string" ? record.id.trim() : "";
  const status = typeof record.status === "string" ? record.status.trim() : "";
  if (!id) return NextResponse.json({ error: "id_required" }, { status: 400, headers: NO_STORE });
  if (!STATUSES.has(status)) {
    return NextResponse.json({ error: "bad_status" }, { status: 400, headers: NO_STORE });
  }
  try {
    const patch = await fetch(`${officeDbBaseUrl()}/rest/v1/office_tasks?id=eq.${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: {
        apikey: officeDbKey(),
        Authorization: `Bearer ${officeDbKey()}`,
        "Accept-Profile": "office",
        "Content-Profile": "office",
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify({ status, updated_at: new Date().toISOString() }),
      cache: "no-store",
    });
    if (!patch.ok) {
      const detail = (await patch.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 160);
      console.warn(`[office-task-status] patch failed ${patch.status}: ${detail}`);
      return NextResponse.json({ error: "write_failed" }, { status: 502, headers: NO_STORE });
    }
    const back = await fetch(
      `${officeDbBaseUrl()}/rest/v1/office_tasks?id=eq.${encodeURIComponent(id)}&select=id,title,status&limit=1`,
      {
        headers: {
          apikey: officeDbKey(),
          Authorization: `Bearer ${officeDbKey()}`,
          "Accept-Profile": "office",
        },
        cache: "no-store",
      },
    );
    const rows = back.ok ? ((await back.json()) as Array<{ id: string; title?: string; status?: string }>) : [];
    const confirmed = rows[0];
    if (!confirmed || confirmed.status !== status) {
      return NextResponse.json({ error: "write_not_confirmed" }, { status: 502, headers: NO_STORE });
    }
    await logOfficeWrite({
      agentCode: String(record.agent_code ?? "COORD"),
      step: "task_status",
      message: "تحديث حالة مهمة",
      meta: { id, status },
    });
    pushOfficeSnapshotSoon();
    return NextResponse.json({ ok: true, task: confirmed }, { headers: NO_STORE });
  } catch (error) {
    const detail = error instanceof OfficeDbError ? error.detail : "";
    console.warn(`[office-task-status] failed: ${detail}`);
    return NextResponse.json({ error: "write_failed" }, { status: 502, headers: NO_STORE });
  }
}
