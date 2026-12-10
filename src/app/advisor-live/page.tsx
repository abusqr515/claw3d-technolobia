"use client";

/**
 * المستشار — محادثة صوتية حيّة داخل المكتب.
 *
 * الطريق: المتصفح بيطلب «توكن مؤقت» من بوابة الصوت بتاعتنا (كلاودفلير)،
 * والتوكن ده صالح لجلسة واحدة ومحدودة الوقت، والمتصفح بيتصل بيه على جيميناي
 * مباشرة. مفتاح جيميناي الطويل ما بيخرجش من السيرفر أبدًا، وما بيظهرش في
 * الكود ولا في الشبكة.
 *
 * السياق: الصفحة بتقرأ الموظفين والمهام وطلبات الموافقة من مسارات المكتب
 * الحقيقية (/api/office/presence، /api/office/state، /api/office/needs-you)
 * وبتبعتهم للمستشار في بداية الجلسة، عشان يبقى مستشار عنده بيانات الشركة
 * مش شات فاضي. لو أي مصدر مش موصول، مكتوب عليه «غير موصول» ومش بنخترع أرقام.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

type PresenceAgent = { agentId?: string; name?: string; role?: string; state?: string };
type OfficeRow = Record<string, unknown>;
type Turn = { role: "owner" | "advisor"; text: string; at: number };

const VOICE_GATEWAY = "https://technolobia-voice.2ldolar7.workers.dev";
const VOICE_MODEL_LABEL = "محرك جيميناي الصوتي";
const INPUT_RATE = 16000;
const OUTPUT_RATE = 24000;

const ARABIC_DIGITS = ["٠", "١", "٢", "٣", "٤", "٥", "٦", "٧", "٨", "٩"];
const toArabicDigits = (value: string | number): string =>
  String(value).replace(/[0-9]/g, (digit) => ARABIC_DIGITS[Number(digit)]);

const LATIN = /[A-Za-z][A-Za-z0-9_.\-]*/g;
const arabicText = (text: string): string =>
  text ? text.replace(LATIN, " ").replace(/\s{2,}/g, " ").trim() : "";

/** One retry: a deploy restart can fail a single read while the office is fine. */
const fetchJson = async <T,>(path: string, attempts = 2): Promise<T | null> => {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const res = await fetch(path, { cache: "no-store" });
      if (res.ok) return (await res.json()) as T;
    } catch {
      /* retry once */
    }
    if (attempt < attempts - 1) await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return null;
};

const textOf = (row: OfficeRow, keys: string[]): string => {
  for (const key of keys) {
    const value = row[key];
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number") return String(value);
  }
  return "";
};

const bytesToBase64 = (bytes: Uint8Array): string => {
  let out = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    out += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(out);
};

const base64ToInt16 = (base64: string): Int16Array => {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
};

const resampleInt16 = (input: Int16Array, from: number, to: number): Int16Array => {
  if (from === to) return input;
  const ratio = from / to;
  const length = Math.floor(input.length / ratio);
  const out = new Int16Array(length);
  for (let i = 0; i < length; i += 1) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const i1 = Math.min(i0 + 1, input.length - 1);
    const frac = pos - i0;
    out[i] = Math.round(input[i0] * (1 - frac) + input[i1] * frac);
  }
  return out;
};

const CAPTURE_WORKLET = `
class AdvisorCapture extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const target = (options && options.processorOptions && options.processorOptions.targetRate) || 16000;
    this.ratio = sampleRate / target;
    this.pos = 0;
    this.out = new Int16Array(1600);
    this.count = 0;
  }
  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (!channel) return true;
    while (this.pos < channel.length) {
      const i0 = Math.floor(this.pos);
      const i1 = Math.min(i0 + 1, channel.length - 1);
      const frac = this.pos - i0;
      const value = channel[i0] * (1 - frac) + channel[i1] * frac;
      const clamped = Math.max(-1, Math.min(1, value));
      this.out[this.count] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
      this.count += 1;
      if (this.count === this.out.length) {
        const copy = this.out.slice();
        this.port.postMessage(copy, [copy.buffer]);
        this.count = 0;
      }
      this.pos += this.ratio;
    }
    this.pos -= channel.length;
    return true;
  }
}
registerProcessor("advisor-capture", AdvisorCapture);
`;

type Status = "idle" | "preparing" | "listening" | "speaking" | "error";

const STATUS_TEXT: Record<Status, string> = {
  idle: "مقفول",
  preparing: "بيتصل…",
  listening: "بيسمعك",
  speaking: "بيرد عليك",
  error: "حصلت مشكلة",
};

export default function AdvisorLivePage() {
  const [status, setStatus] = useState<Status>("idle");
  const [errorText, setErrorText] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [contextLines, setContextLines] = useState<string[]>([]);
  const [contextState, setContextState] = useState<"loading" | "ready" | "partial">("loading");
  const [elapsed, setElapsed] = useState(0);

  const socketRef = useRef<WebSocket | null>(null);
  const micContextRef = useRef<AudioContext | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const micNodeRef = useRef<AudioWorkletNode | null>(null);
  const outContextRef = useRef<AudioContext | null>(null);
  const playHeadRef = useRef(0);
  const sourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const selftestTimerRef = useRef<number | null>(null);
  const startedAtRef = useRef(0);
  const heardRef = useRef("");
  const replyRef = useRef("");

  const pushTurn = useCallback((role: Turn["role"], text: string) => {
    const clean = text.trim();
    if (!clean) return;
    setTurns((prev) => [...prev.slice(-40), { role, text: clean, at: Date.now() }]);
  }, []);

  const buildContext = useCallback(async (): Promise<string> => {
    const [presence, state, needsYou] = await Promise.all([
      fetchJson<{ agents?: PresenceAgent[] }>("/api/office/presence?source=remote"),
      fetchJson<{ available?: boolean; agents?: OfficeRow[]; tasks?: OfficeRow[] }>("/api/office/state"),
      fetchJson<{ rows?: OfficeRow[] }>("/api/office/needs-you"),
    ]);

    const lines: string[] = [];
    const display: string[] = [];

    const agents = presence?.agents ?? [];
    if (agents.length > 0) {
      const names = agents
        .map((agent) => {
          const name = arabicText(agent.name ?? "");
          const role = arabicText((agent.role ?? "").split("·")[0] ?? "");
          const live = arabicText(agent.state ?? "");
          return [name, role, live].filter(Boolean).join(" — ");
        })
        .filter(Boolean);
      lines.push(`فريق المكتب (${agents.length}): ${names.join("؛ ")}`);
      display.push(`${toArabicDigits(agents.length)} في الفريق`);
    } else {
      display.push("الفريق غير موصول");
    }

    const taskRows = (state?.tasks ?? [])
      .map((task) => {
        const title = arabicText(textOf(task, ["title", "name", "summary", "task"]));
        const agent = arabicText(textOf(task, ["agent_code", "agent", "assignee", "owner"]));
        const taskState = arabicText(textOf(task, ["status", "state"]));
        return [title, agent, taskState].filter(Boolean).join(" — ");
      })
      .filter((line) => line.length > 0);
    if (state?.available && taskRows.length > 0) {
      const listed = taskRows.slice(0, 12);
      lines.push(
        `المهام (${taskRows.length} مهمة، أول ${listed.length}): ${listed.join("؛ ")}`,
      );
      display.push(`${toArabicDigits(taskRows.length)} مهمة`);
    } else if (state?.available) {
      lines.push("مفيش مهام مسجّلة دلوقتي في جدول المهام.");
      display.push("صفر مهمة");
    } else {
      display.push("المهام غير موصولة");
    }

    const approvals = needsYou?.rows ?? [];
    const approvalLines = approvals
      .map((row) => arabicText(textOf(row, ["summary", "action_type"])))
      .filter(Boolean)
      .slice(0, 8);
    if (approvalLines.length > 0) {
      lines.push(`مستني موافقة المالك (${approvals.length}): ${approvalLines.join("؛ ")}`);
      display.push(`${toArabicDigits(approvals.length)} مستني موافقتك`);
    } else {
      lines.push("مفيش طلبات موافقة معلّقة دلوقتي.");
      display.push("صفر طلب موافقة");
    }

    setContextLines(display);
    setContextState(
      agents.length > 0 || (state?.available ?? false) || approvals.length > 0 ? "ready" : "partial",
    );

    return lines.join("\n");
  }, []);

  const systemInstruction = useCallback((companyContext: string) => {
    const base = [
      "أنت «المستشار»، مستشار شركة تكنولوبيا. بتخطط وتنصح وتفكّر مع المالك، ومش بتنفّذ أي حاجة بنفسك.",
      "اتكلم بالعربية المصرية، بصوت واثق وهادئ، في جملة أو جملتين قصيرتين لأن ده كلام صوتي مش مقال.",
      "لو الرقم أو المعلومة مش موجودة في السياق اللي تحت، قول بصراحة إنك مش شايفها في البيانات، وما تخترعش أرقام ولا أسماء ولا نتائج.",
      "ما تدّعيش إنك عملت أو نفّذت حاجة. لو الطلب محتاج تنفيذ، قول مين اللي ينفّذه وإيه الخطوة الجاية.",
      companyContext ? `بيانات الشركة الحقيقية دلوقتي:\n${companyContext}` : "بيانات الشركة مش موصولة دلوقتي، فاعتمد على اللي المالك يقوله ووضّح إن الأرقام مش قدامك.",
    ];
    return base.join("\n");
  }, []);

  const stopPlayback = useCallback(() => {
    for (const source of sourcesRef.current) {
      try {
        source.stop();
      } catch {
        /* already stopped */
      }
    }
    sourcesRef.current = [];
    playHeadRef.current = 0;
  }, []);

  const playChunk = useCallback((base64: string) => {
    const context = outContextRef.current;
    if (!context) return;
    const pcm = base64ToInt16(base64);
    if (pcm.length === 0) return;
    const samples = resampleInt16(pcm, OUTPUT_RATE, context.sampleRate);
    const floats = new Float32Array(samples.length);
    for (let i = 0; i < samples.length; i += 1) floats[i] = samples[i] / 32768;
    const buffer = context.createBuffer(1, floats.length, context.sampleRate);
    buffer.copyToChannel(floats, 0);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    const now = context.currentTime;
    const start = Math.max(now + 0.04, playHeadRef.current || now + 0.04);
    source.start(start);
    playHeadRef.current = start + buffer.duration;
    sourcesRef.current.push(source);
    source.onended = () => {
      sourcesRef.current = sourcesRef.current.filter((item) => item !== source);
    };
  }, []);

  const teardown = useCallback(
    (nextStatus: Status, message = "") => {
      if (selftestTimerRef.current !== null) {
        window.clearTimeout(selftestTimerRef.current);
        selftestTimerRef.current = null;
      }
      const socket = socketRef.current;
      socketRef.current = null;
      if (socket && socket.readyState <= 1) {
        try {
          socket.close();
        } catch {
          /* ignore */
        }
      }
      const node = micNodeRef.current;
      micNodeRef.current = null;
      if (node) {
        node.port.onmessage = null;
        node.disconnect();
      }
      const micContext = micContextRef.current;
      micContextRef.current = null;
      if (micContext) void micContext.close().catch(() => undefined);
      const stream = micStreamRef.current;
      micStreamRef.current = null;
      stream?.getTracks().forEach((track) => track.stop());
      stopPlayback();
      const outContext = outContextRef.current;
      outContextRef.current = null;
      if (outContext) void outContext.close().catch(() => undefined);
      setStatus(nextStatus);
      if (message) setErrorText(message);
    },
    [stopPlayback],
  );

  const sendAudio = useCallback((samples: Int16Array) => {
    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
    socket.send(
      JSON.stringify({
        realtimeInput: { audio: { data: bytesToBase64(bytes), mimeType: `audio/pcm;rate=${INPUT_RATE}` } },
      }),
    );
  }, []);

  const startSelftestStream = useCallback(async () => {
    const response = await fetch(`${VOICE_GATEWAY}/sample.pcm`, { cache: "no-store" });
    if (!response.ok) throw new Error("selftest_sample_unavailable");
    const raw = new Int16Array(await response.arrayBuffer());
    const sixteen = resampleInt16(raw, OUTPUT_RATE, INPUT_RATE);
    const chunk = INPUT_RATE / 10;
    let offset = 0;
    const step = () => {
      if (!socketRef.current || socketRef.current.readyState !== WebSocket.OPEN) return;
      if (offset >= sixteen.length) {
        socketRef.current.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
        return;
      }
      sendAudio(sixteen.subarray(offset, offset + chunk));
      offset += chunk;
      selftestTimerRef.current = window.setTimeout(step, 100);
    };
    step();
  }, [sendAudio]);

  const start = useCallback(async () => {
    setErrorText("");
    setStatus("preparing");
    setTurns([]);
    setElapsed(0);
    heardRef.current = "";
    replyRef.current = "";
    const isSelftest = new URLSearchParams(window.location.search).get("selftest") === "1";
    try {
      const companyContext = await buildContext();
      const sessionRes = await fetch(`${VOICE_GATEWAY}/session`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ purpose: "office-advisor" }),
      });
      if (!sessionRes.ok) {
        const detail = (await sessionRes.text()).slice(0, 160);
        throw new Error(`session_failed:${sessionRes.status}:${detail}`);
      }
      const session = (await sessionRes.json()) as { token: string; model: string; voice?: string; endpoint: string };

      const outContext = new AudioContext();
      outContextRef.current = outContext;
      playHeadRef.current = 0;

      const socket = new WebSocket(`${session.endpoint}?access_token=${encodeURIComponent(session.token)}`);
      socketRef.current = socket;

      socket.onopen = () => {
        socket.send(
          JSON.stringify({
            setup: {
              model: `models/${session.model}`,
              generationConfig: {
                responseModalities: ["AUDIO"],
                speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: session.voice || "Aoede" } } },
              },
              systemInstruction: { parts: [{ text: systemInstruction(companyContext) }] },
              inputAudioTranscription: {},
              outputAudioTranscription: {},
            },
          }),
        );
      };

      socket.onmessage = async (event: MessageEvent) => {
        let payload: unknown;
        try {
          const text =
            typeof event.data === "string"
              ? event.data
              : new TextDecoder().decode(await (event.data as Blob).arrayBuffer());
          payload = JSON.parse(text);
        } catch {
          return;
        }
        const message = payload as {
          setupComplete?: boolean;
          serverContent?: {
            interrupted?: boolean;
            inputTranscription?: { text?: string };
            outputTranscription?: { text?: string };
            modelTurn?: { parts?: Array<{ inlineData?: { data?: string }; text?: string }> };
            turnComplete?: boolean;
          };
        };
        if (message.setupComplete) {
          setStatus("listening");
          startedAtRef.current = Date.now();
          if (isSelftest) {
            void startSelftestStream().catch(() => setErrorText("تعذر تشغيل عيّنة الاختبار"));
          }
          return;
        }
        const content = message.serverContent;
        if (!content) return;
        if (content.interrupted) {
          stopPlayback();
          setStatus("listening");
        }
        if (content.inputTranscription?.text) {
          heardRef.current += content.inputTranscription.text;
        }
        if (content.outputTranscription?.text) {
          replyRef.current += content.outputTranscription.text;
        }
        if (content.modelTurn?.parts) {
          for (const part of content.modelTurn.parts) {
            if (part.inlineData?.data) {
              setStatus("speaking");
              playChunk(part.inlineData.data);
            }
          }
        }
        if (content.turnComplete) {
          if (heardRef.current.trim()) pushTurn("owner", heardRef.current);
          if (replyRef.current.trim()) pushTurn("advisor", replyRef.current);
          heardRef.current = "";
          replyRef.current = "";
          setStatus("listening");
        }
      };

      socket.onerror = () => {
        teardown("error", "الاتصال بجلسة الصوت اتقطع");
      };

      socket.onclose = (event: CloseEvent) => {
        if (socketRef.current === socket) {
          teardown("idle", event.code === 1000 ? "" : "الجلسة اتقفلت");
        }
      };

      if (!isSelftest) {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
        micStreamRef.current = stream;
        const micContext = new AudioContext();
        micContextRef.current = micContext;
        const moduleUrl = URL.createObjectURL(new Blob([CAPTURE_WORKLET], { type: "application/javascript" }));
        await micContext.audioWorklet.addModule(moduleUrl);
        URL.revokeObjectURL(moduleUrl);
        const source = micContext.createMediaStreamSource(stream);
        const node = new AudioWorkletNode(micContext, "advisor-capture", {
          processorOptions: { targetRate: INPUT_RATE },
        });
        micNodeRef.current = node;
        node.port.onmessage = (message: MessageEvent<ArrayBuffer>) => {
          sendAudio(new Int16Array(message.data));
        };
        source.connect(node);
        const silent = micContext.createGain();
        silent.gain.value = 0;
        node.connect(silent);
        silent.connect(micContext.destination);
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : "unknown";
      const friendly = reason.includes("Permission")
        ? "المتصفح رفض إذن الميكروفون. اسمح بالميكروفون وجرّب تاني."
        : reason.startsWith("session_failed")
          ? "بوابة الصوت مش راضية تفتح جلسة دلوقتي."
          : "تعذر بدء الجلسة الصوتية.";
      teardown("error", friendly);
    }
  }, [buildContext, playChunk, pushTurn, sendAudio, startSelftestStream, stopPlayback, systemInstruction, teardown]);

  const stop = useCallback(() => {
    teardown("idle");
  }, [teardown]);

  useEffect(() => {
    void buildContext();
    return () => {
      teardown("idle");
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (status !== "listening" && status !== "speaking") return;
    const timer = window.setInterval(() => {
      setElapsed(Math.round((Date.now() - startedAtRef.current) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [status]);

  const active = status === "listening" || status === "speaking" || status === "preparing";
  const statusLabel = useMemo(() => (active && elapsed > 0 ? `${STATUS_TEXT[status]} · ${toArabicDigits(elapsed)} ث` : STATUS_TEXT[status]), [active, elapsed, status]);

  return (
    <main dir="rtl" className="min-h-dvh bg-[#0a1118] px-4 py-6 text-[#e8f2f7]">
      <div className="mx-auto flex w-full max-w-[430px] flex-col gap-4">
        <header className="rounded-3xl border border-[#1d3340] bg-[#0e1a22] p-5">
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#12303c] text-2xl">🧠</div>
            <div className="min-w-0 flex-1">
              <h1 className="text-lg font-semibold">المستشار</h1>
              <p className="text-xs text-[#8fb0c0]">مستشار شركة تكنولوبيا · {VOICE_MODEL_LABEL} · كلام مباشر</p>
            </div>
            <span
              className={`rounded-full px-3 py-1 text-[11px] font-medium ${
                status === "error"
                  ? "bg-[#3a1620] text-[#ff9fb0]"
                  : status === "speaking"
                    ? "bg-[#123a2c] text-[#7fe3b4]"
                    : status === "listening"
                      ? "bg-[#12303c] text-[#8fd8ff]"
                      : "bg-[#1a2730] text-[#93a9b6]"
              }`}
            >
              {statusLabel}
            </span>
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            {contextState === "loading" ? (
              <span className="rounded-full bg-[#16232c] px-3 py-1 text-[11px] text-[#8fb0c0]">بيقرا بيانات الشركة…</span>
            ) : (
              contextLines.map((line) => (
                <span key={line} className="rounded-full bg-[#16232c] px-3 py-1 text-[11px] text-[#a8c4d2]">
                  {line}
                </span>
              ))
            )}
          </div>

          <button
            type="button"
            onClick={() => (active ? stop() : void start())}
            disabled={status === "preparing"}
            className={`mt-5 flex w-full items-center justify-center gap-2 rounded-2xl px-4 py-4 text-base font-semibold transition ${
              active
                ? "bg-[#3a1620] text-[#ffd0d8] active:scale-[0.99]"
                : "bg-[#1f6feb] text-white active:scale-[0.99] disabled:opacity-60"
            }`}
          >
            {active ? "اقفل المكالمة" : "اتكلم مع المستشار"}
          </button>
          {errorText ? <p className="mt-3 text-xs leading-5 text-[#ff9fb0]">{errorText}</p> : null}
          <p className="mt-3 text-[11px] leading-5 text-[#6f8896]">
            صوتك بيروح لجلسة مشفّرة عند جوجل، ومفتاح الخدمة مقيم على السيرفر ومش بيوصل للمتصفح.
          </p>
        </header>

        <section className="flex-1 rounded-3xl border border-[#1d3340] bg-[#0e1a22] p-4">
          <h2 className="mb-3 text-xs font-medium text-[#8fb0c0]">الكلام</h2>
          {turns.length === 0 ? (
            <p className="text-sm leading-6 text-[#6f8896]">
              اضغط «اتكلم مع المستشار» وابدأ كلامك. هو بيسمعك ويجاوب بصوت، وبيسيب هنا نص اللي اتقال.
            </p>
          ) : (
            <ul className="flex flex-col gap-3">
              {turns.map((turn, index) => (
                <li
                  key={`${turn.at}-${index}`}
                  className={`max-w-[92%] rounded-2xl px-3 py-2 text-sm leading-6 ${
                    turn.role === "owner"
                      ? "self-start bg-[#12303c] text-[#d6ecf7]"
                      : "self-end bg-[#16232c] text-[#e8f2f7]"
                  }`}
                >
                  <span className="mb-1 block text-[10px] text-[#6f8896]">
                    {turn.role === "owner" ? "إنت" : "المستشار"}
                  </span>
                  {turn.text}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </main>
  );
}
