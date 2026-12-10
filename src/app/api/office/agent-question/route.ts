import { NextResponse } from "next/server";

import { isCoordAuthorized } from "@/lib/server/coord-guard";
import { OfficeDbError, isOfficeDbConfigured, writeCoordQuestion } from "@/lib/server/office-db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/** يسجّل سؤال المحرك للمنسق. */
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
  const question = typeof record.question === "string" ? record.question.trim() : "";
  const session = typeof record.session === "string" ? record.session.trim().slice(0, 80) : "";
  const askedBy = typeof record.asked_by === "string" ? record.asked_by.trim().slice(0, 40) : "engine";
  if (question.length < 4 || question.length > 600) {
    return NextResponse.json({ error: "question_length" }, { status: 400, headers: NO_STORE });
  }
  if (!isOfficeDbConfigured()) {
    return NextResponse.json({ error: "database_not_configured" }, { status: 503, headers: NO_STORE });
  }
  try {
    const result = await writeCoordQuestion({ question, session, askedBy });
    return NextResponse.json({ ok: true, id: result.id, at: result.at }, { headers: NO_STORE });
  } catch (error) {
    const detail = error instanceof OfficeDbError ? error.detail : "";
    console.warn(`[office-agent-question] write failed: ${detail}`);
    return NextResponse.json({ error: "write_failed" }, { status: 502, headers: NO_STORE });
  }
}
