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

/** Live employee state and tasks. Missing tables report available:false, never fake rows. */
export async function GET(request: Request) {
  const guard = requireStudioAuth(request);
  if (guard) return guard;
  if (!isOfficeDbConfigured()) {
    return NextResponse.json({ available: false, agents: [], tasks: [], reason: "database_not_configured" }, { headers: NO_STORE });
  }
  try {
    const [agents, tasks] = await Promise.all([readAgentsState(), readOfficeTasks()]);
    return NextResponse.json({ available: true, agents, tasks }, { headers: NO_STORE });
  } catch (error) {
    const detail = error instanceof OfficeDbError ? error.detail : "";
    console.warn(`[office-state] read failed: ${detail}`);
    return NextResponse.json({ available: false, agents: [], tasks: [], reason: "read_failed" }, { headers: NO_STORE });
  }
}
