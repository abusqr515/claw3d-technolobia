import { NextResponse } from "next/server";
import { cookies } from "next/headers";

import { requireStudioAuth } from "@/lib/server/studio-guard";
import {
  OfficeDbError,
  isOfficeDbConfigured,
  logOfficeWrite,
  officeDbBaseUrl,
  officeDbKey,
} from "@/lib/server/office-db";
import { pushOfficeSnapshotSoon } from "@/lib/server/office-engine-sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" } as const;

const dbHeaders = (extra: Record<string, string> = {}) => ({
  apikey: officeDbKey(),
  Authorization: `Bearer ${officeDbKey()}`,
  "Accept-Profile": "office",
  "Content-Profile": "office",
  "Content-Type": "application/json",
  ...extra,
});

const ownerFromCookie = async (): Promise<string> => {
  const jar = await cookies();
  const raw = jar.get("office_owner")?.value?.trim() ?? "";
  return raw ? decodeURIComponent(raw) : "";
};

/**
 * تنضيف حالة وكيل من شاشة التحكم: عمود current_task بس.
 *
 * بيكتب الصف في agents_state وبيعيد قراءته، عشان الشاشة تعرض المخزّن فعلًا.
 * محمي بجلسة المالك.
 */
export async function POST(request: Request) {
  const guard = requireStudioAuth(request);
  if (guard) return guard;
  const owner = await ownerFromCookie();
  if (!owner) {
    return NextResponse.json({ error: "owner_session_required" }, { status: 401, headers: NO_STORE });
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
  const code = String(record.agent_code ?? "").trim().toUpperCase();
  if (!/^[A-Z][0-9]{1,2}$/.test(code)) {
    return NextResponse.json({ error: "invalid_agent_code" }, { status: 400, headers: NO_STORE });
  }
  const raw = record.current_task;
  const currentTask = raw === null || raw === undefined ? null : String(raw).trim() || null;

  try {
    const url = `${officeDbBaseUrl()}/rest/v1/agents_state?agent_code=eq.${encodeURIComponent(
      code,
    )}&select=agent_code,name_ar,current_task,status,updated_at`;
    const res = await fetch(url, {
      method: "PATCH",
      headers: dbHeaders({ Prefer: "return=representation" }),
      body: JSON.stringify({ current_task: currentTask, updated_at: new Date().toISOString() }),
      cache: "no-store",
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      console.warn(`[office-agent-state] write failed: ${res.status} ${detail.slice(0, 160)}`);
      return NextResponse.json({ error: "write_failed" }, { status: 502, headers: NO_STORE });
    }
    let rows = (await res.json()) as Array<Record<string, unknown>>;
    if (!Array.isArray(rows) || rows.length === 0) {
      // الصف مش موجود: ينشأ ببياناته العربية لو الطلب جايب الاسم والدور.
      const nameAr = String(record.name_ar ?? "").trim();
      const roleAr = String(record.role_ar ?? "").trim();
      if (!nameAr || !roleAr) {
        return NextResponse.json({ error: "agent_not_found" }, { status: 404, headers: NO_STORE });
      }
      const insertRes = await fetch(`${officeDbBaseUrl()}/rest/v1/agents_state`, {
        method: "POST",
        headers: dbHeaders({ Prefer: "return=representation" }),
        body: JSON.stringify([
          {
            agent_code: code,
            agent_key: code,
            name_ar: nameAr,
            role_ar: roleAr,
            status: String(record.status ?? "Idle").trim() || "Idle",
            current_task: currentTask,
            updated_at: new Date().toISOString(),
          },
        ]),
        cache: "no-store",
      });
      if (!insertRes.ok) {
        const detail = await insertRes.text().catch(() => "");
        console.warn(`[office-agent-state] insert failed: ${insertRes.status} ${detail.slice(0, 160)}`);
        return NextResponse.json(
          { error: "insert_failed", detail: detail.slice(0, 200) },
          { status: 502, headers: NO_STORE },
        );
      }
      rows = (await insertRes.json()) as Array<Record<string, unknown>>;
      if (!Array.isArray(rows) || rows.length === 0) {
        return NextResponse.json({ error: "insert_failed" }, { status: 502, headers: NO_STORE });
      }
    }
    await logOfficeWrite({
      agentCode: code,
      step: "agent_state_current_task",
      message: currentTask ? currentTask.slice(0, 160) : "current_task cleared",
      meta: { owner },
    });
    pushOfficeSnapshotSoon();
    return NextResponse.json({ ok: true, agent: rows[0] }, { headers: NO_STORE });
  } catch (error) {
    const detail = error instanceof OfficeDbError ? error.detail : "";
    console.warn(`[office-agent-state] ${detail}`);
    return NextResponse.json({ error: "write_failed" }, { status: 502, headers: NO_STORE });
  }
}
