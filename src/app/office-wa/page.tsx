"use client";

/**
 * نافذة واتساب المكتب.
 *
 * الشكل زي واتساب: فقاعات، وقت، علامة تسليم، صوت. الرسايل متخزنة في نفس قاعدة
 * المكتب (agent_messages نوع wa_message)، والردود بتيجي من Cloudflare Worker
 * (technolobia-wa) اللي شايل مفتاح جيميناي — الصفحة مبتشوفش أي توكن.
 *
 * اللي مش موصول بيقول «غير موصول» صراحةً: مفيش شات تمثيل.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

type Brain = { id: string; code: string; name: string; role: string; kind: "office" | "advisor" };
type WaMessage = {
  id: number;
  direction: "in" | "out";
  text: string;
  brain: string;
  brainName: string;
  at: string;
  status: string;
  source: string;
  clientId: string | null;
  replyTo: string | null;
};
type ThreadResponse = {
  brains?: Brain[];
  messages?: WaMessage[];
  db?: string;
  dbError?: string | null;
  advisor?: { ok: boolean; model?: string; reason?: string };
  cloudApi?: string;
};

const AR_DIGITS = ["٠", "١", "٢", "٣", "٤", "٥", "٦", "٧", "٨", "٩"];
const ar = (value: string | number) => String(value).replace(/[0-9]/g, (d) => AR_DIGITS[Number(d)]);

const clockOf = (iso: string): string => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const h = date.getHours();
  const m = String(date.getMinutes()).padStart(2, "0");
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${ar(hour12)}:${ar(m)} ${h < 12 ? "ص" : "م"}`;
};

const dayOf = (iso: string): string => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("ar-EG", { weekday: "long", day: "numeric", month: "long" });
};

export default function OfficeWhatsAppPage() {
  const [data, setData] = useState<ThreadResponse | null>(null);
  const [brainId, setBrainId] = useState<string>("");
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const endRef = useRef<HTMLDivElement | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/whatsapp/thread", { headers: { accept: "application/json" }, cache: "no-store" });
      const body = (await res.json()) as ThreadResponse;
      setData(body);
      setBrainId((current) => {
        if (current && (body.brains ?? []).some((brain) => brain.id === current)) return current;
        const first = (body.brains ?? [])[0];
        return first ? first.id : current;
      });
    } catch {
      setData({ brains: [], messages: [], db: "error" });
    }
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(load, 15000);
    return () => clearInterval(timer);
  }, [load]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [data?.messages?.length, sending]);

  const brains = data?.brains ?? [];
  const messages = data?.messages ?? [];
  const brain = useMemo(
    () => brains.find((item) => item.id === brainId) ?? brains[0] ?? null,
    [brains, brainId],
  );
  const advisorReady = Boolean(data?.advisor?.ok);
  const dbReady = data?.db === "connected";
  const replyState = !brain ? "مفيش مساعد موصول" : brain.kind === "advisor" ? (advisorReady ? `ردود ${brain.name} موصولة` : "الرد غير موصول") : "الأمر بيوصل للمساعد";

  const send = async () => {
    const value = text.trim();
    if (!value || sending || !brain) return;
    setSending(true);
    setNotice(null);
    setText("");
    const optimistic: WaMessage = {
      id: -Date.now(),
      direction: "out",
      text: value,
      brain: brain.id,
      brainName: brain.name,
      at: new Date().toISOString(),
      status: "Sending",
      source: "office_wa_window",
      clientId: null,
      replyTo: null,
    };
    setData((current) => ({ ...(current ?? {}), messages: [...(current?.messages ?? []), optimistic] }));
    try {
      const res = await fetch("/api/whatsapp/thread", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ brain: brain.id, text: value }),
      });
      const body = (await res.json()) as { ok?: boolean; reply?: WaMessage | null; replyError?: string; pending?: boolean; error?: string };
      if (!res.ok || body.error) {
        setNotice("الرسالة مش اتسجلت. جرّب تاني.");
      } else if (body.reply) {
        setNotice(null);
      } else if (body.replyError) {
        setNotice("اتسجلت، لكن الرد غير موصول دلوقتي.");
      } else if (body.pending) {
        setNotice("اتسجلت على باص المكتب. الرد بييجي من المساعد نفسه.");
      }
      await load();
    } catch {
      setNotice("الرسالة مش اتسجلت. جرّب تاني.");
      await load();
    } finally {
      setSending(false);
    }
  };

  const startNewChat = async () => {
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    setConfirmClear(false);
    setNotice(null);
    try {
      const res = await fetch("/api/whatsapp/thread", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "clear" }),
      });
      const body = (await res.json()) as { ok?: boolean };
      if (!res.ok || !body.ok) setNotice("مش اتقدرنا نبدأ محادثة جديدة. جرّب تاني.");
      else setData((current) => ({ ...(current ?? {}), messages: [] }));
      await load();
    } catch {
      setNotice("مش اتقدرنا نبدأ محادثة جديدة. جرّب تاني.");
    }
  };

  return (
    <main dir="rtl" className="flex h-dvh flex-col bg-[#0b141a] text-[#e9edef]">
      <header className="flex items-center gap-2 bg-[#1f2c33] px-3 py-2 shadow-sm">
        <a href="/office-pixel" className="rounded-full p-2 text-[#aebac1] hover:bg-[#2a3942]" aria-label="رجوع">
          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor"><path d="M12.7 4.3a1 1 0 0 1 0 1.4L7.4 11H20a1 1 0 0 1 0 2H7.4l5.3 5.3a1 1 0 1 1-1.4 1.4l-7-7a1 1 0 0 1 0-1.4l7-7a1 1 0 0 1 1.4 0Z" transform="scale(-1,1) translate(-24,0)"/></svg>
        </a>
        <div className="flex h-9 w-9 items-center justify-center rounded-full bg-[#2a3942] text-[#d1d7db]">
          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor" aria-hidden="true">
            <path d="M12 12a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9Zm0 1.8c-3.9 0-7.2 2.2-7.2 4.9 0 .7.6 1.3 1.3 1.3h11.8c.7 0 1.3-.6 1.3-1.3 0-2.7-3.3-4.9-7.2-4.9Z" />
          </svg>
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{brain?.name ?? "نافذة المكتب"}</p>
          <p className="truncate text-[11px] text-[#8696a0]">{replyState}</p>
        </div>
        <span className={`h-2 w-2 rounded-full ${advisorReady ? "bg-[#00a884]" : "bg-[#8696a0]"}`} />
      </header>

      <div className="flex gap-1.5 overflow-x-auto bg-[#111b21] px-2 py-2">
        {brains.map((item) => {
          const active = item.id === brain?.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setBrainId(item.id)}
              className={`shrink-0 rounded-full border px-3 py-1.5 text-[12px] transition ${
                active
                  ? "border-[#00a884] bg-[#005c4b] text-[#e9edef]"
                  : "border-[#2a3942] bg-[#202c33] text-[#aebac1]"
              }`}
            >
              {item.name}
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => void startNewChat()}
          className={`shrink-0 rounded-full border px-3 py-1.5 text-[12px] transition ${
            confirmClear
              ? "border-[#f5c66b] bg-[#2a2418] text-[#f5c66b]"
              : "border-[#2a3942] bg-[#111b21] text-[#8696a0]"
          }`}
        >
          {confirmClear ? "متأكد؟ ابدأ جديدة" : "محادثة جديدة"}
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-2.5 py-2">
        {data === null ? (
          <p className="mt-6 text-center text-[12px] text-[#8696a0]">بيقرا المحادثة…</p>
        ) : messages.length === 0 ? (
          <p className="mt-6 text-center text-[12px] text-[#8696a0]">مفيش رسايل لسه.</p>
        ) : (
          messages.map((message, index) => {
            const previous = messages[index - 1];
            const showDay = !previous || dayOf(previous.at) !== dayOf(message.at);
            const out = message.direction === "out";
            return (
              <div key={message.id}>
                {showDay ? (
                  <p className="my-2 text-center">
                    <span className="rounded-md bg-[#182229] px-2 py-1 text-[10px] text-[#8696a0]">{dayOf(message.at)}</span>
                  </p>
                ) : null}
                <div className={`mb-1 flex ${out ? "justify-start" : "justify-end"}`}>
                  <div
                    className={`max-w-[85%] rounded-lg px-2.5 py-1.5 text-[13px] leading-6 shadow ${
                      out ? "rounded-tl-none bg-[#005c4b]" : "rounded-tr-none bg-[#202c33]"
                    }`}
                  >
                    {!out && message.brainName ? (
                      <p className="mb-0.5 text-[10px] font-semibold text-[#53bdeb]">{message.brainName}</p>
                    ) : null}
                    <p className="whitespace-pre-wrap break-words">{message.text}</p>
                    <div className="mt-0.5 flex items-center justify-end gap-1 text-[10px] text-[#8696a0]">
                      <span>{clockOf(message.at)}</span>
                      {out ? (
                        <span className={message.status === "Sending" ? "text-[#8696a0]" : "text-[#53bdeb]"}>
                          {message.status === "Sending" ? "🕘" : "✓✓"}
                        </span>
                      ) : null}
                    </div>
                  </div>
                </div>
              </div>
            );
          })
        )}
        {sending ? (
          <div className="mb-1 flex justify-end">
            <div className="rounded-lg rounded-tr-none bg-[#202c33] px-3 py-2 text-[12px] text-[#8696a0]">
              بيكتب…
            </div>
          </div>
        ) : null}
        <div ref={endRef} />
      </div>

      {notice ? (
        <p className="mx-2 mb-1 rounded-md bg-[#182229] px-2 py-1 text-center text-[11px] text-[#f5c66b]">{notice}</p>
      ) : null}
      {data !== null && !dbReady ? (
        <p className="mx-2 mb-1 rounded-md bg-[#2a1010] px-2 py-1 text-center text-[11px] text-[#f0a3a3]">
          قاعدة المكتب غير موصولة، مفيش تخزين.
        </p>
      ) : null}

      <footer className="flex items-end gap-2 bg-[#1f2c33] px-2 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
        <div className="flex flex-1 items-center rounded-2xl bg-[#2a3942] px-3">
          <input
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void send();
              }
            }}
            placeholder={brain ? `اكتب رسالة إلى ${brain.name}` : "اكتب رسالة"}
            className="min-h-[44px] w-full bg-transparent text-[13px] text-[#e9edef] outline-none placeholder:text-[#8696a0]"
          />
        </div>
        <button
          type="button"
          onClick={() => void send()}
          disabled={sending || !text.trim()}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#00a884] text-[#111b21] disabled:opacity-50"
          aria-label="إرسال"
        >
          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor"><path d="M3.4 20.4l17.5-8.4a.6.6 0 0 0 0-1.1L3.4 2.6a.6.6 0 0 0-.85.7L4.4 10 14 12 4.4 14l-1.85 5.7a.6.6 0 0 0 .85.7Z" transform="scale(-1,1) translate(-24,0)"/></svg>
        </button>
      </footer>

      <p className="bg-[#0b141a] pb-1 text-center text-[9px] text-[#5f8296]">
        المحادثة الحقيقية على واتساب: {data?.cloudApi === "connected" ? "موصولة" : "غير موصولة"} · كل المفاتيح على السيرفر
      </p>
    </main>
  );
}
