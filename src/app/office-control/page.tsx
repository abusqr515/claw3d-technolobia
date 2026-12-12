"use client";

/**
 * مركز تحكم تكنولوبيا — واجهة HUD.
 *
 * المرحلة أ: الشكل المستقبلي + البيانات الحقيقية + الموافقات اللي بتكتب في القاعدة.
 * الكرة في النص هي مدخل الصوت، ولسه مش موصولة، ومكتوب عليها كده صريح لحد ما
 * المرحلة اللي بعدها توصّلها.
 *
 * كل رقم على الشاشة مقروء من القاعدة: agents_state للوكلاء، office_tasks
 * للمهام، approval_requests للموافقات. مفيش صف تجريبي ولا رقم مخترع.
 */

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { VoiceBar } from "./voice-bar";
import { SalesBlock } from "./sales-block";

type AgentRow = Record<string, unknown>;
type TaskRow = Record<string, unknown>;
type ApprovalRow = {
  id: string;
  task_id: string;
  result_id: string;
  attempt: number;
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
    .replace(/[()[\]{}<>«»]/g, " ")
    .replace(/[·•|/\\]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s،,؛;:.\-]+|[\s،,؛;:.\-]+$/g, "")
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

type Scene = "running" | "waiting" | "error" | "idle";

const STATE_LABEL: Record<Scene, string> = {
  running: "شغال",
  waiting: "مستني",
  error: "واقف",
  idle: "متاح",
};

const STATE_COLOR: Record<Scene, string> = {
  running: "#5cf2b0",
  waiting: "#f7c25a",
  error: "#ff7a7a",
  idle: "#7fa8d8",
};

const sceneOf = (status: string): Scene => {
  const value = status.toLowerCase();
  if (value.includes("waiting") || value.includes("approval") || value.includes("pending")) return "waiting";
  if (value.includes("progress") || value.includes("running") || value.includes("active")) return "running";
  if (value.includes("fail") || value.includes("error")) return "error";
  return "idle";
};

const HUD_CSS = `
.hud-root {
  position: relative;
  background: #04070d;
  color: #cfe9ff;
  font-family: ui-sans-serif, system-ui, "Segoe UI", Tahoma, sans-serif;
  isolation: isolate;
}
.hud-bg {
  position: fixed; inset: 0; z-index: 0; pointer-events: none;
  background:
    radial-gradient(60% 42% at 50% 8%, rgba(40,140,220,0.20), transparent 70%),
    radial-gradient(50% 40% at 12% 82%, rgba(120,80,220,0.16), transparent 72%),
    radial-gradient(46% 38% at 92% 62%, rgba(0,180,190,0.12), transparent 70%),
    #04070d;
}
.hud-grid {
  position: fixed; inset: 0; z-index: 0; pointer-events: none; opacity: 0.30;
  background-image:
    linear-gradient(rgba(70,150,210,0.16) 1px, transparent 1px),
    linear-gradient(90deg, rgba(70,150,210,0.16) 1px, transparent 1px);
  background-size: 26px 26px;
  mask-image: radial-gradient(70% 60% at 50% 35%, #000 30%, transparent 85%);
  -webkit-mask-image: radial-gradient(70% 60% at 50% 35%, #000 30%, transparent 85%);
}
.hud-scan {
  position: fixed; inset: 0; z-index: 0; pointer-events: none; opacity: 0.5;
  background: repeating-linear-gradient(180deg, rgba(120,200,255,0.045) 0 1px, transparent 1px 3px);
  animation: hud-scan 9s linear infinite;
}
@keyframes hud-scan { from { background-position-y: 0; } to { background-position-y: 60px; } }
.hud-title { color: #eaf6ff; text-shadow: 0 0 14px rgba(90,190,255,0.55); letter-spacing: 0.02em; }
.hud-clock { color: #8fd0ff; text-shadow: 0 0 10px rgba(90,190,255,0.5); }
.hud-dot { background: #5cf2b0; box-shadow: 0 0 8px #5cf2b0; animation: hud-blink 1.8s ease-in-out infinite; }
@keyframes hud-blink { 0%,100% { opacity: 1; } 50% { opacity: 0.25; } }
.hud-section { color: #8fd0ff; text-shadow: 0 0 10px rgba(70,170,255,0.35); }
.hud-tile {
  position: relative;
  border: 1px solid rgba(80,170,235,0.22);
  border-radius: 12px;
  background: linear-gradient(180deg, rgba(12,32,52,0.75), rgba(6,16,28,0.72));
  box-shadow: inset 0 0 22px rgba(40,140,220,0.10), 0 0 0 1px rgba(10,30,50,0.5);
  padding: 7px 9px;
  backdrop-filter: blur(6px);
}
.hud-figure { text-shadow: 0 0 16px currentColor; line-height: 1.15; }
.hud-panel {
  position: relative;
  border: 1px solid rgba(80,170,235,0.20);
  border-radius: 14px;
  background: linear-gradient(180deg, rgba(10,26,44,0.78), rgba(5,13,24,0.82));
  box-shadow: inset 0 0 26px rgba(40,140,220,0.10), 0 0 18px rgba(20,80,140,0.10);
  backdrop-filter: blur(7px);
}
.hud-chip {
  border: 1px solid rgba(90,190,255,0.32);
  border-radius: 999px;
  padding: 1px 7px;
  color: #8fd0ff;
  background: rgba(12,40,64,0.7);
}
.hud-btn { border-radius: 10px; border: 1px solid transparent; transition: transform 0.12s ease, box-shadow 0.2s ease; }
.hud-btn:active { transform: scale(0.985); }
.hud-btn-go {
  color: #04120c;
  background: linear-gradient(180deg, #74ffc2, #2ecf8b);
  box-shadow: 0 0 18px rgba(70,240,170,0.35), inset 0 0 12px rgba(255,255,255,0.25);
}
.hud-btn-stop {
  color: #2a0707;
  background: linear-gradient(180deg, #ff9b9b, #e05c5c);
  box-shadow: 0 0 18px rgba(240,90,90,0.30), inset 0 0 12px rgba(255,255,255,0.20);
}
.hud-input {
  border: 1px solid rgba(80,170,235,0.25);
  border-radius: 10px;
  background: rgba(6,18,30,0.9);
  color: #dff0ff;
  outline: none;
}
.hud-input:focus { border-color: rgba(110,210,255,0.55); box-shadow: 0 0 0 2px rgba(60,160,230,0.18); }
.orb-wrap {
  position: relative;
  display: grid;
  place-items: center;
  width: 150px; height: 150px;
}
.hud-links {
  position: relative; z-index: 9;
  width: 100%; height: 32px; margin-top: -4px;
  opacity: 0.6;
}
.hud-links path {
  fill: none; stroke: rgba(90,190,255,0.35); stroke-width: 0.8;
  stroke-dasharray: 4 5; animation: hud-flow 6s linear infinite;
}
.hud-links circle { fill: rgba(120,230,255,0.9); }
@keyframes hud-flow { to { stroke-dashoffset: -54; } }
.hud-panel::before, .hud-tile::before {
  content: ""; position: absolute; inset: 4px; border-radius: 10px;
  border-top: 1px solid rgba(120,220,255,0.16);
  border-right: 1px solid rgba(120,220,255,0.09);
  pointer-events: none;
}
.orb-core {
  width: 92px; height: 92px; border-radius: 999px;
  background:
    radial-gradient(circle at 34% 30%, rgba(220,250,255,0.95), rgba(70,190,255,0.75) 42%, rgba(20,90,160,0.55) 70%, rgba(6,24,44,0.2) 100%);
  box-shadow: 0 0 40px rgba(80,200,255,0.55), 0 0 90px rgba(40,140,230,0.35), inset 0 0 26px rgba(255,255,255,0.35);
  animation: orb-breathe 3.4s ease-in-out infinite;
}
@keyframes orb-breathe {
  0%,100% { transform: scale(1); filter: brightness(1); }
  50% { transform: scale(1.07); filter: brightness(1.18); }
}
.orb-ring {
  position: absolute; border-radius: 999px; border: 1px solid rgba(110,205,255,0.45);
}
.orb-ring-1 { width: 128px; height: 128px; border-style: dashed; animation: orb-spin 14s linear infinite; }
.orb-ring-2 { width: 162px; height: 162px; border-color: rgba(150,120,255,0.35); animation: orb-spin 22s linear infinite reverse; }
@keyframes orb-spin { to { transform: rotate(360deg); } }
.orb-glow {
  position: absolute; width: 210px; height: 210px; border-radius: 999px;
  background: radial-gradient(circle, rgba(70,180,255,0.22), transparent 62%);
  animation: orb-breathe 3.4s ease-in-out infinite;
}
.orb-live { border-color: rgba(120,255,210,0.65); animation-duration: 4s; }
.orb-core-live { animation-duration: 1.6s; box-shadow: 0 0 52px rgba(120,255,210,0.6), 0 0 110px rgba(40,200,180,0.4), inset 0 0 30px rgba(255,255,255,0.45); }
.orb-glow-live { background: radial-gradient(circle, rgba(110,255,210,0.30), transparent 62%); animation-duration: 1.8s; }
@media (prefers-reduced-motion: reduce) {
  .orb-core, .orb-glow, .orb-ring-1, .orb-ring-2, .hud-scan, .hud-dot { animation: none; }
}
`;

/** رقم بيمشي لهدفه بدل ما ينط — إحساس لحظي من غير كذب في القيمة. */
function useTween(target: number, ms = 500): number {
  const [value, setValue] = useState(target);
  const fromRef = useRef(target);
  useEffect(() => {
    const from = fromRef.current;
    if (from === target) return;
    const started = performance.now();
    let frame = 0;
    const step = () => {
      const t = Math.min(1, (performance.now() - started) / ms);
      const eased = 1 - Math.pow(1 - t, 3);
      setValue(Math.round(from + (target - from) * eased));
      if (t < 1) frame = requestAnimationFrame(step);
      else fromRef.current = target;
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [target, ms]);
  return value;
}

export default function OfficeControlPage() {
  // Hold legacy callers until a future verified profile makes non-isolated mode explicit.
  const isolated = true;
  const [agents, setAgents] = useState<AgentRow[]>([]);
  const [tasks, setTasks] = useState<TaskRow[]>([]);
  const [rows, setRows] = useState<ApprovalRow[]>([]);
  const reviewKeys = useRef(new Map<string,string>());
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [selected, setSelected] = useState("");
  const [title, setTitle] = useState("");
  const [sending, setSending] = useState(false);
  const [work, setWork] = useState<{open:number;waiting:number;byStatus:Record<string,number>} | null>(null);
  const [updated, setUpdated] = useState("");
  const [coordOpen, setCoordOpen] = useState(0);
  const [reviewer, setReviewer] = useState<{ name: string; email: string } | null>(null);
  const [authOpen, setAuthOpen] = useState(false);
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [authNote, setAuthNote] = useState("");
  const [commands, setCommands] = useState<Array<{ id: string; kind: string; ok: boolean; summary: string; at: string }>>([]);
  const [clock, setClock] = useState("");
  // عمر لقطة المحرك بالدقايق: «قراءة حية» مش تتقال على بيانات قديمة.
  const [snapAgeMin, setSnapAgeMin] = useState<number | null>(null);
  const router = useRouter();

  // البريف المقيس: مصدر أرقام الكروت الأربعة. مفيش رقم من لقطة الإنجن ولا من عدّ محلي.
  const [brief, setBrief] = useState<{
    crew: number;
    working: number;
    waiting: number;
    open: number;
    openRows: number;
    byStatus: Record<string, number>;
    seats: number;
    agentsTotal: number;
  } | null>(null);
  useEffect(() => {
    let alive = true;
    const pull = async () => {
      try {
        if (isolated) return;
        const res = await fetch("/api/office/brief", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as {
          agents?: unknown[];
          agents_working?: { value?: number | null };
          pending_approvals?: { value?: number | null };
          open_tasks?: { value?: number | null };
          open_task_rows_total?: { value?: number | null };
          open_tasks_by_status?: Record<string, number>;
          agents_seats?: { value?: number | null };
          agents_total?: { value?: number | null };
        };
        if (!alive) return;
        setBrief({
          crew: Array.isArray(data.agents) ? data.agents.length : 0,
          working: Number(data.agents_working?.value ?? 0),
          waiting: Number(data.pending_approvals?.value ?? 0),
          open: Number(data.open_tasks?.value ?? 0),
          openRows: Number(data.open_task_rows_total?.value ?? 0),
          byStatus: data.open_tasks_by_status ?? {},
          seats: Number(data.agents_seats?.value ?? 0),
          agentsTotal: Number(data.agents_total?.value ?? 0),
        });
      } catch {
        /* سايبين «—» زي ما هي لحد ما البريف يرجع */
      }
    };
    void pull();
    const timer = setInterval(() => void pull(), 60000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  const load = useCallback(async () => {
    const clearWork = () => { setAgents([]); setTasks([]); setRows([]); setWork(null); setUpdated(""); };
    try {
      const [snapshot, inboxRes, execRes] = await Promise.all([
        fetch("/api/office/work-state", { cache: "no-store" }).catch(() => null),
        (isolated ? null : fetch("/api/office/agent-inbox", { cache: "no-store" }).catch(() => null)),
        (isolated ? null : fetch("/api/office/exec-command", { cache: "no-store" }).catch(() => null)),
      ]);
      const sessionRes = await fetch("/api/office/reviewer-session", { cache: "no-store" }).catch(() => null);
      if (sessionRes?.ok) {
        const session = (await sessionRes.json().catch(() => null)) as { signedIn?: boolean; name?: string; email?: string } | null;
        setReviewer(session?.signedIn && session.name ? { name: session.name, email: String(session.email ?? "") } : null);
      }
      if (snapshot?.ok) {
        const data = await snapshot.json() as { available: boolean; agents: AgentRow[]; tasks: TaskRow[]; rows: ApprovalRow[]; counts: {open:number;waiting:number;working?:number;byStatus:Record<string,number>} };
        if (data.available) {
          setAgents(data.agents); setTasks(data.tasks); setRows(data.rows); setWork(data.counts);
          setUpdated(new Date().toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" }));
        } else clearWork();
      } else clearWork();
      if (inboxRes?.ok) {
        const data = (await inboxRes.json()) as { count?: number };
        setCoordOpen(typeof data.count === "number" ? data.count : 0);
      }
      if (!isolated) try {
        const syncRes = await fetch("/api/office/engine-sync", { cache: "no-store" });
        if (syncRes.ok) {
          const sync = (await syncRes.json()) as { last?: { at?: string } };
          const at = sync.last?.at ? Date.parse(sync.last.at) : NaN;
          setSnapAgeMin(Number.isFinite(at) ? Math.max(0, Math.round((Date.now() - at) / 60000)) : null);
        }
      } catch {
        /* العمر بيسيب آخر قيمة معروفة بدل ما يتصفر */
      }
      if (execRes?.ok) {
        const data = (await execRes.json()) as { recent?: Array<{ id: string; kind: string; ok: boolean; summary: string; at: string }> };
        setCommands(Array.isArray(data.recent) ? data.recent.slice(0, 5) : []);
      }
    } catch {
      clearWork();
    }
  }, []);

  useEffect(() => {
    void load();
    const poll = setInterval(load, 8000);
    const sync = setInterval(() => {
      if (!isolated) void fetch("/api/office/engine-sync", { method: "POST", cache: "no-store" }).catch(() => undefined);
    }, 60000);
    if (!isolated) void fetch("/api/office/engine-sync", { method: "POST", cache: "no-store" }).catch(() => undefined);
    const tick = setInterval(() => {
      setClock(new Date().toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit", second: "2-digit" }));
    }, 1000);
    return () => {
      clearInterval(poll);
      clearInterval(sync);
      clearInterval(tick);
    };
  }, [load]);

  // الكراسي الحقيقية بس (W01..E08): وكلاء المهام الداخليين مش موظفين ومش بيظهروا.
  const SEAT_CODE = /^[WE][0-9]{2}$/;

  // «شغال» من الشغل الحقيقي: مهمة In_Progress على الوكيل أو مهمة حالية مكتوبة عليه.
  const busyCodes = useMemo(() => {
    const set = new Set<string>();
    for (const task of tasks) {
      const status = String(pick(task, ["status", "state"]) ?? "").toLowerCase();
      if (!status.includes("progress")) continue;
      const code = String(pick(task, ["agent_code", "agent_key"]) ?? "").replace(/\s+/g, "").toUpperCase();
      if (code) set.add(code);
    }
    return set;
  }, [tasks]);

  const reviewed = useMemo(
    () => tasks.filter((task) => String((task as { reviewer_name?: string | null }).reviewer_name ?? "").trim() !== "").slice(0, 4),
    [tasks],
  );

  const roster = useMemo(() => {
    const list: Array<{ code: string; name: string; role: string; state: Scene; task: string }> = [];
    const seen = new Set<string>();
    for (const row of agents) {
      const code = String(pick(row, ["agent_code", "agent_key", "code"]) ?? "").replace(/\s+/g, "").toUpperCase();
      const name = clean(pick(row, ["name_ar", "name"]));
      if (!code || !name || seen.has(code)) continue;
      if (!SEAT_CODE.test(code)) continue;
      seen.add(code);
      const task = clean(pick(row, ["current_task", "task"]));
      const declared = sceneOf(String(pick(row, ["status", "state"]) ?? ""));
      const state: Scene = declared === "idle" && (busyCodes.has(code) || Boolean(task)) ? "running" : declared;
      list.push({
        code,
        name,
        role: clean(pick(row, ["role_ar", "role"]), "عضو الفريق"),
        state,
        task,
      });
    }
    const order: Record<Scene, number> = { waiting: 0, running: 1, error: 2, idle: 3 };
    return list.sort((a, b) => order[a.state] - order[b.state]);
  }, [agents, busyCodes]);

  // مساعدين خارجيين: صفوف حقيقية في agents_state مش كراسي موظفين (مش W/E) وليها كود.
  const helpers = useMemo(() => {
    const out: Array<{ code: string; name: string; role: string; state: Scene; task: string }> = [];
    const seen = new Set<string>();
    for (const row of agents) {
      const code = String(pick(row, ["agent_code", "agent_key", "code"]) ?? "").replace(/\s+/g, "").toUpperCase();
      const name = clean(pick(row, ["name_ar", "name"]));
      if (!code || !name || seen.has(code)) continue;
      if (!/^[A-Z][0-9]{1,2}$/.test(code)) continue;
      if (SEAT_CODE.test(code)) continue;
      seen.add(code);
      out.push({
        code,
        name,
        role: clean(pick(row, ["role_ar", "role"]), "مساعد خارجي"),
        state: sceneOf(String(pick(row, ["status", "state"]) ?? "")),
        task: clean(pick(row, ["current_task", "task"])),
      });
    }
    return out;
  }, [agents]);

  const counts = useMemo(() => {
    const base: Record<Scene, number> = { running: 0, waiting: 0, error: 0, idle: 0 };
    for (const item of roster) base[item.state] += 1;
    return base;
  }, [roster]);

  // المهام المفتوحة المميزة: نفس العنوان على نفس الوكيل بيتحسب مرة واحدة.
  const openTasks = useMemo(() => {
    const seen = new Set<string>();
    for (const task of tasks) {
      const payload = task.payload;
      if (payload && typeof payload === "object" && (payload as Record<string, unknown>).test === true) continue;
      const status = String(pick(task, ["status", "state"]) ?? "").toLowerCase();
      if (!status || ["done", "completed", "closed", "cancelled", "canceled"].includes(status)) continue;
      const title = clean(pick(task, ["title", "name"]));
      const code = String(pick(task, ["agent_code"]) ?? "").toUpperCase();
      if (!title) continue;
      seen.add(`${title}::${code}`);
    }
    return seen.size;
  }, [tasks]);

  const nameOf = useCallback(
    (code: string) => roster.find((item) => item.code === code.toUpperCase())?.name ?? "موظف المكتب",
    [roster],
  );

  const decide = useCallback(
    async (row: ApprovalRow, decision: "approve" | "reject") => {
      const {id,task_id,result_id,attempt}=row;
      const fingerprint=JSON.stringify([id,task_id,result_id,attempt,decision]);
      let idempotency_key=reviewKeys.current.get(fingerprint);
      if (!idempotency_key) { idempotency_key=crypto.randomUUID(); reviewKeys.current.set(fingerprint,idempotency_key); }
      setBusy(id);
      setNote("");
      try {
        const res = await fetch("/api/office/work-review", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id, task_id, result_id, attempt, decision, idempotency_key }),
        });
        if (res.status === 401) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          if (body.error === "reviewer_signin_required") { setAuthOpen(true); setAuthNote("ادخل بحسابك الأول، والقرار يتسجل باسمك"); }
          else setNote("الجلسة انتهت. ادخل تاني.");
        }
        else if (res.status === 409) { setNote("النتيجة اتغيّرت أو لم تُسلّم للمراجعة. لم يتسجل قرار."); await load(); }
        else if (!res.ok) setNote("لم يتأكد تسجيل القرار. لا تعتبره منفذًا.");
        else {
          setNote(decision === "approve" ? "القرار اتكتب في القاعدة" : "الرفض اتكتب في القاعدة");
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

  const signIn = useCallback(async () => {
    if (authBusy || !authEmail.trim() || authPassword.length < 8) return;
    setAuthBusy(true);
    setAuthNote("");
    try {
      const res = await fetch("/api/office/reviewer-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: authEmail.trim(), password: authPassword }),
      });
      if (res.status === 401) setAuthNote("البريد أو كلمة السر غير صحيحة");
      else if (!res.ok) setAuthNote("الدخول غير متاح في هذه البيئة");
      else {
        const data = (await res.json().catch(() => ({}))) as { name?: string };
        setReviewer({ name: String(data.name ?? "مراجع"), email: authEmail.trim() });
        setAuthPassword("");
        setAuthOpen(false);
        await load();
      }
    } catch {
      setAuthNote("الدخول ماوصلش — جرّب تاني");
    } finally {
      setAuthBusy(false);
    }
  }, [authBusy, authEmail, authPassword, load]);

  const assign = useCallback(async () => {
    if (isolated || !selected || title.trim().length < 2) return;
    setSending(true);
    setNote("");
    try {
      const res = await fetch("/api/office/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ agent_code: selected, title: title.trim() }),
      });
      const data = (await res.json().catch(() => ({}))) as { task?: { title?: string } };
      if (!res.ok || !data.task) setNote("المهمة مااتكتبتش — جرّب تاني");
      else {
        setNote(`المهمة اتكتبت في القاعدة للوكيل ${nameOf(selected)} وقريناها`);
        setTitle("");
        await load();
      }
    } catch {
      setNote("المهمة مااتكتبتش — جرّب تاني");
    } finally {
      setSending(false);
    }
  }, [load, nameOf, selected, title]);

  // أرقام الكروت من مصدر واحد بس: البريف المقيس من الصفوف الحقيقية.
  // لو البريف لسه مجاش، الشاشة بتقول «—» بدل ما تعرض رقم من مصدر تاني.
  const running = work ? (work as { working?: number }).working ?? 0 : null;
  const waiting = work?.waiting ?? null;
  const opened = work?.open ?? null;
  // الرقم الكبير = المهام المفتوحة المتميزة. تحته صفوف القاعدة قبل الدمج
  // (مش مخفية)، وتحتها التفكيك بالحالة.
  const openRowCount = work?.open ?? null;
  const openByStatus = work?.byStatus ?? {};
  // «في المكتب» = أصحاب الكراسي (نفس اللي المحرك بيستقبله في agents).
  // تحته كل صفوف agents_state، والفرق هو وكلاء المهام الداخلية.
  const seatCount = brief ? brief.seats : null;
  const agentsTotal = brief ? brief.agentsTotal : null;
  const taskAgents = seatCount !== null && agentsTotal !== null ? agentsTotal - seatCount : null;

  return (
    <main dir="rtl" className="hud-root mx-auto h-[100dvh] w-full max-w-[520px] overflow-y-auto overflow-x-hidden px-3 pb-24 lg:max-w-[1040px]">
      <style>{HUD_CSS}</style>
      <div className="hud-bg" aria-hidden="true" />
      <div className="hud-grid" aria-hidden="true" />
      <div className="hud-scan" aria-hidden="true" />

      <header className="relative z-10 flex items-center justify-between pt-3">
        <div>
          <p className="text-[10px] tracking-[0.35em] text-[#4f7fa8]">تكنولوبيا</p>
          <h1 className="hud-title text-[17px] font-bold">مركز التحكم</h1>
        </div>
        <div className="text-left">
          <p className="hud-clock text-[13px] tabular-nums">{clock || "—"}</p>
          <p className="flex items-center gap-1 text-[9px] text-[#4f7fa8]">
            <span
              className="hud-dot inline-block h-[6px] w-[6px] rounded-full"
              style={snapAgeMin !== null && snapAgeMin > 5 ? { background: "#f7c25a" } : undefined}
            />
            {snapAgeMin === null
              ? (updated ? "حالة من قاعدة الاختبار" : "القراءة غير متاحة")
              : snapAgeMin <= 5
                ? "قراءة حية"
                : `آخر تحديث من ${ar(snapAgeMin)} دقيقة`}
          </p>
        </div>
      </header>

      {isolated ? <p className="hud-panel relative z-10 mt-3 p-3">الصوت والمستشار غير متاحين في هذه البيئة</p> : <VoiceBar
        onAction={() => void load()}
        onGo={(page) => router.push(page === "advisor" ? "/advisor-live" : "/office-wa")}
      />}

      <section className="relative z-10 mt-4 grid grid-cols-2 gap-2 lg:grid-cols-4">
        {(
          [
            {
              // «في المكتب» كان بيدّي رقمين متضاربين مع المشهد (٨ على الأرض).
              // ده عدد أصحاب الكراسي بالظبط، ومش بيدّعي حضور حد.
              label: "أصحاب الكراسي",
              value: seatCount,
              tone: "#9fd4ff",
              sub: agentsTotal === null ? null : `${ar(agentsTotal)} صف في القاعدة`,
              sub2: taskAgents === null ? undefined : `${ar(taskAgents)} وكيل مهام داخلي`,
            },
            { label: "شغال دلوقتي", value: running, tone: "#5cf2b0" },
            { label: "مستني موافقة", value: waiting, tone: "#f7c25a" },
            {
              label: "مهمة مفتوحة",
              value: opened,
              tone: "#c9a6f0",
              sub: openRowCount === null ? null : `${ar(openRowCount)} صف في القاعدة`,
              sub2: work ? `${ar(openByStatus.ready ?? 0)} جاهزة · ${ar(openByStatus.in_progress ?? 0)} شغّالة · ${ar(openByStatus.waiting_approval ?? 0)} موافقة` : undefined,
            },
          ] as { label: string; value: number | null; tone: string; sub?: string | null; sub2?: string }[]
        ).map((tile) => (
          <div key={tile.label} className="hud-tile">
            <p className="text-[14px] font-medium leading-tight tracking-normal text-[#9cc4e2]">{tile.label}</p>
            <p className="hud-figure text-[22px] font-bold tabular-nums" style={{ color: tile.tone }}>
              {tile.value === null ? "—" : tile.value === 0 ? "صفر" : ar(tile.value)}
            </p>
            {tile.sub ? <p className="text-[11px] leading-tight tracking-normal text-[#7ba9cc]">{tile.sub}</p> : null}
            {tile.sub2 ? <p className="text-[11px] leading-tight tracking-normal text-[#6695ba]">{tile.sub2}</p> : null}
          </div>
        ))}
      </section>

      {isolated ? <p className="hud-panel relative z-10 mt-3 p-3">مصادر المبيعات غير متاحة في هذه البيئة</p> : <SalesBlock />}

      <svg className="hud-links" viewBox="0 0 390 40" preserveAspectRatio="none" aria-hidden="true">
        <path d="M195 0 L60 40" />
        <path d="M195 0 L330 40" />
        <path d="M195 0 L195 40" />
        <circle cx="195" cy="37" r="1.8" />
        <circle cx="60" cy="37" r="1.8" />
        <circle cx="330" cy="37" r="1.8" />
      </svg>

      {note ? (
        <p className="relative z-10 mt-3 rounded-lg border border-[#1f4a37] bg-[#07160f]/90 px-2 py-1 text-[11px] text-[#7fe0a3]">
          {note}
        </p>
      ) : null}

      {coordOpen > 0 ? (
        <p className="relative z-10 mt-3 flex items-center justify-between rounded-lg border border-[#3a4f7a] bg-[#0a1424]/90 px-2 py-1 text-[11px] text-[#9fc4f0]">
          <span>سؤال مفتوح للمنسق</span>
          <span className="hud-chip text-[10px]">{ar(coordOpen)}</span>
        </p>
      ) : null}

      {commands.length > 0 ? (
        <section className="relative z-10 mt-4">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="hud-section text-[12px] font-bold">آخر الأوامر المنفذة</h2>
            <span className="text-[10px] text-[#4f7fa8]">{ar(commands.length)} أمر</span>
          </div>
          <ul className="hud-panel px-2 py-1">
            {commands.map((row) => (
              <li key={row.id} className="flex items-start gap-1 border-b border-[#132437] py-[3px] text-[10px] leading-5 last:border-0">
                <span className={row.ok ? "text-[#7fe0a3]" : "text-[#ff9b9b]"}>{row.ok ? "✓" : "✕"}</span>
                <span className="flex-1 text-[#b9d6ee]">{clean(row.summary, "أمر")}</span>
                <span className="text-[#4f7fa8]">
                  {new Date(row.at).toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" })}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="relative z-10 mt-4">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="hud-section text-[12px] font-bold">مستني موافقتك</h2>
          <span className="text-[10px] text-[#4f7fa8]">{work ? `${ar(rows.length)} طلب` : "غير متاح"}</span>
        </div>
        <p className="mb-2 text-[10px] text-[#7fa8d8]">
          {reviewer ? `المراجع: ${reviewer.name}` : "مش داخل — القرار محتاج حساب"}{reviewer ? null : " "}
          {reviewer ? null : (
            <button type="button" onClick={() => setAuthOpen(true)} className="mr-2 text-[10px] text-[#7fe0a3] underline">
              دخول
            </button>
          )}
        </p>
        {authOpen ? (
          <div className="hud-panel mb-2 p-2">
            <p className="text-[11px] text-[#9fc4f0]">القرار بيتسجل باسم اللي بيدخل. اكتب بريدك وكلمة السر.</p>
            <input
              type="email"
              value={authEmail}
              onChange={(event) => setAuthEmail(event.target.value)}
              placeholder="البريد"
              autoComplete="username"
              className="hud-input mt-2 w-full px-2 py-[6px] text-[12px] placeholder:text-[#3d6482]"
            />
            <input
              type="password"
              value={authPassword}
              onChange={(event) => setAuthPassword(event.target.value)}
              placeholder="كلمة السر"
              autoComplete="current-password"
              className="hud-input mt-1 w-full px-2 py-[6px] text-[12px] placeholder:text-[#3d6482]"
            />
            <button
              type="button"
              disabled={authBusy || !authEmail.trim() || authPassword.length < 8}
              onClick={() => void signIn()}
              className="hud-btn hud-btn-go mt-2 w-full py-[7px] text-[12px] font-bold disabled:opacity-40"
            >
              {authBusy ? "بيدخل…" : "دخول"}
            </button>
            {authNote ? <p className="mt-1 text-[10px] text-[#f7c25a]">{authNote}</p> : null}
          </div>
        ) : null}
        {!work ? (
          <p className="hud-panel px-2 py-3 text-center text-[11px] text-[#4f7fa8]">تعذّرت قراءة حالة المهام والموافقات</p>
        ) : rows.length === 0 ? (
          <p className="hud-panel px-2 py-3 text-center text-[11px] text-[#4f7fa8]">مفيش طلبات معلقة</p>
        ) : (
          rows.map((row) => {
            const code = String(row.agent_code ?? "").toUpperCase();
            return (
              <article key={row.id} className="hud-panel mb-2 p-2">
                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-bold text-[#e8f4ff]">{nameOf(code)}</span>
                  <span className="hud-chip text-[9px]">{clean(row.action_type, "طلب")}</span>
                </div>
                <p className="mt-1 text-[12px] leading-5 text-[#b9d6ee]">{clean(row.summary, "طلب موافقة على خطوة")}</p>
                {(() => {
                  const to = String((row as { meta?: Record<string, unknown> | null }).meta?.recipient ?? "").trim();
                  return to ? <p className="mt-1 text-[10px] text-[#7fa8d8]">إلى: {to}</p> : null;
                })()}
                <div className="mt-2 flex gap-2">
                  <button
                    type="button"
                    disabled={busy === row.id}
                    onClick={() => void decide(row, "approve")}
                    className="hud-btn hud-btn-go flex-1 py-[7px] text-[12px] font-bold disabled:opacity-40"
                  >
                    موافقة
                  </button>
                  <button
                    type="button"
                    disabled={busy === row.id}
                    onClick={() => void decide(row, "reject")}
                    className="hud-btn hud-btn-stop flex-1 py-[7px] text-[12px] font-bold disabled:opacity-40"
                  >
                    رفض
                  </button>
                </div>
              </article>
            );
          })
        )}
      </section>

      {reviewed.length > 0 ? (
        <section className="relative z-10 mt-4">
          <h2 className="hud-section mb-2 text-[12px] font-bold">آخر المراجعات</h2>
          <ul className="hud-panel divide-y divide-[#122a3d] overflow-hidden">
            {reviewed.map((task) => {
              const row = task as { id: string; title?: string | null; review_status?: string; reviewer_name?: string | null };
              return (
                <li key={row.id} className="flex items-baseline justify-between gap-2 px-2 py-[6px] text-[11px]">
                  <span className="min-w-0 flex-1 truncate text-[#b9d6ee]">{clean(row.title, "مهمة")}</span>
                  <span className="shrink-0 text-[9px] text-[#7fa8d8]">{clean(row.reviewer_name, "—")}</span>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      <section className="relative z-10 mt-4">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="hud-section text-[12px] font-bold">الوكلاء</h2>
          <span className="text-[10px] text-[#4f7fa8]">{ar(roster.length)} وكيل</span>
        </div>
        <ul className="hud-panel divide-y divide-[#122a3d] overflow-hidden">
          {roster.map((item) => (
            <li key={item.code} className="flex items-start gap-2 px-2 py-[7px]">
              <span
                className="mt-[5px] h-[7px] w-[7px] shrink-0 rounded-full"
                style={{ background: STATE_COLOR[item.state], boxShadow: `0 0 8px ${STATE_COLOR[item.state]}` }}
                aria-hidden="true"
              />
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-2">
                  <span className="truncate text-[12px] font-bold text-[#e8f4ff]">{item.name}</span>
                  <span className="shrink-0 text-[9px]" style={{ color: STATE_COLOR[item.state] }}>
                    {STATE_LABEL[item.state]}
                  </span>
                </span>
                <span className="block truncate text-[10px] text-[#4f7fa8]">{item.role}</span>
                {item.task ? <span className="mt-[1px] block truncate text-[11px] text-[#9dbfda]">{item.task}</span> : null}
              </span>
            </li>
          ))}
          {roster.length === 0 ? <li className="px-2 py-3 text-center text-[11px] text-[#4f7fa8]">بيقرا…</li> : null}
        </ul>

      </section>

      {helpers.length > 0 ? (
        <section className="relative z-10 mt-4">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="hud-section text-[12px] font-bold">مساعدين خارجيين</h2>
            <span className="text-[10px] text-[#4f7fa8]">{ar(helpers.length)} مساعد</span>
          </div>
          <ul className="hud-panel divide-y divide-[#122a3d]">
            {helpers.map((item) => (
              <li key={item.code} className="flex items-start gap-2 px-2 py-[7px]">
                <span
                  className="mt-[5px] h-[6px] w-[6px] shrink-0 rounded-full"
                  style={{ background: STATE_COLOR[item.state] }}
                />
                <div className="min-w-0 flex-1">
                  <p className="text-[12px] font-bold text-[#e8f4ff]">{item.name}</p>
                  <p className="text-[10px] leading-4 text-[#6d93b6]">{item.role}</p>
                </div>
                <span className="hud-chip shrink-0 text-[9px]">{STATE_LABEL[item.state]}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="relative z-10 mt-4">
        <h2 className="hud-section mb-2 text-[12px] font-bold">وزّع مهمة</h2>
        <div className="hud-panel p-2">
          <select
            value={selected}
            onChange={(event) => setSelected(event.target.value)}
            className="hud-input mb-2 w-full px-2 py-2 text-[12px]"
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
            className="hud-input w-full resize-none px-2 py-2 text-[12px] placeholder:text-[#3d6482]"
          />
          <button
            type="button"
            disabled={isolated || sending || !selected || title.trim().length < 2}
            onClick={() => void assign()}
            className="hud-btn hud-btn-go mt-2 w-full py-[7px] text-[12px] font-bold disabled:opacity-40"
          >
            {isolated ? "الإسناد غير متاح في هذه البيئة" : sending ? "بيوزّع…" : "وزّع"}
          </button>
        </div>
      </section>

      <p className="relative z-10 mt-3 text-center text-[9px] text-[#33566f]">
        {updated ? `آخر قراءة من القاعدة ${updated}` : "بيقرا من القاعدة…"}
        {snapAgeMin !== null ? ` · آخر لقطة للمحرك من ${ar(snapAgeMin)} دقيقة` : ""}
      </p>
    </main>
  );
}
