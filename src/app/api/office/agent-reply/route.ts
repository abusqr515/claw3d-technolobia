import { NextResponse } from "next/server";

import { isCoordAuthorized } from "@/lib/server/coord-guard";
import { OfficeDbError, isOfficeDbConfigured, writeCoordAnswer } from "@/lib/server/office-db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/** يكتب رد المنسق على سؤال المحرك، والمحرك بيقراه بعدها من نفس القناة. */
export async function POST(request: Request) {
  if (!isCoordAuthorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }
  let body: unknown = null;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400, headers: NO_STORE });
  }
  const record = (body ?? {}) as Record<string, unknown>;
  const id = typeof record.id === "string" ? record.id.trim() : "";
  const answer = typeof record.answer === "string" ? record.answer.trim() : "";
  const answeredBy = typeof record.answered_by === "string" ? record.answered_by.trim().slice(0, 40) : "coordinator";
  if (!id) return NextResponse.json({ error: "id_required" }, { status: 400, headers: NO_STORE });
  if (answer.length < 2 || answer.length > 2000) {
    return NextResponse.json({ error: "answer_length" }, { status: 400, headers: NO_STORE });
  }
  if (!isOfficeDbConfigured()) {
    return NextResponse.json({ error: "database_not_configured" }, { status: 503, headers: NO_STORE });
  }
  try {
    const result = await writeCoordAnswer({ id, answer, answeredBy });
    return NextResponse.json({ ok: true, id: result.id, at: result.at }, { headers: NO_STORE });
  } catch (error) {
    const status = error instanceof OfficeDbError && error.status === 404 ? 404 : 502;
    const detail = error instanceof OfficeDbError ? error.detail : "";
    console.warn(`[office-agent-reply] write failed: ${detail}`);
    return NextResponse.json(
      { error: status === 404 ? "question_not_found" : "write_failed" },
      { status, headers: NO_STORE },
    );
  }
}
