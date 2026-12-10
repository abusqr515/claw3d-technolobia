"use client";

import { useCallback, useEffect, useState } from "react";

type ApprovalRow = {
  id: string;
  task_id: string | null;
  agent_code: string | null;
  action_type: string | null;
  status: string;
  created_at: string;
  summary: string | null;
};

/** Owner-visible wording for the action types that exist in the office database. */
const ACTION_LABELS: Record<string, string> = {
  owner_action: "قرار مالك",
  approval: "موافقة مطلوبة",
  access: "صلاحية مطلوبة",
};

const arNumber = (value: number): string => value.toLocaleString("ar-EG");

const arDate = (iso: string): string => {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return "غير مقيس";
  return new Date(time).toLocaleString("ar-EG", { dateStyle: "short", timeStyle: "short" });
};

export function NeedsYouPanel() {
  const [rows, setRows] = useState<ApprovalRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [deciding, setDeciding] = useState<string>("");
  const [notice, setNotice] = useState<string>("");

  const load = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    try {
      const res = await fetch("/api/office/needs-you", { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as { rows?: ApprovalRow[] };
      setRows(Array.isArray(data.rows) ? data.rows : []);
    } catch {
      setFailed(true);
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const decide = async (id: string, decision: "approve" | "reject") => {
    setDeciding(id);
    setNotice("");
    try {
      const res = await fetch("/api/office/needs-you", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, decision }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (data.error === "not_pending") {
          setRows((prev) => prev.filter((row) => row.id !== id));
          setNotice("القرار ده اتسجل قبل كده، والصف اتشال من القائمة.");
        } else if (data.error === "owner_session_required") {
          setNotice("الجلسة مش جلسة مالك متحققة، فمفيش قرار اتسجل. سجّل الدخول من جديد.");
        } else {
          setNotice("القرار ماحصلش. جرّب تاني.");
        }
        return;
      }
      setRows((prev) => prev.filter((row) => row.id !== id));
      setNotice(decision === "approve" ? "اتسجلت موافقتك." : "اتسجل رفضك.");
    } catch {
      setNotice("القرار ماحصلش. جرّب تاني.");
    } finally {
      setDeciding("");
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto p-3" dir="rtl">
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="font-mono text-[11px] font-semibold tracking-[0.18em] text-amber-300">
            محتاج قرارك
          </div>
          <div className="mt-1 text-[11px] leading-relaxed text-white/50">
            {loading ? "بيتحمّل…" : `في ${arNumber(rows.length)} حاجة مستنية قرارك.`}
          </div>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="rounded border border-white/15 bg-white/5 px-2 py-1 text-[11px] text-white/70 transition-colors hover:border-cyan-400/40 hover:text-cyan-100"
        >
          تحديث
        </button>
      </div>

      {notice ? (
        <div className="mt-2 rounded border border-cyan-500/25 bg-cyan-500/10 px-2 py-1.5 text-[11px] leading-relaxed text-cyan-100">
          {notice}
        </div>
      ) : null}

      {failed ? (
        <div className="mt-3 rounded border border-rose-500/30 bg-rose-500/10 px-2 py-2 text-[11px] leading-relaxed text-rose-100">
          مش قادر أجيب القرارات دلوقتي. جرّب «تحديث».
        </div>
      ) : null}

      {!loading && !failed && rows.length === 0 ? (
        <div className="mt-3 rounded border border-white/10 bg-white/5 px-2 py-2 text-[11px] leading-relaxed text-white/55">
          مفيش حاجة مستنية قرارك دلوقتي.
        </div>
      ) : null}

      <div className="mt-2 flex flex-col gap-2">
        {rows.map((row) => (
          <div key={row.id} className="rounded border border-amber-500/20 bg-[#140f08]/85 p-2">
            <div className="flex items-center justify-between gap-2">
              <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] text-amber-200">
                {row.agent_code ?? "—"}
              </span>
              <span className="text-[10px] text-white/40">{arDate(row.created_at)}</span>
            </div>
            <div className="mt-1.5 text-[12px] leading-relaxed text-white/85">
              {row.summary ?? "طلب من غير وصف"}
            </div>
            <div className="mt-1 text-[10px] text-white/40">
              {ACTION_LABELS[row.action_type ?? ""] ?? "إجراء"}
            </div>
            <div className="mt-2 flex items-center gap-1.5">
              <button
                type="button"
                disabled={deciding === row.id}
                onClick={() => void decide(row.id, "approve")}
                className="rounded border border-emerald-500/35 bg-emerald-500/15 px-2 py-1 text-[11px] text-emerald-100 transition-colors hover:border-emerald-400/60 disabled:opacity-50"
              >
                موافقة
              </button>
              <button
                type="button"
                disabled={deciding === row.id}
                onClick={() => void decide(row.id, "reject")}
                className="rounded border border-rose-500/35 bg-rose-500/10 px-2 py-1 text-[11px] text-rose-100 transition-colors hover:border-rose-400/60 disabled:opacity-50"
              >
                رفض
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
