import { NextResponse } from "next/server";
import { cookies } from "next/headers";

import { requireStudioAuth } from "@/lib/server/studio-guard";
import {
  OfficeDbError,
  decideApproval,
  isOfficeDbConfigured,
  readPendingApprovals,
  readDecidedApprovals,
} from "@/lib/server/office-db";
import { pushOfficeSnapshotSoon } from "@/lib/server/office-engine-sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/** The deciding identity comes from the login cookie, never from a body field. */
const resolveSessionOwner = async (): Promise<string> => {
  const jar = await cookies();
  const raw = jar.get("office_owner")?.value?.trim() ?? "";
  return raw ? decodeURIComponent(raw) : "";
};

export async function GET(request: Request) {
  const guard = requireStudioAuth(request);
  if (guard) return guard;
  if (!isOfficeDbConfigured()) {
    return NextResponse.json(
      { source: "none", count: 0, rows: [], warning: "office_database_not_configured" },
      { headers: NO_STORE },
    );
  }
  try {
    const rows = await readPendingApprovals();
    let decided: Awaited<ReturnType<typeof readDecidedApprovals>> = [];
    try {
      decided = await readDecidedApprovals();
    } catch (error) {
      const detail = error instanceof OfficeDbError ? error.detail : "";
      console.warn(`[office-needs-you] decided read failed: ${detail}`);
    }
    return NextResponse.json(
      { source: "database", count: rows.length, rows, decided },
      { headers: NO_STORE },
    );
  } catch (error) {
    const detail = error instanceof OfficeDbError ? error.detail : "";
    console.warn(`[office-needs-you] read failed: ${detail}`);
    return NextResponse.json(
      { source: "error", count: 0, rows: [], error: "read_failed" },
      { status: 502, headers: NO_STORE },
    );
  }
}

export async function POST(request: Request) {
  const guard = requireStudioAuth(request);
  if (guard) return guard;
  const owner = await resolveSessionOwner();
  if (!owner) {
    return NextResponse.json({ error: "owner_session_required" }, { status: 401, headers: NO_STORE });
  }
  let body: unknown = null;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400, headers: NO_STORE });
  }
  const record = (body ?? {}) as Record<string, unknown>;
  const unknown = Object.keys(record).filter((key) => key !== "id" && key !== "decision");
  if (unknown.length > 0) {
    return NextResponse.json({ error: "unknown_field", field: unknown[0] }, { status: 400, headers: NO_STORE });
  }
  const id = typeof record.id === "string" ? record.id.trim() : "";
  const decision = record.decision === "approve" || record.decision === "reject" ? record.decision : null;
  if (!id || !decision) {
    return NextResponse.json({ error: "id_and_decision_required" }, { status: 400, headers: NO_STORE });
  }
  try {
    const result = await decideApproval({ id, decision });
    console.info(`[office-needs-you] decided id=${result.id} status=${result.status} owner=${owner}`);
    return NextResponse.json({ ok: true, id: result.id, status: result.status }, { headers: NO_STORE });
  } catch (error) {
    const status = error instanceof OfficeDbError && error.status ? error.status : 502;
    const detail = error instanceof OfficeDbError ? error.detail : "";
    console.warn(`[office-needs-you] decide failed: status=${status} detail=${detail}`);
    const code = status === 409 ? "not_pending" : status === 400 ? "invalid_id" : "write_failed";
    return NextResponse.json({ error: code }, { status: status === 409 || status === 400 ? status : 502, headers: NO_STORE });
  }
}
