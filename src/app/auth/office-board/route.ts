import { NextResponse } from "next/server";

/**
 * The office board. Every number here is computed from the rows that events write
 * as they happen, at read time. Nothing is stored by hand and nothing is a
 * measurement someone typed in:
 *
 *   visits       -> hit_ev rows for today            (D1 technolobia-id)
 *   real_orders  -> orders rows, narrow filter       (D1 technolobia-orders)
 *   revenue_egp  -> revenue_ledger, non-test sum     (D1 technolobia-orders)
 *   followers    -> the platform's own API, live     (Facebook Graph)
 *   seats/tasks  -> office tables                    (Supabase)
 *
 * A source that cannot be read returns "غير مقاس" with its reason. It never
 * returns a number someone could have written by hand.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" } as const;

const sbUrl = () => String(process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
const sbKey = () => String(process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
const cfToken = () => String(process.env.CLOUDFLARE_API_TOKEN ?? "").trim();
const cfAccount = () => String(process.env.CLOUDFLARE_ACCOUNT_ID ?? "").trim();
const fbToken = () => String(process.env.FACEBOOK_PAGE_TOKEN ?? "").trim();

const D1 = {
  ids: "3afa4368-e6d2-4c7b-aa97-c2f57a0792ba",
  orders: "5e4722bd-17a9-49ed-be14-187ff026b29c",
};
const FB_PAGE = "1450600308136282";

const sbRead = async (schema: string, path: string) => {
  const res = await fetch(`${sbUrl()}/rest/v1/${path}`, {
    headers: { apikey: sbKey(), Authorization: `Bearer ${sbKey()}`, "Accept-Profile": schema },
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`supabase ${schema}.${path.split("?")[0]} -> ${res.status}`);
  return (await res.json()) as Record<string, unknown>[];
};

const d1 = async (databaseId: string, sql: string): Promise<Record<string, unknown>> => {
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${cfAccount()}/d1/database/${databaseId}/query`, {
    method: "POST",
    headers: { Authorization: `Bearer ${cfToken()}`, "content-type": "application/json" },
    body: JSON.stringify({ sql }),
    cache: "no-store",
  });
  const body = (await res.json()) as { success?: boolean; errors?: unknown; result?: Array<{ results?: Record<string, unknown>[] }> };
  if (!res.ok || !body.success) throw new Error(`d1 ${databaseId.slice(0, 8)} -> ${JSON.stringify(body.errors).slice(0, 120)}`);
  return body.result?.[0]?.results?.[0] ?? {};
};

type Metric = {
  metric: string;
  label: string;
  value: number | null;
  unit: string;
  definition: string;
  window: string;
  source: string;
  reason: string | null;
};

let lastGood: Record<string, unknown> | null = null;

export async function GET() {
  const generatedAt = new Date().toISOString();
  const metrics: Metric[] = [];
  const errors: Record<string, string> = {};

  // visits: rows written by the page itself, today only
  try {
    const row = await d1(D1.ids, "select count(*) as n, max(ts) as last from hit_ev where day = date('now')");
    metrics.push({
      metric: "visits",
      label: "زيارات",
      value: Number(row.n ?? 0),
      unit: "زيارة",
      definition: "صفوف hit_ev اللي الصفحة نفسها كتبتها مع كل زيارة، مش تقدير",
      window: "اليوم من منتصف الليل",
      source: "hit_ev",
      reason: null,
    });
  } catch (error) {
    errors.visits = String((error as Error).message);
    metrics.push({ metric: "visits", label: "زيارات", value: null, unit: "زيارة", definition: "صفوف hit_ev اللي الصفحة نفسها كتبتها مع كل زيارة", window: "اليوم من منتصف الليل", source: "hit_ev", reason: "تعذّرت قراءة جدول الزيارات" });
  }

  // real orders + revenue: the event rows themselves
  try {
    const row = await d1(
      D1.orders,
      "select count(*) as n from orders where is_test=0 and spam=0 and suspected_test=0 and needs_review=0",
    );
    metrics.push({ metric: "real_orders", label: "طلبات حقيقية", value: Number(row.n ?? 0), unit: "طلب", definition: "صفوف الطلبات اللي مش تجريبية ومش سبام ومش مشتبهة ومش محتاجة مراجعة", window: "من أول صف لحد وقت القراءة", source: "orders", reason: null });
  } catch (error) {
    errors.real_orders = String((error as Error).message);
    metrics.push({ metric: "real_orders", label: "طلبات حقيقية", value: null, unit: "طلب", definition: "صفوف الطلبات اللي مش تجريبية ومش سبام ومش مشتبهة ومش محتاجة مراجعة", window: "من أول صف لحد وقت القراءة", source: "orders", reason: "تعذّرت قراءة جدول الطلبات" });
  }

  try {
    const row = await d1(D1.orders, "select coalesce(sum(amount_egp),0) as n from revenue_ledger where is_test=0");
    metrics.push({ metric: "revenue_egp", label: "إيراد مستلم", value: Number(row.n ?? 0), unit: "جنيه", definition: "مجموع المبالغ المؤكدة غير التجريبية في سجل الإيراد", window: "من أول صف لحد وقت القراءة", source: "revenue_ledger", reason: null });
  } catch (error) {
    errors.revenue_egp = String((error as Error).message);
    metrics.push({ metric: "revenue_egp", label: "إيراد مستلم", value: null, unit: "جنيه", definition: "مجموع المبالغ المؤكدة غير التجريبية في سجل الإيراد", window: "من أول صف لحد وقت القراءة", source: "revenue_ledger", reason: "تعذّرت قراءة سجل الإيراد" });
  }

  // followers: the platform answers, or the metric stays unmeasured
  try {
    if (!fbToken()) throw new Error("no facebook token configured");
    const res = await fetch(`https://graph.facebook.com/v21.0/${FB_PAGE}?fields=followers_count&access_token=${encodeURIComponent(fbToken())}`, { cache: "no-store" });
    const body = (await res.json()) as { followers_count?: number; error?: { message?: string } };
    if (body.error || typeof body.followers_count !== "number") throw new Error(body.error?.message ?? "no count returned");
    metrics.push({ metric: "followers", label: "متابعين", value: body.followers_count, unit: "متابع", definition: "عدد المتابعين كما تعرضه المنصّة نفسها", window: "لقطة وقت القراءة", source: "facebook", reason: null });
  } catch (error) {
    errors.followers = String((error as Error).message);
    metrics.push({ metric: "followers", label: "متابعين", value: null, unit: "متابع", definition: "عدد المتابعين كما تعرضه المنصّة نفسها", window: "لقطة وقت القراءة", source: "facebook", reason: "الرقم مش بيتسحب آلي من المنصّة دلوقتي" });
  }

  // seats: a seat with no row has no work and is not shown
  let seats: Record<string, unknown>[] = [];
  let visible = 0;
  let hidden = 0;
  try {
    const [seatsRaw, tasks] = await Promise.all([
      sbRead("public", "agents_state?select=agent_code,agent_name,status&order=agent_code"),
      sbRead("public", "office_tasks?select=assigned_agent,created_at&is_test=eq.false&order=created_at.desc&limit=1000"),
    ]);
    const stats = new Map<string, { rows: number; last: string | null }>();
    for (const row of tasks) {
      const code = String(row.assigned_agent ?? "");
      if (!code) continue;
      const cur = stats.get(code) ?? { rows: 0, last: null };
      cur.rows += 1;
      const at = row.created_at ? String(row.created_at) : null;
      if (at && (!cur.last || at > cur.last)) cur.last = at;
      stats.set(code, cur);
    }
    seats = seatsRaw.map((row) => {
      const code = String(row.agent_code ?? "");
      const s = stats.get(code) ?? { rows: 0, last: null };
      const isVisible = s.rows > 0;
      if (isVisible) visible += 1;
      else hidden += 1;
      return { code, name: String(row.agent_name ?? ""), status: String(row.status ?? ""), task_rows: s.rows, last_row_at: s.last, visible: isVisible, reason: isVisible ? null : "مفيش ولا صف شغل ليه في القاعدة" };
    });
  } catch (error) {
    errors.seats = String((error as Error).message);
  }

  const payload = {
    ok: true,
    generated_at: generatedAt,
    metrics,
    seats,
    visible_seats: visible,
    hidden_seats: hidden,
    errors,
    rule: "كل رقم محسوب من جدول الأحداث وقت القراءة. المصدر اللي مش مقروء يظهر غير مقاس بسببه.",
  };

  if (metrics.every((m) => m.value === null) && seats.length === 0) {
    if (lastGood) return NextResponse.json({ ...lastGood, stale: true }, { headers: noStore });
    return NextResponse.json({ ...payload, ok: false }, { status: 502, headers: noStore });
  }
  lastGood = payload;
  return NextResponse.json(payload, { headers: noStore });
}
