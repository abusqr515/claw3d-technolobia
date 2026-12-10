"use client";

/**
 * مركز تحكم تكنولوبيا — المرحلة أ: بيانات حقيقية وموافقات شغالة.
 *
 * كل حاجة على الشاشة بتيجي من القاعدة: agents_state للوكلاء، office_tasks
 * للمهام، approval_requests للموافقات. مفيش صف تجريبي ولا نص مكتوب سلفًا.
 * القرار بيتكتب في القاعدة فعلًا، وبعد الكتابة بنعيد القراءة ونعرض اللي اتخزن.
 *
 * الشريط الصوتي بيتبني في المرحلة اللي بعدها على /advisor-live وبوابة الصوت؛
 * لحد ما يشتغل مفيش زرار صوت على الشاشة، عشان مايبقاش فيه زرار مش موصول.
 */

import { useCallback, useEffect, useMemo, useState } from "react";

type AgentRow = Record<string, unknown>;
type TaskRow = Record<string, unknown>;
type ApprovalRow = {
  id: string;
  agent_code?: string | null;
  action_type?: string | null;
  summary?: string | null;
  created_at?: string | null;
};

const AR_DIGITS = ["٠", "١", "٢", "٣", "٤", "٥", "٦", "٧", "٨", "٩"];
const ar = (value: string | number): string => String(value).replace(/[0-9]/g, (d) => AR_DIGITS[Number(d)]);

const LATIN = /[A-Za-z][A-Za-z0-9_.\-]*/g;
const clean = (value: unknown, fallback = ""): string => {
  const text = String(value ?? "")
    .replace(LATIN, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text || fallback;
};

const pick = (row: Record<string, unknown>, keys: string[]): unknown => {
  for (const key of keys) {
    const value = row[key];
    if (value !== undefined && value !== null && String(value).trim() !== "") return value;
  }
  return undefined;
};

const STATE_LABEL: Record<string, string> = {
  running: "شغال",
  waiting: "مستني موافقة",
  error: "واقف",
  idle: "متاح",
};

const sceneOf = (status: string): keyof typeof STATE_LABEL => {
  const value = status.toLowerCase();
  if (value.includes("waiting") || value.includes("approval") || value.includes("pending")) return "waiting";
  if (value.includes("progress") || value.includes("running") || value.includes("active")) return "running";
  if (value.includes("fail") || value.includes("error")) return "error";
  return "idle";
};

const CHIP: Record<string, string> = {
  running: "bg-[#173d2a] text-[#7fe0a3] ring-[#2f8f5b]",
  waiting: "bg-[#3d3317] text-[#f0b64a] ring-[#a8792a]",
  error: "bg-[#3d1c1c] text-[#f08a8a] ring-[#8f3a3a]",
  idle: "bg-[#242438] text-[#a9a4c0] ring-[#4a4a66]",
};

export default function OfficeControlPage() {
  const [agents, setAgents] = useState<AgentRow[]>([]);
  const [tasks, setTasks] = useState<TaskRow[]>([]);
  const [rows, setRows] = useState<ApprovalRow[]>([]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [selected, setSelected] = useState("");
  const [title, setTitle] = useState("");
  const [sending, setSending] = useState(false);
  const [updated, setUpdated] = useState<string>("");

  const load = useCallback(async () => {
    try {
      const [stateRes, approvalRes] = await Promise.all([
        fetch("/api/office/state", { cache: "no-store" }),
        fetch("/api/office/needs-you", { cache: "no-store" }),
      ]);
      if (stateRes.ok) {
        const data = (await stateRes.json()) as { agents?: AgentRow[]; tasks?: TaskRow[] };
        if (Array.isArray(data.agents)) setAgents(data.agents);
        if (Array.isArray(data.tasks)) setTasks(data.tasks);
        setUpdated(new Date().toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" }));
      }
      if (approvalRes.ok) {
        const data = (await approvalRes.json()) as { rows?: ApprovalRow[] };
        setRows(Array.isArray(data.rows) ? data.rows : []);
      }
    } catch {
      /* keep the last good read on screen instead of blanking it */
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(load, 10000);
    return () => clearInterval(timer);
  }, [load]);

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
        if (!res.ok) setNote("القرار ماوصلش للقاعدة — جرّب تاني");
        else {
          setNote(decision === "approve" ? "تمت الموافقة واتكتبت في القاعدة" : "تم الرفض واتكتب في القاعدة");
          await load();
        }
      } catch {
        setNote("القرار ماوصلش للقاعدة — جرّب تاني");
      } finally {
        setBusy(null);
      }
    },
    [load],
  );

  const assign = useCallback(async () => {
    if (!selected || title.trim().length < 2) return;
    setSending(true);
    setNote("");
    try {
      const res = await fetch("/api/office/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ agent_code: selected, title: title.trim() }),
      });
      const data = (await res.json().catch(() => ({}))) as { task?: { title?: string; status?: string } };
      if (!res.ok || !data.task) {
        setNote("المهمة مااتكتبتش في القاعدة — جرّب تاني");
      } else {
        setNote(`المهمة اتكتبت على ${nameOf(selected)} وقريناها من القاعدة`);
        setTitle("");
        await load();
      }
    } catch {
      setNote("المهمة مااتكتبتش في القاعدة — جرّب تاني");
    } finally {
      setSending(false);
    }
  }, [load, selected, title]);

  const roster = useMemo(() => {
    const list: Array<{ code: string; name: string; role: string; state: keyof typeof STATE_LABEL; task: string }> = [];
    for (const row of agents) {
      const code = String(pick(row, ["agent_code", "agent_key", "code"]) ?? "").replace(/\s+/g, "").toUpperCase();
      const name = clean(pick(row, ["name_ar", "name"]));
      if (!code || !name) continue;
      const own = String(pick(row, ["status", "state"]) ?? "");
      list.push({
        code,
        name,
        role: clean(pick(row, ["role_ar", "role"]), "عضو الفريق"),
        state: sceneOf(own),
        task: clean(pick(row, ["current_task", "task"])),
      });
    }
    const order: Record<string, number> = { waiting: 0, running: 1, error: 2, idle: 3 };
    return list.sort((a, b) => (order[a.state] ?? 9) - (order[b.state] ?? 9));
  }, [agents]);

  const nameOf = useCallback(
    (code: string) => roster.find((item) => item.code === code.toUpperCase())?.name ?? "موظف المكتب",
    [roster],
  );

  const openTasks = tasks.filter((task) => {
    const payload = task.payload;
    if (payload && typeof payload === "object" && (payload as Record<string, unknown>).test === true) return false;
    const status = String(pick(task, ["status", "state"]) ?? "").toLowerCase();
    return status && !["done", "completed", "closed", "cancelled", "canceled"].includes(status);
  }).length;

  const counts = useMemo(() => {
    const base: Record<string, number> = { running: 0, waiting: 0, error: 0, idle: 0 };
    for (const item of roster) base[item.state] = (base[item.state] ?? 0) + 1;
    return base;
  }, [roster]);

  return (
    <main dir="rtl" className="mx-auto flex min-h-[100dvh] w-full max-w-[520px] flex-col bg-[#14141f] text-[#f3efe6]">
      <header className="sticky top-0 z-10 border-b border-[#2e2e44] bg-[#14141f]/97 px-3 py-2 backdrop-blur">
        <div className="flex items-center justify-between">
          <h1 className="text-[15px] font-bold">مركز تحكم تكنولوبيا</h1>
          <span className="text-[10px] text-[#8d8878]">{updated ? `آخر قراءة ${updated}` : "بيقرا…"}</span>
        </div>
        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-[#b9b4a6]">
          <span>{ar(roster.length)} في المكتب</span>
          <span className="text-[#7fe0a3]">{ar(counts.running)} شغال</span>
          <span className="text-[#f0b64a]">{ar(rows.length)} مستني موافقتك</span>
          <span>{ar(openTasks)} مهمة مفتوحة</span>
        </div>
      </header>

      {note ? (
        <p className="mx-3 mt-2 rounded-lg bg-[#23233a] px-2 py-1 text-[11px] text-[#9fe0b4]">{note}</p>
      ) : null}

      <section className="px-3 pt-3">
        <h2 className="mb-1 text-[13px] font-bold text-[#f0b64a]">مستني موافقتك</h2>
        {rows.length === 0 ? (
          <p className="rounded-lg bg-[#1d1d2e] px-2 py-3 text-center text-[11px] text-[#8d8878]">
            مفيش طلبات معلقة دلوقتي
          </p>
        ) : (
          rows.map((row) => {
            const code = String(row.agent_code ?? "").toUpperCase();
            return (
              <article key={row.id} className="mb-2 rounded-xl bg-[#1d1d2e] p-2 ring-1 ring-[#2e2e44]">
                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-bold">{nameOf(code)}</span>
                  <span className="text-[10px] text-[#8d8878]">{clean(row.action_type, "طلب")}</span>
                </div>
                <p className="mt-1 text-[12px] leading-5 text-[#ded9cc]">
                  {clean(row.summary, "طلب موافقة على خطوة")}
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
          })
        )}
      </section>

      <section className="px-3 pt-2">
        <h2 className="mb-1 text-[13px] font-bold text-[#9fc7f0]">الوكلاء</h2>
        <ul className="overflow-hidden rounded-xl ring-1 ring-[#2e2e44]">
          {roster.slice(0, 14).map((item) => (
            <li key={item.code} className="flex items-start gap-2 border-b border-[#242438] bg-[#1a1a29] px-2 py-2 last:border-b-0">
              <span className={`mt-[2px] shrink-0 rounded-md px-1 py-[1px] text-[10px] ring-1 ${CHIP[item.state]}`}>
                {STATE_LABEL[item.state]}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[12px] font-bold">{item.name}</span>
                <span className="block truncate text-[10px] text-[#8d8878]">{item.role}</span>
                {item.task ? <span className="mt-[2px] block text-[11px] text-[#ded9cc]">{item.task}</span> : null}
              </span>
            </li>
          ))}
          {roster.length === 0 ? (
            <li className="bg-[#1a1a29] px-2 py-3 text-center text-[11px] text-[#8d8878]">بيقرا الوكلاء…</li>
          ) : null}
        </ul>
        {roster.length > 14 ? (
          <p className="mt-1 text-[10px] text-[#8d8878]">بيظهر {ar(14)} من {ar(roster.length)}</p>
        ) : null}
      </section>

      <section className="px-3 pt-3 pb-6">
        <h2 className="mb-1 text-[13px] font-bold text-[#c9a6f0]">وزّع مهمة</h2>
        <div className="rounded-xl bg-[#1d1d2e] p-2 ring-1 ring-[#2e2e44]">
          <select
            value={selected}
            onChange={(event) => setSelected(event.target.value)}
            className="mb-2 w-full rounded-lg bg-[#242438] px-2 py-2 text-[12px] text-[#f3efe6]"
          >
            <option value="">اختار وكيل</option>
            {roster.map((item) => (
              <option key={item.code} value={item.code}>
                {item.name}
              </option>
            ))}
          </select>
          <textarea
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            rows={2}
            placeholder="اكتب المهمة"
            className="w-full resize-none rounded-lg bg-[#242438] px-2 py-2 text-[12px] text-[#f3efe6] placeholder:text-[#6f6a7d]"
          />
          <button
            type="button"
            disabled={sending || !selected || title.trim().length < 2}
            onClick={() => void assign()}
            className="mt-2 w-full rounded-lg bg-[#4b3a8f] py-2 text-[12px] font-bold text-white disabled:opacity-40"
          >
            {sending ? "بيوزّع…" : "وزّع"}
          </button>
        </div>
      </section>
    </main>
  );
}
