"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { subscribeOfficeChanges, type OfficeChange, type RealtimeState } from "@/lib/office/realtime";

type TaskRow = {
  id: string;
  title: string | null;
  assigned_agent: string | null;
  status: string | null;
  created_at: string | null;
  updated_at: string | null;
};

const STATE_LABEL: Record<RealtimeState, string> = {
  connecting: "بيتصل…",
  subscribed: "متزامن",
  stale: "مش متزامن — البيانات ممكن تكون قديمة",
  error: "الاتصال وقع — بيحاول تاني",
};

const STATE_COLOR: Record<RealtimeState, string> = {
  connecting: "bg-amber-500/20 text-amber-200",
  subscribed: "bg-emerald-500/20 text-emerald-200",
  stale: "bg-orange-500/20 text-orange-200",
  error: "bg-rose-500/20 text-rose-200",
};

const toRow = (record: Record<string, unknown>): TaskRow | null => {
  const id = typeof record.id === "string" ? record.id : "";
  if (!id) return null;
  return {
    id,
    title: typeof record.title === "string" ? record.title : null,
    assigned_agent: typeof record.assigned_agent === "string" ? record.assigned_agent : null,
    status: typeof record.status === "string" ? record.status : null,
    created_at: typeof record.created_at === "string" ? record.created_at : null,
    updated_at: typeof record.updated_at === "string" ? record.updated_at : null,
  };
};

// Seeded demo rows are not work: a row titled "اعمل مهمة اسمها ..." never
// reaches the board, neither on first load nor from a live insert.
const PLACEHOLDER_TITLE = /اعمل مهمة اسمها|^مهمة اسمها/;
// A greeting, a bare question, or a one-word title is not a task: it has no
// action, no object and no result. Those never reach the board.
const GREETING_TITLE = /^(صباح|مساء)\s+(الخير|النور)|^(اهلا|أهلا|أهلاً|هاي|مرحبا|تمام|شكرا|شكراً|تسلم)(\s|$)/;
const isPlaceholder = (title: string | null) => {
  const text = (title ?? "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
  if (!text) return true;
  if (GREETING_TITLE.test(text)) return true;
  if (/[؟?]$/.test(text)) return true;
  if (text.split(/\s+/).filter(Boolean).length < 2) return true;
  return PLACEHOLDER_TITLE.test(text);
};

export function OfficeTasksLivePanel() {
  const [tasks, setTasks] = useState<TaskRow[]>([]);
  const [state, setState] = useState<RealtimeState>("connecting");
  const [lastEventAt, setLastEventAt] = useState<number | null>(null);
  const [error, setError] = useState<string>("");
  const [collapsed, setCollapsed] = useState(false);
  const seen = useRef<Set<string>>(new Set());

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/office/tasks", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { tasks?: TaskRow[] };
      const rows = (Array.isArray(data.tasks) ? data.tasks : []).filter((row) => !isPlaceholder(row.title));
      seen.current = new Set(rows.map((row) => row.id));
      setTasks(rows);
    } catch {
      /* the realtime state already tells the owner the feed is down */
    }
  }, []);

  useEffect(() => {
    void load();
    const handle = subscribeOfficeChanges(["office_tasks"], {
      onState: (next, detail) => {
        setState(next);
        if (detail) setError(detail);
      },
      onChange: (change: OfficeChange) => {
        const row = toRow(change.record);
        setLastEventAt(Date.now());
        if (!row || isPlaceholder(row.title)) return;
        setTasks((current) => {
          const without = current.filter((item) => item.id !== row.id);
          if (change.type === "DELETE") return without;
          seen.current.add(row.id);
          return [row, ...without].slice(0, 20);
        });
      },
    });
    return () => handle.close();
  }, [load]);

  const badge = useMemo(() => STATE_LABEL[state], [state]);
  const lastLabel = lastEventAt
    ? new Date(lastEventAt).toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit", second: "2-digit" })
    : "—";

  return (
    <div
      dir="rtl"
      className="pointer-events-auto fixed left-3 top-28 z-40 w-[248px] rounded-xl border border-white/10 bg-[#0b0a09]/92 p-2 text-[11px] text-amber-50 shadow-xl backdrop-blur"
      aria-label="مهام المقر اللحظية"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-bold">مهام المقر</span>
        <span className="flex items-center gap-1">
          <span className={`rounded-full px-2 py-[2px] text-[9px] font-bold ${STATE_COLOR[state]}`}>{badge}</span>
          <button
            type="button"
            onClick={() => setCollapsed((value) => !value)}
            aria-label={collapsed ? "توسيع مهام المقر" : "طي مهام المقر"}
            className="rounded border border-white/15 px-1 text-[10px] leading-none text-amber-100/80 hover:bg-white/10"
          >
            {collapsed ? "＋" : "−"}
          </button>
        </span>
      </div>
      <div className={collapsed ? "hidden" : "mt-1 flex items-center justify-between text-[9px] text-amber-200/70"}>
        <span>آخر تحديث: {lastLabel}</span>
        <span>{tasks.length} صف</span>
      </div>
      <ul className={collapsed ? "hidden" : "mt-2 max-h-[34vh] space-y-1 overflow-y-auto"}>
        {tasks.length === 0 ? (
          <li className="rounded-md bg-white/5 px-2 py-1 text-[10px] text-amber-100/60">مفيش مهام بعد</li>
        ) : (
          tasks.map((task) => (
            <li key={task.id} className="rounded-md bg-white/5 px-2 py-1">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-bold">{task.title ?? "—"}</span>
                <span className="shrink-0 rounded bg-amber-500/20 px-1 text-[9px] text-amber-200">
                  {task.status ?? "—"}
                </span>
              </div>
              <div className="text-[9px] text-amber-200/60">{task.assigned_agent ?? "—"}</div>
            </li>
          ))
        )}
      </ul>
      {!collapsed && state !== "subscribed" && error ? (
        <div className="mt-1 truncate text-[8px] text-rose-300/70" title={error}>
          {error}
        </div>
      ) : null}
    </div>
  );
}
