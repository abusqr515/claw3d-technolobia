import { NextResponse } from "next/server";
import { clearSession, readSession } from "@/lib/server/reviewer-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const reviewer = readSession(request);
  return NextResponse.json(
    reviewer ? { signedIn: true, name: reviewer.name, email: reviewer.email } : { signedIn: false },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function DELETE() {
  return NextResponse.json({ signedIn: false }, { headers: { "Cache-Control": "no-store", "Set-Cookie": clearSession() } });
}
