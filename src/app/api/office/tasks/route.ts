import { NextResponse } from "next/server";
import { cookies } from "next/headers";

import { requireStudioAuth } from "@/lib/server/studio-guard";
import { OfficeDbError, isOfficeDbConfigured, logOfficeWrite, officeDbBaseUrl, officeDbKey } from "@/lib/server/office-db";
import { pushOfficeSnapshotSoon } from "@/lib/server/office-engine-sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/** The owner identity comes from the login cookie, never from the request body. */
const ownerFromCookie = async (): Promise<string> => {
  const jar = await cookies();
  const raw = jar.get("office_owner")?.value?.trim() ?? "";
  return raw ? decodeURIComponent(raw) : "";
};

const dbHeaders = (extra: Record<string, string> = {}) => ({
  apikey: officeDbKey(),
  Authorization: `Bearer ${officeDbKey()}`,
  "Accept-Profile": "office",
  "Content-Profile": "office",
  "Content-Type": "application/json",
  ...extra,
});

/**
 * توزيع مهمة على وكيل من شاشة التحكم.
 *
 * بيكتب صف حقيقي في office_tasks بحالة Ready، وبيقفل على الوكيل بكوده، وبيعيد
 * قراءة الصف بعد الكتابة عشان الشاشة تعرض اللي اتخزن فعلًا مش اللي افترضناه.
 * محمي بجلسة المالك: من غير الكوكي مفيش كتابة.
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
  const agentCode = String(record.agent_code ?? "").replace(/\s+/g, "").toUpperCase();
  const title = String(record.title ?? "").trim();
  if (!agentCode || !/^[A-Z]{1,3}[0-9]{1,3}$/.test(agentCode)) {
    return NextResponse.json({ error: "agent_code_required" }, { status: 400, headers: NO_STORE });
  }
  if (title.length < 2 || title.length > 400) {
    return NextResponse.json({ error: "title_required" }, { status: 400, headers: NO_STORE });
  }

  try {
    const res = await fetch(`${officeDbBaseUrl()}/rest/v1/office_tasks`, {
      method: "POST",
      headers: dbHeaders({ Prefer: "return=representation" }),
      body: JSON.stringify({
        title,
        status: "Ready",
        agent_code: agentCode,
        payload: { source: "office_control", assigned_by: owner, assigned_at: new Date().toISOString() },
      }),
      cache: "no-store",
    });
    if (!res.ok) {
      const detail = (await res.text()).replace(/\s+/g, " ").slice(0, 200);
      console.warn(`[office-tasks] insert failed ${res.status}: ${detail}`);
      return NextResponse.json({ error: "write_failed" }, { status: 502, headers: NO_STORE });
    }
    const rows = (await res.json()) as Array<Record<string, unknown>>;
    const created = rows[0] ?? null;
    const id = typeof created?.id === "string" ? created.id : "";

    let confirmed: { title?: string; status?: string; agent_code?: string } | null = null;
    if (id) {
      const back = await fetch(
        `${officeDbBaseUrl()}/rest/v1/office_tasks?id=eq.${encodeURIComponent(id)}&select=title,status,agent_code&limit=1`,
        { headers: dbHeaders(), cache: "no-store" },
      );
      if (back.ok) {
        const found = (await back.json()) as Array<{ title?: string; status?: string; agent_code?: string }>;
        confirmed = found[0] ?? null;
      }
    }
    if (!confirmed) {
      return NextResponse.json({ error: "write_not_confirmed" }, { status: 502, headers: NO_STORE });
    }

    await logOfficeWrite({
      agentCode,
      step: "task_assigned",
      message: "مهمة جديدة من شاشة التحكم",
      meta: { id, title, by: owner },
    });

    pushOfficeSnapshotSoon();
    return NextResponse.json(
      { ok: true, id, task: confirmed, assigned_by: owner },
      { headers: NO_STORE },
    );
  } catch (error) {
    const detail = error instanceof OfficeDbError ? error.detail : "";
    console.warn(`[office-tasks] failed: ${detail}`);
    return NextResponse.json({ error: "write_failed" }, { status: 502, headers: NO_STORE });
  }
}
