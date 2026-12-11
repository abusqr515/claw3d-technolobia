"use client";

/**
 * بلوك المبيعات على شاشة المقر.
 *
 * الأرقام من ملف ساكن بينشره مشروع technolobia-metrics (بدون أي سر). كل رقم
 * بييجي كقياس: قيمة + هل اتقاست + تعريف + سبب لو مش متاحة. الرقم غير المقيس
 * بيظهر «مش متاح» ومعاه السبب الحقيقي، والصفر الحقيقي بيظهر «٠». البلوك بيبان
 * دايمًا، عشان غيابه ما يوحيش إن مفيش مبيعات.
 */

import { useCallback, useEffect, useState } from "react";

const AR_DIGITS = ["٠", "١", "٢", "٣", "٤", "٥", "٦", "٧", "٨", "٩"];
const ar = (value: string | number): string => String(value).replace(/[0-9]/g, (d) => AR_DIGITS[Number(d)]);

type Metric = {
  value: number | null;
  measured: boolean;
  unit: string | null;
  definition: string | null;
  reason_code: string | null;
  reason: string | null;
};

type Sales = {
  numbers_available: boolean;
  as_of: string | null;
  orders_today: Metric;
  collected_egp_today: Metric;
  pending_orders: Metric;
  orders_month: Metric;
  reason: string | null;
};

const TILES = [
  {
    key: "orders_today",
    label: "طلبات النهاردة",
    hint: "طلبات حقيقية اتسجلت في يوم القاهرة، بدون طلبات الفحص",
  },
  {
    key: "collected_egp_today",
    label: "المتحصّل النهاردة",
    hint: "مجموع المبالغ المؤكدة استلامها في يوم القاهرة، إجمالي واحد مش إيراد لكل طلب",
  },
  {
    key: "pending_orders",
    label: "طلبات معلّقة",
    hint: "طلبات حقيقية حالتها الحالية مفتوحة في جدول طلبات الخدمات",
  },
  {
    key: "orders_month",
    label: "طلبات الشهر",
    hint: "طلبات حقيقية من أول الشهر لحد آخر قراءة، بدون طلبات الفحص",
  },
] as const;

// كل نص بيتعرض على الشاشة عربي بالكامل: مفيش لاتيني، ومفيش رابط، ومفيش كود.
// نصوص المصدر (definition / reason) مش بتتعرض زي ما هي، عشان أي كلمة إنجليزية
// جوه الملف المنشور ما توصلش للشاشة. الأرقام بس هي اللي بتيجي من المصدر.
const noLatin = (text: string): string =>
  text
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[A-Za-z][A-Za-z0-9._/:-]*/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();

const AR_REASON: Record<string, string> = {
  no_source: "مفيش مصدر طلبات موصول بالمكتب، فمفيش رقم حقيقي أعرضه",
  table_missing: "جدول الطلبات مش موجود في قاعدة المقر",
  stale: "آخر قراءة قديمة، ومش هعرض رقم قديم كأنه حالي",
  timeout: "المصدر مقدرش يرد في الوقت المحدد",
  network_error: "الشبكة مقطوعة والمصدر مش متاح",
  unauthorized: "محتاج تسجيل دخول عشان الأرقام تبان",
};

const arReason = (code: string | null | undefined): string | null => {
  if (!code) return null;
  return AR_REASON[code] ?? "مش متاح";
};

// السبب بيتكتب مرة واحدة للبلوك كله: أربع خانات كل واحدة فيها نفس السبب
// = ضجيج، والقارئ بيقرا أول واحدة ويطنّش الباقي.
const blockReason = (sales: Sales | null, failed: string): string | null => {
  if (failed) return arReason(failed === "http_401" ? "unauthorized" : failed);
  if (!sales) return null;
  const metrics = [sales.orders_today, sales.collected_egp_today, sales.pending_orders, sales.orders_month];
  const first = metrics.find((m) => m && !m.measured && m.reason_code);
  if (!first) return sales.numbers_available ? null : "مفيش رقم مقيس أقدر أعرضه";
  return arReason(first.reason_code);
};

export function SalesBlock() {
  const [sales, setSales] = useState<Sales | null>(null);
  const [failed, setFailed] = useState<string>("");

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/office/sales", { cache: "no-store" });
      if (!res.ok) {
        setFailed(res.status === 401 ? "unauthorized" : `http_${res.status}`);
        return;
      }
      setSales((await res.json()) as Sales);
      setFailed("");
    } catch {
      setFailed("network_error");
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 60000);
    return () => clearInterval(timer);
  }, [load]);

  const reason = blockReason(sales, failed);
  const asOf = sales?.as_of ?? null;
  const stamp = asOf
    ? new Date(asOf).toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" })
    : null;

  return (
    <section className="relative z-10 mt-4">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="hud-section text-[12px] font-bold">المبيعات</h2>
        <span className="text-[10px] text-[#4f7fa8]">
          {stamp ? `آخر تحديث ${stamp}` : reason ? "مش متاح" : ""}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-2">
        {TILES.map((tile) => {
          const metric = sales ? sales[tile.key] : null;
          const measured = Boolean(metric?.measured) && metric?.value !== null && metric?.value !== undefined;
          const shown = measured
            ? `${ar(metric!.value as number)}${tile.key === "collected_egp_today" ? " ج.م" : ""}`
            : "مش متاح";
          return (
            <div key={tile.key} className="hud-tile">
              <p className="text-[10px] text-[#5f8db5]">{tile.label}</p>
              <p
                className={measured ? "hud-figure text-[20px] font-bold tabular-nums" : "text-[13px] font-bold"}
                style={{ color: measured ? "#9fd4ff" : "#f7c25a" }}
              >
                {shown}
              </p>
              <p className="mt-1 text-[9px] leading-4 text-[#3f6d92]">{noLatin(tile.hint)}</p>
            </div>
          );
        })}
      </div>

      {reason ? (
        <p className="hud-panel mt-2 px-3 py-2 text-[11px] leading-6 tracking-normal text-balance text-[#f7c25a]">
          الأرقام مش متاحة — {noLatin(reason)}
        </p>
      ) : null}
    </section>
  );
}
