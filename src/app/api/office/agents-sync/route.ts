import { NextResponse } from "next/server";

import { isCoordAuthorized } from "@/lib/server/coord-guard";
import { syncAgentStates } from "@/lib/server/office-agents-sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * تزامن حالة الوكلاء مع الشغل الحقيقي في office_tasks.
 * تعديل حالة ومهمة بس، وبيقرا تاني بعد الكتابة ويتأكد.
 */
export async function POST(request: Request) {
  if (!isCoordAuthorized(request)) {
    return NextResponse.json(
      { error: "Studio access token required. Send the configured Studio access cookie and retry." },
      { status: 401 },
    );
  }
  try {
    const report = await syncAgentStates();
    return NextResponse.json(report, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to sync agent states.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
