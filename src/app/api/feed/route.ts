import { NextResponse } from "next/server";

import {
  OfficeDbError,
  isOfficeDbConfigured,
  readAgentsState,
  readOfficeTasks,
  readPendingApprovals,
} from "@/lib/server/office-db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * Cubicle feed. Cubicle polls this every 4 seconds and draws one character per
 * agent; the fields are the ones its feed parser reads (docs/FEED.md upstream).
 *
 * Every value comes from the office database. Nothing is invented: an agent with
 * no row is not drawn, and a task with payload.test === true is dropped, so a
 * demo row can never reach the scene. Latin text is stripped because the office
 * screen is Arabic only; a field that ends up empty falls back to an Arabic word.
 */

const LATIN = /[A-Za-z][A-Za-z0-9_.\-]*/g;

const arabicText = (value: unknown, fallback = ""): string => {
  const text = String(value ?? "")
    .replace(LATIN, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text || fallback;
};

const pick = (row: Record<string, unknown>, keys: string[]): unknown => {
  for (const key of keys) {
    const value = row[key];
    if (value !== undefined && value !== null && String(value).trim() !== "") return value;
  }
  return undefined;
};

const codeOf = (row: Record<string, unknown>): string =>
  String(pick(row, ["agent_code", "agent_key", "agentCode", "code"]) ?? "")
    .replace(/\s+/g, "")
    .toUpperCase();

type Scene = { status: "running" | "waiting" | "error" | "idle"; title: string };

const RANK: Record<Scene["status"], number> = { waiting: 3, error: 2, running: 1, idle: 0 };

const sceneOfTask = (status: string): Scene["status"] => {
  const value = status.toLowerCase();
  if (value.includes("waiting") || value.includes("approval") || value.includes("pending")) return "waiting";
  if (value.includes("progress") || value.includes("running") || value.includes("active")) return "running";
  if (value.includes("fail") || value.includes("error")) return "error";
  return "idle";
};

export async function GET() {
  if (!isOfficeDbConfigured()) {
    return NextResponse.json({ company: "مقر تكنولوبيا", agents: [] }, { headers: NO_STORE });
  }
  try {
    const [agentRows, taskRows, approvals] = await Promise.all([
      readAgentsState(200),
      readOfficeTasks(300),
      readPendingApprovals(50).catch(() => []),
    ]);

    const scenes = new Map<string, Scene>();
    for (const raw of taskRows as Record<string, unknown>[]) {
      const payload = raw.payload;
      if (payload && typeof payload === "object" && (payload as Record<string, unknown>).test === true) continue;
      const code = codeOf(raw);
      if (!code) continue;
      const status = sceneOfTask(String(pick(raw, ["status", "state"]) ?? ""));
      const title = arabicText(pick(raw, ["title", "task", "summary"]), "");
      const previous = scenes.get(code);
      if (!previous || RANK[status] > RANK[previous.status]) scenes.set(code, { status, title });
    }
    for (const approval of approvals) {
      const code = String(approval.agent_code ?? "").replace(/\s+/g, "").toUpperCase();
      if (!code) continue;
      scenes.set(code, { status: "waiting", title: arabicText(approval.summary, "طلب موافقة") });
    }

    const seen = new Set<string>();
    const agents: Array<Record<string, unknown>> = [];
    for (const raw of agentRows as Record<string, unknown>[]) {
      const code = codeOf(raw);
      const name = arabicText(pick(raw, ["name_ar", "name", "agent_name"]), "");
      if (!code || !name || seen.has(code)) continue;
      seen.add(code);
      const scene = scenes.get(code);
      const own = String(pick(raw, ["status", "state", "agent_state"]) ?? "");
      const status = scene?.status ?? (own ? sceneOfTask(own) : "idle");
      const task = scene?.title || arabicText(pick(raw, ["current_task", "task"]), "");
      agents.push({
        id: code,
        name,
        role: arabicText(pick(raw, ["role_ar", "role", "title"]), "عضو الفريق"),
        status,
        ...(task ? { task } : {}),
        since: String(pick(raw, ["created_at", "updated_at"]) ?? ""),
      });
    }

    return NextResponse.json({ company: "مقر تكنولوبيا", agents }, { headers: NO_STORE });
  } catch (error) {
    const detail = error instanceof OfficeDbError ? error.detail : "";
    console.warn(`[office-feed] read failed: ${detail}`);
    return NextResponse.json(
      { company: "مقر تكنولوبيا", agents: [], warning: "read_failed" },
      { headers: NO_STORE },
    );
  }
}
