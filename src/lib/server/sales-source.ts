// مصدر المبيعات الواحد في المشروع: الملف الساكن اللي وكيل المتجر بينشره.
// مفيش مفتاح ومفيش هيدر خاص — قراءة عادية بـfetch.
// الملف بيدي كل رقم كـ«قياس»: القيمة، وهل اتقاست فعلًا، وتعريفها، وسبب عدم
// القياس. إحنا بنمرّر ده زي ما هو، عشان الشاشة تقول «مش متاح» ومعاها السبب
// الحقيقي، وما تخترعش صفر. الصفر الحقيقي هو القيمة 0 مع measured:true.

export const SALES_SUMMARY_URL = "https://technolobia-metrics.pages.dev/sales-summary.json";

export type SalesMetric = {
  value: number | null;
  measured: boolean;
  unit: string | null;
  definition: string | null;
  reason_code: string | null;
  reason: string | null;
};

export type SalesSummary = {
  numbers_available: boolean;
  as_of: string | null;
  orders_today: SalesMetric;
  collected_egp_today: SalesMetric;
  pending_orders: SalesMetric;
  orders_month: SalesMetric;
  reason: string | null;
};

const blankMetric = (): SalesMetric => ({
  value: null,
  measured: false,
  unit: null,
  definition: null,
  reason_code: null,
  reason: null,
});

const emptySummary = (reason: string): SalesSummary => ({
  numbers_available: false,
  as_of: null,
  orders_today: blankMetric(),
  collected_egp_today: blankMetric(),
  pending_orders: blankMetric(),
  orders_month: blankMetric(),
  reason,
});

const asNumber = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

const asText = (value: unknown): string | null =>
  typeof value === "string" && value.trim() ? value.trim() : null;

// بنقرا الرقم في الشكلين: كائن قياس {value, measured, ...} أو رقم مباشر.
const readMetric = (raw: unknown): SalesMetric => {
  if (typeof raw === "number" || raw === null || raw === undefined) {
    const value = asNumber(raw);
    return { ...blankMetric(), value, measured: value !== null };
  }
  if (typeof raw !== "object") return blankMetric();
  const row = raw as Record<string, unknown>;
  const value = asNumber(row.value);
  return {
    value,
    measured: row.measured === true ? true : row.measured === false ? false : value !== null,
    unit: asText(row.unit),
    definition: asText(row.definition),
    reason_code: asText(row.reason_code),
    reason: asText(row.reason),
  };
};

export const readSalesSummary = async (): Promise<SalesSummary> => {
  let res: Response;
  try {
    res = await fetch(SALES_SUMMARY_URL, {
      cache: "no-store",
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(6000),
    });
  } catch (error) {
    const name = String((error as { name?: unknown })?.name ?? "");
    return emptySummary(name === "TimeoutError" || name === "AbortError" ? "timeout" : "network_error");
  }

  if (!res.ok) return emptySummary(`http_${res.status}`);

  let data: Record<string, unknown> | null = null;
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    data = null;
  }
  // المشروع بيرجّع صفحة HTML لحد ما الملف يتنشر، وده مش خطأ شبكة.
  if (!data || typeof data !== "object") return emptySummary("not_published");
  if (typeof data.error === "string") return emptySummary(data.error.trim() || "unavailable");
  if (data.ok === false) return emptySummary(asText(data.reason_code) ?? "not_available");

  const summary: SalesSummary = {
    numbers_available: data.numbers_available === true,
    as_of: asText(data.as_of) ?? asText(data.updated_at),
    orders_today: readMetric(data.orders_today),
    collected_egp_today: readMetric(data.collected_egp_today),
    pending_orders: readMetric(data.pending_orders),
    orders_month: readMetric(data.orders_month),
    reason: null,
  };

  // أقدم من ساعتين = مش متاح، والسبب مكتوب. الرقم القديم مبيتعرضش كأنه حالي.
  // العتبة ساعتين مش ساعة: الملف بيتحدث كل ساعة، فعتبة ساعة بتخلّي ثانية واحدة
  // كل ساعة رقم حقيقي يبان «مش متاح» — وده أوحش من رقم بعمره ظاهر.
  if (summary.as_of) {
    const parsed = Date.parse(summary.as_of);
    if (Number.isFinite(parsed) && Date.now() - parsed > 2 * 60 * 60 * 1000) {
      return {
        ...summary,
        orders_today: { ...summary.orders_today, measured: false, reason: "stale" },
        collected_egp_today: { ...summary.collected_egp_today, measured: false, reason: "stale" },
        pending_orders: { ...summary.pending_orders, measured: false, reason: "stale" },
        orders_month: { ...summary.orders_month, measured: false, reason: "stale" },
        reason: "stale",
      };
    }
  }

  return summary;
};
