import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";

import { requireStudioAuth } from "@/lib/server/studio-guard";
import { officeDbBaseUrl, officeDbKey } from "@/lib/server/office-db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" } as const;

const headers = (extra: Record<string, string> = {}) => ({
  apikey: officeDbKey(),
  Authorization: `Bearer ${officeDbKey()}`,
  "Accept-Profile": "office",
  "Content-Profile": "office",
  "Content-Type": "application/json",
  ...extra,
});

const sameSecret = (provided: string): boolean => {
  const expected = String(process.env.OFFICE_API_SECRET ?? "").trim();
  if (!expected || !provided) return false;
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
};

type Row = Record<string, unknown>;

/**
 * فحص داخلي لبوابة القاعدة: بيعمل ٣ دورات كاملة (إضافة · قراءة · تحديث · قراءة)
 * بنفس منطق البوابة، وبيتحقق من حارس السر من غير ما القيمة تخرج من السيرفر.
 * محمي بجلسة المالك.
 */
export async function GET(request: Request) {
  const guard = requireStudioAuth(request);
  if (guard) return guard;

  const base = officeDbBaseUrl();
  const key = officeDbKey();
  if (!base || !key) return NextResponse.json({ ok: false, error: "database_not_configured" }, { headers: NO_STORE });

  const secretConfigured = sameSecret("probe-value-that-cannot-match") === false && Boolean(String(process.env.OFFICE_API_SECRET ?? "").trim());
  const acceptsRealSecret = secretConfigured ? sameSecret(String(process.env.OFFICE_API_SECRET ?? "").trim()) : false;
  const rejectsWrongSecret = sameSecret("wrong-secret-value") === false;

  const rounds: Row[] = [];
  for (let round = 1; round <= 3; round += 1) {
    const title = `فحص جسر ${round}`;
    const insertRes = await fetch(`${base}/rest/v1/office_tasks`, {
      method: "POST",
      headers: headers({ Prefer: "return=representation" }),
      body: JSON.stringify({ title, status: "Ready", agent_code: "W01", payload: { test: true, round } }),
      cache: "no-store",
    });
    let inserted: Row | null = null;
    if (insertRes.ok) {
      const rows = (await insertRes.json()) as Row[];
      inserted = rows[0] ?? null;
    }
    const id = typeof inserted?.id === "string" ? (inserted.id as string) : "";

    let matchInsert = false;
    let matchUpdate = false;
    let updateStatus = 0;

    if (id) {
      const readRes = await fetch(`${base}/rest/v1/office_tasks?id=eq.${id}&select=title,status&limit=1`, {
        headers: headers(),
        cache: "no-store",
      });
      if (readRes.ok) {
        const rows = (await readRes.json()) as Row[];
        matchInsert = rows[0]?.title === title && rows[0]?.status === "Ready";
      }

      const updateRes = await fetch(`${base}/rest/v1/office_tasks?id=eq.${id}`, {
        method: "PATCH",
        headers: headers({ Prefer: "return=representation" }),
        body: JSON.stringify({ status: "Done" }),
        cache: "no-store",
      });
      updateStatus = updateRes.status;

      const backRes = await fetch(`${base}/rest/v1/office_tasks?id=eq.${id}&select=status&limit=1`, {
        headers: headers(),
        cache: "no-store",
      });
      if (backRes.ok) {
        const rows = (await backRes.json()) as Row[];
        matchUpdate = rows[0]?.status === "Done";
      }
    }

    rounds.push({
      round,
      insertStatus: insertRes.status,
      inserted: Boolean(id),
      MATCH_insert: matchInsert,
      updateStatus,
      MATCH_update: matchUpdate,
    });
  }

  return NextResponse.json(
    {
      secretConfigured,
      acceptsRealSecret,
      rejectsWrongSecret,
      rounds,
      allRoundsPassed: rounds.every((r) => r.MATCH_insert === true && r.MATCH_update === true),
    },
    { headers: NO_STORE },
  );
}
