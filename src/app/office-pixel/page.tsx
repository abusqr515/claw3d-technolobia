"use client";

/**
 * مكتب تكنولوبيا بالبكسل — معاينة على staging.
 *
 * الشكل مستوحى من مشروع Cubicle (رخصة MIT، حقوق (c) 2026 Çağlar Utku Güler)
 * ومن فكرتين في Pixel Office: شريط تقدم تحت كل موظف، وكارت «مستني موافقتك».
 * الكود مكتوب من الصفر جوه تطبيقنا. الإسناد الكامل في THIRD_PARTY_NOTICES.md.
 *
 * البيانات حقيقية: /api/office/presence (الـ٨ موظفين) و /api/office/needs-you
 * (طلبات الموافقة من القاعدة). أي حاجة مش موصولة مكتوب عليها «غير موصول»،
 * ومفيش أي رقم أو حالة وهمية.
 */

import { useCallback, useEffect, useMemo, useState } from "react";

type PresenceAgent = { agentId?: string; name?: string; role?: string; state?: string };

type ApprovalRow = {
  id: string;
  task_id?: string | null;
  agent_code?: string | null;
  action_type?: string | null;
  status?: string | null;
  summary?: string | null;
  created_at?: string | null;
};

const AR_DIGITS = ["٠", "١", "٢", "٣", "٤", "٥", "٦", "٧", "٨", "٩"];
const toArabicDigits = (value: string | number): string =>
  String(value).replace(/[0-9]/g, (d) => AR_DIGITS[Number(d)]);

const ARABIC = /[\u0600-\u06FF]/;
const LATIN = /[A-Za-z]/;

const arabicRole = (role: string): string =>
  role
    .split("·")
    .map((part) => part.trim())
    .filter((part) => part && ARABIC.test(part) && !LATIN.test(part))
    .join(" · ");

const codeOf = (raw: string | null | undefined, index = 0): string => {
  const digits = String(raw ?? "").replace(/[^0-9]/g, "");
  if (digits) return toArabicDigits(digits.padStart(2, "0"));
  return toArabicDigits(index + 1);
};

const stateLabel = (state: string | undefined): string => {
  const value = (state ?? "").toLowerCase();
  if (["idle", "ready", "online", "available"].includes(value)) return "متاح";
  if (["working", "busy", "running", "active", "thinking"].includes(value)) return "شغال";
  if (["offline", "stopped", "error", "failed"].includes(value)) return "متوقف";
  return "غير معروف";
};

const actionLabel = (action: string | null | undefined): string => {
  const value = (action ?? "").toLowerCase();
  if (value === "owner_decision") return "قرار مالك";
  return "طلب موافقة";
};

const statusLabel = (status: string | null | undefined): string => {
  const value = (status ?? "").toLowerCase();
  if (value === "pending") return "مستني";
  if (value === "approved") return "اتوافق عليه";
  if (value === "rejected") return "اترفض";
  return "غير معروف";
};

function Desk({ agent, index }: { agent: { code: string; name: string; role: string; state?: string }; index: number }) {
  const skin = ["#e8b98a", "#c98f5f", "#f0c9a0", "#b87a4e"][index % 4];
  const shirt = ["#2f9e8f", "#3b6fa0", "#8a5fb0", "#b0653f"][index % 4];

  return (
    <li className="relative flex flex-col gap-2 rounded-2xl border border-[#1d3b46] bg-[#071821] p-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="flex h-6 w-6 items-center justify-center rounded-md border border-[#24586a] bg-[#08242e] text-[10px] text-[#7ee7e0]">
          {agent.code}
        </span>
        <span className="text-[10px] text-[#6f97aa]">{stateLabel(agent.state)}</span>
      </div>

      <div className="mx-auto flex h-[64px] w-[52px] flex-col items-center justify-end" aria-hidden="true">
        <div className="h-3 w-3 rounded-[2px]" style={{ background: skin }} />
        <div className="mt-[2px] h-5 w-6 rounded-[3px]" style={{ background: shirt }} />
        <div className="mt-[2px] flex gap-[2px]">
          <span className="h-2 w-2 rounded-[1px]" style={{ background: "#1b2a33" }} />
          <span className="h-2 w-2 rounded-[1px]" style={{ background: "#1b2a33" }} />
        </div>
        <div className="mt-[3px] h-[6px] w-[46px] rounded-[2px]" style={{ background: "#6b4a2f" }} />
        <div className="h-[10px] w-[8px] rounded-[1px]" style={{ background: "#4a3320" }} />
      </div>

      <div className="min-w-0">
        <p className="truncate text-[12px] font-medium text-[#e2f1f8]">{agent.name}</p>
        {agent.role ? <p className="mt-0.5 line-clamp-2 text-[10px] leading-4 text-[#8fb0c1]">{agent.role}</p> : null}
      </div>

      <div>
        <div className="h-[6px] w-full overflow-hidden rounded-full bg-[#0d2630]">
          <div className="h-full w-0 rounded-full bg-[#2f9e8f]" />
        </div>
        <p className="mt-1 text-[9px] text-[#5f8296]">التقدم غير موصول</p>
      </div>
    </li>
  );
}

export default function OfficePixelPage() {
  const [agents, setAgents] = useState<PresenceAgent[] | null>(null);
  const [approvals, setApprovals] = useState<ApprovalRow[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/office/presence?source=remote", {
        headers: { accept: "application/json" },
        cache: "no-store",
      });
      const body = (await res.json()) as { agents?: PresenceAgent[] };
      setAgents(Array.isArray(body.agents) ? body.agents : []);
    } catch {
      setAgents([]);
    }
    try {
      const res = await fetch("/api/office/needs-you", {
        headers: { accept: "application/json" },
        cache: "no-store",
      });
      const body = (await res.json()) as { rows?: ApprovalRow[] };
      setApprovals(Array.isArray(body.rows) ? body.rows : []);
    } catch {
      setApprovals([]);
    }
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(load, 20000);
    return () => clearInterval(timer);
  }, [load]);

  const desks = useMemo(
    () =>
      (agents ?? []).map((agent, index) => ({
        code: codeOf(agent.agentId, index),
        name: (agent.name ?? "").trim() || "بدون اسم",
        role: arabicRole(agent.role ?? ""),
        state: agent.state,
      })),
    [agents],
  );

  const decide = async (id: string, decision: "approve" | "reject") => {
    setBusy(id);
    setNotice(null);
    try {
      const res = await fetch("/api/office/needs-you", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id, decision }),
      });
      const body = (await res.json()) as { ok?: boolean; error?: string; status?: string };
      if (res.ok && body.ok) {
        setNotice(decision === "approve" ? "اتسجلت الموافقة." : "اتسجل الرفض.");
        await load();
      } else {
        setNotice("الطلب مش متسجل. حاول تاني.");
      }
    } catch {
      setNotice("الطلب مش متسجل. حاول تاني.");
    } finally {
      setBusy(null);
    }
  };

  const online = (agents ?? []).length;

  return (
    <main dir="rtl" className="relative h-dvh overflow-y-auto overflow-x-clip bg-[#040d12] text-[#e8f4fb]">
      <div className="mx-auto w-full max-w-[1180px] px-3 py-3 md:px-6 md:py-5">
        <header className="mb-3 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h1 className="truncate text-base font-semibold md:text-xl">مقر تكنولوبيا</h1>
            <p className="text-[10px] text-[#7fa6bb] md:text-xs">
              {agents === null ? "بيقرا الحضور…" : `${toArabicDigits(online)} موظفين في المكتب`}
            </p>
          </div>
          <span className="rounded-full border border-[#24586a] bg-[#07231f] px-3 py-1 text-[11px] text-[#5eead4]">
            معاينة
          </span>
        </header>

        <section className="mb-3 rounded-2xl border border-[#1d3b46] bg-[#061620] p-2.5 md:p-3">
          {agents === null ? (
            <p className="text-[12px] text-[#8fb0c1]">بيقرا الحضور…</p>
          ) : desks.length === 0 ? (
            <p className="text-[12px] text-[#8fb0c1]">الحضور غير موصول دلوقتي.</p>
          ) : (
            <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
              {desks.map((desk, index) => (
                <Desk key={desk.code} agent={desk} index={index} />
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-2xl border border-[#1d3b46] bg-[#061620] p-2.5 md:p-3">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-sm font-semibold md:text-base">مستني موافقتك</h2>
            <span className="text-[11px] text-[#6f97aa]">
              {approvals === null ? "…" : `${toArabicDigits(approvals.length)} طلب`}
            </span>
          </div>

          {notice ? <p className="mb-2 rounded-xl bg-[#0c2a24] px-2 py-1 text-[11px] text-[#7ee7e0]">{notice}</p> : null}

          {approvals === null ? (
            <p className="text-[12px] text-[#8fb0c1]">بيقرا الطلبات…</p>
          ) : approvals.length === 0 ? (
            <p className="text-[12px] text-[#8fb0c1]">مفيش طلبات مستنية دلوقتي.</p>
          ) : (
            <ul className="space-y-2">
              {approvals.map((row) => (
                <li key={row.id} className="rounded-xl border border-[#1d3b46] bg-[#071821] p-2.5">
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <span className="text-[10px] text-[#7ee7e0]">
                      موظف {codeOf(row.agent_code)}
                    </span>
                    <span className="text-[10px] text-[#e0a33c]">{statusLabel(row.status)}</span>
                  </div>
                  <p className="text-[12px] leading-5 text-[#dceaf2]">
                    {(row.summary ?? "").trim() || "طلب موافقة من غير نص"}
                  </p>
                  <div className="mt-1 flex items-center justify-between gap-2">
                    <span className="text-[10px] text-[#6f97aa]">{actionLabel(row.action_type)}</span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={busy === row.id}
                        onClick={() => decide(row.id, "approve")}
                        className="min-h-[44px] min-w-[72px] rounded-xl border border-[#1f6b62] bg-[#07231f] px-3 text-[12px] text-[#5eead4] disabled:opacity-60"
                      >
                        موافقة
                      </button>
                      <button
                        type="button"
                        disabled={busy === row.id}
                        onClick={() => decide(row.id, "reject")}
                        className="min-h-[44px] min-w-[72px] rounded-xl border border-[#6b2f2f] bg-[#2a1010] px-3 text-[12px] text-[#f0a3a3] disabled:opacity-60"
                      >
                        رفض
                      </button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <p className="mt-3 pb-1 text-center text-[10px] text-[#5f8296]">
          نسخة معاينة · الأسماء والحضور وطلبات الموافقة من القاعدة · التقدم غير موصول
        </p>
      </div>
    </main>
  );
}
