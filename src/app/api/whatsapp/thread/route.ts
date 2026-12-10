import { NextResponse } from "next/server";

import { requireStudioAuth } from "@/lib/server/studio-guard";
import { OfficeDbError, isOfficeDbConfigured } from "@/lib/server/office-db";
import {
  appendWaMessage,
  arabicOnly,
  clearWaThread,
  handoffToOfficeBus,
  readWaBrains,
  readWaThread,
  type WaBrain,
} from "@/lib/server/wa-store";
import { askAdvisor, waBrainStatus } from "@/lib/server/wa-brains";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" } as const;

const cloudApiConfigured = () => Boolean(String(process.env.WA_CLOUD_API_TOKEN ?? "").trim());

const resolveBrain = (brains: WaBrain[], id: string): WaBrain =>
  brains.find((brain) => brain.id === id || brain.code === id) ?? brains[0];

export async function GET(request: Request) {
  const guard = requireStudioAuth(request);
  if (guard) return guard;
  const brains = await readWaBrains();
  const status = await waBrainStatus();
  let messages: Awaited<ReturnType<typeof readWaThread>> = [];
  let dbError: string | null = null;
  try {
    messages = await readWaThread();
  } catch (error) {
    dbError = error instanceof OfficeDbError ? error.message : "read_failed";
  }
  return NextResponse.json(
    {
      brains,
      messages,
      db: isOfficeDbConfigured() ? (dbError ? "error" : "connected") : "unconfigured",
      dbError,
      advisor: status,
      cloudApi: cloudApiConfigured() ? "connected" : "unconfigured",
    },
    { headers: NO_STORE },
  );
}

export async function POST(request: Request) {
  const guard = requireStudioAuth(request);
  if (guard) return guard;
  if (!isOfficeDbConfigured()) {
    return NextResponse.json({ error: "office_db_unconfigured" }, { status: 503, headers: NO_STORE });
  }
  let body: unknown = null;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400, headers: NO_STORE });
  }
  const record = (body ?? {}) as Record<string, unknown>;
  if (record.action === "clear") {
    try {
      const at = await clearWaThread();
      return NextResponse.json({ ok: true, clearedAt: at }, { headers: NO_STORE });
    } catch (error) {
      const code = error instanceof OfficeDbError ? error.detail || error.message : "clear_failed";
      return NextResponse.json({ error: code }, { status: 502, headers: NO_STORE });
    }
  }
  const text = typeof record.text === "string" ? record.text.trim() : "";
  const brainId = typeof record.brain === "string" ? record.brain : "";
  if (!text) return NextResponse.json({ error: "text_required" }, { status: 400, headers: NO_STORE });

  const brains = await readWaBrains();
  const brain = resolveBrain(brains, brainId);

  try {
    const stored = await appendWaMessage({
      direction: "out",
      text,
      brain: brain.id,
      brainName: brain.name,
      fromAgent: "OWNER",
      toAgent: brain.code,
      source: "office_wa_window",
      clientId: `c${Date.now()}`,
      replyTo: null,
    });

    if (brain.kind === "office") {
      const bus = await handoffToOfficeBus({ code: brain.code, text });
      return NextResponse.json({ ok: true, stored, reply: null, bus, pending: true }, { headers: NO_STORE });
    }

    const answer = await askAdvisor({ text });
    if (!answer.ok) {
      return NextResponse.json(
        { ok: true, stored, reply: null, replyError: answer.reason, transport: answer.via },
        { headers: NO_STORE },
      );
    }
    const reply = await appendWaMessage({
      direction: "in",
      text: arabicOnly(answer.text),
      brain: brain.id,
      brainName: brain.name,
      fromAgent: brain.code,
      toAgent: "OWNER",
      source: "cloudflare_worker",
      clientId: null,
      replyTo: stored.clientId,
    });
    return NextResponse.json({ ok: true, stored, reply, transport: answer.via }, { headers: NO_STORE });
  } catch (error) {
    const status = error instanceof OfficeDbError && error.status === 400 ? 400 : 502;
    const code = error instanceof OfficeDbError ? error.detail || error.message : "write_failed";
    return NextResponse.json({ error: code }, { status, headers: NO_STORE });
  }
}
