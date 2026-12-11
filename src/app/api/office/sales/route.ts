import { NextResponse } from "next/server";

import { readSalesSummary } from "@/lib/server/sales-source";
import { requireStudioAuth } from "@/lib/server/studio-guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// بلوك المبيعات في شاشة المكتب. بيقرا نفس الملف الساكن اللي جامع اللقطة بيقراه،
// فالسؤال الواحد ليه إجابة واحدة. مفيش مفتاح ومفيش هيدر.
export async function GET(request: Request) {
  const __guard = requireStudioAuth(request);
  if (__guard) return __guard;

  const summary = await readSalesSummary();
  return NextResponse.json(summary, { headers: { "Cache-Control": "no-store" } });
}
