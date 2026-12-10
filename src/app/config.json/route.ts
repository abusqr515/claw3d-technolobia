import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Cubicle reads /config.json on the same origin before it draws anything.
 * With no config it falls back to its built-in demo office, which is fake data
 * we never want on an owner screen, so this route always answers with a feed.
 */
export async function GET() {
  return NextResponse.json(
    {
      source: "feed",
      label: "مقر تكنولوبيا",
      version: "1.0.0",
      build: process.env.RENDER_GIT_COMMIT ?? "staging",
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
