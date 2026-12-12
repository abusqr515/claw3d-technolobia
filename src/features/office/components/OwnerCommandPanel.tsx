"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type BusMessage = {
  id: number;
  from_agent: string;
  to_agent: string;
  message_type: string;
  payload: Record<string, unknown> | null;
  status: string | null;
  created_at: string;
  in_reply_to: number | null;
};

const arNumber = (value: number): string => value.toLocaleString("ar-EG");

const arTime = (iso: string): string => {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return "غير مقيس";
  return new Date(time).toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" });
};

const textOf = (row: BusMessage): string => {
  const payload = row.payload ?? {};
  // payload.output is what the command reader writes its answer into. Without
  // it the panel showed "رسالة من غير نص" over every result row while the
  // answer sat in the table (measured 12/12 on rows 142-146).
  const candidates = [payload.text, payload.reply, payload.message, payload.output];
  for (const value of candidates) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "رسالة من غير نص";
};

const statusLabel = (row: BusMessage): string => {
  if (row.message_type === "owner_command") {
    return row.status === "Executed" ? "اتنفذ" : "مستني تنفيذ";
  }
  return row.status === "Executed" ? "اتسلّم" : "اتسجل";
};

export function OwnerCommandPanel() {
  const [rows, setRows] = useState<BusMessage[]>([]);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const [notice, setNotice] = useState("");
  const [lastStored, setLastStored] = useState<number | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/office/chat", { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as { messages?: BusMessage[] };
      setRows(Array.isArray(data.messages) ? data.messages : []);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
    // The office database has a daily read ceiling. A 4s poll is 900 reads an hour
    // (21,600 a day) for a panel the owner opens in bursts, so the interval is a
    // minute and the panel refreshes immediately after the owner sends something.
    const timer = setInterval(() => void load(), 60_000);
    return () => clearInterval(timer);
  }, [load]);

  useEffect(() => {
    const node = listRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [rows.length]);

  const send = async () => {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    setNotice("");
    try {
      const res = await fetch("/api/office/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ to: "W01", text: body }),
      });
      const data = (await res.json().catch(() => ({}))) as { id?: number; error?: string; stored?: boolean };
      if (!res.ok || !data.stored) {
        setNotice(
          data.error === "owner_session_required"
            ? "الجلسة مش جلسة مالك متحققة، فالأمر ماتسجلش."
            : "الأمر ماتسجلش. جرّب تاني.",
        );
        return;
      }
      setText("");
      setLastStored(typeof data.id === "number" ? data.id : null);
      setNotice("الأمر اتسجل ووصل للوكيل. الرد هيظهر هنا أول ما يوصل.");
      await load();
    } catch {
      setNotice("الأمر ماتسجلش. جرّب تاني.");
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col p-3" dir="rtl">
      <div className="flex items-baseline justify-between gap-2">
        <div className="font-mono text-[11px] font-semibold tracking-[0.18em] text-cyan-300">أوامر المالك</div>
        <div className="text-[10px] text-white/40">{failed ? "مش قادر أوصل" : `متحمّل · ${arNumber(rows.length)} رسالة`}</div>
      </div>

      <div ref={listRef} className="mt-2 min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
        {rows.length === 0 && !failed ? (
          <div className="rounded border border-white/10 bg-white/5 px-2 py-2 text-[11px] leading-relaxed text-white/55">
            مفيش رسائل لسه. اكتب أمرك تحت، وهيتسجل في سجل المكتب.
          </div>
        ) : null}
        {failed ? (
          <div className="rounded border border-rose-500/30 bg-rose-500/10 px-2 py-2 text-[11px] leading-relaxed text-rose-100">
            مش قادر أجيب الرسائل دلوقتي.
          </div>
        ) : null}
        {rows.map((row) => {
          const mine = row.from_agent === "OWNER";
          return (
            <div key={row.id} className={`flex ${mine ? "justify-start" : "justify-end"}`}>
              <div
                className={`max-w-[92%] rounded border px-2 py-1.5 text-[11px] leading-relaxed ${
                  mine
                    ? "border-cyan-500/30 bg-cyan-500/10 text-cyan-50"
                    : "border-amber-500/30 bg-amber-500/10 text-amber-50"
                }`}
              >
                <div className="mb-1 flex items-center gap-1.5 text-[9px] text-white/45">
                  <span className="font-mono">{mine ? "أنت" : row.from_agent}</span>
                  {!mine ? <span className="font-mono">← {row.to_agent}</span> : null}
                  <span>{arTime(row.created_at)}</span>
                  <span className="rounded bg-white/10 px-1">{statusLabel(row)}</span>
                  {lastStored === row.id ? <span>· #{arNumber(row.id)}</span> : null}
                </div>
                <div className="whitespace-pre-wrap">{textOf(row)}</div>
              </div>
            </div>
          );
        })}
      </div>

      {notice ? (
        <div className="mt-2 rounded border border-cyan-500/25 bg-cyan-500/10 px-2 py-1.5 text-[11px] leading-relaxed text-cyan-100">
          {notice}
        </div>
      ) : null}

      <div className="mt-2 flex items-end gap-1.5">
        <textarea
          value={text}
          onChange={(event) => setText(event.target.value)}
          rows={2}
          placeholder="اكتب أمرك للوكيل"
          className="min-h-[42px] flex-1 resize-none rounded border border-white/15 bg-black/40 px-2 py-1.5 text-[11px] text-white/90 outline-none placeholder:text-white/30 focus:border-cyan-400/50"
        />
        <button
          type="button"
          onClick={() => void send()}
          disabled={sending || !text.trim()}
          className="rounded border border-cyan-500/35 bg-cyan-500/15 px-2 py-1.5 text-[11px] text-cyan-100 transition-colors hover:border-cyan-400/60 disabled:opacity-50"
        >
          إرسال
        </button>
      </div>
    </div>
  );
}
