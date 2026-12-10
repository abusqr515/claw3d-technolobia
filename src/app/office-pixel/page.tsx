"use client";

/**
 * مكتب تكنولوبيا بالبكسل — معاينة على staging.
 *
 * الشكل مستوحى من Cubicle (MIT، © 2026 Çağlar Utku Güler)، وفكرتين من AgentFloor
 * (سطر حالة لايف + توزيع مهمة) وفكرتين من Pixel Office (شريط تقدم، كارت الموافقة)
 * وفقاعة الكلام/الموافقة من TaskVille. كل الكود مكتوب عندنا من الصفر؛ الإسناد في
 * THIRD_PARTY_NOTICES.md.
 *
 * البيانات كلها حقيقية: /api/office/presence (الوكلاء)، /api/office/needs-you
 * (طلبات الموافقة)، /api/office/state (agents_state و office_tasks).
 * أي حاجة مش موصولة مكتوب عليها «غير موصول» أو «غير مقيس». مفيش صفوف تجريبية.
 */

import { useCallback, useEffect, useMemo, useState } from "react";

type PresenceAgent = { agentId?: string; name?: string; role?: string; state?: string };
type ApprovalRow = {
  id: string;
  agent_code?: string | null;
  action_type?: string | null;
  status?: string | null;
  summary?: string | null;
};
type Row = Record<string, unknown>;

const AR_DIGITS = ["٠", "١", "٢", "٣", "٤", "٥", "٦", "٧", "٨", "٩"];
const toArabicDigits = (value: string | number): string =>
  String(value).replace(/[0-9]/g, (d) => AR_DIGITS[Number(d)]);

const ARABIC = /[\u0600-\u06FF]/;
const LATIN_WORD = /[A-Za-z][A-Za-z0-9_.\-]*/g;

/** أسماء منتجات أو مفاتيح أجنبية معروفة → وصف عربي واضح. */
const FOREIGN_WORDS: Record<string, string> = {
  MASTER_RULES: "قواعد التشغيل",
  GEMINI: "محرك الكتابة",
  GROQ: "محرك سريع",
  COHERE: "محرك تحليل",
  OPENROUTER: "محرك توجيه",
  CLOUDFLARE: "شبكة النشر",
  WORKERS: "خدمة النشر",
  AI: "ذكاء",
  API: "واجهة",
};

const arabicOnly = (text: string): string => {
  if (!text) return "";
  const replaced = text.replace(LATIN_WORD, (word) => {
    const hit = FOREIGN_WORDS[word.toUpperCase()];
    return hit ? ` ${hit} ` : " ";
  });
  return replaced.replace(/\s{2,}/g, " ").replace(/\s([،.:؛])/g, "$1").trim();
};

const arabicRole = (role: string): string =>
  role
    .split("·")
    .map((part) => arabicOnly(part.trim()))
    .filter((part) => part && ARABIC.test(part))
    .join(" · ");

const codeOf = (raw: unknown, index = 0): string => {
  const digits = String(raw ?? "").replace(/[^0-9]/g, "");
  if (digits) return toArabicDigits(digits.padStart(2, "0"));
  return toArabicDigits(index + 1);
};

const STATE_MAP: { words: string[]; label: string; tone: string }[] = [
  { words: ["idle", "ready", "online", "available"], label: "متاح", tone: "text-[#7ee7e0]" },
  { words: ["working", "busy", "running", "active"], label: "يعمل", tone: "text-[#8ce0a0]" },
  { words: ["thinking", "planning", "reasoning"], label: "مفكر", tone: "text-[#f5b041]" },
  { words: ["blocked", "stuck", "error", "failed"], label: "معلق", tone: "text-[#f0a3a3]" },
  { words: ["waiting", "awaiting", "pending", "needs_owner"], label: "ينتظر", tone: "text-[#c9a7f5]" },
  { words: ["offline", "stopped"], label: "متوقف", tone: "text-[#93a9b8]" },
];

const stateOf = (raw: unknown): { label: string; tone: string } => {
  const value = String(raw ?? "").toLowerCase();
  for (const entry of STATE_MAP) {
    if (entry.words.some((word) => value.includes(word))) return { label: entry.label, tone: entry.tone };
  }
  return { label: "غير معروف", tone: "text-[#93a9b8]" };
};

const pick = (row: Row | undefined, keys: string[]): string => {
  if (!row) return "";
  for (const key of keys) {
    const value = row[key];
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number") return String(value);
  }
  return "";
};

const pickNumber = (row: Row | undefined, keys: string[]): number | null => {
  if (!row) return null;
  for (const key of keys) {
    const value = row[key];
    if (typeof value === "number" && Number.isFinite(value)) return Math.max(0, Math.min(100, value));
    if (typeof value === "string" && /^\d+(\.\d+)?$/.test(value.trim())) {
      return Math.max(0, Math.min(100, Number(value)));
    }
  }
  return null;
};

const rowCode = (row: Row): string => {
  const raw = pick(row, ["agent_code", "agent_key", "agentCode", "code", "agent_id", "agentId"]);
  const digits = String(raw ?? "").replace(/[^0-9]/g, "");
  return digits ? toArabicDigits(digits.padStart(2, "0")) : "";
};

/** بيشيل الأقواس الفاضية اللي بتفضل بعد ما نشيل كلمة أجنبية. */
const tidy = (text: string): string =>
  text
    .replace(/\(\s*\)/g, " ")
    .replace(/\[\s*\]/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();

function Desk({
  agent,
  index,
  approval,
  onDecide,
  busy,
}: {
  agent: { code: string; name: string; role: string; state: string; line: string; progress: number | null };
  index: number;
  approval?: ApprovalRow;
  onDecide: (id: string, decision: "approve" | "reject") => void;
  busy: boolean;
}) {
  const skin = ["#e8b98a", "#c98f5f", "#f0c9a0", "#b87a4e"][index % 4];
  const shirt = ["#2f9e8f", "#3b6fa0", "#8a5fb0", "#b0653f"][index % 4];
  const state = stateOf(agent.state);

  return (
    <li className="relative flex flex-col gap-2 rounded-2xl border border-[#1d3b46] bg-[#071821] p-2.5">
      {approval ? (
        <div className="rounded-xl border border-[#7a5a1f] bg-[#241a06] p-1.5">
          <p className="text-[9px] leading-4 text-[#f5c66b]">مستني ياخد رأيك</p>
          <div className="mt-1 flex gap-1">
            <button
              type="button"
              disabled={busy}
              onClick={() => onDecide(approval.id, "approve")}
              className="min-h-[32px] flex-1 rounded-lg border border-[#1f6b62] bg-[#07231f] text-[10px] text-[#5eead4] disabled:opacity-60"
            >
              موافقة
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onDecide(approval.id, "reject")}
              className="min-h-[32px] flex-1 rounded-lg border border-[#6b2f2f] bg-[#2a1010] text-[10px] text-[#f0a3a3] disabled:opacity-60"
            >
              رفض
            </button>
          </div>
        </div>
      ) : agent.line ? (
        <div className="rounded-xl border border-[#1f4a5a] bg-[#08202a] p-1.5">
          <p className="line-clamp-2 text-[9px] leading-4 text-[#a8d8e8]">{agent.line}</p>
        </div>
      ) : null}

      <div className="flex items-center justify-between gap-2">
        <span className="flex h-6 w-6 items-center justify-center rounded-md border border-[#24586a] bg-[#08242e] text-[10px] text-[#7ee7e0]">
          {agent.code}
        </span>
        <span className={`text-[10px] ${state.tone}`}>{state.label}</span>
      </div>

      <div className="mx-auto flex h-[56px] w-[52px] flex-col items-center justify-end" aria-hidden="true">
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
          <div
            className="h-full rounded-full bg-[#2f9e8f]"
            style={{ width: agent.progress === null ? "0%" : `${agent.progress}%` }}
          />
        </div>
        <p className="mt-1 text-[9px] text-[#5f8296]">
          {agent.progress === null ? "التقدم غير مقيس" : `التقدم ${toArabicDigits(agent.progress)}٪`}
        </p>
      </div>
    </li>
  );
}

export default function OfficePixelPage() {
  const [agents, setAgents] = useState<PresenceAgent[] | null>(null);
  const [stateRows, setStateRows] = useState<Row[] | null>(null);
  const [taskRows, setTaskRows] = useState<Row[] | null>(null);
  const [stateAvailable, setStateAvailable] = useState(false);
  const [approvals, setApprovals] = useState<ApprovalRow[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/office/presence?source=remote", { headers: { accept: "application/json" }, cache: "no-store" });
      const body = (await res.json()) as { agents?: PresenceAgent[] };
      setAgents(Array.isArray(body.agents) ? body.agents : []);
    } catch {
      setAgents([]);
    }
    try {
      const res = await fetch("/api/office/state", { headers: { accept: "application/json" }, cache: "no-store" });
      const body = (await res.json()) as { available?: boolean; agents?: Row[]; tasks?: Row[] };
      setStateAvailable(Boolean(body.available));
      setStateRows(Array.isArray(body.agents) ? body.agents : []);
      setTaskRows(Array.isArray(body.tasks) ? body.tasks : []);
    } catch {
      setStateAvailable(false);
      setStateRows([]);
      setTaskRows([]);
    }
    try {
      const res = await fetch("/api/office/needs-you", { headers: { accept: "application/json" }, cache: "no-store" });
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

  const stateByCode = useMemo(() => {
    const map = new Map<string, Row>();
    (stateRows ?? []).forEach((row) => {
      const code = rowCode(row);
      if (code) map.set(code, row);
    });
    return map;
  }, [stateRows]);

  const desks = useMemo(() => {
    const fromState = (stateRows ?? []).map((row) => {
      const code = rowCode(row);
      const live = pick(row, ["current_task", "currentTask", "activity", "current_action", "task", "summary", "last_action"]);
      return {
        code,
        name: tidy(arabicOnly(pick(row, ["name_ar", "name", "agent_name"]))) || "بدون اسم",
        role: tidy(arabicOnly(pick(row, ["role_ar", "role", "role_title"]))),
        state: pick(row, ["status", "state", "agent_state"]),
        line: arabicOnly(live),
        progress: pickNumber(row, ["progress", "progress_pct", "percent", "completion"]),
      };
    });
    const known = new Set(fromState.map((desk) => desk.code).filter(Boolean));
    const fromPresence = (agents ?? [])
      .map((agent, index) => {
        const code = codeOf(agent.agentId, index);
        return {
          code,
          name: arabicOnly((agent.name ?? "").trim()) || `موظف ${code}`,
          role: arabicRole(agent.role ?? ""),
          state: agent.state ?? "",
          line: "",
          progress: null as number | null,
        };
      })
      .filter((desk) => !known.has(desk.code));
    const weight = (state: string) => {
      const label = stateOf(state).label;
      if (label === "ينتظر") return 0;
      if (label === "يعمل") return 1;
      if (label === "مفكر") return 2;
      if (label === "معلق") return 3;
      return 4;
    };
    return [...fromState, ...fromPresence].sort((a, b) => weight(a.state) - weight(b.state) || a.code.localeCompare(b.code));
  }, [agents, stateRows]);

  const approvalByCode = useMemo(() => {
    const map = new Map<string, ApprovalRow>();
    (approvals ?? []).forEach((row) => {
      const digits = String(row.agent_code ?? "").replace(/[^0-9]/g, "");
      if (!digits) return;
      const code = toArabicDigits(digits.padStart(2, "0"));
      if (!map.has(code)) map.set(code, row);
    });
    return map;
  }, [approvals]);

  const openTasks = useMemo(() => {
    const rows = (taskRows ?? []).filter((row) => {
      const payload = row.payload;
      if (payload && typeof payload === "object" && (payload as Record<string, unknown>).test === true) return false;
      return true;
    });
    return rows.filter((row) => {
      const status = String(row.status ?? row.state ?? "").toLowerCase();
      return status && !["done", "completed", "closed", "cancelled", "canceled"].includes(status);
    }).length;
  }, [taskRows]);

  const decide = async (id: string, decision: "approve" | "reject") => {
    setBusy(id);
    setNotice(null);
    try {
      const res = await fetch("/api/office/needs-you", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id, decision }),
      });
      const body = (await res.json()) as { ok?: boolean };
      setNotice(res.ok && body.ok ? (decision === "approve" ? "اتسجلت الموافقة." : "اتسجل الرفض.") : "الطلب مش متسجل. حاول تاني.");
      if (res.ok) await load();
    } catch {
      setNotice("الطلب مش متسجل. حاول تاني.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <main dir="rtl" className="relative h-dvh overflow-y-auto overflow-x-clip bg-[#040d12] text-[#e8f4fb]">
      <div className="mx-auto w-full max-w-[1180px] px-3 py-3 md:px-6 md:py-5">
        <header className="mb-3 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h1 className="truncate text-base font-semibold md:text-xl">مقر تكنولوبيا</h1>
            <p className="text-[10px] text-[#7fa6bb] md:text-xs">
              {agents === null ? "بيقرا الحضور…" : `${toArabicDigits(desks.length)} في المكتب`}
              {stateAvailable ? ` · ${toArabicDigits(openTasks)} مهمة مفتوحة` : " · المهام غير موصولة"}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <a
              href="/office-wa"
              className="rounded-full border border-[#1f6b62] bg-[#07231f] px-3 py-1 text-[11px] text-[#5eead4]"
            >
              واتساب المكتب
            </a>
            <span className="rounded-full border border-[#24586a] bg-[#07231f] px-3 py-1 text-[11px] text-[#5eead4]">معاينة</span>
          </div>
        </header>

        <section className="mb-3 rounded-2xl border border-[#7a5a1f] bg-[#141004] p-2.5 md:p-3">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#f5c66b] md:text-base">مستني موافقتك</h2>
            <span className="text-[11px] text-[#b99a58]">
              {approvals === null ? "…" : `${toArabicDigits(approvals.length)} طلب`}
            </span>
          </div>
          {notice ? <p className="mb-2 rounded-xl bg-[#0c2a24] px-2 py-1 text-[11px] text-[#7ee7e0]">{notice}</p> : null}
          {approvals === null ? (
            <p className="text-[12px] text-[#c9b48a]">بيقرا الطلبات…</p>
          ) : approvals.length === 0 ? (
            <p className="text-[12px] text-[#c9b48a]">مفيش طلبات مستنية دلوقتي.</p>
          ) : (
            <ul className="space-y-2">
              {approvals.map((row) => (
                <li key={row.id} className="rounded-xl border border-[#5c451a] bg-[#1d1607] p-2.5">
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <span className="text-[10px] text-[#7ee7e0]">موظف {codeOf(row.agent_code)}</span>
                    <span className="text-[10px] text-[#e0a33c]">{row.status === "Pending" ? "مستني" : "اتقرر"}</span>
                  </div>
                  <p className="text-[12px] leading-5 text-[#f0e3c6]">{arabicOnly(row.summary ?? "") || "طلب موافقة"}</p>
                  <div className="mt-1.5 flex gap-2">
                    <button
                      type="button"
                      disabled={busy === row.id}
                      onClick={() => decide(row.id, "approve")}
                      className="min-h-[44px] flex-1 rounded-xl border border-[#1f6b62] bg-[#07231f] text-[12px] text-[#5eead4] disabled:opacity-60"
                    >
                      موافقة
                    </button>
                    <button
                      type="button"
                      disabled={busy === row.id}
                      onClick={() => decide(row.id, "reject")}
                      className="min-h-[44px] flex-1 rounded-xl border border-[#6b2f2f] bg-[#2a1010] text-[12px] text-[#f0a3a3] disabled:opacity-60"
                    >
                      رفض
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-2xl border border-[#1d3b46] bg-[#061620] p-2.5 md:p-3">
          {agents === null ? (
            <p className="text-[12px] text-[#8fb0c1]">بيقرا الحضور…</p>
          ) : desks.length === 0 ? (
            <p className="text-[12px] text-[#8fb0c1]">الحضور غير موصول دلوقتي.</p>
          ) : (
            <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
              {desks.map((desk, index) => (
                <Desk
                  key={`${desk.code || "بدون"}-${index}`}
                  agent={desk}
                  index={index}
                  approval={desk.code ? approvalByCode.get(desk.code) : undefined}
                  onDecide={decide}
                  busy={busy !== null}
                />
              ))}
            </ul>
          )}
        </section>

        <p className="mt-3 pb-1 text-center text-[10px] text-[#5f8296]">
          {stateAvailable ? "الحالة والمهام من القاعدة" : "الحالة والمهام غير موصولة"} · الأسماء والحضور من القاعدة · نسخة معاينة
        </p>
      </div>
    </main>
  );
}
