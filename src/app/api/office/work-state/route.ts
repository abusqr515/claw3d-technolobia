import { NextResponse } from "next/server";
import { requireStudioAuth } from "@/lib/server/studio-guard";
import { projectOfficeWork } from "@/lib/server/office-work-state";
import { isReadConfigured, readWorkSnapshot } from "@/lib/server/office-work-db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };
const unavailable = () => NextResponse.json({available:false}, {status:503,headers});
export async function GET(request: Request) {
  // Explicit configuration required: the legacy guard permits absent tokens in local development.
  if (!process.env.STUDIO_ACCESS_TOKEN?.trim()) return unavailable();
  try {
    const guard=requireStudioAuth(request);
    if (guard) return guard;
  } catch {
    return NextResponse.json({error:"unauthorized"},{status:401,headers});
  }
  // Isolated PostgreSQL source: one scoped reader, one restricted view.
  if (isReadConfigured()) {
    try {
      const snapshot = await readWorkSnapshot();
      if (!snapshot) return unavailable();
      return NextResponse.json(projectOfficeWork(snapshot),{headers});
    } catch (error) { console.error('[office-work-state]', String((error as Error)?.message ?? error).slice(0,200)); return unavailable(); }
  }
  // No fallback to the two legacy reads. Local fixture source only, and only in development.
  if (process.env.NODE_ENV === "production") return unavailable();
  const source=process.env.OFFICE_WORK_READ_URL?.trim();
  if (!source) return unavailable();
  try {
    const url=new URL(source);
    const local=url.protocol==='http:' && ['127.0.0.1','[::1]'].includes(url.hostname);
    if ((!local && url.protocol!=='https:') || url.username || url.password || url.hash) return unavailable();
    const key=process.env.OFFICE_WORK_READ_TOKEN?.trim();
    if (!local&&!key) return unavailable();
    const result=await fetch(url,{cache:"no-store",redirect:"error",signal:AbortSignal.timeout(4000),headers:key?{Authorization:`Bearer ${key}`}:{}});
    if (!result.ok) return unavailable();
    return NextResponse.json(projectOfficeWork(await result.json()),{headers});
  } catch { return unavailable(); }
}
