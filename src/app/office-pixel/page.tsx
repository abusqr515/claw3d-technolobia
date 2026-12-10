"use client";

/**
 * مقر تكنولوبيا — المشهد البكسلي.
 *
 * المشهد نفسه هو Cubicle الأصلي (MIT، © 2026 Çağlar Utku Güler) زي ما هو، منسوخ
 * في public/cubicle/ ومقدَّم من نفس الخدمة: الأرضية والمكاتب والشخصيات والحركة
 * كلها بترسمه هو، مش بديل عندنا. الصفحة دي بتعمل حاجتين بس فوقه:
 *
 * ١. تغذّي /api/feed ببيانات القاعدة الحقيقية (agents_state و office_tasks
 *    و approval_requests)، والـfeed ده Cubicle بيقراه كل ٤ ثواني.
 * ٢. تحط لوحة «مستني موافقتك» طبقة فوق المشهد، بطلبات حقيقية والقرار بيتكتب
 *    في القاعدة فعلًا.
 *
 * صفر نص لاتيني على الشاشة، واتجاه من اليمين لليسار، ومصمّم على ٣٩٠ بكسل الأول.
 */

import { useCallback, useEffect, useMemo, useState } from "react";

type FeedAgent = { id: string; name: string; role?: string; status?: string; task?: string };
type Feed = { company?: string; agents?: FeedAgent[] };
type ApprovalRow = {
  id: string;
  agent_code?: string | null;
  action_type?: string | null;
  status?: string | null;
  summary?: string | null;
};

const AR_DIGITS = ["٠", "١", "٢", "٣", "٤", "٥", "٦", "٧", "٨", "٩"];
const ar = (value: string | number): string => String(value).replace(/[0-9]/g, (d) => AR_DIGITS[Number(d)]);

const STATE_LABEL: Record<string, string> = {
  running: "شغال",
  waiting: "مستني موافقة",
  error: "واقف",
  idle: "متاح",
  paused: "مرتاح",
};

export default function OfficePixelPage() {
  const [feed, setFeed] = useState<Feed>({ agents: [] });
  const [rows, setRows] = useState<ApprovalRow[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState("");

  const loadFeed = useCallback(async () => {
    try {
      const res = await fetch("/api/feed", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as Feed;
      setFeed({ company: data.company, agents: Array.isArray(data.agents) ? data.agents : [] });
    } catch {
      /* keep the last good roster rather than an empty office */
    }
  }, []);

  const loadApprovals = useCallback(async () => {
    try {
      const res = await fetch("/api/office/needs-you", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { rows?: ApprovalRow[] };
      setRows(Array.isArray(data.rows) ? data.rows : []);
    } catch {
      /* same: never blank a list that was already right */
    }
  }, []);

  useEffect(() => {
    void loadFeed();
    void loadApprovals();
    const feedTimer = setInterval(loadFeed, 8000);
    const approvalTimer = setInterval(loadApprovals, 20000);
    return () => {
      clearInterval(feedTimer);
      clearInterval(approvalTimer);
    };
  }, [loadFeed, loadApprovals]);

  const decide = useCallback(
    async (id: string, decision: "approve" | "reject") => {
      setBusy(id);
      setNote("");
      try {
        const res = await fetch("/api/office/needs-you", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id, decision }),
        });
        if (!res.ok) {
          setNote("القرار ماوصلش للقاعدة. جرّب تاني.");
        } else {
          setNote(decision === "approve" ? "تمت الموافقة" : "تم الرفض");
          await loadApprovals();
          await loadFeed();
        }
      } catch {
        setNote("القرار ماوصلش للقاعدة. جرّب تاني.");
      } finally {
        setBusy(null);
      }
    },
    [loadApprovals, loadFeed],
  );

  const byCode = useMemo(() => {
    const map = new Map<string, FeedAgent>();
    for (const agent of feed.agents ?? []) map.set(agent.id.toUpperCase(), agent);
    return map;
  }, [feed]);

  const working = (feed.agents ?? []).filter((agent) => agent.status === "running").length;
  const waiting = (feed.agents ?? []).filter((agent) => agent.status === "waiting").length;
  const count = (feed.agents ?? []).length;

  return (
    <main dir="rtl" className="flex h-[100dvh] w-full flex-col overflow-hidden bg-[#1b1b2a] text-[#f3efe6]">
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-[#3a3a52] px-3 py-2">
        <h1 className="text-[15px] font-bold">مقر تكنولوبيا</h1>
        <div className="flex items-center gap-2 text-[11px] text-[#c9c4b6]">
          <span>{ar(count)} في المكتب</span>
          <span aria-hidden="true">·</span>
          <span>{ar(working)} شغال</span>
          {waiting > 0 ? (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-[#f0b64a]">{ar(waiting)} مستني</span>
            </>
          ) : null}
        </div>
      </header>

      <div className="relative min-h-0 flex-1">
        <iframe
          src="/cubicle/index.html?lang=ar&kiosk"
          title="مشهد المكتب"
          className="h-full w-full border-0"
        />

        <section className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col items-stretch">
          {rows.length > 0 ? (
            <button
              type="button"
              onClick={() => setOpen((value) => !value)}
              className="pointer-events-auto mx-2 mb-2 flex items-center justify-between rounded-xl bg-[#2b2b40]/95 px-3 py-2 text-right shadow-lg ring-1 ring-[#4a4a66]"
            >
              <span className="text-[13px] font-bold text-[#f0b64a]">
                مستني موافقتك ({ar(rows.length)})
              </span>
              <span className="text-[11px] text-[#c9c4b6]">{open ? "إغلاق" : "افتح"}</span>
            </button>
          ) : null}

          {open && rows.length > 0 ? (
            <div className="pointer-events-auto mx-2 mb-2 max-h-[46dvh] overflow-y-auto rounded-xl bg-[#23233a]/97 p-2 shadow-xl ring-1 ring-[#4a4a66]">
              {rows.map((row) => {
                const code = String(row.agent_code ?? "").toUpperCase();
                const agent = byCode.get(code);
                return (
                  <article key={row.id} className="mb-2 rounded-lg bg-[#2f2f47] p-2 last:mb-0">
                    <p className="text-[12px] font-bold text-[#f3efe6]">
                      {agent?.name ?? "موظف المكتب"}
                    </p>
                    {agent?.role ? (
                      <p className="text-[10px] text-[#a9a4a0]">{agent.role}</p>
                    ) : null}
                    <p className="mt-1 text-[12px] leading-5 text-[#ded9cc]">
                      {row.summary ? row.summary : "طلب موافقة على خطوة"}
                    </p>
                    <div className="mt-2 flex gap-2">
                      <button
                        type="button"
                        disabled={busy === row.id}
                        onClick={() => void decide(row.id, "approve")}
                        className="flex-1 rounded-lg bg-[#2f8f5b] py-2 text-[12px] font-bold text-white disabled:opacity-50"
                      >
                        موافقة
                      </button>
                      <button
                        type="button"
                        disabled={busy === row.id}
                        onClick={() => void decide(row.id, "reject")}
                        className="flex-1 rounded-lg bg-[#8f3a3a] py-2 text-[12px] font-bold text-white disabled:opacity-50"
                      >
                        رفض
                      </button>
                    </div>
                  </article>
                );
              })}
              {note ? <p className="px-1 pt-1 text-[11px] text-[#9fe0b4]">{note}</p> : null}
            </div>
          ) : null}
        </section>
      </div>

      <footer className="shrink-0 border-t border-[#3a3a52] px-3 py-1 text-[10px] text-[#8d8878]">
        {count > 0
          ? `${ar(working)} شغال · ${ar(waiting)} مستني موافقة · ${ar(count - working - waiting)} متاح`
          : "بيقرا من قاعدة المكتب…"}
      </footer>
    </main>
  );
}
