import { NextResponse } from "next/server";
import { cookies } from "next/headers";

import { requireStudioAuth } from "@/lib/server/studio-guard";
import {
  OfficeDbError,
  insertOwnerCommand,
  isOfficeDbConfigured,
  readOwnerThread,
} from "@/lib/server/office-db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" } as const;

const resolveSessionOwner = async (): Promise<string> => {
  const jar = await cookies();
  const raw = jar.get("office_owner")?.value?.trim() ?? "";
  return raw ? decodeURIComponent(raw) : "";
};

export async function GET(request: Request) {
  const guard = requireStudioAuth(request);
  if (guard) return guard;
  if (!isOfficeDbConfigured()) {
    return NextResponse.json({ source: "none", messages: [] }, { headers: NO_STORE });
  }
  try {
    const rows = await readOwnerThread();
    return NextResponse.json({ source: "database", count: rows.length, messages: rows }, { headers: NO_STORE });
  } catch (error) {
    const detail = error instanceof OfficeDbError ? error.detail : "";
    console.warn(`[office-chat] read failed: ${detail}`);
    return NextResponse.json({ source: "error", messages: [], error: "read_failed" }, { status: 502, headers: NO_STORE });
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
  const unknown = Object.keys(record).filter((key) => key !== "to" && key !== "text");
  if (unknown.length > 0) {
    return NextResponse.json({ error: "unknown_field", field: unknown[0] }, { status: 400, headers: NO_STORE });
  }
  const to = typeof record.to === "string" && record.to.trim() ? record.to : "W01";
  const text = typeof record.text === "string" ? record.text : "";
  if (!text.trim()) {
    return NextResponse.json({ error: "text_required" }, { status: 400, headers: NO_STORE });
  }
  try {
    const row = await insertOwnerCommand({ toAgent: to, text });
    console.info(`[office-chat] owner_command stored id=${row.id} to=${row.to_agent} owner=${owner}`);
    return NextResponse.json({ ok: true, stored: true, id: row.id, to: row.to_agent }, { headers: NO_STORE });
  } catch (error) {
    const status = error instanceof OfficeDbError && error.status ? error.status : 502;
    const detail = error instanceof OfficeDbError ? error.detail : "";
    console.warn(`[office-chat] write failed: status=${status} detail=${detail}`);
    const code = status === 400 ? "invalid_input" : "write_failed";
    return NextResponse.json({ error: code }, { status: status === 400 ? 400 : 502, headers: NO_STORE });
  }
}
