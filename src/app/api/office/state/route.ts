import { NextResponse } from "next/server";

import { requireStudioAuth } from "@/lib/server/studio-guard";
import {
  OfficeDbError,
  isOfficeDbConfigured,
  readAgentsState,
  readOfficeTasks,
} from "@/lib/server/office-db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" } as const;


/** المهام المفتوحة بس؛ المقفولة مش «آخر مهمة» على اللافتة. */
const OPEN_TASK_STATUSES = new Set(["ready", "in_progress", "waiting_approval"]);

const rowString = (row: Record<string, unknown>, key: string): string => {
  const value = row[key];
  return typeof value === "string" ? value.trim() : "";
};

/**
 * آخر مهمة مفتوحة لكل وكيل، مربوطة بـagent_code من office_tasks.
 * الأحدث بـupdated_at (وبعده created_at) هو اللي يظهر. لو مفيش مهمة مفتوحة،
 * last_task بترجع null والنص على اللافتة يقول «من غير مهمة» — مفيش رقم مخترع.
 */
const withLastTask = (
  agents: Record<string, unknown>[],
  tasks: Record<string, unknown>[],
): Record<string, unknown>[] => {
  const newest = new Map<string, { title: string; status: string; at: string }>();
  for (const task of tasks) {
    const code = rowString(task, "agent_code");
    const status = rowString(task, "status").toLowerCase();
    if (!code || !OPEN_TASK_STATUSES.has(status)) continue;
    const at = rowString(task, "updated_at") || rowString(task, "created_at");
    const current = newest.get(code);
    if (current && current.at >= at) continue;
    newest.set(code, { title: rowString(task, "title"), status: rowString(task, "status"), at });
  }
  return agents.map((agent) => {
    const code = rowString(agent, "agent_code") || rowString(agent, "agent_key");
    const hit = code ? newest.get(code) : undefined;
    return {
      ...agent,
      last_task: hit ? hit.title : null,
      last_task_status: hit ? hit.status : null,
      last_task_at: hit ? hit.at : null,
    };
  });
};

/** Live employee state and tasks. Missing tables report available:false, never fake rows. */
export async function GET(request: Request) {
  const guard = requireStudioAuth(request);
  if (guard) return guard;
  if (!isOfficeDbConfigured()) {
    return NextResponse.json({ available: false, agents: [], tasks: [], reason: "database_not_configured" }, { headers: NO_STORE });
  }
  try {
    const [agents, tasks] = await Promise.all([readAgentsState(), readOfficeTasks()]);
    return NextResponse.json({ available: true, agents: withLastTask(agents, tasks), tasks }, { headers: NO_STORE });
  } catch (error) {
    const detail = error instanceof OfficeDbError ? error.detail : "";
    console.warn(`[office-state] read failed: ${detail}`);
    return NextResponse.json({ available: false, agents: [], tasks: [], reason: "read_failed" }, { headers: NO_STORE });
  }
}
