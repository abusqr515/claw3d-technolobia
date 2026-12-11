import { NextResponse } from "next/server";

import { readOfficeBrief } from "@/lib/server/office-brief";
import { isCoordAuthorized } from "@/lib/server/coord-guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * البريف المقيس اللي الصوت بيرد منه.
 *
 * كل رقم مقروء من القاعدة في نفس اللحظة، ومعاه measured/reason. مفيش رقم
 * بيتحسب هنا من ذاكرة أو من نموذج — ولو الجدول مش موجود بيرجع سبب صريح.
 */
export async function GET(request: Request) {
  if (!isCoordAuthorized(request)) {
    return NextResponse.json(
      { error: "Studio access token required. Send the configured Studio access cookie and retry." },
      { status: 401 },
    );
  }
  const brief = await readOfficeBrief();
  return NextResponse.json(brief, { headers: { "Cache-Control": "no-store" } });
}
