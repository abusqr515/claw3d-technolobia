import { NextResponse } from "next/server";

import { coordKeyConfigured, isCoordAuthorized } from "@/lib/server/coord-guard";
import { OfficeDbError, isOfficeDbConfigured, readCoordThread } from "@/lib/server/office-db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" } as const;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * أسئلة المحرك المعلّقة للمنسق + آخر الردود.
 *
 * `?wait=25` بيخلي الطلب معلّق لحد ٢٥ ثانية ويرجّع أول ما سؤال جديد يظهر،
 * فالمحادثة تبقى لحظية من غير سحب كل شوية. `?since=<ISO>` بيحدد آخر سؤال شافه
 * المنسق، فمش هيرجعله نفس السؤال مرتين.
 */
export async function GET(request: Request) {
  if (!isCoordAuthorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }
  if (!isOfficeDbConfigured()) {
    return NextResponse.json(
      { source: "none", count: 0, open: [], answered: [], key_configured: coordKeyConfigured() },
      { headers: NO_STORE },
    );
  }
  const params = new URL(request.url).searchParams;
  const waitSeconds = Math.min(Math.max(Number(params.get("wait") ?? "0") || 0, 0), 25);
  const since = (params.get("since") ?? "").trim();
  const deadline = Date.now() + waitSeconds * 1000;
  try {
    let thread = await readCoordThread(120);
    for (;;) {
      const fresh = thread.filter((item) => item.status === "open" && (!since || item.at > since));
      if (fresh.length > 0 || Date.now() >= deadline) {
        const open = thread.filter((item) => item.status === "open");
        const answered = thread.filter((item) => item.status === "answered").slice(0, 10);
        return NextResponse.json(
          {
            source: "database",
            count: open.length,
            fresh: fresh.length,
            open,
            answered,
            waited: waitSeconds > 0,
            key_configured: coordKeyConfigured(),
          },
          { headers: NO_STORE },
        );
      }
      await sleep(1200);
      thread = await readCoordThread(120);
    }
  } catch (error) {
    const detail = error instanceof OfficeDbError ? error.detail : "";
    console.warn(`[office-agent-inbox] read failed: ${detail}`);
    return NextResponse.json(
      { source: "error", count: 0, open: [], answered: [], error: "read_failed" },
      { status: 502, headers: NO_STORE },
    );
  }
}
