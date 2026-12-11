/**
 * تزامن حالة الوكلاء مع الشغل الحقيقي.
 *
 * `agents_state` كان بيقول Idle لكل وكيل، والواقع إن فيه وكلاء شغالين على مهام
 * In_Progress وواحد مستني موافقة. الحالة هنا **محسوبة من office_tasks**، مش
 * مكتوبة باليد: شغال لو له مهمة شغالة، مستني لو له طلب موافقة معلّق، وإلا خامل.
 *
 * مفيش حذف ومفيش صف جديد: تعديل الحالة والمهمة الحالية بس، وبعد الكتابة بنقرا
 * تاني ونتأكد إن اللي اتكتب هو اللي اتحفظ فعلًا.
 */

import { OfficeDbError, officeDbBaseUrl, officeDbKey, readOfficeTableRows, updateAgentState } from "./office-db";

export type AgentSyncRow = {
  code: string;
  name: string;
  before: { status: string; current_task: string | null };
  after: { status: string; current_task: string | null };
  changed: boolean;
  written: boolean;
  verified: boolean;
  reason: string | null;
};

export type AgentSyncReport = {
  at: string;
  agents: number;
  changed: number;
  written: number;
  verified: number;
  failures: number;
  working: number;
  waiting: number;
  idle: number;
  rows: AgentSyncRow[];
  tables?: string[];
};

const asText = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

const OPEN_TASK = new Set(["In_Progress"]);
const WAITING_TASK = new Set(["Waiting_Approval"]);

// قائمة الجداول المقروءة من نفس القاعدة — عشان أي واجهة تعرف تقرا إيه.
// PostgREST بيطلّعها في وصف الـOpenAPI بتاع السكيما، من غير أي كتابة.
const listOfficeTables = async (): Promise<string[]> => {
  try {
    const res = await fetch(`${officeDbBaseUrl()}/rest/v1/`, {
      headers: {
        apikey: officeDbKey(),
        Authorization: `Bearer ${officeDbKey()}`,
        "Accept-Profile": "office",
      },
      cache: "no-store",
    });
    if (!res.ok) return [];
    const spec = (await res.json()) as { paths?: Record<string, unknown> };
    return Object.keys(spec.paths ?? {})
      .map((path) => path.replace(/^\//, ""))
      .filter((name) => name.length > 0 && !name.startsWith("rpc/"))
      .sort();
  } catch {
    return [];
  }
};

export const syncAgentStates = async (): Promise<AgentSyncReport> => {
  const agents = await readOfficeTableRows("agents_state", 300);
  const tasks = await readOfficeTableRows("office_tasks", 1000);

  // لكل وكيل: مهامه الشغالة وطلبات الموافقة المعلّقة.
  const byAgent = new Map<string, { titles: string[]; waiting: number }>();
  for (const task of tasks) {
    const code = asText(task.agent_code);
    if (!code) continue;
    const status = asText(task.status);
    const bucket = byAgent.get(code) ?? { titles: [], waiting: 0 };
    if (OPEN_TASK.has(status)) bucket.titles.push(asText(task.title) || "(بدون عنوان)");
    if (WAITING_TASK.has(status)) bucket.waiting += 1;
    byAgent.set(code, bucket);
  }

  const report: AgentSyncReport = {
    at: new Date().toISOString(),
    agents: agents.length,
    changed: 0,
    written: 0,
    verified: 0,
    failures: 0,
    working: 0,
    waiting: 0,
    idle: 0,
    rows: [],
  };

  for (const agent of agents) {
    const code = asText(agent.agent_code) || asText(agent.agent_key);
    if (!code) continue;
    const name = asText(agent.name_ar) || asText(agent.name);
    const before = {
      status: asText(agent.status) || "unknown",
      current_task: asText(agent.current_task) || null,
    };
    const bucket = byAgent.get(code);
    const workingTitles = bucket?.titles ?? [];
    const waitingCount = bucket?.waiting ?? 0;
    const nextStatus = workingTitles.length > 0 ? "Working" : waitingCount > 0 ? "Waiting" : "Idle";
    const nextTask = workingTitles.length > 0 ? workingTitles[0] : null;
    const after = { status: nextStatus, current_task: nextTask };
    const changed = before.status !== after.status || (before.current_task ?? null) !== (after.current_task ?? null);

    if (after.status === "Working") report.working += 1;
    else if (after.status === "Waiting") report.waiting += 1;
    else report.idle += 1;

    const row: AgentSyncRow = {
      code,
      name,
      before,
      after,
      changed,
      written: false,
      verified: false,
      reason: null,
    };

    if (changed) {
      report.changed += 1;
      try {
        row.written = await updateAgentState({ code, status: after.status, currentTask: after.current_task });
        if (row.written) report.written += 1;
      } catch (error) {
        row.reason = error instanceof OfficeDbError ? `${error.status}:${error.detail.slice(0, 600)}` : "write_failed";
        report.failures += 1;
      }
    }

    report.rows.push(row);
  }

  // تأكيد بالقراءة: نفس الصفوف اللي اتكتبت، تتقرا تاني من القاعدة.
  if (report.written > 0) {
    const after = await readOfficeTableRows("agents_state", 300);
    const now = new Map(
      after.map((row) => [
        asText(row.agent_code) || asText(row.agent_key),
        { status: asText(row.status), current_task: asText(row.current_task) || null },
      ]),
    );
    for (const row of report.rows) {
      if (!row.written) continue;
      const stored = now.get(row.code);
      row.verified = Boolean(stored) && stored!.status === row.after.status && stored!.current_task === row.after.current_task;
      if (row.verified) report.verified += 1;
    }
  }

  report.tables = await listOfficeTables();
  return report;
};
