import { NextResponse } from "next/server";

/**
 * The four business numbers, each with the definition and window it was measured
 * under. A number without those is a number the owner cannot judge, so the
 * definition travels in the same response and the panel refuses to draw a value
 * that has none.
 *
 * If the live read fails the last good payload is returned with stale=true and its
 * timestamp: an old number that says it is old beats a blank screen.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const METRICS = ["followers", "visits", "real_orders", "revenue_egp"] as const;
type Metric = (typeof METRICS)[number];

const REASONS: Record<Metric, string> = {
  followers: "مفيش قراءة مسجلة من واجهة المنصّة لسه",
  visits: "مفيش قراءة مسجلة من تحليلات السحابة لسه",
  real_orders: "مفيش قراءة مسجلة من قاعدة الطلبات لسه",
  revenue_egp: "مفيش قراءة مسجلة من سجل الإيراد لسه",
};

const dbUrl = () => String(process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
const dbKey = () => String(process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();

const headers = () => ({
  apikey: dbKey(),
  Authorization: `Bearer ${dbKey()}`,
  "Accept-Profile": "public",
  "Content-Type": "application/json",
});

type MeasureRow = {
  metric: string;
  subject_key: string | null;
  measured_number: number | string | null;
  measured_at: string | null;
  label_ar: string | null;
  definition_ar: string | null;
  window_ar: string | null;
  source_ar: string | null;
  unit_ar: string | null;
};

type Payload = {
  ok: boolean;
  stale: boolean;
  fetched_at: string;
  items: Array<{
    metric: string;
    label: string;
    definition: string;
    window: string;
    source: string;
    unit: string;
    value: number | null;
    measured_at: string | null;
    subject_key: string | null;
    reason: string | null;
  }>;
};

let lastGood: Payload | null = null;

const toNumber = (v: number | string | null): number | null => {
  if (v === null || v === undefined) return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
};

const build = (rows: MeasureRow[], defs: MeasureRow[], fetchedAt: string, stale: boolean): Payload => {
  const byMetric = new Map<string, MeasureRow>();
  for (const row of rows) {
    if (!METRICS.includes(row.metric as Metric)) continue;
    // a follower count is per channel, so keep the newest row per metric+subject
    const existing = byMetric.get(row.metric);
    if (!existing) byMetric.set(row.metric, row);
  }
  const defByMetric = new Map(defs.map((d) => [d.metric, d]));

  const items = METRICS.map((metric) => {
    const def = defByMetric.get(metric);
    const row = byMetric.get(metric);
    const value = row ? toNumber(row.measured_number) : null;
    const label = def?.label_ar ?? row?.label_ar ?? metric;
    const definition = def?.definition_ar ?? row?.definition_ar ?? "";
    const window = def?.window_ar ?? row?.window_ar ?? "";
    const source = def?.source_ar ?? row?.source_ar ?? "";
    const measured = value === null || !definition ? null : value;
    return {
      metric,
      label,
      definition,
      window,
      source,
      unit: def?.unit_ar ?? row?.unit_ar ?? "",
      value: measured,
      measured_at: row?.measured_at ?? null,
      subject_key: row?.subject_key ?? null,
      reason: measured === null ? REASONS[metric] : null,
    };
  });

  return { ok: true, stale, fetched_at: fetchedAt, items };
};

export async function GET() {
  const now = new Date().toISOString();
  if (!dbUrl() || !dbKey()) {
    if (lastGood) return NextResponse.json({ ...lastGood, stale: true });
    return NextResponse.json({ ok: false, error: "office database is not configured" }, { status: 500 });
  }

  const read = async (path: string) => {
    const res = await fetch(`${dbUrl()}/rest/v1/${path}`, { headers: headers(), cache: "no-store" });
    if (!res.ok) throw new Error(`${path} -> ${res.status}`);
    return (await res.json()) as MeasureRow[];
  };

  try {
    const [rows, defs] = await Promise.all([
      read("business_metrics_current?select=metric,subject_key,measured_number,measured_at,label_ar,definition_ar,window_ar,source_ar,unit_ar&order=measured_at.desc&limit=200"),
      read("metric_definitions?select=metric,label_ar,definition_ar,window_ar,source_ar"),
    ]);
    const payload = build(rows, defs, now, false);
    lastGood = payload;
    return NextResponse.json(payload);
  } catch (error) {
    if (lastGood) {
      return NextResponse.json({ ...lastGood, stale: true, error: String((error as Error).message) });
    }
    return NextResponse.json(
      { ok: false, error: String((error as Error).message), fetched_at: now },
      { status: 502 },
    );
  }
}
