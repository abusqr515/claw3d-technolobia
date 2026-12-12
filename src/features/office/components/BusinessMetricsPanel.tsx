"use client";

import { useCallback, useEffect, useState } from "react";

/**
 * The four business numbers. Each card carries the definition and the window it
 * was measured under, because a number without them cannot be judged. An
 * unmeasured metric says so with its reason instead of showing a zero.
 */

type Item = {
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
};

type Payload = { ok: boolean; stale: boolean; fetched_at: string; items: Item[]; error?: string };

const arabicNumber = new Intl.NumberFormat("ar-EG", { maximumFractionDigits: 2, useGrouping: false });

// No leading zeros, ever: the owner reads a count, not a padded field.
const displayNumber = (value: number): string => arabicNumber.format(value).replace(/^٠+(?=[٠-٩])/, "");

// Subject keys are database identifiers; the owner's screen shows Arabic only.
const subjectLabel = (key: string | null): string => {
  if (!key) return "";
  const map: Record<string, string> = {
    "facebook:technolobia": "فيسبوك تكنولوبيا",
    orders: "الطلبات",
  };
  if (map[key]) return map[key];
  if (/^[\u0600-\u06FF\s]+$/.test(key)) return key;
  return "";
};

const arabicTime = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("ar-EG", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" }).format(d);
};

export function BusinessMetricsPanel() {
  const [data, setData] = useState<Payload | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/office/business-metrics", { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      setData((await res.json()) as Payload);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 60_000);
    return () => clearInterval(timer);
  }, [load]);

  if (failed && !data) {
    return (
      <div dir="rtl" className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-xs text-amber-200">
        تعذّرت قراءة الأرقام، ومفيش نسخة محفوظة بعد. الأرقام مش معروضة عشان ما تتقريش غلط.
      </div>
    );
  }

  if (!data) {
    return (
      <div dir="rtl" className="rounded-lg border border-white/10 bg-white/5 p-3 text-xs text-white/50">
        بنقرا الأرقام من القاعدة…
      </div>
    );
  }

  return (
    <div dir="rtl" className="flex flex-col gap-2">
      {data.stale ? (
        <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-200">
          دي نسخة محفوظة قديمة، آخر قراءة ناجحة {arabicTime(data.fetched_at)}. القراءة الحالية فشلت.
        </div>
      ) : null}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {data.items.map((item) => (
          <div key={item.metric} className="rounded-lg border border-white/10 bg-white/[0.04] p-3">
            <div className="text-[11px] text-white/60">{item.label}</div>
            {item.value === null ? (
              <div className="mt-1 text-sm text-amber-300">غير مقاس</div>
            ) : (
              <div className="mt-1 flex items-baseline gap-1.5 text-white">
                <span className="text-2xl font-semibold" style={{ fontFamily: '"Noto Naskh Arabic", "Amiri", "Traditional Arabic", serif' }}>
                  {item.value === 0 ? "صفر" : displayNumber(item.value)}
                </span>
                {item.unit ? <span className="text-sm text-white/60">{item.unit}</span> : null}
              </div>
            )}
            <div className="mt-1 text-[11px] leading-5 text-white/70">{item.definition}</div>
            <div className="mt-1 text-[11px] leading-5 text-white/40">النافذة: {item.window}</div>
            {item.value === null ? (
              <div className="mt-1 text-[11px] leading-5 text-amber-200/80">السبب: {item.reason}</div>
            ) : (
              <div className="mt-1 text-[11px] leading-5 text-white/40">
                {subjectLabel(item.subject_key) ? `${subjectLabel(item.subject_key)} · ` : ""}
                آخر قياس {arabicTime(item.measured_at)}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
