import { NextResponse } from "next/server";

import { isCoordAuthorized } from "@/lib/server/coord-guard";
import {
  OfficeDbError,
  decideApproval,
  isOfficeDbConfigured,
  logOfficeWrite,
  officeDbBaseUrl,
  officeDbKey,
} from "@/lib/server/office-db";
import { pushOfficeSnapshotSoon } from "@/lib/server/office-engine-sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" } as const;
const STATUSES = new Set(["Ready", "In_Progress", "Waiting_Approval", "Done", "Failed"]);

/**
 * تنفيذ أمر جاي من المحرك على قاعدة المكتب.
 *
 * المكتب هو اللي بيسحب الأوامر وينفذها بنفسه، فمفيش سر مشترك بين الاتنين.
 * كل أمر بيتنفذ على نفس منطق الراوتس الحقيقية، وبيتقرا تأكيد من القاعدة قبل
 * ما يترد، وبيتسجل في agent_logs.
 */
type ExecRecord = { id: string; kind: string; ok: boolean; summary: string; at: string };
const RECENT: ExecRecord[] = [];

const dbHeaders = (extra: Record<string, string> = {}) => ({
  apikey: officeDbKey(),
  Authorization: `Bearer ${officeDbKey()}`,
  "Accept-Profile": "office",
  "Content-Profile": "office",
  "Content-Type": "application/json",
  ...extra,
});

export async function GET(request: Request) {
  if (!isCoordAuthorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }
  return NextResponse.json({ recent: RECENT.slice(0, 5) }, { headers: NO_STORE });
}

const createTask = async (payload: Record<string, unknown>): Promise<string> => {
  const agentCode = String(payload.agent_code ?? "").replace(/\s+/g, "").toUpperCase();
  const title = String(payload.title ?? "").trim();
  if (!/^[A-Z]{1,3}[0-9]{1,3}$/.test(agentCode)) throw new OfficeDbError("bad_agent_code", 400);
  if (title.length < 2 || title.length > 400) throw new OfficeDbError("bad_title", 400);
  const res = await fetch(`${officeDbBaseUrl()}/rest/v1/office_tasks`, {
    method: "POST",
    headers: dbHeaders({ Prefer: "return=representation" }),
    body: JSON.stringify([
      { title, status: "Ready", agent_code: agentCode, priority: payload.priority ?? null, payload: { by: "engine" } },
    ]),
    cache: "no-store",
  });
  if (!res.ok) throw new OfficeDbError("insert_failed", res.status, (await res.text()).slice(0, 160));
  const rows = (await res.json()) as Array<{ id?: string; title?: string; status?: string }>;
  const row = rows[0];
  if (!row?.id) throw new OfficeDbError("insert_unconfirmed", 502);
  return `اتوزّعت مهمة على ${agentCode}: ${title} (حالة ${row.status})`;
};

const updateStatus = async (payload: Record<string, unknown>): Promise<string> => {
  const id = String(payload.id ?? "").trim();
  const status = String(payload.status ?? "").trim();
  if (!id) throw new OfficeDbError("id_required", 400);
  if (!STATUSES.has(status)) throw new OfficeDbError("bad_status", 400);
  const res = await fetch(`${officeDbBaseUrl()}/rest/v1/office_tasks?id=eq.${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: dbHeaders({ Prefer: "return=minimal" }),
    body: JSON.stringify({ status }),
    cache: "no-store",
  });
  if (!res.ok) throw new OfficeDbError("patch_failed", res.status, (await res.text()).slice(0, 160));
  const back = await fetch(
    `${officeDbBaseUrl()}/rest/v1/office_tasks?id=eq.${encodeURIComponent(id)}&select=status&limit=1`,
    { headers: dbHeaders(), cache: "no-store" },
  );
  const rows = back.ok ? ((await back.json()) as Array<{ status?: string }>) : [];
  if (rows[0]?.status !== status) throw new OfficeDbError("not_confirmed", 502);
  return `المهمة ${id} بقت ${status}`;
};

export async function POST(request: Request) {
  if (!isCoordAuthorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }
  if (!isOfficeDbConfigured()) {
    return NextResponse.json({ ok: false, error: "database_not_configured" }, { status: 503, headers: NO_STORE });
  }
  let body: unknown = null;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400, headers: NO_STORE });
  }
  const command = (body ?? {}) as Record<string, unknown>;
  const id = String(command.id ?? "").trim();
  const kind = String(command.kind ?? "").trim();
  const payload = (command.payload ?? {}) as Record<string, unknown>;
  const at = new Date().toISOString();
  try {
    let summary = "";
    if (kind === "create_task") summary = await createTask(payload);
    else if (kind === "task_status") summary = await updateStatus(payload);
    else if (kind === "decision") {
      const decision = payload.decision === "reject" ? "reject" : "approve";
      const result = await decideApproval({ id: String(payload.id ?? ""), decision });
      summary = decision === "approve" ? `اتوافق على الطلب ${result.id}` : `اترفض الطلب ${result.id}`;
    } else {
      throw new OfficeDbError("unknown_kind", 400);
    }
    await logOfficeWrite({
      agentCode: String(payload.agent_code ?? "COORD"),
      step: `engine_${kind}`,
      message: summary.slice(0, 180),
      meta: { command_id: id, kind },
    });
    RECENT.unshift({ id, kind, ok: true, summary, at });
    if (RECENT.length > 10) RECENT.length = 10;
    pushOfficeSnapshotSoon();
    return NextResponse.json({ ok: true, result: summary }, { headers: NO_STORE });
  } catch (error) {
    const code = error instanceof OfficeDbError ? error.message : "exec_failed";
    const status = error instanceof OfficeDbError && error.status ? error.status : 502;
    const summary = code === "unknown_kind" ? "أمر غير معروف" : "الأمر مااتنفذش";
    RECENT.unshift({ id, kind, ok: false, summary: `${summary} (${code})`, at });
    if (RECENT.length > 10) RECENT.length = 10;
    return NextResponse.json({ ok: false, error: code, result: summary }, { status, headers: NO_STORE });
  }
}
