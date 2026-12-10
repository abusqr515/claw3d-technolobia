import { NextResponse } from "next/server";

import { isCoordAuthorized } from "@/lib/server/coord-guard";
import { lastSync, pushOfficeSnapshot } from "@/lib/server/office-engine-sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" } as const;

export async function GET(request: Request) {
  if (!isCoordAuthorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }
  return NextResponse.json({ last: lastSync() }, { headers: NO_STORE });
}

export async function POST(request: Request) {
  if (!isCoordAuthorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }
  const result = await pushOfficeSnapshot();
  return NextResponse.json(result, { status: result.ok ? 200 : 502, headers: NO_STORE });
}
